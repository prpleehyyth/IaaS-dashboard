package services

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"math"
	"strings"
	"time"

	"iaas-dashboard/internal/config"
	"iaas-dashboard/internal/database"
	"iaas-dashboard/internal/drivers"
	"iaas-dashboard/internal/migration"
	"iaas-dashboard/internal/models"

	"github.com/google/uuid"
	"github.com/jmoiron/sqlx"
)

type MigrationListFilter struct {
	State     string
	ClusterID string
	TenantID  string
	VMID      string
	Mode      string
	Limit     int
	Offset    int
}

type MigrationService struct {
	db            *sqlx.DB
	redis         *database.RedisClient
	driverFactory *drivers.DriverFactory
	cfg           *config.Config
	orchestrator  *migration.Orchestrator
}

func NewMigrationService(db *sqlx.DB, redis *database.RedisClient, driverFactory *drivers.DriverFactory, cfg *config.Config) *MigrationService {
	orch := migration.NewOrchestrator(db, redis, driverFactory, cfg)
	return &MigrationService{
		db:            db,
		redis:         redis,
		driverFactory: driverFactory,
		cfg:           cfg,
		orchestrator:  orch,
	}
}

func (s *MigrationService) Orchestrator() *migration.Orchestrator {
	return s.orchestrator
}

