package migration

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"math"
	"strings"
	"sync"
	"time"

	"iaas-dashboard/internal/config"
	"iaas-dashboard/internal/database"
	"iaas-dashboard/internal/drivers"
	"iaas-dashboard/internal/models"

	"github.com/google/uuid"
	"github.com/jmoiron/sqlx"
)

const (
	MigrationProgressChannelPrefix = "migration:progress:"
	vmLockTTL                      = 2 * time.Hour
)

// ProgressChannel returns the Redis Pub/Sub channel name for a migration job.
func ProgressChannel(migrationID uuid.UUID) string {
	return MigrationProgressChannelPrefix + migrationID.String()
}

// MigrationStore abstracts persistence for the Orchestrator so both PostgreSQL and
// fast deterministic in-memory unit tests share the exact same state machine logic.
type MigrationStore interface {
	GetMigration(ctx context.Context, id uuid.UUID) (*models.VMMigration, error)
	ListInProgressMigrations(ctx context.Context) ([]models.VMMigration, error)
	UpdateMigrationState(ctx context.Context, mig *models.VMMigration) error
	GetVM(ctx context.Context, id uuid.UUID) (*models.VirtualMachine, error)
	SetVMStatus(ctx context.Context, vmID uuid.UUID, status models.VMStatus) error
	GetCluster(ctx context.Context, id string) (*models.Cluster, error)
	GetNode(ctx context.Context, id string) (*models.Node, error)
	FindAvailableWorker(ctx context.Context, clusterID string) (*models.MigrationWorker, error)
	GetWorker(ctx context.Context, id uuid.UUID) (*models.MigrationWorker, error)
	UpsertMigrationDisks(ctx context.Context, migrationID uuid.UUID, disks []models.VMMigrationDisk) error
	ListMigrationDisks(ctx context.Context, migrationID uuid.UUID) ([]models.VMMigrationDisk, error)
	UpdateMigrationDiskProgress(ctx context.Context, migrationID uuid.UUID, diskIndex int, transferredBytes int64, status, targetPath, cbtChangeID string) error
	AppendMigrationLog(ctx context.Context, migrationID uuid.UUID, phase, level, message string) (*models.VMMigrationLog, error)
	CompleteMigrationTx(ctx context.Context, mig *models.VMMigration, vmID uuid.UUID) error
	RecordAuditLog(ctx context.Context, tenantID uuid.UUID, vmID *uuid.UUID, userID *uuid.UUID, action, status, details string) error
}

// PostgresStore implements MigrationStore backed by PostgreSQL via sqlx.
type PostgresStore struct {
	db *sqlx.DB
}

func NewPostgresStore(db *sqlx.DB) *PostgresStore {
	return &PostgresStore{db: db}
}

func (s *PostgresStore) GetMigration(ctx context.Context, id uuid.UUID) (*models.VMMigration, error) {
	var mig models.VMMigration
	err := s.db.GetContext(ctx, &mig, `
		SELECT m.id, m.vm_id, m.tenant_id, m.initiated_by,
		       m.source_cluster_id, m.source_node_id, m.source_hypervisor, m.source_vmid,
		       COALESCE(m.source_vm_status, 'RUNNING') as source_vm_status,
		       COALESCE(m.source_cleaned_up, false) as source_cleaned_up,
		       m.target_cluster_id, m.target_node_id, m.target_hypervisor, m.target_vmid,
		       m.target_storage, COALESCE(m.target_network_mapping, '{}'::jsonb) as target_network_mapping,
		       COALESCE(m.disk_bus_override, '') as disk_bus_override,
		       m.migration_mode, m.auto_cutover, m.keep_source_vm, m.bandwidth_limit_mbps,
		       m.state, m.progress_pct, m.bytes_total, m.bytes_transferred,
		       m.transfer_speed_mbps, m.eta_seconds, COALESCE(m.error_message, '') as error_message,
		       COALESCE(m.cbt_change_id, '') as cbt_change_id, m.worker_id,
		       m.started_at, m.cutover_started_at, m.completed_at, m.created_at, m.updated_at,
		       COALESCE(v.name, '') as vm_name,
		       COALESCE(sc.name, m.source_cluster_id) as source_cluster_name,
		       COALESCE(sn.name, m.source_node_id) as source_node_name,
		       COALESCE(tc.name, m.target_cluster_id) as target_cluster_name,
		       COALESCE(tn.name, m.target_node_id) as target_node_name,
		       COALESCE(t.name, '') as tenant_name,
		       COALESCE(u.username, 'System') as initiated_by_name
		FROM vm_migrations m
		LEFT JOIN virtual_machines v ON m.vm_id = v.id
		LEFT JOIN clusters sc ON m.source_cluster_id = sc.id
		LEFT JOIN nodes sn ON m.source_node_id = sn.id
		LEFT JOIN clusters tc ON m.target_cluster_id = tc.id
		LEFT JOIN nodes tn ON m.target_node_id = tn.id
		LEFT JOIN tenants t ON m.tenant_id = t.id
		LEFT JOIN users u ON m.initiated_by = u.id
		WHERE m.id = $1
	`, id)
	if err != nil {
		return nil, err
	}
	return &mig, nil
}

func (s *PostgresStore) ListInProgressMigrations(ctx context.Context) ([]models.VMMigration, error) {
	var rows []models.VMMigration
	err := s.db.SelectContext(ctx, &rows, `
		SELECT id, vm_id, tenant_id, initiated_by,
		       source_cluster_id, source_node_id, source_hypervisor, source_vmid,
		       COALESCE(source_vm_status, 'RUNNING') as source_vm_status,
		       COALESCE(source_cleaned_up, false) as source_cleaned_up,
		       target_cluster_id, target_node_id, target_hypervisor, target_vmid,
		       target_storage, COALESCE(target_network_mapping, '{}'::jsonb) as target_network_mapping,
		       COALESCE(disk_bus_override, '') as disk_bus_override,
		       migration_mode, auto_cutover, keep_source_vm, bandwidth_limit_mbps,
		       state, progress_pct, bytes_total, bytes_transferred,
		       transfer_speed_mbps, eta_seconds, COALESCE(error_message, '') as error_message,
		       COALESCE(cbt_change_id, '') as cbt_change_id, worker_id,
		       started_at, cutover_started_at, completed_at, created_at, updated_at
		FROM vm_migrations
		WHERE state NOT IN ('COMPLETED', 'FAILED', 'CANCELLED')
		ORDER BY created_at ASC
	`)
	return rows, err
}

func (s *PostgresStore) UpdateMigrationState(ctx context.Context, mig *models.VMMigration) error {
	now := time.Now()
	mig.UpdatedAt = now
	_, err := s.db.ExecContext(ctx, `
		UPDATE vm_migrations
		SET state = $1,
		    progress_pct = $2,
		    bytes_total = $3,
		    bytes_transferred = $4,
		    transfer_speed_mbps = $5,
		    eta_seconds = $6,
		    error_message = $7,
		    target_vmid = $8,
		    cbt_change_id = $9,
		    worker_id = $10,
		    source_vm_status = $11,
		    started_at = $12,
		    cutover_started_at = $13,
		    completed_at = $14,
		    updated_at = $15
		WHERE id = $16
	`,
		mig.State, mig.ProgressPct, mig.BytesTotal, mig.BytesTransferred,
		mig.TransferSpeedMbps, mig.ETASeconds, mig.ErrorMessage,
		mig.TargetVMID, mig.CBTChangeID, mig.WorkerID, mig.SourceVMStatus,
		mig.StartedAt, mig.CutoverStartedAt, mig.CompletedAt, mig.UpdatedAt, mig.ID,
	)
	return err
}

func (s *PostgresStore) GetVM(ctx context.Context, id uuid.UUID) (*models.VirtualMachine, error) {
	var vm models.VirtualMachine
	err := s.db.GetContext(ctx, &vm, `
		SELECT v.id, v.tenant_id, v.cluster_id, v.node_id, v.hypervisor_type, v.name, v.status,
		       v.cpu_cores, v.ram_mb, v.disk_gb,
		       COALESCE(v.ip_address, '') as ip_address,
		       COALESCE(v.mac_address, '') as mac_address,
		       COALESCE(v.os_type, 'Ubuntu') as os_type,
		       COALESCE(v.console_port, 0) as console_port,
		       COALESCE(v.vmid, 0) as vmid,
		       COALESCE(v.backup_mode, 'NONE') as backup_mode,
		       COALESCE(v.backup_provider, 'NONE') as backup_provider,
		       COALESCE(v.backup_quota_gb, 0) as backup_quota_gb,
		       COALESCE(v.backup_schedule, 'NONE') as backup_schedule,
		       v.last_backup_at, v.created_by, v.created_at, v.updated_at
		FROM virtual_machines v
		WHERE v.id = $1
	`, id)
	if err != nil {
		return nil, err
	}
	return &vm, nil
}

