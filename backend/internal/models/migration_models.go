package models

import (
	"database/sql/driver"
	"encoding/json"
	"fmt"
	"time"

	"github.com/google/uuid"
)

// VMStatusMigrating indicates a VM is actively being migrated across clusters/hypervisors.
const VMStatusMigrating VMStatus = "MIGRATING"

type MigrationMode string

const (
	MigrationModeCold MigrationMode = "COLD"
	MigrationModeWarm MigrationMode = "WARM"
)

type MigrationState string

const (
	MigrationStatePending            MigrationState = "PENDING"
	MigrationStateValidating         MigrationState = "VALIDATING"
	MigrationStatePreSeeding         MigrationState = "PRE_SEEDING"
	MigrationStateReadyForCutover    MigrationState = "READY_FOR_CUTOVER"
	MigrationStateQuiescingSource    MigrationState = "QUIESCING_SOURCE"
	MigrationStateTransferring       MigrationState = "TRANSFERRING"
	MigrationStateFinalDeltaSync     MigrationState = "FINAL_DELTA_SYNC"
	MigrationStateProvisioningTarget MigrationState = "PROVISIONING_TARGET"
	MigrationStateVerifying          MigrationState = "VERIFYING"
	MigrationStateCompleted          MigrationState = "COMPLETED"
	MigrationStateRollingBack        MigrationState = "ROLLING_BACK"
	MigrationStateFailed             MigrationState = "FAILED"
	MigrationStateCancelled          MigrationState = "CANCELLED"
)

func (s MigrationState) IsTerminal() bool {
	return s == MigrationStateCompleted || s == MigrationStateFailed || s == MigrationStateCancelled
}

func (s MigrationState) IsActive() bool {
	return !s.IsTerminal()
}

type MigrationWorkerType string

const (
	WorkerTypeProxmoxVM   MigrationWorkerType = "PROXMOX_VM"
	WorkerTypeVMwareProxy MigrationWorkerType = "VMWARE_PROXY"
	WorkerTypeContainer   MigrationWorkerType = "CONTAINER"
)

type MigrationWorkerStatus string

const (
	WorkerStatusOnline  MigrationWorkerStatus = "ONLINE"
	WorkerStatusBusy    MigrationWorkerStatus = "BUSY"
	WorkerStatusOffline MigrationWorkerStatus = "OFFLINE"
)

// JSONBMap represents a PostgreSQL JSONB object cleanly scanned by sqlx and serialized as JSON.
type JSONBMap map[string]any

func (j JSONBMap) Value() (driver.Value, error) {
	if j == nil {
		return "{}", nil
	}
	b, err := json.Marshal(j)
	if err != nil {
		return nil, err
	}
	return string(b), nil
}

func (j *JSONBMap) Scan(src any) error {
	if src == nil {
		*j = JSONBMap{}
		return nil
	}
	var raw []byte
	switch v := src.(type) {
	case []byte:
		raw = v
	case string:
		raw = []byte(v)
	default:
		return fmt.Errorf("unsupported JSONBMap scan type %T", src)
	}
	if len(raw) == 0 {
		*j = JSONBMap{}
		return nil
	}
	m := make(map[string]any)
	if err := json.Unmarshal(raw, &m); err != nil {
		return err
	}
	*j = JSONBMap(m)
	return nil
}

// MigrationWorker represents a registered Proxmox Worker VM, VMware Proxy, or Container Data Mover.
type MigrationWorker struct {
	ID                uuid.UUID             `json:"id" db:"id"`
	ClusterID         string                `json:"cluster_id" db:"cluster_id"`
	NodeID            *string               `json:"node_id,omitempty" db:"node_id"`
	Name              string                `json:"name" db:"name"`
	WorkerType        MigrationWorkerType   `json:"worker_type" db:"worker_type"`
	EndpointURL       string                `json:"endpoint_url" db:"endpoint_url"`
	WorkerVMID        int                   `json:"worker_vmid" db:"worker_vmid"`
	AuthTokenHash     string                `json:"-" db:"auth_token_hash"`
	Status            MigrationWorkerStatus `json:"status" db:"status"`
	MaxConcurrentJobs int                   `json:"max_concurrent_jobs" db:"max_concurrent_jobs"`
	ActiveJobs        int                   `json:"active_jobs" db:"active_jobs"`
	LastHeartbeatAt   *time.Time            `json:"last_heartbeat_at,omitempty" db:"last_heartbeat_at"`
	CreatedAt         time.Time             `json:"created_at" db:"created_at"`

	// Optional joined display fields
	ClusterName string `json:"cluster_name,omitempty" db:"cluster_name"`
	NodeName    string `json:"node_name,omitempty" db:"node_name"`
}