// Preflight inspects source VM hardware, target SAN storage/networks, registered workers,
// and computes hardware translation recommendations and compatibility checks.
func (s *MigrationService) Preflight(ctx context.Context, req models.MigrationPreflightRequest) (*models.MigrationPreflightResponse, error) {
	mode := req.MigrationMode
	if mode == "" {
		mode = models.MigrationModeCold
	}
	if mode != models.MigrationModeCold && mode != models.MigrationModeWarm {
		return nil, fmt.Errorf("invalid migration_mode '%s' (must be COLD or WARM)", mode)
	}

	vm, err := s.getVMWithNames(ctx, req.VMID)
	if err != nil {
		return nil, fmt.Errorf("source virtual machine not found: %w", err)
	}
	sourceCluster, err := s.getClusterByID(ctx, vm.ClusterID)
	if err != nil {
		return nil, fmt.Errorf("source cluster not found: %w", err)
	}
	sourceNode, err := s.getNodeByID(ctx, vm.NodeID)
	if err != nil {
		return nil, fmt.Errorf("source node not found: %w", err)
	}
	targetCluster, err := s.getClusterByID(ctx, req.TargetClusterID)
	if err != nil {
		return nil, fmt.Errorf("target cluster not found: %w", err)
	}
	targetNode, err := s.getNodeByID(ctx, req.TargetNodeID)
	if err != nil {
		return nil, fmt.Errorf("target node not found: %w", err)
	}

	warnings := []string{}
	errs := []string{}

	if targetNode.ClusterID != targetCluster.ID {
		errs = append(errs, fmt.Sprintf("Target node '%s' does not belong to target cluster '%s'.", targetNode.Name, targetCluster.Name))
	}
	if vm.ClusterID == targetCluster.ID && vm.NodeID == targetNode.ID {
		errs = append(errs, "Target cluster and node must differ from the source VM's current node.")
	}
	if vm.Status == models.VMStatusMigrating {
		errs = append(errs, "Virtual machine is currently locked in MIGRATING status.")
	}

	// Check for any already-active migration job on this VM
	var activeCount int
	_ = s.db.GetContext(ctx, &activeCount, `
		SELECT COUNT(*) FROM vm_migrations
		WHERE vm_id = $1 AND state NOT IN ('COMPLETED', 'FAILED', 'CANCELLED')
	`, vm.ID)
	if activeCount > 0 {
		errs = append(errs, "An active migration job is already running for this virtual machine.")
	}

	srcDriver := s.orchestrator.ResolveHypervisor(sourceCluster)
	tgtDriver := s.orchestrator.ResolveHypervisor(targetCluster)

	// Inspect source VM hardware specs
	spec, inspectErr := srcDriver.InspectVMForMigration(ctx, sourceCluster, sourceNode, vm.VMID)
	if inspectErr != nil || spec == nil {
		bios := migration.BIOSModeLegacy
		if migration.IsWindowsOS(vm.OSType) {
			bios = migration.BIOSModeUEFI
		}
		spec = &migration.VMSpec{
			VMID:           vm.VMID,
			Name:           vm.Name,
			HypervisorType: vm.HypervisorType,
			CPUCores:       vm.CPUCores,
			Sockets:        1,
			RAMMB:          vm.RAMMB,
			BIOSMode:       bios,
			CPUModel:       "host",
			OSType:         vm.OSType,
			MACAddress:     vm.MACAddress,
			Disks: []migration.DiskInfo{
				{
					Index:     0,
					Path:      fmt.Sprintf("disk-0-vm-%d", vm.VMID),
					SizeBytes: int64(vm.DiskGB) * 1024 * 1024 * 1024,
				},
			},
		}
	}

	translated := migration.TranslateSpec(spec, targetCluster.Type, nil, "")
	warnings = append(warnings, translated.Warnings...)

	// Compute total estimated disk size in GB
	var totalBytes int64
	preflightDisks := make([]models.MigrationPreflightDisk, 0, len(spec.Disks))
	for _, d := range spec.Disks {
		sz := d.SizeBytes
		if sz <= 0 {
			sz = int64(vm.DiskGB) * 1024 * 1024 * 1024
		}
		totalBytes += sz
		preflightDisks = append(preflightDisks, models.MigrationPreflightDisk{
			Index:     d.Index,
			Path:      d.Path,
			Storage:   d.Storage,
			Format:    d.Format,
			SizeBytes: sz,
			SizeGB:    math.Round((float64(sz)/(1024*1024*1024))*100) / 100,
			BusType:   d.BusType,
		})
	}
	estimatedSizeGB := math.Round((float64(totalBytes)/(1024*1024*1024))*100) / 100
	if estimatedSizeGB <= 0 {
		estimatedSizeGB = float64(vm.DiskGB)
	}

	// List eligible target SAN storages
	rawStorages, storageErr := tgtDriver.ListMigrationStorages(ctx, targetCluster, targetNode)
	targetStorages := make([]models.MigrationStorageOption, 0, len(rawStorages))
	hasSufficientStorage := false
	if storageErr != nil {
		warnings = append(warnings, fmt.Sprintf("Unable to query target storages dynamically: %v", storageErr))
	} else {
		for _, st := range rawStorages {
			targetStorages = append(targetStorages, models.MigrationStorageOption{
				ID:      st.ID,
				Name:    st.Name,
				Type:    st.Type,
				TotalGB: math.Round(st.TotalGB*100) / 100,
				FreeGB:  math.Round(st.FreeGB*100) / 100,
				Active:  st.Active,
			})
			if st.Active && (st.FreeGB == 0 || st.FreeGB >= estimatedSizeGB) {
				hasSufficientStorage = true
			}
		}
		if len(targetStorages) > 0 && !hasSufficientStorage {
			errs = append(errs, fmt.Sprintf("No active target storage on '%s' has sufficient free space for %.1f GB.", targetNode.Name, estimatedSizeGB))
		}
	}

	// List eligible target networks (Bridges / PortGroups)
	rawNetworks, netErr := tgtDriver.ListMigrationNetworks(ctx, targetCluster, targetNode)
	targetNetworks := make([]models.MigrationNetworkOption, 0, len(rawNetworks))
	if netErr != nil {
		warnings = append(warnings, fmt.Sprintf("Unable to query target networks dynamically: %v", netErr))
	} else {
		for _, nw := range rawNetworks {
			targetNetworks = append(targetNetworks, models.MigrationNetworkOption{
				ID:   nw.ID,
				Name: nw.Name,
				Type: nw.Type,
			})
		}
	}

	// List available Migration Workers across source and target clusters
	workers, _ := s.listAvailableWorkersForClusters(ctx, sourceCluster.ID, targetCluster.ID)
	if len(workers) == 0 && s.cfg != nil && !strings.EqualFold(s.cfg.HypervisorMode, "SIMULATOR") {
		if sourceCluster.Type == models.HypervisorVMware && targetCluster.Type == models.HypervisorProxmox && mode == models.MigrationModeCold {
			warnings = append(warnings, "No Migration Worker registered; Cold VMware -> Proxmox migration will use Proxmox VE 8.2+ Native ESXi Storage Import API.")
		} else {
			warnings = append(warnings, "No online Migration Worker registered for source/target cluster. Register a Proxmox Worker VM or VMware Proxy for high-speed SAN streaming.")
		}
	}

	// Node resource headroom advisory
	targetFreeRAMGB := float64(targetNode.RAMTotalGB) - targetNode.RAMUsageGB
	neededRAMGB := float64(vm.RAMMB) / 1024.0
	if targetNode.RAMTotalGB > 0 && targetFreeRAMGB < neededRAMGB {
		warnings = append(warnings, fmt.Sprintf("Target node '%s' has %.1f GB free RAM (VM requires %.1f GB).", targetNode.Name, targetFreeRAMGB, neededRAMGB))
	}

	// Compute downtime note
	var downtimeNote string
	if mode == models.MigrationModeWarm {
		if vm.Status != models.VMStatusRunning {
			warnings = append(warnings, "Source VM is currently STOPPED; Warm mode will still complete cleanly, though Cold mode is simpler for powered-off VMs.")
		}
		downtimeNote = fmt.Sprintf("Near-zero downtime (~1-3 min cutover): %.1f GB pre-seeded while VM remains ONLINE; source VM stops only for final 4MB block-hash/CBT delta sync.", estimatedSizeGB)
	} else {
		estMinutes := int(math.Ceil((estimatedSizeGB * 1024) / (250.0 * 60.0)))
		if estMinutes < 1 {
			estMinutes = 1
		}
		downtimeNote = fmt.Sprintf("Full offline transfer (~%d min estimated at ~250 MB/s): source VM will be gracefully shut down before streaming %.1f GB to target.", estMinutes, estimatedSizeGB)
	}

	sourceVMInfo := &models.MigrationPreflightSourceVM{
		ID:             vm.ID,
		Name:           vm.Name,
		ClusterID:      vm.ClusterID,
		ClusterName:    vm.ClusterName,
		NodeID:         vm.NodeID,
		NodeName:       vm.NodeName,
		HypervisorType: vm.HypervisorType,
		Status:         vm.Status,
		VMID:           vm.VMID,
		CPUCores:       vm.CPUCores,
		RAMMB:          vm.RAMMB,
		DiskGB:         vm.DiskGB,
		OSType:         vm.OSType,
		IsWindows:      translated.IsWindows,
		BIOSMode:       translated.Firmware,
		Firmware:       translated.Firmware,
		MACAddress:     vm.MACAddress,
		IPAddress:      vm.IPAddress,
		NetworkName:    spec.NetworkName,
		VLANTag:        spec.VLANTag,
		Disks:          preflightDisks,
	}

	return &models.MigrationPreflightResponse{
		Compatible:            len(errs) == 0,
		Warnings:              warnings,
		Errors:                errs,
		SourceVM:              sourceVMInfo,
		TargetStorages:        targetStorages,
		TargetNetworks:        targetNetworks,
		AvailableWorkers:      workers,
		RecommendedDiskBus:    translated.DiskBus,
		EstimatedSizeGB:       estimatedSizeGB,
		EstimatedDowntimeNote: downtimeNote,
	}, nil
}