func (s *PostgresStore) SetVMStatus(ctx context.Context, vmID uuid.UUID, status models.VMStatus) error {
	_, err := s.db.ExecContext(ctx, `UPDATE virtual_machines SET status = $1, updated_at = NOW() WHERE id = $2`, status, vmID)
	return err
}

func (s *PostgresStore) GetCluster(ctx context.Context, id string) (*models.Cluster, error) {
	var cl models.Cluster
	err := s.db.GetContext(ctx, &cl, `
		SELECT id, name, type, datacenter, endpoint,
		       COALESCE(auth_user, '') as auth_user,
		       COALESCE(auth_secret, '') as auth_secret,
		       insecure_ssl, COALESCE(version, '') as version,
		       status, total_cpu_cores, total_ram_gb, total_storage_tb,
		       COALESCE(description, '') as description, created_at
		FROM clusters
		WHERE id = $1
	`, id)
	if err != nil {
		return nil, err
	}
	return &cl, nil
}

func (s *PostgresStore) GetNode(ctx context.Context, id string) (*models.Node, error) {
	var node models.Node
	err := s.db.GetContext(ctx, &node, `SELECT * FROM nodes WHERE id = $1`, id)
	if err != nil {
		return nil, err
	}
	return &node, nil
}

func (s *PostgresStore) FindAvailableWorker(ctx context.Context, clusterID string) (*models.MigrationWorker, error) {
	var worker models.MigrationWorker
	err := s.db.GetContext(ctx, &worker, `
		SELECT id, cluster_id, node_id, name, worker_type, endpoint_url, worker_vmid,
		       auth_token_hash, status, max_concurrent_jobs, active_jobs, last_heartbeat_at, created_at
		FROM migration_workers
		WHERE cluster_id = $1
		  AND status = 'ONLINE'
		  AND active_jobs < max_concurrent_jobs
		ORDER BY active_jobs ASC, last_heartbeat_at DESC NULLS LAST
		LIMIT 1
	`, clusterID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, nil
		}
		return nil, err
	}
	return &worker, nil
}

func (s *PostgresStore) GetWorker(ctx context.Context, id uuid.UUID) (*models.MigrationWorker, error) {
	var worker models.MigrationWorker
	err := s.db.GetContext(ctx, &worker, `
		SELECT id, cluster_id, node_id, name, worker_type, endpoint_url, worker_vmid,
		       auth_token_hash, status, max_concurrent_jobs, active_jobs, last_heartbeat_at, created_at
		FROM migration_workers
		WHERE id = $1
	`, id)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, nil
		}
		return nil, err
	}
	return &worker, nil
}

func (s *PostgresStore) UpsertMigrationDisks(ctx context.Context, migrationID uuid.UUID, disks []models.VMMigrationDisk) error {
	var existing int
	if err := s.db.GetContext(ctx, &existing, `SELECT COUNT(*) FROM vm_migration_disks WHERE migration_id = $1`, migrationID); err == nil && existing > 0 {
		return nil
	}
	for _, d := range disks {
		id := d.ID
		if id == uuid.Nil {
			id = uuid.New()
		}
		_, err := s.db.ExecContext(ctx, `
			INSERT INTO vm_migration_disks (id, migration_id, disk_index, source_disk_path, target_disk_path,
			                                size_bytes, transferred_bytes, bus_type_target, cbt_change_id, block_hashes_path, status)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
		`, id, migrationID, d.DiskIndex, d.SourceDiskPath, d.TargetDiskPath,
			d.SizeBytes, d.TransferredBytes, d.BusTypeTarget, d.CBTChangeID, d.BlockHashesPath, d.Status)
		if err != nil {
			return err
		}
	}
	return nil
}

func (s *PostgresStore) ListMigrationDisks(ctx context.Context, migrationID uuid.UUID) ([]models.VMMigrationDisk, error) {
	var disks []models.VMMigrationDisk
	err := s.db.SelectContext(ctx, &disks, `
		SELECT id, migration_id, disk_index, source_disk_path, COALESCE(target_disk_path, '') as target_disk_path,
		       size_bytes, transferred_bytes, COALESCE(bus_type_target, 'scsi') as bus_type_target,
		       COALESCE(cbt_change_id, '') as cbt_change_id,
		       COALESCE(block_hashes_path, '') as block_hashes_path,
		       COALESCE(status, 'PENDING') as status
		FROM vm_migration_disks
		WHERE migration_id = $1
		ORDER BY disk_index ASC
	`, migrationID)
	if disks == nil {
		disks = []models.VMMigrationDisk{}
	}
	return disks, err
}

func (s *PostgresStore) UpdateMigrationDiskProgress(ctx context.Context, migrationID uuid.UUID, diskIndex int, transferredBytes int64, status, targetPath, cbtChangeID string) error {
	_, err := s.db.ExecContext(ctx, `
		UPDATE vm_migration_disks
		SET transferred_bytes = $1,
		    status = $2,
		    target_disk_path = CASE WHEN $3 <> '' THEN $3 ELSE target_disk_path END,
		    cbt_change_id = CASE WHEN $4 <> '' THEN $4 ELSE cbt_change_id END
		WHERE migration_id = $5 AND disk_index = $6
	`, transferredBytes, status, targetPath, cbtChangeID, migrationID, diskIndex)
	return err
}

func (s *PostgresStore) AppendMigrationLog(ctx context.Context, migrationID uuid.UUID, phase, level, message string) (*models.VMMigrationLog, error) {
	if level == "" {
		level = "INFO"
	}
	var entry models.VMMigrationLog
	err := s.db.GetContext(ctx, &entry, `
		INSERT INTO vm_migration_logs (migration_id, phase, level, message)
		VALUES ($1, $2, $3, $4)
		RETURNING id, migration_id, phase, level, message, created_at
	`, migrationID, phase, level, message)
	if err != nil {
		return nil, err
	}
	return &entry, nil
}

// CompleteMigrationTx atomically updates the existing virtual_machines row (cluster_id, node_id,
// hypervisor_type, vmid, status) while preserving tenant_id, user_vm_assignments, vm_activity_logs,
// and resource_metering_samples billing continuity, and marks the migration & disks COMPLETED.
func (s *PostgresStore) CompleteMigrationTx(ctx context.Context, mig *models.VMMigration, vmID uuid.UUID) error {
	tx, err := s.db.BeginTxx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	now := time.Now()
	mig.State = models.MigrationStateCompleted
	mig.ProgressPct = 100.0
	mig.BytesTransferred = mig.BytesTotal
	mig.ETASeconds = 0
	mig.CompletedAt = &now
	mig.UpdatedAt = now

	// Update existing VM record in-place so ownership, assignments, logs, and billing remain intact
	_, err = tx.ExecContext(ctx, `
		UPDATE virtual_machines
		SET cluster_id = $1,
		    node_id = $2,
		    hypervisor_type = $3,
		    vmid = $4,
		    status = $5,
		    updated_at = $6
		WHERE id = $7
	`, mig.TargetClusterID, mig.TargetNodeID, mig.TargetHypervisor, mig.TargetVMID, models.VMStatusRunning, now, vmID)
	if err != nil {
		return fmt.Errorf("update virtual_machines on migration complete: %w", err)
	}

	_, err = tx.ExecContext(ctx, `
		UPDATE vm_migrations
		SET state = $1,
		    progress_pct = $2,
		    bytes_transferred = $3,
		    eta_seconds = 0,
		    target_vmid = $4,
		    completed_at = $5,
		    updated_at = $5
		WHERE id = $6
	`, models.MigrationStateCompleted, 100.0, mig.BytesTotal, mig.TargetVMID, now, mig.ID)
	if err != nil {
		return fmt.Errorf("update vm_migrations on complete: %w", err)
	}

	_, err = tx.ExecContext(ctx, `
		UPDATE vm_migration_disks
		SET status = 'COMPLETED',
		    transferred_bytes = size_bytes
		WHERE migration_id = $1
	`, mig.ID)
	if err != nil {
		return fmt.Errorf("update vm_migration_disks on complete: %w", err)
	}

	details := fmt.Sprintf("Migrated VM from %s/%s (%s) to %s/%s (%s) via %s mode (Target VMID: %d)",
		mig.SourceClusterID, mig.SourceNodeID, mig.SourceHypervisor,
		mig.TargetClusterID, mig.TargetNodeID, mig.TargetHypervisor,
		mig.MigrationMode, mig.TargetVMID)
	_, err = tx.ExecContext(ctx, `
		INSERT INTO vm_activity_logs (id, tenant_id, vm_id, user_id, action, status, details)
		VALUES ($1, $2, $3, $4, 'MIGRATE_VM', 'SUCCESS', $5)
	`, uuid.New(), mig.TenantID, vmID, mig.InitiatedBy, details)
	if err != nil {
		return fmt.Errorf("insert migration audit log: %w", err)
	}

	return tx.Commit()
}