// VMMigration represents a durable cross-hypervisor migration job.
type VMMigration struct {
	ID          uuid.UUID  `json:"id" db:"id"`
	VMID        *uuid.UUID `json:"vm_id" db:"vm_id"`
	TenantID    uuid.UUID  `json:"tenant_id" db:"tenant_id"`
	InitiatedBy *uuid.UUID `json:"initiated_by,omitempty" db:"initiated_by"`

	// Source & Target Topology
	SourceClusterID      string         `json:"source_cluster_id" db:"source_cluster_id"`
	SourceNodeID         string         `json:"source_node_id" db:"source_node_id"`
	SourceHypervisor     HypervisorType `json:"source_hypervisor" db:"source_hypervisor"`
	SourceVMID           int            `json:"source_vmid" db:"source_vmid"`
	SourceVMStatus       VMStatus       `json:"source_vm_status" db:"source_vm_status"`
	SourceCleanedUp      bool           `json:"source_cleaned_up" db:"source_cleaned_up"`
	TargetClusterID      string         `json:"target_cluster_id" db:"target_cluster_id"`
	TargetNodeID         string         `json:"target_node_id" db:"target_node_id"`
	TargetHypervisor     HypervisorType `json:"target_hypervisor" db:"target_hypervisor"`
	TargetVMID           int            `json:"target_vmid" db:"target_vmid"`
	TargetStorage        string         `json:"target_storage" db:"target_storage"`
	TargetNetworkMapping JSONBMap       `json:"target_network_mapping" db:"target_network_mapping"`
	DiskBusOverride      string         `json:"disk_bus_override,omitempty" db:"disk_bus_override"`

	// Mode & Policy
	MigrationMode      MigrationMode `json:"migration_mode" db:"migration_mode"`
	AutoCutover        bool          `json:"auto_cutover" db:"auto_cutover"`
	KeepSourceVM       bool          `json:"keep_source_vm" db:"keep_source_vm"`
	BandwidthLimitMbps int           `json:"bandwidth_limit_mbps" db:"bandwidth_limit_mbps"`

	// State Machine & Telemetry
	State             MigrationState `json:"state" db:"state"`
	ProgressPct       float64        `json:"progress_pct" db:"progress_pct"`
	BytesTotal        int64          `json:"bytes_total" db:"bytes_total"`
	BytesTransferred  int64          `json:"bytes_transferred" db:"bytes_transferred"`
	TransferSpeedMbps float64        `json:"transfer_speed_mbps" db:"transfer_speed_mbps"`
	ETASeconds        int            `json:"eta_seconds" db:"eta_seconds"`
	ErrorMessage      string         `json:"error_message,omitempty" db:"error_message"`

	// Cutover & Rollback Tracking
	CBTChangeID      string     `json:"cbt_change_id,omitempty" db:"cbt_change_id"`
	WorkerID         *uuid.UUID `json:"worker_id,omitempty" db:"worker_id"`
	StartedAt        *time.Time `json:"started_at,omitempty" db:"started_at"`
	CutoverStartedAt *time.Time `json:"cutover_started_at,omitempty" db:"cutover_started_at"`
	CompletedAt      *time.Time `json:"completed_at,omitempty" db:"completed_at"`
	CreatedAt        time.Time  `json:"created_at" db:"created_at"`
	UpdatedAt        time.Time  `json:"updated_at" db:"updated_at"`

	// Joined display metadata
	VMName            string `json:"vm_name,omitempty" db:"vm_name"`
	SourceClusterName string `json:"source_cluster_name,omitempty" db:"source_cluster_name"`
	SourceNodeName    string `json:"source_node_name,omitempty" db:"source_node_name"`
	TargetClusterName string `json:"target_cluster_name,omitempty" db:"target_cluster_name"`
	TargetNodeName    string `json:"target_node_name,omitempty" db:"target_node_name"`
	TenantName        string `json:"tenant_name,omitempty" db:"tenant_name"`
	InitiatedByName   string `json:"initiated_by_name,omitempty" db:"initiated_by_name"`
}