// CreateMigration creates a durable vm_migrations job and starts the Orchestrator asynchronously.
func (s *MigrationService) CreateMigration(ctx context.Context, userID uuid.UUID, req models.CreateMigrationRequest) (*models.VMMigration, error) {
	mode := req.MigrationMode
	if mode == "" {
		mode = models.MigrationModeCold
	}
	if mode != models.MigrationModeCold && mode != models.MigrationModeWarm {
		return nil, fmt.Errorf("invalid migration_mode '%s' (must be COLD or WARM)", mode)
	}

	vm, err := s.getVMWithNames(ctx, req.VMID)
	if err != nil {
		return nil, fmt.Errorf("source virtual machine not found: %w", err)
	}
	if vm.Status == models.VMStatusMigrating {
		return nil, fmt.Errorf("virtual machine '%s' is already being migrated", vm.Name)
	}

	var activeCount int
	_ = s.db.GetContext(ctx, &activeCount, `
		SELECT COUNT(*) FROM vm_migrations
		WHERE vm_id = $1 AND state NOT IN ('COMPLETED', 'FAILED', 'CANCELLED')
	`, vm.ID)
	if activeCount > 0 {
		return nil, fmt.Errorf("virtual machine '%s' already has an active migration job", vm.Name)
	}

	targetCluster, err := s.getClusterByID(ctx, req.TargetClusterID)
	if err != nil {
		return nil, fmt.Errorf("target cluster not found: %w", err)
	}
	targetNode, err := s.getNodeByID(ctx, req.TargetNodeID)
	if err != nil {
		return nil, fmt.Errorf("target node not found: %w", err)
	}
	if targetNode.ClusterID != targetCluster.ID {
		return nil, fmt.Errorf("target node '%s' does not belong to target cluster '%s'", targetNode.Name, targetCluster.Name)
	}
	if vm.ClusterID == targetCluster.ID && vm.NodeID == targetNode.ID {
		return nil, errors.New("target node must differ from source VM's current node")
	}

	autoCutover := true
	if req.AutoCutover != nil {
		autoCutover = *req.AutoCutover
	}
	keepSourceVM := true
	if req.KeepSourceVM != nil {
		keepSourceVM = *req.KeepSourceVM
	}
	netMap := req.TargetNetworkMapping
	if netMap == nil {
		netMap = models.JSONBMap{}
	}
	bwLimit := req.BandwidthLimitMbps
	if bwLimit < 0 {
		bwLimit = 0
	}

	now := time.Now()
	migID := uuid.New()
	var initiatorPtr *uuid.UUID
	if userID != uuid.Nil {
		u := userID
		initiatorPtr = &u
	}

	_, err = s.db.ExecContext(ctx, `
		INSERT INTO vm_migrations (
			id, vm_id, tenant_id, initiated_by,
			source_cluster_id, source_node_id, source_hypervisor, source_vmid, source_vm_status,
			target_cluster_id, target_node_id, target_hypervisor, target_storage, target_network_mapping, disk_bus_override,
			migration_mode, auto_cutover, keep_source_vm, bandwidth_limit_mbps,
			state, progress_pct, bytes_total, created_at, updated_at
		) VALUES (
			$1, $2, $3, $4,
			$5, $6, $7, $8, $9,
			$10, $11, $12, $13, $14, $15,
			$16, $17, $18, $19,
			$20, 0, $21, $22, $22
		)
	`,
		migID, vm.ID, vm.TenantID, initiatorPtr,
		vm.ClusterID, vm.NodeID, vm.HypervisorType, vm.VMID, vm.Status,
		targetCluster.ID, targetNode.ID, targetCluster.Type, strings.TrimSpace(req.TargetStorage), netMap, strings.TrimSpace(req.DiskBusOverride),
		mode, autoCutover, keepSourceVM, bwLimit,
		models.MigrationStatePending, int64(vm.DiskGB)*1024*1024*1024, now,
	)
	if err != nil {
		return nil, fmt.Errorf("create migration job: %w", err)
	}

	_, _ = s.db.ExecContext(ctx, `
		INSERT INTO vm_migration_logs (migration_id, phase, level, message)
		VALUES ($1, 'PENDING', 'INFO', $2)
	`, migID, fmt.Sprintf("Migration job queued (%s mode): %s (%s/%s) -> %s/%s (%s, storage=%s)",
		mode, vm.Name, vm.HypervisorType, vm.NodeName, targetCluster.Name, targetNode.Name, targetCluster.Type, req.TargetStorage))

	// Audit log entry
	s.recordActivity(ctx, vm.TenantID, &vm.ID, initiatorPtr, "MIGRATE_VM_START", "PENDING",
		fmt.Sprintf("Started %s migration for VM '%s' (%s -> %s, target storage: %s)", mode, vm.Name, vm.HypervisorType, targetCluster.Type, req.TargetStorage))

	// Kick off durable state machine asynchronously
	s.orchestrator.StartMigration(migID)

	mig, _, _, err := s.GetMigrationDetail(ctx, migID)
	if err != nil {
		return nil, err
	}
	return mig, nil
}