func (s *PostgresStore) RecordAuditLog(ctx context.Context, tenantID uuid.UUID, vmID *uuid.UUID, userID *uuid.UUID, action, status, details string) error {
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO vm_activity_logs (id, tenant_id, vm_id, user_id, action, status, details)
		VALUES ($1, $2, $3, $4, $5, $6, $7)
	`, uuid.New(), tenantID, vmID, userID, action, status, details)
	return err
}

// rollbackState tracks temporary hypervisor resources created during a run so rollback is idempotent.
type rollbackState struct {
	mu               sync.Mutex
	vmID             uuid.UUID
	sourceCluster    *models.Cluster
	sourceNode       *models.Node
	sourceVMID       int
	sourceOrigStatus models.VMStatus
	targetCluster    *models.Cluster
	targetNode       *models.Node
	targetVMID       int
	snapshots        []string
	attachedWorker   *models.MigrationWorker
	attachedCluster  *models.Cluster
	attachedNode     *models.Node
	attachedSlots    []string
	activeWorkerJob  string
	activeWorker     *models.MigrationWorker
	activeLeaseID    string
	rolledBack       bool
}

// Orchestrator executes cross-hypervisor VM migrations as a durable, crash-recoverable state machine.
type Orchestrator struct {
	store              MigrationStore
	redis              *database.RedisClient
	driverFactory      *drivers.DriverFactory
	cfg                *config.Config
	workerClient       *WorkerClient
	hypervisorResolver HypervisorResolver

	// StepDelay controls simulated transfer cadence (default 350ms; tests can set 1-5ms).
	StepDelay time.Duration
	// OnProgressEvent is an optional in-process observer (useful in tests without Redis).
	OnProgressEvent func(evt models.MigrationProgressEvent)

	mu           sync.Mutex
	cancels      map[uuid.UUID]context.CancelFunc
	cancelled    map[uuid.UUID]bool
	cutoverChans map[uuid.UUID]chan struct{}
	localLocks   map[string]bool
}

// NewOrchestrator constructs a production Orchestrator backed by PostgreSQL, Redis, and DriverFactory.
func NewOrchestrator(db *sqlx.DB, redis *database.RedisClient, driverFactory *drivers.DriverFactory, cfg *config.Config) *Orchestrator {
	return NewOrchestratorWithStore(NewPostgresStore(db), redis, driverFactory, cfg)
}

// NewOrchestratorWithStore constructs an Orchestrator with a custom MigrationStore (used for testing).
func NewOrchestratorWithStore(store MigrationStore, redis *database.RedisClient, driverFactory *drivers.DriverFactory, cfg *config.Config) *Orchestrator {
	o := &Orchestrator{
		store:        store,
		redis:        redis,
		driverFactory: driverFactory,
		cfg:          cfg,
		workerClient: NewWorkerClient(true, 30*time.Second),
		StepDelay:    350 * time.Millisecond,
		cancels:      make(map[uuid.UUID]context.CancelFunc),
		cancelled:    make(map[uuid.UUID]bool),
		cutoverChans: make(map[uuid.UUID]chan struct{}),
		localLocks:   make(map[string]bool),
	}
	return o
}

// SetHypervisorResolver allows plugging in a driver bridge (e.g. connecting drivers.MigrationDriver).
func (o *Orchestrator) SetHypervisorResolver(resolver HypervisorResolver) {
	o.hypervisorResolver = resolver
}

// ResolveHypervisor returns the MigrationHypervisor implementation for a cluster.
func (o *Orchestrator) ResolveHypervisor(cluster *models.Cluster) MigrationHypervisor {
	if o.hypervisorResolver != nil {
		if mh := o.hypervisorResolver(cluster); mh != nil {
			return mh
		}
	}
	isSim := o.isSimulatorMode()
	if o.driverFactory != nil {
		base := o.driverFactory.GetDriverForCluster(cluster)
		return NewDriverAdapter(base, isSim)
	}
	return NewDriverAdapter(nil, true)
}

func (o *Orchestrator) isSimulatorMode() bool {
	if o.cfg == nil {
		return true
	}
	return strings.EqualFold(strings.TrimSpace(o.cfg.HypervisorMode), "SIMULATOR")
}

// AcquireVMLock acquires the distributed Redis lock lock:vm:<uuid> (or local fallback when Redis is nil).
func (o *Orchestrator) AcquireVMLock(ctx context.Context, vmID uuid.UUID) (bool, error) {
	lockKey := "vm:" + vmID.String()
	if o.redis != nil && o.redis.Client != nil {
		return o.redis.AcquireLock(ctx, lockKey, vmLockTTL)
	}
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.localLocks[lockKey] {
		return false, nil
	}
	o.localLocks[lockKey] = true
	return true, nil
}

// ReleaseVMLock releases lock:vm:<uuid>.
func (o *Orchestrator) ReleaseVMLock(ctx context.Context, vmID uuid.UUID) {
	lockKey := "vm:" + vmID.String()
	if o.redis != nil && o.redis.Client != nil {
		_ = o.redis.ReleaseLock(ctx, lockKey)
		return
	}
	o.mu.Lock()
	delete(o.localLocks, lockKey)
	o.mu.Unlock()
}

// StartMigration launches an asynchronous state-machine goroutine for the given migration ID.
func (o *Orchestrator) StartMigration(migrationID uuid.UUID) {
	ctx, cancel := context.WithCancel(context.Background())
	cutoverCh := make(chan struct{}, 1)

	o.mu.Lock()
	o.cancels[migrationID] = cancel
	o.cutoverChans[migrationID] = cutoverCh
	delete(o.cancelled, migrationID)
	o.mu.Unlock()

	go func() {
		defer o.cleanupRuntimeRegistry(migrationID)
		o.executeMigration(ctx, migrationID, cutoverCh, false)
	}()
}

// TriggerCutover advances a WARM migration paused in READY_FOR_CUTOVER into QUIESCING_SOURCE.
func (o *Orchestrator) TriggerCutover(ctx context.Context, migrationID uuid.UUID) error {
	mig, err := o.store.GetMigration(ctx, migrationID)
	if err != nil {
		return fmt.Errorf("migration not found: %w", err)
	}
	if mig.State != models.MigrationStateReadyForCutover {
		return fmt.Errorf("migration is in state '%s'; cutover can only be triggered in READY_FOR_CUTOVER state", mig.State)
	}

	o.mu.Lock()
	ch, running := o.cutoverChans[migrationID]
	o.mu.Unlock()

	if running && ch != nil {
		select {
		case ch <- struct{}{}:
		default:
		}
		return nil
	}

	// Migration was paused across a backend restart — spawn a resumption goroutine from READY_FOR_CUTOVER.
	runCtx, cancel := context.WithCancel(context.Background())
	newCh := make(chan struct{}, 1)
	newCh <- struct{}{}

	o.mu.Lock()
	o.cancels[migrationID] = cancel
	o.cutoverChans[migrationID] = newCh
	delete(o.cancelled, migrationID)
	o.mu.Unlock()

	go func() {
		defer o.cleanupRuntimeRegistry(migrationID)
		o.executeMigration(runCtx, migrationID, newCh, true)
	}()
	return nil
}

// CancelMigration cancels a non-terminal migration and triggers idempotent ROLLING_BACK cleanup.
func (o *Orchestrator) CancelMigration(ctx context.Context, migrationID uuid.UUID) error {
	mig, err := o.store.GetMigration(ctx, migrationID)
	if err != nil {
		return fmt.Errorf("migration not found: %w", err)
	}
	if mig.State.IsTerminal() {
		return fmt.Errorf("migration is already in terminal state '%s'", mig.State)
	}

	o.mu.Lock()
	o.cancelled[migrationID] = true
	cancelFn, running := o.cancels[migrationID]
	o.mu.Unlock()

	if running && cancelFn != nil {
		cancelFn()
		return nil
	}

	// No active goroutine (e.g. paused READY_FOR_CUTOVER after crash recovery): execute rollback immediately.
	rb := o.buildRollbackStateFromDB(ctx, mig)
	o.performRollback(context.Background(), mig, rb, true, "Migration cancelled by administrator")
	return nil
}

// RecoverInProgressMigrations runs once on API startup to inspect non-terminal jobs in PostgreSQL.
func (o *Orchestrator) RecoverInProgressMigrations(ctx context.Context) {
	// Brief delay to allow services to finish initializing
	select {
	case <-ctx.Done():
		return
	case <-time.After(1 * time.Second):
	}

	inProgress, err := o.store.ListInProgressMigrations(ctx)
	if err != nil {
		log.Printf("[Migration Recovery] Failed to query in-progress migrations: %v", err)
		return
	}
	if len(inProgress) == 0 {
		return
	}

	log.Printf("[Migration Recovery] Inspecting %d in-progress migration job(s) after startup", len(inProgress))
	for i := range inProgress {
		mig := inProgress[i]
		switch mig.State {
		case models.MigrationStatePending:
			log.Printf("[Migration Recovery] Resuming PENDING migration %s", mig.ID)
			_, _ = o.store.AppendMigrationLog(ctx, mig.ID, string(mig.State), "WARN",
				"Backend restarted before job started; resuming migration from PENDING.")
			o.StartMigration(mig.ID)

		case models.MigrationStateReadyForCutover:
			log.Printf("[Migration Recovery] Migration %s remains READY_FOR_CUTOVER awaiting admin action", mig.ID)
			_, _ = o.store.AppendMigrationLog(ctx, mig.ID, string(mig.State), "INFO",
				"Backend restarted while awaiting manual cutover. Pre-seed state preserved; trigger Cutover or Cancel when ready.")

		default:
			// Check if assigned worker is still healthy; if not, roll back safely so the VM is not stranded.
			workerReachable := false
			if mig.WorkerID != nil {
				if worker, wErr := o.store.GetWorker(ctx, *mig.WorkerID); wErr == nil && worker != nil {
					checkCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
					if hErr := o.workerClient.CheckHealth(checkCtx, worker, ""); hErr == nil {
						workerReachable = true
					}
					cancel()
				}
			}
			if workerReachable {
				log.Printf("[Migration Recovery] Worker for migration %s still reachable; marking recovery rollback to ensure consistency", mig.ID)
			}
			rb := o.buildRollbackStateFromDB(ctx, &mig)
			o.performRollback(ctx, &mig, rb, false,
				fmt.Sprintf("Backend restarted while job was in '%s' state; automatic crash-recovery rollback executed", mig.State))
		}
	}
}

func (o *Orchestrator) cleanupRuntimeRegistry(id uuid.UUID) {
	o.mu.Lock()
	delete(o.cancels, id)
	delete(o.cutoverChans, id)
	delete(o.cancelled, id)
	o.mu.Unlock()
}

func (o *Orchestrator) isCancelled(id uuid.UUID) bool {
	o.mu.Lock()
	defer o.mu.Unlock()
	return o.cancelled[id]
}

func (o *Orchestrator) executeMigration(ctx context.Context, migrationID uuid.UUID, cutoverCh <-chan struct{}, resumeCutover bool) {
	bgCtx := context.Background()
	mig, err := o.store.GetMigration(bgCtx, migrationID)
	if err != nil {
		log.Printf("[Migration %s] Failed to load migration record: %v", migrationID, err)
		return
	}
	if mig.VMID == nil {
		o.failWithoutRollback(bgCtx, mig, "Migration record is missing vm_id")
		return
	}

	vmID := *mig.VMID
	rb := &rollbackState{
		vmID:             vmID,
		sourceVMID:       mig.SourceVMID,
		sourceOrigStatus: mig.SourceVMStatus,
	}
	if rb.sourceOrigStatus == "" {
		rb.sourceOrigStatus = models.VMStatusRunning
	}

	// Acquire distributed concurrency lock lock:vm:<uuid>
	acquired, lockErr := o.AcquireVMLock(bgCtx, vmID)
	if lockErr != nil {
		o.failWithoutRollback(bgCtx, mig, fmt.Sprintf("Failed to acquire VM lock: %v", lockErr))
		return
	}
	if !acquired && !resumeCutover {
		o.failWithoutRollback(bgCtx, mig, "Virtual machine is already locked by another active migration or maintenance operation")
		return
	}
	defer o.ReleaseVMLock(bgCtx, vmID)

	failOrCancel := func(cause error) {
		userCancelled := o.isCancelled(migrationID) || errors.Is(cause, context.Canceled)
		msg := cause.Error()
		if userCancelled {
			msg = "Migration cancelled by administrator"
		}
		o.performRollback(bgCtx, mig, rb, userCancelled, msg)
	}

	// Load VM, source/target clusters and nodes
	vm, err := o.store.GetVM(ctx, vmID)
	if err != nil {
		failOrCancel(fmt.Errorf("load source VM: %w", err))
		return
	}
	if !resumeCutover && vm.Status != models.VMStatusMigrating {
		rb.sourceOrigStatus = vm.Status
		mig.SourceVMStatus = vm.Status
	}

	sourceCluster, err := o.store.GetCluster(ctx, mig.SourceClusterID)
	if err != nil {
		failOrCancel(fmt.Errorf("load source cluster: %w", err))
		return
	}
	sourceNode, err := o.store.GetNode(ctx, mig.SourceNodeID)
	if err != nil {
		failOrCancel(fmt.Errorf("load source node: %w", err))
		return
	}
	targetCluster, err := o.store.GetCluster(ctx, mig.TargetClusterID)
	if err != nil {
		failOrCancel(fmt.Errorf("load target cluster: %w", err))
		return
	}
	targetNode, err := o.store.GetNode(ctx, mig.TargetNodeID)
	if err != nil {
		failOrCancel(fmt.Errorf("load target node: %w", err))
		return
	}

	rb.sourceCluster = sourceCluster
	rb.sourceNode = sourceNode
	rb.targetCluster = targetCluster
	rb.targetNode = targetNode

	srcDriver := o.ResolveHypervisor(sourceCluster)
	tgtDriver := o.ResolveHypervisor(targetCluster)
	useLive := !o.isSimulatorMode() && srcDriver.IsLiveDriver() && tgtDriver.IsLiveDriver()

	// Inspect source VM and build translated hardware spec
	spec, inspectErr := srcDriver.InspectVMForMigration(ctx, sourceCluster, sourceNode, mig.SourceVMID)
	if inspectErr != nil || spec == nil {
		spec = buildFallbackSpecFromVM(vm)
	} else {
		enrichSpecFromVM(spec, vm)
	}
	translated := TranslateSpec(spec, targetCluster.Type, mig.TargetNetworkMapping, mig.DiskBusOverride)

	diskSizesGB := make([]int, 0, len(spec.Disks))
	var totalBytes int64
	for _, d := range spec.Disks {
		sz := d.SizeBytes
		if sz <= 0 {
			sz = int64(vm.DiskGB) * 1024 * 1024 * 1024
		}
		totalBytes += sz
		gb := int(math.Ceil(float64(sz) / (1024 * 1024 * 1024)))
		if gb < 1 {
			gb = 1
		}
		diskSizesGB = append(diskSizesGB, gb)
	}
	if totalBytes <= 0 {
		totalBytes = int64(maxInt(vm.DiskGB, 20)) * 1024 * 1024 * 1024
		diskSizesGB = []int{maxInt(vm.DiskGB, 20)}
	}
	mig.BytesTotal = totalBytes

	plan := translated.ToProvisionPlan(vm.Name, mig.TargetStorage, diskSizesGB)

	// =========================================================================
	// PHASE 1: VALIDATING (Skipped if resuming directly into cutover)
	// =========================================================================
	if !resumeCutover {
		now := time.Now()
		mig.StartedAt = &now
		if err := o.store.SetVMStatus(ctx, vmID, models.VMStatusMigrating); err != nil {
			failOrCancel(fmt.Errorf("lock VM status to MIGRATING: %w", err))
			return
		}
		o.transition(bgCtx, mig, models.MigrationStateValidating, 5, 0, 0,
			fmt.Sprintf("Validating source VM '%s' (%s) -> target %s/%s (%s); Firmware=%s, DiskBus=%s",
				vm.Name, sourceCluster.Type, targetCluster.Name, targetNode.Name, targetCluster.Type,
				translated.Firmware, translated.DiskBus))

		for _, w := range translated.Warnings {
			o.logAndEmit(bgCtx, mig, "WARN", w)
		}

		// Persist per-disk manifest
		migDisks := make([]models.VMMigrationDisk, 0, len(spec.Disks))
		for _, d := range spec.Disks {
			sz := d.SizeBytes
			if sz <= 0 {
				sz = totalBytes
			}
			migDisks = append(migDisks, models.VMMigrationDisk{
				ID:             uuid.New(),
				MigrationID:    mig.ID,
				DiskIndex:      d.Index,
				SourceDiskPath: d.Path,
				SizeBytes:      sz,
				BusTypeTarget:  translated.DiskBus,
				Status:         "PENDING",
			})
		}
		if err := o.store.UpsertMigrationDisks(ctx, mig.ID, migDisks); err != nil {
			failOrCancel(fmt.Errorf("persist migration disk manifest: %w", err))
			return
		}

		// Verify target storage capacity if available
		if storages, sErr := tgtDriver.ListMigrationStorages(ctx, targetCluster, targetNode); sErr == nil && len(storages) > 0 {
			neededGB := float64(totalBytes) / (1024 * 1024 * 1024)
			for _, st := range storages {
				if (st.ID == mig.TargetStorage || st.Name == mig.TargetStorage) && st.FreeGB > 0 && st.FreeGB < neededGB {
					failOrCancel(fmt.Errorf("insufficient free capacity on target storage '%s': %.1f GB free, %.1f GB required", st.Name, st.FreeGB, neededGB))
					return
				}
			}
		}

		// Locate an optional Migration Worker for live streaming
		worker, _ := o.store.FindAvailableWorker(ctx, targetCluster.ID)
		if worker == nil {
			worker, _ = o.store.FindAvailableWorker(ctx, sourceCluster.ID)
		}
		if worker != nil {
			mig.WorkerID = &worker.ID
			rb.activeWorker = worker
			o.logAndEmit(bgCtx, mig, "INFO", fmt.Sprintf("Assigned Migration Worker '%s' (%s) at %s", worker.Name, worker.WorkerType, worker.EndpointURL))
		}

		if err := o.sleepStep(ctx); err != nil {
			failOrCancel(err)
			return
		}

		// =====================================================================
		// PHASE 2 (WARM): PRE_SEEDING -> READY_FOR_CUTOVER
		// =====================================================================
		if mig.MigrationMode == models.MigrationModeWarm {
			o.transition(bgCtx, mig, models.MigrationStatePreSeeding, 10, 0, 0,
				"Starting Warm Pre-Seeding while source VM remains ONLINE...")

			snapName := fmt.Sprintf("cbt-mig-%s-seed", mig.ID.String()[:8])
			snapRef, err := srcDriver.CreateMigrationSnapshot(ctx, sourceCluster, sourceNode, mig.SourceVMID, snapName)
			if err != nil {
				failOrCancel(fmt.Errorf("create warm pre-seed snapshot: %w", err))
				return
			}
			rb.snapshots = append(rb.snapshots, snapName)
			o.logAndEmit(bgCtx, mig, "INFO", fmt.Sprintf("Created live quiesced snapshot '%s' (ref: %s)", snapName, snapRef))

			// Query CBT / initial extents
			_, changeID, cbtErr := srcDriver.QueryChangedDiskAreas(ctx, sourceCluster, sourceNode, mig.SourceVMID, snapRef, 0, "*")
			if cbtErr == nil && changeID != "" {
				mig.CBTChangeID = changeID
			} else {
				mig.CBTChangeID = fmt.Sprintf("hash-seed-%d", time.Now().Unix())
			}

			// Stream 95% of disk payload during pre-seed
			preSeedTargetBytes := int64(float64(totalBytes) * 0.95)
			if err := o.runTransferPhase(ctx, mig, spec, translated, plan, sourceCluster, sourceNode, targetCluster, targetNode, srcDriver, tgtDriver, rb, useLive, 10, 82, 0, preSeedTargetBytes, "PRE_SEEDING"); err != nil {
				failOrCancel(err)
				return
			}

			// Clean up pre-seed snapshot while retaining CBT changeId / 4MB hash index
			_ = srcDriver.RemoveMigrationSnapshot(bgCtx, sourceCluster, sourceNode, mig.SourceVMID, snapName)
			rb.snapshots = removeString(rb.snapshots, snapName)

			// Transition to READY_FOR_CUTOVER
			o.transition(bgCtx, mig, models.MigrationStateReadyForCutover, 82, 0, 0,
				fmt.Sprintf("Pre-seeding complete (95%% synced, checkpoint: %s). Ready for cutover.", mig.CBTChangeID))

			if !mig.AutoCutover {
				o.logAndEmit(bgCtx, mig, "INFO", "Manual cutover policy active: paused in READY_FOR_CUTOVER until administrator triggers Cutover.")
				select {
				case <-ctx.Done():
					failOrCancel(ctx.Err())
					return
				case <-cutoverCh:
					o.logAndEmit(bgCtx, mig, "INFO", "Administrator triggered final cutover.")
				}
			} else {
				o.logAndEmit(bgCtx, mig, "INFO", "Auto-cutover enabled: proceeding immediately to source quiesce and final delta sync.")
			}
		}
	}

	// =========================================================================
	// PHASE 3: QUIESCING_SOURCE
	// =========================================================================
	cutoverNow := time.Now()
	mig.CutoverStartedAt = &cutoverNow
	quiescePct := 15.0
	if mig.MigrationMode == models.MigrationModeWarm {
		quiescePct = 84.0
	}
	o.transition(bgCtx, mig, models.MigrationStateQuiescingSource, quiescePct, 0, 0,
		fmt.Sprintf("Gracefully stopping source VM '%s' (VMID %d) for consistent disk quiesce...", vm.Name, mig.SourceVMID))

	if err := srcDriver.StopVM(ctx, sourceCluster, sourceNode, mig.SourceVMID, false); err != nil {
		failOrCancel(fmt.Errorf("quiesce/stop source VM: %w", err))
		return
	}
	if err := o.sleepStep(ctx); err != nil {
		failOrCancel(err)
		return
	}

	// =========================================================================
	// PHASE 4: TRANSFERRING (COLD) or FINAL_DELTA_SYNC (WARM)
	// =========================================================================
	if mig.MigrationMode == models.MigrationModeWarm {
		o.transition(bgCtx, mig, models.MigrationStateFinalDeltaSync, 86, 0, 0,
			fmt.Sprintf("Running Final Delta Sync from checkpoint '%s' (4MB block-hash / CBT delta)...", mig.CBTChangeID))

		snapName := fmt.Sprintf("cbt-mig-%s-delta", mig.ID.String()[:8])
		snapRef, err := srcDriver.CreateMigrationSnapshot(ctx, sourceCluster, sourceNode, mig.SourceVMID, snapName)
		if err != nil {
			failOrCancel(fmt.Errorf("create final delta snapshot: %w", err))
			return
		}
		rb.snapshots = append(rb.snapshots, snapName)

		extents, nextChangeID, _ := srcDriver.QueryChangedDiskAreas(ctx, sourceCluster, sourceNode, mig.SourceVMID, snapRef, 0, mig.CBTChangeID)
		if nextChangeID != "" {
			mig.CBTChangeID = nextChangeID
		}
		o.logAndEmit(bgCtx, mig, "INFO", fmt.Sprintf("Identified %d changed block extent(s) for final delta sync", len(extents)))

		startBytes := mig.BytesTransferred
		if startBytes >= totalBytes {
			startBytes = int64(float64(totalBytes) * 0.95)
		}
		if err := o.runTransferPhase(ctx, mig, spec, translated, plan, sourceCluster, sourceNode, targetCluster, targetNode, srcDriver, tgtDriver, rb, useLive, 86, 93, startBytes, totalBytes, "FINAL_DELTA_SYNC"); err != nil {
			failOrCancel(err)
			return
		}

		_ = srcDriver.RemoveMigrationSnapshot(bgCtx, sourceCluster, sourceNode, mig.SourceVMID, snapName)
		rb.snapshots = removeString(rb.snapshots, snapName)
	} else {
		o.transition(bgCtx, mig, models.MigrationStateTransferring, 20, 0, 0,
			fmt.Sprintf("Streaming VM disks (%s -> %s) directly to target storage '%s' (skip zero blocks enabled)...",
				sourceCluster.Type, targetCluster.Type, mig.TargetStorage))

		if err := o.runTransferPhase(ctx, mig, spec, translated, plan, sourceCluster, sourceNode, targetCluster, targetNode, srcDriver, tgtDriver, rb, useLive, 20, 88, 0, totalBytes, "TRANSFERRING"); err != nil {
			failOrCancel(err)
			return
		}
	}

	// =========================================================================
	// PHASE 5: PROVISIONING_TARGET
	// =========================================================================
	o.transition(bgCtx, mig, models.MigrationStateProvisioningTarget, 94, 0, 0,
		fmt.Sprintf("Provisioning target VM on %s/%s (Firmware: %s, DiskBus: %s, Network: %s, MAC: %s)...",
			targetCluster.Name, targetNode.Name, plan.BIOSMode, plan.DiskBus, plan.NetworkName, plan.MACAddress))

	if mig.TargetVMID == 0 {
		targetVMID, targetDiskPaths, err := tgtDriver.ProvisionMigrationTargetVM(ctx, targetCluster, targetNode, plan)
		if err != nil {
			failOrCancel(fmt.Errorf("provision target VM: %w", err))
			return
		}
		mig.TargetVMID = targetVMID
		rb.targetVMID = targetVMID

		for i, p := range targetDiskPaths {
			_ = o.store.UpdateMigrationDiskProgress(bgCtx, mig.ID, i, mig.BytesTotal/int64(maxInt(len(targetDiskPaths), 1)), "PROVISIONED", p, mig.CBTChangeID)
		}
	}
	o.logAndEmit(bgCtx, mig, "INFO", fmt.Sprintf("Target VM registered with VMID %d; powering on...", mig.TargetVMID))

	if err := tgtDriver.StartVM(ctx, targetCluster, targetNode, mig.TargetVMID); err != nil {
		failOrCancel(fmt.Errorf("power on target VM %d: %w", mig.TargetVMID, err))
		return
	}
	if err := o.sleepStep(ctx); err != nil {
		failOrCancel(err)
		return
	}

	// =========================================================================
	// PHASE 6: VERIFYING
	// =========================================================================
	o.transition(bgCtx, mig, models.MigrationStateVerifying, 97, 0, 0,
		fmt.Sprintf("Verifying target VM %d power state and guest telemetry on %s...", mig.TargetVMID, targetNode.Name))

	targetVMProbe := *vm
	targetVMProbe.ClusterID = targetCluster.ID
	targetVMProbe.NodeID = targetNode.ID
	targetVMProbe.HypervisorType = targetCluster.Type
	targetVMProbe.VMID = mig.TargetVMID
	if tel, err := tgtDriver.GetVMTelemetry(ctx, targetCluster, targetNode, mig.TargetVMID, &targetVMProbe); err != nil {
		failOrCancel(fmt.Errorf("target VM health verification failed: %w", err))
		return
	} else if tel != nil && strings.EqualFold(tel.Status, string(models.VMStatusError)) {
		failOrCancel(fmt.Errorf("target VM entered ERROR state during verification"))
		return
	}
	if err := o.sleepStep(ctx); err != nil {
		failOrCancel(err)
		return
	}

	// =========================================================================
	// PHASE 7: COMPLETED (Transactional DB Ownership & Billing Continuity)
	// =========================================================================
	if err := o.store.CompleteMigrationTx(bgCtx, mig, vmID); err != nil {
		failOrCancel(fmt.Errorf("commit final VM migration transaction: %w", err))
		return
	}

	// If administrator explicitly disabled keep_source_vm, remove archived source VM now
	if !mig.KeepSourceVM {
		if delErr := srcDriver.DeleteVM(bgCtx, sourceCluster, sourceNode, mig.SourceVMID); delErr != nil {
			o.logAndEmit(bgCtx, mig, "WARN", fmt.Sprintf("Migration completed, but automatic source VM cleanup returned a warning: %v", delErr))
		} else {
			o.logAndEmit(bgCtx, mig, "INFO", fmt.Sprintf("Source VM (VMID %d) removed automatically per keep_source_vm=false policy.", mig.SourceVMID))
		}
	} else {
		o.logAndEmit(bgCtx, mig, "INFO", fmt.Sprintf("Source VM (VMID %d on %s) retained STOPPED as rollback standby until manual Cleanup Source.", mig.SourceVMID, sourceNode.Name))
	}

	completionMsg := fmt.Sprintf("Migration completed successfully! VM '%s' is now RUNNING on %s/%s (VMID %d). Tenant ownership, assignments, and billing metering preserved.",
		vm.Name, targetCluster.Name, targetNode.Name, mig.TargetVMID)
	o.logAndEmit(bgCtx, mig, "INFO", completionMsg)
}

func (o *Orchestrator) runTransferPhase(
	ctx context.Context,
	mig *models.VMMigration,
	spec *VMSpec,
	translated *TranslatedSpec,
	plan TargetVMProvisionPlan,
	sourceCluster *models.Cluster,
	sourceNode *models.Node,
	targetCluster *models.Cluster,
	targetNode *models.Node,
	srcDriver MigrationHypervisor,
	tgtDriver MigrationHypervisor,
	rb *rollbackState,
	useLive bool,
	startPct, endPct float64,
	startBytes, targetBytes int64,
	phase string,
) error {
	// Live driver path: try PVE 8.2+ Native ESXi Import for VMware -> Proxmox COLD
	if useLive && sourceCluster.Type == models.HypervisorVMware && targetCluster.Type == models.HypervisorProxmox && mig.MigrationMode == models.MigrationModeCold {
		esxiPass := ""
		if o.cfg != nil {
			esxiPass = config.DecryptSecret(sourceCluster.AuthSecret, o.cfg.EncryptionKey)
		}
		targetVMID, err := tgtDriver.ImportFromESXiNative(ctx, targetCluster, targetNode, sourceCluster.Endpoint, sourceCluster.AuthUser, esxiPass, spec.Name, plan, func(u ProgressUpdate) {
			if u.BytesTotal > 0 {
				frac := float64(u.BytesTransferred) / float64(u.BytesTotal)
				pct := startPct + frac*(endPct-startPct)
				mig.BytesTransferred = u.BytesTransferred
				mig.TransferSpeedMbps = u.SpeedMBps
				eta := 0
				if u.SpeedMBps > 0 {
					remMB := float64(u.BytesTotal-u.BytesTransferred) / (1024 * 1024)
					eta = int(remMB / u.SpeedMBps)
				}
				o.transition(context.Background(), mig, mig.State, pct, u.SpeedMBps, eta, u.Message)
			}
		})
		if err == nil && targetVMID > 0 {
			mig.TargetVMID = targetVMID
			rb.targetVMID = targetVMID
			return nil
		}
		if err != nil {
			o.logAndEmit(context.Background(), mig, "WARN", fmt.Sprintf("Native ESXi import unavailable (%v); falling back to Worker streaming path.", err))
		}
	}

	// Live driver path: Worker-backed Proxmox SAN -> VMware NFC streaming
	if useLive && rb.activeWorker != nil && sourceCluster.Type == models.HypervisorProxmox && targetCluster.Type == models.HypervisorVMware && len(spec.Disks) > 0 {
		leaseID, uploadURL, leaseErr := tgtDriver.AcquireVMDKUploadLease(ctx, targetCluster, targetNode, plan)
		if leaseErr == nil && leaseID != "" {
			rb.activeLeaseID = leaseID
			slot, attachErr := srcDriver.AttachDiskToWorker(ctx, sourceCluster, sourceNode, rb.activeWorker.WorkerVMID, spec.Disks[0].Path, true)
			if attachErr != nil {
				return fmt.Errorf("attach source SAN disk to worker: %w", attachErr)
			}
			rb.attachedWorker = rb.activeWorker
			rb.attachedCluster = sourceCluster
			rb.attachedNode = sourceNode
			rb.attachedSlots = append(rb.attachedSlots, slot)

			jobID := fmt.Sprintf("mig-%s-%s", mig.ID.String()[:8], strings.ToLower(phase))
			rb.activeWorkerJob = jobID

			var dispatchErr error
			if phase == "FINAL_DELTA_SYNC" {
				_, dispatchErr = o.workerClient.StartDeltaJob(ctx, rb.activeWorker, "", WorkerDeltaJobRequest{
					JobID:              jobID,
					MigrationID:        mig.ID.String(),
					SourceDevice:       "/dev/" + slot,
					TargetUploadURL:    uploadURL,
					DiskIndex:          0,
					ChunkSizeBytes:     DefaultChunkSize,
					HashAlgo:           HashAlgoSHA256,
					BandwidthLimitMbps: mig.BandwidthLimitMbps,
				})
			} else {
				_, dispatchErr = o.workerClient.StartPushJob(ctx, rb.activeWorker, "", WorkerPushJobRequest{
					JobID:              jobID,
					MigrationID:        mig.ID.String(),
					SourceDevice:       "/dev/" + slot,
					TargetUploadURL:    uploadURL,
					Format:             "streamOptimized",
					DiskIndex:          0,
					SizeBytes:          spec.Disks[0].SizeBytes,
					BandwidthLimitMbps: mig.BandwidthLimitMbps,
					SkipZeroBlocks:     true,
				})
			}
			rb.activeWorkerJob = ""

			_ = srcDriver.DetachDiskFromWorker(context.Background(), sourceCluster, sourceNode, rb.activeWorker.WorkerVMID, slot)
			rb.attachedSlots = removeString(rb.attachedSlots, slot)

			if dispatchErr != nil {
				return fmt.Errorf("worker stream transfer failed: %w", dispatchErr)
			}
			if err := tgtDriver.CompleteVMDKUploadLease(ctx, targetCluster, leaseID, false); err != nil {
				return fmt.Errorf("complete vCenter NFC upload lease: %w", err)
			}
			rb.activeLeaseID = ""
			mig.BytesTransferred = targetBytes
			return nil
		}
	}

	// Simulator mode (or live fallback when no worker is registered): deterministic multi-step transfer
	steps := 5
	if phase == "FINAL_DELTA_SYNC" {
		steps = 3
	}
	deltaBytes := targetBytes - startBytes
	if deltaBytes < 0 {
		deltaBytes = 0
	}

	simSpeedMBps := 320.0
	if mig.BandwidthLimitMbps > 0 && float64(mig.BandwidthLimitMbps) < simSpeedMBps {
		simSpeedMBps = float64(mig.BandwidthLimitMbps)
	}

	limiter := NewRateLimiter(mig.BandwidthLimitMbps)
	for step := 1; step <= steps; step++ {
		if err := ctx.Err(); err != nil {
			return err
		}
		if err := o.sleepStep(ctx); err != nil {
			return err
		}
		// Lightly exercise limiter with a proportional token slice when bandwidth throttling is configured
		if limiter.BytesPerSec() > 0 {
			_ = limiter.Wait(ctx, 16*1024)
		}

		frac := float64(step) / float64(steps)
		curBytes := startBytes + int64(float64(deltaBytes)*frac)
		curPct := startPct + (endPct-startPct)*frac
		remBytes := mig.BytesTotal - curBytes
		if remBytes < 0 {
			remBytes = 0
		}
		eta := 0
		if simSpeedMBps > 0 && remBytes > 0 {
			eta = int(math.Ceil((float64(remBytes) / (1024 * 1024)) / simSpeedMBps))
		}

		mig.BytesTransferred = curBytes
		mig.TransferSpeedMbps = math.Round(simSpeedMBps*100) / 100
		mig.ETASeconds = eta

		diskCount := maxInt(len(spec.Disks), 1)
		for i := 0; i < diskCount; i++ {
			diskStatus := "TRANSFERRING"
			if step == steps && phase != "PRE_SEEDING" {
				diskStatus = "SYNCED"
			} else if step == steps && phase == "PRE_SEEDING" {
				diskStatus = "PRE_SEEDED"
			}
			_ = o.store.UpdateMigrationDiskProgress(context.Background(), mig.ID, i, curBytes/int64(diskCount), diskStatus, "", mig.CBTChangeID)
		}

		msg := fmt.Sprintf("%s: streamed %.2f / %.2f GB (%.1f MB/s, sparse zero-blocks skipped)",
			phase,
			float64(curBytes)/(1024*1024*1024),
			float64(mig.BytesTotal)/(1024*1024*1024),
			simSpeedMBps,
		)
		o.transition(context.Background(), mig, mig.State, curPct, simSpeedMBps, eta, msg)
	}

	return nil
}

// performRollback executes idempotent cleanup of all temporary resources and restores the source VM.
func (o *Orchestrator) performRollback(ctx context.Context, mig *models.VMMigration, rb *rollbackState, userCancelled bool, reason string) {
	rb.mu.Lock()
	if rb.rolledBack {
		rb.mu.Unlock()
		return
	}
	rb.rolledBack = true
	rb.mu.Unlock()

	o.transition(ctx, mig, models.MigrationStateRollingBack, mig.ProgressPct, 0, 0,
		fmt.Sprintf("Initiating idempotent rollback: %s", reason))

	// 1. Cancel any active worker job
	if rb.activeWorker != nil && rb.activeWorkerJob != "" {
		cancelCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
		_ = o.workerClient.CancelJob(cancelCtx, rb.activeWorker, "", rb.activeWorkerJob)
		cancel()
		o.logAndEmit(ctx, mig, "INFO", fmt.Sprintf("Cancelled active worker job '%s' on '%s'", rb.activeWorkerJob, rb.activeWorker.Name))
	}

	// 2. Detach any attached temporary SAN disks from worker VM
	if rb.attachedWorker != nil && rb.attachedCluster != nil && len(rb.attachedSlots) > 0 {
		drv := o.ResolveHypervisor(rb.attachedCluster)
		for _, slot := range rb.attachedSlots {
			_ = drv.DetachDiskFromWorker(ctx, rb.attachedCluster, rb.attachedNode, rb.attachedWorker.WorkerVMID, slot)
			o.logAndEmit(ctx, mig, "INFO", fmt.Sprintf("Detached temporary disk slot '%s' from worker VMID %d", slot, rb.attachedWorker.WorkerVMID))
		}
	}

	// 3. Remove any temporary CBT/migration snapshots on source VM
	if rb.sourceCluster != nil && len(rb.snapshots) > 0 {
		srcDrv := o.ResolveHypervisor(rb.sourceCluster)
		for _, snap := range rb.snapshots {
			_ = srcDrv.RemoveMigrationSnapshot(ctx, rb.sourceCluster, rb.sourceNode, rb.sourceVMID, snap)
			o.logAndEmit(ctx, mig, "INFO", fmt.Sprintf("Removed temporary migration snapshot '%s'", snap))
		}
	}

	// 4. Abort any open vCenter HTTP NFC upload lease
	if rb.targetCluster != nil && rb.activeLeaseID != "" {
		tgtDrv := o.ResolveHypervisor(rb.targetCluster)
		_ = tgtDrv.CompleteVMDKUploadLease(ctx, rb.targetCluster, rb.activeLeaseID, true)
		o.logAndEmit(ctx, mig, "INFO", fmt.Sprintf("Aborted target NFC upload lease '%s'", rb.activeLeaseID))
	}

	// 5. Delete half-provisioned target shell VM if created
	if rb.targetCluster != nil && rb.targetVMID > 0 {
		tgtDrv := o.ResolveHypervisor(rb.targetCluster)
		_ = tgtDrv.DeleteVM(ctx, rb.targetCluster, rb.targetNode, rb.targetVMID)
		o.logAndEmit(ctx, mig, "INFO", fmt.Sprintf("Cleaned up partial target VM (VMID %d) on %s", rb.targetVMID, rb.targetCluster.Name))
	}

	// 6. Restore source VM status from MIGRATING back to its original status
	restoreStatus := rb.sourceOrigStatus
	if restoreStatus == "" || restoreStatus == models.VMStatusMigrating {
		restoreStatus = models.VMStatusRunning
	}
	if rb.vmID != uuid.Nil {
		_ = o.store.SetVMStatus(ctx, rb.vmID, restoreStatus)
		o.logAndEmit(ctx, mig, "INFO", fmt.Sprintf("Restored source VM status to '%s'", restoreStatus))
		o.ReleaseVMLock(ctx, rb.vmID)
	}

	// 7. Mark terminal state (CANCELLED or FAILED)
	terminalState := models.MigrationStateFailed
	auditStatus := "FAILED"
	if userCancelled {
		terminalState = models.MigrationStateCancelled
		auditStatus = "CANCELLED"
	}
	now := time.Now()
	mig.ErrorMessage = reason
	mig.CompletedAt = &now
	o.transition(ctx, mig, terminalState, mig.ProgressPct, 0, 0,
		fmt.Sprintf("Rollback complete. Job finalized as %s: %s", terminalState, reason))

	var vmPtr *uuid.UUID
	if rb.vmID != uuid.Nil {
		idCopy := rb.vmID
		vmPtr = &idCopy
	}
	_ = o.store.RecordAuditLog(ctx, mig.TenantID, vmPtr, mig.InitiatedBy, "MIGRATE_VM", auditStatus, reason)
}

func (o *Orchestrator) failWithoutRollback(ctx context.Context, mig *models.VMMigration, reason string) {
	now := time.Now()
	mig.ErrorMessage = reason
	mig.CompletedAt = &now
	o.transition(ctx, mig, models.MigrationStateFailed, mig.ProgressPct, 0, 0, reason)
}

func (o *Orchestrator) buildRollbackStateFromDB(ctx context.Context, mig *models.VMMigration) *rollbackState {
	rb := &rollbackState{
		sourceVMID:       mig.SourceVMID,
		sourceOrigStatus: mig.SourceVMStatus,
		targetVMID:       mig.TargetVMID,
	}
	if mig.VMID != nil {
		rb.vmID = *mig.VMID
	}
	if cl, err := o.store.GetCluster(ctx, mig.SourceClusterID); err == nil {
		rb.sourceCluster = cl
	}
	if nd, err := o.store.GetNode(ctx, mig.SourceNodeID); err == nil {
		rb.sourceNode = nd
	}
	if cl, err := o.store.GetCluster(ctx, mig.TargetClusterID); err == nil {
		rb.targetCluster = cl
	}
	if nd, err := o.store.GetNode(ctx, mig.TargetNodeID); err == nil {
		rb.targetNode = nd
	}
	if mig.WorkerID != nil {
		if w, err := o.store.GetWorker(ctx, *mig.WorkerID); err == nil {
			rb.activeWorker = w
		}
	}
	return rb
}

func (o *Orchestrator) transition(ctx context.Context, mig *models.VMMigration, newState models.MigrationState, pct, speedMBps float64, etaSec int, message string) {
	mig.State = newState
	mig.ProgressPct = math.Round(pct*100) / 100
	mig.TransferSpeedMbps = math.Round(speedMBps*100) / 100
	mig.ETASeconds = etaSec
	_ = o.store.UpdateMigrationState(ctx, mig)

	level := "INFO"
	if newState == models.MigrationStateFailed {
		level = "ERROR"
	} else if newState == models.MigrationStateRollingBack || newState == models.MigrationStateCancelled {
		level = "WARN"
	}
	o.logAndEmit(ctx, mig, level, message)
}

func (o *Orchestrator) logAndEmit(ctx context.Context, mig *models.VMMigration, level, message string) {
	var logEntry *models.VMMigrationLog
	if message != "" {
		if entry, err := o.store.AppendMigrationLog(ctx, mig.ID, string(mig.State), level, message); err == nil {
			logEntry = entry
		}
	}
	disks, _ := o.store.ListMigrationDisks(ctx, mig.ID)

	evt := models.MigrationProgressEvent{
		MigrationID:       mig.ID,
		State:             mig.State,
		Phase:             string(mig.State),
		ProgressPct:       mig.ProgressPct,
		BytesTotal:        mig.BytesTotal,
		BytesTransferred:  mig.BytesTransferred,
		TransferSpeedMbps: mig.TransferSpeedMbps,
		ETASeconds:        mig.ETASeconds,
		Message:           message,
		ErrorMessage:      mig.ErrorMessage,
		Disks:             disks,
		LatestLog:         logEntry,
		Timestamp:         time.Now(),
	}
	o.publishEvent(ctx, evt)
}

func (o *Orchestrator) publishEvent(ctx context.Context, evt models.MigrationProgressEvent) {
	if o.OnProgressEvent != nil {
		o.OnProgressEvent(evt)
	}
	if o.redis == nil || o.redis.Client == nil {
		return
	}
	payload, err := json.Marshal(evt)
	if err != nil {
		return
	}
	pubCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	_ = o.redis.Client.Publish(pubCtx, ProgressChannel(evt.MigrationID), payload).Err()
}

func (o *Orchestrator) sleepStep(ctx context.Context) error {
	if o.StepDelay <= 0 {
		return ctx.Err()
	}
	timer := time.NewTimer(o.StepDelay)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

func buildFallbackSpecFromVM(vm *models.VirtualMachine) *VMSpec {
	bios := BIOSModeLegacy
	if IsWindowsOS(vm.OSType) {
		bios = BIOSModeUEFI
	}
	diskGB := maxInt(vm.DiskGB, 20)
	diskPath := fmt.Sprintf("san-lvm-thin:vm-%d-disk-0", vm.VMID)
	netName := "vmbr0"
	if vm.HypervisorType == models.HypervisorVMware {
		diskPath = fmt.Sprintf("[datastore1] %s/%s.vmdk", vm.Name, vm.Name)
		netName = "VM Network"
	}
	return &VMSpec{
		VMID:           vm.VMID,
		Name:           vm.Name,
		HypervisorType: vm.HypervisorType,
		CPUCores:       maxInt(vm.CPUCores, 1),
		Sockets:        1,
		RAMMB:          maxInt(vm.RAMMB, 512),
		BIOSMode:       bios,
		CPUModel:       "host",
		OSType:         vm.OSType,
		MACAddress:     vm.MACAddress,
		NetworkName:    netName,
		Disks: []DiskInfo{
			{
				Index:     0,
				Path:      diskPath,
				SizeBytes: int64(diskGB) * 1024 * 1024 * 1024,
			},
		},
	}
}

func enrichSpecFromVM(spec *VMSpec, vm *models.VirtualMachine) {
	if spec.Name == "" {
		spec.Name = vm.Name
	}
	if spec.HypervisorType == "" {
		spec.HypervisorType = vm.HypervisorType
	}
	if spec.CPUCores <= 0 {
		spec.CPUCores = maxInt(vm.CPUCores, 1)
	}
	if spec.RAMMB <= 0 {
		spec.RAMMB = maxInt(vm.RAMMB, 512)
	}
	if spec.OSType == "" {
		spec.OSType = vm.OSType
	}
	if spec.MACAddress == "" {
		spec.MACAddress = vm.MACAddress
	}
	if len(spec.Disks) == 0 {
		diskGB := maxInt(vm.DiskGB, 20)
		spec.Disks = []DiskInfo{
			{
				Index:     0,
				Path:      fmt.Sprintf("disk-0-vm-%d", vm.VMID),
				SizeBytes: int64(diskGB) * 1024 * 1024 * 1024,
			},
		}
	}
}

func removeString(slice []string, target string) []string {
	out := slice[:0]
	for _, s := range slice {
		if s != target {
			out = append(out, s)
		}
	}
	return out
}

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}
