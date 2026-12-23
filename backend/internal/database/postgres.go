package database

import (
	"context"
	"database/sql"
	"log"
	"time"

	"github.com/jmoiron/sqlx"
	_ "github.com/lib/pq"
)

type DBOrTx interface {
	sqlx.ExtContext
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
}

func ConnectPostgres(dsn string) (*sqlx.DB, error) {
	var db *sqlx.DB
	var err error

	// Retry loop for Docker container startup synchronization
	for attempts := 1; attempts <= 15; attempts++ {
		db, err = sqlx.Connect("postgres", dsn)
		if err == nil {
			err = db.Ping()
			if err == nil {
				log.Println("Successfully connected to PostgreSQL database")
				db.SetMaxOpenConns(25)
				db.SetMaxIdleConns(10)
				db.SetConnMaxLifetime(5 * time.Minute)
				return db, nil
			}
		}

		log.Printf("Waiting for PostgreSQL to be ready (attempt %d/15)... %v", attempts, err)
		time.Sleep(2 * time.Second)
	}

	return nil, err
}

// EnsureMigrationSchema idempotently ensures the Cross-Hypervisor VM Migration Engine
// tables, indexes, and the virtual_machines.status 'MIGRATING' CHECK constraint exist.
func EnsureMigrationSchema(db *sqlx.DB) error {
	if db == nil {
		return nil
	}

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	statements := []string{
		`CREATE EXTENSION IF NOT EXISTS "uuid-ossp";`,
		// Safely upgrade virtual_machines.status CHECK constraint to allow 'MIGRATING'
		`DO $$
		DECLARE
			con_name TEXT;
		BEGIN
			FOR con_name IN
				SELECT c.conname
				FROM pg_constraint c
				JOIN pg_class t ON c.conrelid = t.oid
				WHERE t.relname = 'virtual_machines'
				  AND c.contype = 'c'
				  AND pg_get_constraintdef(c.oid) ILIKE '%status%'
			LOOP
				EXECUTE format('ALTER TABLE virtual_machines DROP CONSTRAINT IF EXISTS %I', con_name);
			END LOOP;

			ALTER TABLE virtual_machines
				ADD CONSTRAINT virtual_machines_status_check
				CHECK (status IN ('RUNNING', 'STOPPED', 'STARTING', 'STOPPING', 'ERROR', 'MIGRATING'));
		EXCEPTION
			WHEN duplicate_object THEN NULL;
		END $$;`,
		`CREATE TABLE IF NOT EXISTS migration_workers (
			id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
			cluster_id VARCHAR(50) REFERENCES clusters(id) ON DELETE CASCADE,
			node_id VARCHAR(50) REFERENCES nodes(id) ON DELETE SET NULL,
			name VARCHAR(100) NOT NULL,
			worker_type VARCHAR(30) NOT NULL CHECK (worker_type IN ('PROXMOX_VM', 'VMWARE_PROXY', 'CONTAINER')),
			endpoint_url VARCHAR(255) NOT NULL,
			worker_vmid INT DEFAULT 0,
			auth_token_hash VARCHAR(255) NOT NULL,
			status VARCHAR(20) DEFAULT 'ONLINE' CHECK (status IN ('ONLINE', 'BUSY', 'OFFLINE')),
			max_concurrent_jobs INT DEFAULT 2,
			active_jobs INT DEFAULT 0,
			last_heartbeat_at TIMESTAMP WITH TIME ZONE,
			created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
		);`,
		`CREATE TABLE IF NOT EXISTS vm_migrations (
			id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
			vm_id UUID REFERENCES virtual_machines(id) ON DELETE SET NULL,
			tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
			initiated_by UUID REFERENCES users(id) ON DELETE SET NULL,
			source_cluster_id VARCHAR(50) NOT NULL,
			source_node_id VARCHAR(50) NOT NULL,
			source_hypervisor VARCHAR(20) NOT NULL,
			source_vmid INT NOT NULL,
			source_vm_status VARCHAR(20) DEFAULT 'RUNNING',
			source_cleaned_up BOOLEAN DEFAULT false,
			target_cluster_id VARCHAR(50) NOT NULL,
			target_node_id VARCHAR(50) NOT NULL,
			target_hypervisor VARCHAR(20) NOT NULL,
			target_vmid INT DEFAULT 0,
			target_storage VARCHAR(120) NOT NULL,
			target_network_mapping JSONB DEFAULT '{}'::jsonb,
			disk_bus_override VARCHAR(30) DEFAULT '',
			migration_mode VARCHAR(20) NOT NULL CHECK (migration_mode IN ('COLD', 'WARM')),
			auto_cutover BOOLEAN DEFAULT true,
			keep_source_vm BOOLEAN DEFAULT true,
			bandwidth_limit_mbps INT DEFAULT 0,
			state VARCHAR(30) NOT NULL DEFAULT 'PENDING',
			progress_pct NUMERIC(5, 2) DEFAULT 0.0,
			bytes_total BIGINT DEFAULT 0,
			bytes_transferred BIGINT DEFAULT 0,
			transfer_speed_mbps NUMERIC(8, 2) DEFAULT 0.0,
			eta_seconds INT DEFAULT 0,
			error_message TEXT DEFAULT '',
			cbt_change_id VARCHAR(255) DEFAULT '',
			worker_id UUID REFERENCES migration_workers(id) ON DELETE SET NULL,
			started_at TIMESTAMP WITH TIME ZONE,
			cutover_started_at TIMESTAMP WITH TIME ZONE,
			completed_at TIMESTAMP WITH TIME ZONE,
			created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
			updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
		);`,
		`ALTER TABLE vm_migrations ADD COLUMN IF NOT EXISTS source_vm_status VARCHAR(20) DEFAULT 'RUNNING';`,
		`ALTER TABLE vm_migrations ADD COLUMN IF NOT EXISTS source_cleaned_up BOOLEAN DEFAULT false;`,
		`ALTER TABLE vm_migrations ADD COLUMN IF NOT EXISTS disk_bus_override VARCHAR(30) DEFAULT '';`,
		`ALTER TABLE vm_migrations ADD COLUMN IF NOT EXISTS worker_id UUID REFERENCES migration_workers(id) ON DELETE SET NULL;`,
		`CREATE TABLE IF NOT EXISTS vm_migration_disks (
			id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
			migration_id UUID REFERENCES vm_migrations(id) ON DELETE CASCADE,
			disk_index INT NOT NULL,
			source_disk_path VARCHAR(255) NOT NULL,
			target_disk_path VARCHAR(255) DEFAULT '',
			size_bytes BIGINT NOT NULL,
			transferred_bytes BIGINT DEFAULT 0,
			bus_type_target VARCHAR(30) DEFAULT 'scsi',
			cbt_change_id VARCHAR(255) DEFAULT '',
			block_hashes_path VARCHAR(255) DEFAULT '',
			status VARCHAR(20) DEFAULT 'PENDING'
		);`,
		`CREATE TABLE IF NOT EXISTS vm_migration_logs (
			id BIGSERIAL PRIMARY KEY,
			migration_id UUID REFERENCES vm_migrations(id) ON DELETE CASCADE,
			phase VARCHAR(30) NOT NULL,
			level VARCHAR(10) DEFAULT 'INFO',
			message TEXT NOT NULL,
			created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
		);`,
		`CREATE INDEX IF NOT EXISTS idx_migration_workers_cluster ON migration_workers(cluster_id);`,
		`CREATE INDEX IF NOT EXISTS idx_migration_workers_status ON migration_workers(status);`,
		`CREATE INDEX IF NOT EXISTS idx_vm_migrations_vm ON vm_migrations(vm_id);`,
		`CREATE INDEX IF NOT EXISTS idx_vm_migrations_tenant ON vm_migrations(tenant_id);`,
		`CREATE INDEX IF NOT EXISTS idx_vm_migrations_state ON vm_migrations(state);`,
		`CREATE INDEX IF NOT EXISTS idx_vm_migrations_created ON vm_migrations(created_at DESC);`,
		`CREATE INDEX IF NOT EXISTS idx_vm_migration_disks_mig ON vm_migration_disks(migration_id);`,
		`CREATE INDEX IF NOT EXISTS idx_vm_migration_logs_mig ON vm_migration_logs(migration_id, created_at);`,
	}

	for _, stmt := range statements {
		if _, err := db.ExecContext(ctx, stmt); err != nil {
			return err
		}
	}

	log.Println("Migration engine database schema verified")
	return nil
}