// ListMigrations returns migrations matching optional filters alongside total count.
func (s *MigrationService) ListMigrations(ctx context.Context, filter MigrationListFilter) ([]models.VMMigration, int, error) {
	where := []string{"1=1"}
	args := []any{}
	idx := 1

	if v := strings.TrimSpace(filter.State); v != "" && !strings.EqualFold(v, "ALL") {
		where = append(where, fmt.Sprintf("m.state = $%d", idx))
		args = append(args, strings.ToUpper(v))
		idx++
	}
	if v := strings.TrimSpace(filter.ClusterID); v != "" {
		where = append(where, fmt.Sprintf("(m.source_cluster_id = $%d OR m.target_cluster_id = $%d)", idx, idx))
		args = append(args, v)
		idx++
	}
	if v := strings.TrimSpace(filter.TenantID); v != "" {
		if parsed, err := uuid.Parse(v); err == nil {
			where = append(where, fmt.Sprintf("m.tenant_id = $%d", idx))
			args = append(args, parsed)
			idx++
		}
	}
	if v := strings.TrimSpace(filter.VMID); v != "" {
		if parsed, err := uuid.Parse(v); err == nil {
			where = append(where, fmt.Sprintf("m.vm_id = $%d", idx))
			args = append(args, parsed)
			idx++
		}
	}
	if v := strings.TrimSpace(filter.Mode); v != "" && !strings.EqualFold(v, "ALL") {
		where = append(where, fmt.Sprintf("m.migration_mode = $%d", idx))
		args = append(args, strings.ToUpper(v))
		idx++
	}

	whereSQL := strings.Join(where, " AND ")

	var total int
	if err := s.db.GetContext(ctx, &total, fmt.Sprintf("SELECT COUNT(*) FROM vm_migrations m WHERE %s", whereSQL), args...); err != nil {
		return nil, 0, err
	}

	limit := filter.Limit
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	offset := filter.Offset
	if offset < 0 {
		offset = 0
	}

	query := fmt.Sprintf(`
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
		WHERE %s
		ORDER BY m.created_at DESC
		LIMIT $%d OFFSET $%d
	`, whereSQL, idx, idx+1)

	args = append(args, limit, offset)
	rows := []models.VMMigration{}
	if err := s.db.SelectContext(ctx, &rows, query, args...); err != nil {
		return nil, 0, err
	}
	return rows, total, nil
}