// VMMigrationDisk tracks per-disk transfer telemetry and CBT/hash delta checkpoints.
type VMMigrationDisk struct {
	ID               uuid.UUID `json:"id" db:"id"`
	MigrationID      uuid.UUID `json:"migration_id" db:"migration_id"`
	DiskIndex        int       `json:"disk_index" db:"disk_index"`
	SourceDiskPath   string    `json:"source_disk_path" db:"source_disk_path"`
	TargetDiskPath   string    `json:"target_disk_path" db:"target_disk_path"`
	SizeBytes        int64     `json:"size_bytes" db:"size_bytes"`
	TransferredBytes int64     `json:"transferred_bytes" db:"transferred_bytes"`
	BusTypeTarget    string    `json:"bus_type_target" db:"bus_type_target"`
	CBTChangeID      string    `json:"cbt_change_id,omitempty" db:"cbt_change_id"`
	BlockHashesPath  string    `json:"block_hashes_path,omitempty" db:"block_hashes_path"`
	Status           string    `json:"status" db:"status"`
}

// VMMigrationLog records step-by-step execution events for a migration job.
type VMMigrationLog struct {
	ID          int64     `json:"id" db:"id"`
	MigrationID uuid.UUID `json:"migration_id" db:"migration_id"`
	Phase       string    `json:"phase" db:"phase"`
	Level       string    `json:"level" db:"level"`
	Message     string    `json:"message" db:"message"`
	CreatedAt   time.Time `json:"created_at" db:"created_at"`
}

// MigrationStorageOption describes a candidate target SAN/datastore during preflight.
type MigrationStorageOption struct {
	ID      string  `json:"id"`
	Name    string  `json:"name"`
	Type    string  `json:"type"`
	TotalGB float64 `json:"total_gb"`
	FreeGB  float64 `json:"free_gb"`
	Active  bool    `json:"active"`
}

// MigrationNetworkOption describes a candidate target bridge/portgroup during preflight.
type MigrationNetworkOption struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Type string `json:"type"`
}

// MigrationPreflightDisk summarizes an inspected source VM disk.
type MigrationPreflightDisk struct {
	Index     int     `json:"index"`
	Path      string  `json:"path"`
	Storage   string  `json:"storage"`
	Format    string  `json:"format"`
	SizeBytes int64   `json:"size_bytes"`
	SizeGB    float64 `json:"size_gb"`
	BusType   string  `json:"bus_type"`
}

// MigrationPreflightSourceVM summarizes source VM metadata and inspected hardware specs.
type MigrationPreflightSourceVM struct {
	ID              uuid.UUID                `json:"id"`
	Name            string                   `json:"name"`
	ClusterID       string                   `json:"cluster_id"`
	ClusterName     string                   `json:"cluster_name"`
	NodeID          string                   `json:"node_id"`
	NodeName        string                   `json:"node_name"`
	HypervisorType  HypervisorType           `json:"hypervisor_type"`
	Status          VMStatus                 `json:"status"`
	VMID            int                      `json:"vmid"`
	CPUCores        int                      `json:"cpu_cores"`
	RAMMB           int                      `json:"ram_mb"`
	DiskGB          int                      `json:"disk_gb"`
	OSType          string                   `json:"os_type"`
	IsWindows       bool                     `json:"is_windows"`
	BIOSMode        string                   `json:"bios_mode"`
	Firmware        string                   `json:"firmware"`
	MACAddress      string                   `json:"mac_address"`
	IPAddress       string                   `json:"ip_address"`
	NetworkName     string                   `json:"network_name"`
	VLANTag         int                      `json:"vlan_tag"`
	Disks           []MigrationPreflightDisk `json:"disks"`
}