// GetMigrationDetail returns the migration record, per-disk progress entries, and execution logs.
func (s *MigrationService) GetMigrationDetail(ctx context.Context, id uuid.UUID) (*models.VMMigration, []models.VMMigrationDisk, []models.VMMigrationLog, error) {
	store := migration.NewPostgresStore(s.db)
	mig, err := store.GetMigration(ctx, id)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, nil, nil, fmt.Errorf("migration job %s not found", id)
		}
		return nil, nil, nil, err
	}

	disks, err := store.ListMigrationDisks(ctx, id)
	if err != nil {
		return nil, nil, nil, err
	}

	logs := []models.VMMigrationLog{}
	if err := s.db.SelectContext(ctx, &logs, `
		SELECT id, migration_id, phase, level, message, created_at
		FROM vm_migration_logs
		WHERE migration_id = $1
		ORDER BY created_at ASC, id ASC
	`, id); err != nil {
		return nil, nil, nil, err
	}

	return mig, disks, logs, nil
}

// TriggerCutover manually advances a WARM migration in READY_FOR_CUTOVER to Final Delta Sync & Cutover.
func (s *MigrationService) TriggerCutover(ctx context.Context, migrationID, userID uuid.UUID) (*models.VMMigration, error) {
	mig, _, _, err := s.GetMigrationDetail(ctx, migrationID)
	if err != nil {
		return nil, err
	}
	if err := s.orchestrator.TriggerCutover(ctx, migrationID); err != nil {
		return nil, err
	}

	var uPtr *uuid.UUID
	if userID != uuid.Nil {
		u := userID
		uPtr = &u
	}
	s.recordActivity(ctx, mig.TenantID, mig.VMID, uPtr, "MIGRATE_VM_CUTOVER", "SUCCESS",
		fmt.Sprintf("Administrator triggered manual cutover for migration %s (VM '%s')", migrationID, mig.VMName))

	updated, _, _, err := s.GetMigrationDetail(ctx, migrationID)
	if err != nil {
		return mig, nil
	}
	return updated, nil
}

// CancelMigration cancels an active migration and triggers idempotent ROLLING_BACK cleanup.
func (s *MigrationService) CancelMigration(ctx context.Context, migrationID, userID uuid.UUID) (*models.VMMigration, error) {
	mig, _, _, err := s.GetMigrationDetail(ctx, migrationID)
	if err != nil {
		return nil, err
	}
	if err := s.orchestrator.CancelMigration(ctx, migrationID); err != nil {
		return nil, err
	}

	var uPtr *uuid.UUID
	if userID != uuid.Nil {
		u := userID
		uPtr = &u
	}
	s.recordActivity(ctx, mig.TenantID, mig.VMID, uPtr, "MIGRATE_VM_CANCEL", "SUCCESS",
		fmt.Sprintf("Administrator requested cancellation & rollback for migration %s (VM '%s')", migrationID, mig.VMName))

	updated, _, _, err := s.GetMigrationDetail(ctx, migrationID)
	if err != nil {
		return mig, nil
	}
	return updated, nil
}

// CleanupSourceVM permanently deletes the archived STOPPED source VM after a COMPLETED migration.
func (s *MigrationService) CleanupSourceVM(ctx context.Context, migrationID, userID uuid.UUID) (*models.VMMigration, error) {
	mig, _, _, err := s.GetMigrationDetail(ctx, migrationID)
	if err != nil {
		return nil, err
	}
	if mig.State != models.MigrationStateCompleted {
		return nil, fmt.Errorf("source VM cleanup is only allowed after migration reaches COMPLETED (current state: %s)", mig.State)
	}
	if mig.SourceCleanedUp || !mig.KeepSourceVM {
		return nil, errors.New("source VM has already been cleaned up")
	}

	sourceCluster, err := s.getClusterByID(ctx, mig.SourceClusterID)
	if err != nil {
		return nil, fmt.Errorf("source cluster not found: %w", err)
	}
	sourceNode, err := s.getNodeByID(ctx, mig.SourceNodeID)
	if err != nil {
		return nil, fmt.Errorf("source node not found: %w", err)
	}

	srcDriver := s.orchestrator.ResolveHypervisor(sourceCluster)
	if err := srcDriver.DeleteVM(ctx, sourceCluster, sourceNode, mig.SourceVMID); err != nil {
		return nil, fmt.Errorf("failed to delete archived source VM (VMID %d) on %s: %w", mig.SourceVMID, sourceCluster.Name, err)
	}

	_, err = s.db.ExecContext(ctx, `
		UPDATE vm_migrations
		SET source_cleaned_up = true,
		    keep_source_vm = false,
		    updated_at = NOW()
		WHERE id = $1
	`, migrationID)
	if err != nil {
		return nil, err
	}

	_, _ = s.db.ExecContext(ctx, `
		INSERT INTO vm_migration_logs (migration_id, phase, level, message)
		VALUES ($1, 'COMPLETED', 'INFO', $2)
	`, migrationID, fmt.Sprintf("Archived source VM (VMID %d on %s/%s) permanently removed by administrator.", mig.SourceVMID, sourceCluster.Name, sourceNode.Name))

	var uPtr *uuid.UUID
	if userID != uuid.Nil {
		u := userID
		uPtr = &u
	}
	s.recordActivity(ctx, mig.TenantID, mig.VMID, uPtr, "MIGRATE_VM_CLEANUP_SOURCE", "SUCCESS",
		fmt.Sprintf("Cleaned up rollback standby source VM (VMID %d on %s/%s) for migration %s", mig.SourceVMID, sourceCluster.Name, sourceNode.Name, migrationID))

	updated, _, _, err := s.GetMigrationDetail(ctx, migrationID)
	if err != nil {
		return mig, nil
	}
	return updated, nil
}

// =========================================================================
// Migration Worker Registry & Heartbeat
// =========================================================================

// RegisterWorker registers a Proxmox Worker VM, VMware Proxy, or Container Data Mover
// and returns the newly created record alongside the one-time raw auth_token.
func (s *MigrationService) RegisterWorker(ctx context.Context, tenantID, userID uuid.UUID, req models.RegisterWorkerRequest) (*models.MigrationWorker, string, error) {
	if _, err := s.getClusterByID(ctx, req.ClusterID); err != nil {
		return nil, "", fmt.Errorf("cluster '%s' not found", req.ClusterID)
	}
	switch req.WorkerType {
	case models.WorkerTypeProxmoxVM, models.WorkerTypeVMwareProxy, models.WorkerTypeContainer:
	default:
		return nil, "", fmt.Errorf("invalid worker_type '%s' (must be PROXMOX_VM, VMWARE_PROXY, or CONTAINER)", req.WorkerType)
	}

	if req.NodeID != nil && strings.TrimSpace(*req.NodeID) != "" {
		if _, err := s.getNodeByID(ctx, strings.TrimSpace(*req.NodeID)); err != nil {
			return nil, "", fmt.Errorf("node '%s' not found", *req.NodeID)
		}
	} else {
		req.NodeID = nil
	}

	maxJobs := req.MaxConcurrentJobs
	if maxJobs <= 0 {
		maxJobs = 2
	}

	rawToken, tokenHash, err := migration.GenerateWorkerToken()
	if err != nil {
		return nil, "", err
	}

	workerID := uuid.New()
	now := time.Now()
	_, err = s.db.ExecContext(ctx, `
		INSERT INTO migration_workers (
			id, cluster_id, node_id, name, worker_type, endpoint_url, worker_vmid,
			auth_token_hash, status, max_concurrent_jobs, active_jobs, last_heartbeat_at, created_at
		) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'ONLINE', $9, 0, $10, $10)
	`,
		workerID, req.ClusterID, req.NodeID, strings.TrimSpace(req.Name), req.WorkerType,
		strings.TrimSpace(req.EndpointURL), req.WorkerVMID, tokenHash, maxJobs, now,
	)
	if err != nil {
		return nil, "", fmt.Errorf("register migration worker: %w", err)
	}

	var uPtr *uuid.UUID
	if userID != uuid.Nil {
		u := userID
		uPtr = &u
	}
	if tenantID != uuid.Nil {
		s.recordActivity(ctx, tenantID, nil, uPtr, "REGISTER_MIGRATION_WORKER", "SUCCESS",
			fmt.Sprintf("Registered migration worker '%s' (%s) for cluster %s at %s", req.Name, req.WorkerType, req.ClusterID, req.EndpointURL))
	}

	worker, err := s.getWorkerByID(ctx, workerID)
	if err != nil {
		return nil, "", err
	}
	return worker, rawToken, nil
}