// MigrationPreflightRequest validates compatibility before creating a migration job.
type MigrationPreflightRequest struct {
	VMID            uuid.UUID     `json:"vm_id" binding:"required"`
	TargetClusterID string        `json:"target_cluster_id" binding:"required"`
	TargetNodeID    string        `json:"target_node_id" binding:"required"`
	MigrationMode   MigrationMode `json:"migration_mode"`
}

// MigrationPreflightResponse returns compatibility checks, hardware translation recommendations, and target resources.
type MigrationPreflightResponse struct {
	Compatible            bool                        `json:"compatible"`
	Warnings              []string                    `json:"warnings"`
	Errors                []string                    `json:"errors"`
	SourceVM              *MigrationPreflightSourceVM `json:"source_vm"`
	TargetStorages        []MigrationStorageOption    `json:"target_storages"`
	TargetNetworks        []MigrationNetworkOption    `json:"target_networks"`
	AvailableWorkers      []MigrationWorker           `json:"available_workers"`
	RecommendedDiskBus    string                      `json:"recommended_disk_bus"`
	EstimatedSizeGB       float64                     `json:"estimated_size_gb"`
	EstimatedDowntimeNote string                      `json:"estimated_downtime_note"`
}

// CreateMigrationRequest creates and starts a new cross-hypervisor migration job.
type CreateMigrationRequest struct {
	VMID                 uuid.UUID     `json:"vm_id" binding:"required"`
	TargetClusterID      string        `json:"target_cluster_id" binding:"required"`
	TargetNodeID         string        `json:"target_node_id" binding:"required"`
	TargetStorage        string        `json:"target_storage" binding:"required"`
	TargetNetworkMapping JSONBMap      `json:"target_network_mapping"`
	MigrationMode        MigrationMode `json:"migration_mode"`
	AutoCutover          *bool         `json:"auto_cutover"`
	KeepSourceVM         *bool         `json:"keep_source_vm"`
	BandwidthLimitMbps   int           `json:"bandwidth_limit_mbps"`
	DiskBusOverride      string        `json:"disk_bus_override"`
}

// RegisterWorkerRequest registers a Data Mover worker VM/proxy for a cluster.
type RegisterWorkerRequest struct {
	ClusterID         string              `json:"cluster_id" binding:"required"`
	NodeID            *string             `json:"node_id"`
	Name              string              `json:"name" binding:"required"`
	WorkerType        MigrationWorkerType `json:"worker_type" binding:"required"`
	EndpointURL       string              `json:"endpoint_url" binding:"required"`
	WorkerVMID        int                 `json:"worker_vmid"`
	MaxConcurrentJobs int                 `json:"max_concurrent_jobs"`
}

// WorkerHeartbeatRequest is sent periodically by Migration Workers to report health & capacity.
type WorkerHeartbeatRequest struct {
	Status            MigrationWorkerStatus `json:"status"`
	ActiveJobs        int                   `json:"active_jobs"`
	MaxConcurrentJobs int                   `json:"max_concurrent_jobs"`
	Version           string                `json:"version,omitempty"`
}

// MigrationProgressEvent is published to Redis Pub/Sub (migration:progress:<id>) and streamed over WebSocket.
type MigrationProgressEvent struct {
	MigrationID       uuid.UUID         `json:"migration_id"`
	State             MigrationState    `json:"state"`
	Phase             string            `json:"phase"`
	ProgressPct       float64           `json:"progress_pct"`
	BytesTotal        int64             `json:"bytes_total"`
	BytesTransferred  int64             `json:"bytes_transferred"`
	TransferSpeedMbps float64           `json:"transfer_speed_mbps"`
	ETASeconds        int               `json:"eta_seconds"`
	Message           string            `json:"message"`
	ErrorMessage      string            `json:"error_message,omitempty"`
	Disks             []VMMigrationDisk `json:"disks,omitempty"`
	LatestLog         *VMMigrationLog   `json:"latest_log,omitempty"`
	Timestamp         time.Time         `json:"timestamp"`
}