func (s *MigrationService) ListWorkers(ctx context.Context, clusterID string) ([]models.MigrationWorker, error) {
	query := `
		SELECT w.id, w.cluster_id, w.node_id, w.name, w.worker_type, w.endpoint_url, w.worker_vmid,
		       w.auth_token_hash, w.status, w.max_concurrent_jobs, w.active_jobs, w.last_heartbeat_at, w.created_at,
		       COALESCE(c.name, w.cluster_id) as cluster_name,
		       COALESCE(n.name, '') as node_name
		FROM migration_workers w
		LEFT JOIN clusters c ON w.cluster_id = c.id
		LEFT JOIN nodes n ON w.node_id = n.id
	`
	args := []any{}
	if strings.TrimSpace(clusterID) != "" {
		query += ` WHERE w.cluster_id = $1`
		args = append(args, strings.TrimSpace(clusterID))
	}
	query += ` ORDER BY w.created_at DESC`

	workers := []models.MigrationWorker{}
	if err := s.db.SelectContext(ctx, &workers, query, args...); err != nil {
		return nil, err
	}
	return workers, nil
}

func (s *MigrationService) DeleteWorker(ctx context.Context, workerID, tenantID, userID uuid.UUID) error {
	worker, err := s.getWorkerByID(ctx, workerID)
	if err != nil {
		return fmt.Errorf("migration worker not found")
	}

	res, err := s.db.ExecContext(ctx, `DELETE FROM migration_workers WHERE id = $1`, workerID)
	if err != nil {
		return err
	}
	if affected, _ := res.RowsAffected(); affected == 0 {
		return fmt.Errorf("migration worker not found")
	}

	var uPtr *uuid.UUID
	if userID != uuid.Nil {
		u := userID
		uPtr = &u
	}
	if tenantID != uuid.Nil {
		s.recordActivity(ctx, tenantID, nil, uPtr, "DELETE_MIGRATION_WORKER", "SUCCESS",
			fmt.Sprintf("Removed migration worker '%s' (%s)", worker.Name, worker.EndpointURL))
	}
	return nil
}

// RecordWorkerHeartbeat verifies the worker's HMAC/token header and updates health telemetry.
func (s *MigrationService) RecordWorkerHeartbeat(ctx context.Context, workerID uuid.UUID, presentedToken, timestamp, method, path string, rawBody []byte, req models.WorkerHeartbeatRequest) (*models.MigrationWorker, error) {
	worker, err := s.getWorkerByID(ctx, workerID)
	if err != nil {
		return nil, fmt.Errorf("worker not found")
	}

	authorized := migration.VerifyWorkerToken(presentedToken, worker.AuthTokenHash)
	if !authorized && timestamp != "" && presentedToken != "" {
		expectedSig := migration.ComputeWorkerHMAC(worker.AuthTokenHash, method, path, timestamp, rawBody)
		authorized = strings.EqualFold(strings.TrimSpace(presentedToken), expectedSig)
	}
	if !authorized {
		return nil, ErrUnauthorizedWorker
	}

	status := req.Status
	if status == "" {
		if req.ActiveJobs > 0 && req.ActiveJobs >= worker.MaxConcurrentJobs {
			status = models.WorkerStatusBusy
		} else {
			status = models.WorkerStatusOnline
		}
	}
	if status != models.WorkerStatusOnline && status != models.WorkerStatusBusy && status != models.WorkerStatusOffline {
		status = models.WorkerStatusOnline
	}

	maxJobs := worker.MaxConcurrentJobs
	if req.MaxConcurrentJobs > 0 {
		maxJobs = req.MaxConcurrentJobs
	}
	activeJobs := req.ActiveJobs
	if activeJobs < 0 {
		activeJobs = 0
	}

	_, err = s.db.ExecContext(ctx, `
		UPDATE migration_workers
		SET status = $1,
		    active_jobs = $2,
		    max_concurrent_jobs = $3,
		    last_heartbeat_at = NOW()
		WHERE id = $4
	`, status, activeJobs, maxJobs, workerID)
	if err != nil {
		return nil, err
	}

	return s.getWorkerByID(ctx, workerID)
}

var ErrUnauthorizedWorker = errors.New("unauthorized migration worker token or HMAC signature")

// =========================================================================
// Internal DB Helpers
// =========================================================================

func (s *MigrationService) getVMWithNames(ctx context.Context, vmID uuid.UUID) (*models.VirtualMachine, error) {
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
		       v.last_backup_at, v.created_by, v.created_at, v.updated_at,
		       COALESCE(c.name, v.cluster_id) as cluster_name,
		       COALESCE(n.name, v.node_id) as node_name,
		       COALESCE(t.name, '') as tenant_name
		FROM virtual_machines v
		LEFT JOIN clusters c ON v.cluster_id = c.id
		LEFT JOIN nodes n ON v.node_id = n.id
		LEFT JOIN tenants t ON v.tenant_id = t.id
		WHERE v.id = $1
	`, vmID)
	if err != nil {
		return nil, err
	}
	return &vm, nil
}

func (s *MigrationService) getClusterByID(ctx context.Context, id string) (*models.Cluster, error) {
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

func (s *MigrationService) getNodeByID(ctx context.Context, id string) (*models.Node, error) {
	var node models.Node
	err := s.db.GetContext(ctx, &node, `SELECT * FROM nodes WHERE id = $1`, id)
	if err != nil {
		return nil, err
	}
	return &node, nil
}

func (s *MigrationService) getWorkerByID(ctx context.Context, id uuid.UUID) (*models.MigrationWorker, error) {
	var w models.MigrationWorker
	err := s.db.GetContext(ctx, &w, `
		SELECT w.id, w.cluster_id, w.node_id, w.name, w.worker_type, w.endpoint_url, w.worker_vmid,
		       w.auth_token_hash, w.status, w.max_concurrent_jobs, w.active_jobs, w.last_heartbeat_at, w.created_at,
		       COALESCE(c.name, w.cluster_id) as cluster_name,
		       COALESCE(n.name, '') as node_name
		FROM migration_workers w
		LEFT JOIN clusters c ON w.cluster_id = c.id
		LEFT JOIN nodes n ON w.node_id = n.id
		WHERE w.id = $1
	`, id)
	if err != nil {
		return nil, err
	}
	return &w, nil
}

func (s *MigrationService) listAvailableWorkersForClusters(ctx context.Context, sourceClusterID, targetClusterID string) ([]models.MigrationWorker, error) {
	workers := []models.MigrationWorker{}
	err := s.db.SelectContext(ctx, &workers, `
		SELECT w.id, w.cluster_id, w.node_id, w.name, w.worker_type, w.endpoint_url, w.worker_vmid,
		       w.auth_token_hash, w.status, w.max_concurrent_jobs, w.active_jobs, w.last_heartbeat_at, w.created_at,
		       COALESCE(c.name, w.cluster_id) as cluster_name,
		       COALESCE(n.name, '') as node_name
		FROM migration_workers w
		LEFT JOIN clusters c ON w.cluster_id = c.id
		LEFT JOIN nodes n ON w.node_id = n.id
		WHERE w.cluster_id IN ($1, $2)
		  AND w.status != 'OFFLINE'
		ORDER BY w.active_jobs ASC, w.created_at DESC
	`, sourceClusterID, targetClusterID)
	return workers, err
}

func (s *MigrationService) recordActivity(ctx context.Context, tenantID uuid.UUID, vmID *uuid.UUID, userID *uuid.UUID, action, status, details string) {
	_, _ = s.db.ExecContext(ctx, `
		INSERT INTO vm_activity_logs (id, tenant_id, vm_id, user_id, action, status, details)
		VALUES ($1, $2, $3, $4, $5, $6, $7)
	`, uuid.New(), tenantID, vmID, userID, action, status, details)
}
