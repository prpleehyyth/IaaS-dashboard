package models

import (
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
)

type UserRole string

const (
	RoleAdmin    UserRole = "ADMIN"
	RoleOperator UserRole = "OPERATOR"
)

type HypervisorType string

const (
	HypervisorVMware  HypervisorType = "VMWARE"
	HypervisorProxmox HypervisorType = "PROXMOX"
)

type VMStatus string

const (
	VMStatusRunning  VMStatus = "RUNNING"
	VMStatusStopped  VMStatus = "STOPPED"
	VMStatusStarting VMStatus = "STARTING"
	VMStatusStopping VMStatus = "STOPPING"
	VMStatusError    VMStatus = "ERROR"
)

// Tenant Model
type Tenant struct {
	ID           uuid.UUID `json:"id" db:"id"`
	Name         string    `json:"name" db:"name"`
	Slug         string    `json:"slug" db:"slug"`
	Description  string    `json:"description" db:"description"`
	MaxCPU       int       `json:"max_cpu" db:"max_cpu"`
	MaxRAMGB     int       `json:"max_ram_gb" db:"max_ram_gb"`
	MaxStorageGB int       `json:"max_storage_gb" db:"max_storage_gb"`
	MaxVMs       int       `json:"max_vms" db:"max_vms"`
	Status       string    `json:"status" db:"status"`
	CreatedAt    time.Time `json:"created_at" db:"created_at"`
	UpdatedAt    time.Time `json:"updated_at" db:"updated_at"`

	// Runtime computed quota stats
	UsedCPU       int `json:"used_cpu,omitempty" db:"-"`
	UsedRAMGB     int `json:"used_ram_gb,omitempty" db:"-"`
	UsedStorageGB int `json:"used_storage_gb,omitempty" db:"-"`
	UsedVMs       int `json:"used_vms,omitempty" db:"-"`
}

// User Model
type User struct {
	ID           uuid.UUID   `json:"id" db:"id"`
	TenantID     uuid.UUID   `json:"tenant_id" db:"tenant_id"`
	Username     string      `json:"username" db:"username"`
	Email        string      `json:"email" db:"email"`
	PasswordHash string      `json:"-" db:"password_hash"`
	FullName     string      `json:"full_name" db:"full_name"`
	Role         UserRole    `json:"role" db:"role"`
	Status       string      `json:"status" db:"status"`
	CreatedAt    time.Time   `json:"created_at" db:"created_at"`
	UpdatedAt    time.Time   `json:"updated_at" db:"updated_at"`

	// Relational details
	TenantName      string      `json:"tenant_name,omitempty" db:"tenant_name"`
	AssignedVMCount int         `json:"assigned_vm_count" db:"-"`
	AssignedVMIDs   []uuid.UUID `json:"assigned_vm_ids,omitempty" db:"-"`
	ProxmoxUserID   string      `json:"proxmox_user_id,omitempty" db:"-"`
	ProxmoxSynced   bool        `json:"proxmox_synced" db:"-"`
	ProxmoxSyncMsg  string      `json:"proxmox_sync_msg,omitempty" db:"-"`
}

type CreateUserRequest struct {
	Username    string      `json:"username" binding:"required"`
	Email       string      `json:"email" binding:"required,email"`
	Password    string      `json:"password" binding:"required,min=6"`
	FullName    string      `json:"full_name" binding:"required"`
	Role        UserRole    `json:"role" binding:"required"`
	TenantID    *uuid.UUID  `json:"tenant_id"`
	AssignedVMs []uuid.UUID `json:"assigned_vms"`
}

type AssignVMsRequest struct {
	VMIDs []uuid.UUID `json:"vm_ids"`
}


// Cluster Model
type Cluster struct {
	ID             string         `json:"id" db:"id"`
	Name           string         `json:"name" db:"name"`
	Type           HypervisorType `json:"type" db:"type"`
	Datacenter     string         `json:"datacenter" db:"datacenter"`
	Endpoint       string         `json:"endpoint" db:"endpoint"`
	AuthUser       string         `json:"auth_user,omitempty" db:"auth_user"`
	AuthSecret     string         `json:"-" db:"auth_secret"`
	InsecureSSL    bool           `json:"insecure_ssl" db:"insecure_ssl"`
	Version        string         `json:"version,omitempty" db:"version"`
	Status         string         `json:"status" db:"status"`
	TotalCPUCores  int            `json:"total_cpu_cores" db:"total_cpu_cores"`
	TotalRAMGB     int            `json:"total_ram_gb" db:"total_ram_gb"`
	TotalStorageTB float64        `json:"total_storage_tb" db:"total_storage_tb"`
	Description    string         `json:"description" db:"description"`
	CreatedAt      time.Time      `json:"created_at" db:"created_at"`

	// Relational attachments
	Nodes []Node           `json:"nodes,omitempty" db:"-"`
	VMs   []VirtualMachine `json:"vms,omitempty" db:"-"`
}

// Node Model
type Node struct {
	ID             string    `json:"id" db:"id"`
	ClusterID      string    `json:"cluster_id" db:"cluster_id"`
	Name           string    `json:"name" db:"name"`
	IPAddress      string    `json:"ip_address" db:"ip_address"`
	Status         string    `json:"status" db:"status"`
	CPUModel       string    `json:"cpu_model" db:"cpu_model"`
	CPUCores       int       `json:"cpu_cores" db:"cpu_cores"`
	CPUUsagePct    float64   `json:"cpu_usage_pct" db:"cpu_usage_pct"`
	RAMTotalGB     int       `json:"ram_total_gb" db:"ram_total_gb"`
	RAMUsageGB     float64   `json:"ram_usage_gb" db:"ram_usage_gb"`
	StorageTotalGB int       `json:"storage_total_gb" db:"storage_total_gb"`
	StorageUsageGB float64   `json:"storage_usage_gb" db:"storage_usage_gb"`
	UptimeSeconds  int64     `json:"uptime_seconds" db:"uptime_seconds"`
	CreatedAt      time.Time `json:"created_at" db:"created_at"`
}

// VirtualMachine Model
type VirtualMachine struct {
	ID             uuid.UUID      `json:"id" db:"id"`
	TenantID       uuid.UUID      `json:"tenant_id" db:"tenant_id"`
	ClusterID      string         `json:"cluster_id" db:"cluster_id"`
	NodeID         string         `json:"node_id" db:"node_id"`
	HypervisorType HypervisorType `json:"hypervisor_type" db:"hypervisor_type"`
	Name           string         `json:"name" db:"name"`
	Status         VMStatus       `json:"status" db:"status"`
	CPUCores       int            `json:"cpu_cores" db:"cpu_cores"`
	RAMMB          int            `json:"ram_mb" db:"ram_mb"`
	DiskGB         int            `json:"disk_gb" db:"disk_gb"`
	IPAddress      string         `json:"ip_address" db:"ip_address"`
	MACAddress     string         `json:"mac_address" db:"mac_address"`
	OSType         string         `json:"os_type" db:"os_type"`
	ConsolePort    int            `json:"console_port" db:"console_port"`
	VMID           int            `json:"vmid" db:"vmid"`
	BackupMode     string         `json:"backup_mode" db:"backup_mode"`         // "NONE", "WARM", "COLD"
	BackupProvider string         `json:"backup_provider" db:"backup_provider"` // "NONE", "PBS", "NETAPP", "VEEAM"
	BackupQuotaGB  int            `json:"backup_quota_gb" db:"backup_quota_gb"`
	BackupSchedule string         `json:"backup_schedule" db:"backup_schedule"` // "NONE", "DAILY", "WEEKLY"
	LastBackupAt   *time.Time     `json:"last_backup_at,omitempty" db:"last_backup_at"`
	CreatedBy      *uuid.UUID     `json:"created_by,omitempty" db:"created_by"`
	CreatedAt      time.Time      `json:"created_at" db:"created_at"`
	UpdatedAt      time.Time      `json:"updated_at" db:"updated_at"`

	// Relational details
	ClusterName string `json:"cluster_name,omitempty" db:"cluster_name"`
	NodeName    string `json:"node_name,omitempty" db:"node_name"`
	TenantName  string `json:"tenant_name,omitempty" db:"tenant_name"`
	BackupCount int    `json:"backup_count" db:"backup_count"`
}

// VMBackup Model (Proxmox PBS, VMware NetApp ONTAP, VMware Veeam B&R)
type VMBackup struct {
	ID             uuid.UUID  `json:"id" db:"id"`
	VMIDRef        uuid.UUID  `json:"vm_id" db:"vm_id"`
	TenantID       uuid.UUID  `json:"tenant_id" db:"tenant_id"`
	ClusterID      string     `json:"cluster_id" db:"cluster_id"`
	NodeID         string     `json:"node_id" db:"node_id"`
	VMName         string     `json:"vm_name" db:"vm_name"`
	VMID           int        `json:"vmid" db:"vmid"`
	HypervisorType string     `json:"hypervisor_type" db:"hypervisor_type"`
	BackupProvider string     `json:"backup_provider" db:"backup_provider"` // "PBS", "NETAPP", "VEEAM"
	BackupMode     string     `json:"backup_mode" db:"backup_mode"`         // "WARM", "COLD"
	SnapshotName   string     `json:"snapshot_name" db:"snapshot_name"`
	StorageRepo    string     `json:"storage_repo" db:"storage_repo"`
	SizeGB         float64    `json:"size_gb" db:"size_gb"`
	Compression    string     `json:"compression" db:"compression"`
	Status         string     `json:"status" db:"status"` // "AVAILABLE", "RESTORING", "FAILED"
	Notes          string     `json:"notes" db:"notes"`
	CreatedBy      *uuid.UUID `json:"created_by,omitempty" db:"created_by"`
	CreatedByName  string     `json:"created_by_name" db:"created_by_name"`
	RestoredAt     *time.Time `json:"restored_at,omitempty" db:"restored_at"`
	RestoreCount   int        `json:"restore_count" db:"restore_count"`
	CreatedAt      time.Time  `json:"created_at" db:"created_at"`
}

type TriggerBackupRequest struct {
	BackupMode     string `json:"backup_mode"`     // "NONE", "WARM", or "COLD"
	BackupProvider string `json:"backup_provider"` // "PBS", "NETAPP", "VEEAM"
	BackupSchedule string `json:"backup_schedule"` // "HOURLY", "DAILY", "WEEKLY"
	StorageRepo    string `json:"storage_repo"`    // Admin-selected storage/repository target
	Notes          string `json:"notes"`
}

type BackupStorageInfo struct {
	ID             string  `json:"id"`
	Name           string  `json:"name"`
	ClusterID      string  `json:"cluster_id"`
	HypervisorType string  `json:"hypervisor_type"`
	Provider       string  `json:"provider"` // "PBS", "NETAPP", "VEEAM"
	Tier           string  `json:"tier"`     // "WARM", "COLD", "BOTH"
	TotalGB        float64 `json:"total_gb"`
	UsedGB         float64 `json:"used_gb"`
	AvailableGB    float64 `json:"available_gb"`
	Active         bool    `json:"active"`
}

type DiscoveredVMBackupPolicy struct {
	BackupMode     string
	BackupProvider string
	BackupSchedule string
	StorageRepo    string
}

type RestoreBackupRequest struct {
	StartAfter bool `json:"start_after"`
}

// VMActivityLog Model
type VMActivityLog struct {
	ID        uuid.UUID  `json:"id" db:"id"`
	TenantID  uuid.UUID  `json:"tenant_id" db:"tenant_id"`
	VMID      *uuid.UUID `json:"vm_id" db:"vm_id"`
	UserID    uuid.UUID  `json:"user_id" db:"user_id"`
	Action    string     `json:"action" db:"action"`
	Status    string     `json:"status" db:"status"`
	Details   string     `json:"details" db:"details"`
	CreatedAt time.Time  `json:"created_at" db:"created_at"`
	Username  string     `json:"username,omitempty" db:"username"`
	VMName    string     `json:"vm_name,omitempty" db:"vm_name"`
}

type AuditLogsResponse struct {
	Logs       []VMActivityLog `json:"logs"`
	Total      int             `json:"total"`
	Page       int             `json:"page"`
	Limit      int             `json:"limit"`
	TotalPages int             `json:"total_pages"`
}

// ResourceMeteringSample Model
type ResourceMeteringSample struct {
	ID         int64     `json:"id" db:"id"`
	TenantID   uuid.UUID `json:"tenant_id" db:"tenant_id"`
	VMID       uuid.UUID `json:"vm_id" db:"vm_id"`
	CPUCores   int       `json:"cpu_cores" db:"cpu_cores"`
	RAMMB      int       `json:"ram_mb" db:"ram_mb"`
	DiskGB     int       `json:"disk_gb" db:"disk_gb"`
	Status     string    `json:"status" db:"status"`
	RecordedAt time.Time `json:"recorded_at" db:"recorded_at"`
}

// JWT Claims
type TokenClaims struct {
	UserID   uuid.UUID `json:"user_id"`
	TenantID uuid.UUID `json:"tenant_id"`
	Username string    `json:"username"`
	Role     UserRole  `json:"role"`
	jwt.RegisteredClaims
}

// Requests & DTOs
type LoginRequest struct {
	Username string `json:"username" binding:"required"`
	Password string `json:"password" binding:"required"`
}

type LoginResponse struct {
	Token string `json:"token"`
	User  User   `json:"user"`
}

type CreateVMRequest struct {
	Name           string         `json:"name" binding:"required"`
	ClusterID      string         `json:"cluster_id" binding:"required"`
	NodeID         string         `json:"node_id" binding:"required"`
	HypervisorType HypervisorType `json:"hypervisor_type" binding:"required"`
	CPUCores       int            `json:"cpu_cores" binding:"required,min=1,max=64"`
	RAMMB          int            `json:"ram_mb" binding:"required,min=512"`
	DiskGB         int            `json:"disk_gb" binding:"required,min=10"`
	OSType         string         `json:"os_type" binding:"required"`
	ISOImage       string         `json:"iso_image"`
	BackupMode          string         `json:"backup_mode"`     // "NONE", "WARM", "COLD"
	BackupProvider      string         `json:"backup_provider"` // "NONE", "PBS", "NETAPP", "VEEAM"
	BackupQuotaGB       int            `json:"backup_quota_gb"`
	BackupSchedule      string         `json:"backup_schedule"` // "NONE", "DAILY", "WEEKLY"
	CreateInitialBackup *bool          `json:"create_initial_backup"`
	// Network & VLAN Configuration (802.1Q)
	NetworkBridge  string         `json:"network_bridge"` // e.g. "vmbr0", "vmbr1"
	VLANTag        *int           `json:"vlan_tag"`       // e.g. 10, 20 (nil or <=0 for no VLAN)
	NetworkModel   string         `json:"network_model"`  // "virtio", "e1000", "vmxnet3", "rtl8139"
	Firewall       *bool          `json:"firewall"`       // default true
	MACAddress     string         `json:"mac_address"`    // custom MAC or "auto"
}

type ISOImageInfo struct {
	VolID    string  `json:"volid"`
	FileName string  `json:"filename"`
	SizeGB   float64 `json:"size_gb"`
	Storage  string  `json:"storage"`
}

type UpdateVMRequest struct {
	Name     string `json:"name"`
	CPUCores int    `json:"cpu_cores" binding:"omitempty,min=1,max=64"`
	RAMMB    int    `json:"ram_mb" binding:"omitempty,min=512"`
	DiskGB         int    `json:"disk_gb" binding:"omitempty,min=10"`
	BackupMode     string `json:"backup_mode"`
	BackupProvider string `json:"backup_provider"`
	BackupQuotaGB  int    `json:"backup_quota_gb"`
	BackupSchedule string `json:"backup_schedule"`
}

type RebuildVMRequest struct {
	OSType     string `json:"os_type" binding:"required"`
	ISOImage   string `json:"iso_image"`
	StartAfter bool   `json:"start_after"`
}

type VMTelemetry struct {
	VMID           uuid.UUID `json:"vm_id"`
	VMName         string    `json:"vm_name"`
	Status         string    `json:"status"`
	CPUCores       int       `json:"cpu_cores"`
	CPUUsagePct    float64   `json:"cpu_usage_pct"`
	RAMMB          int       `json:"ram_mb"`
	RAMUsageMB     int       `json:"ram_usage_mb"`
	RAMUsagePct    float64   `json:"ram_usage_pct"`
	DiskGB         int       `json:"disk_gb"`
	DiskUsageGB    float64   `json:"disk_usage_gb"`
	DiskUsagePct   float64   `json:"disk_usage_pct"`
	NetInBytes     int64     `json:"net_in_bytes"`
	NetOutBytes    int64     `json:"net_out_bytes"`
	DiskReadBytes  int64     `json:"disk_read_bytes"`
	DiskWriteBytes int64     `json:"disk_write_bytes"`
	UptimeSeconds  int64     `json:"uptime_seconds"`
}

type CreateClusterRequest struct {
	ID             string         `json:"id"`
	Name           string         `json:"name" binding:"required"`
	Type           HypervisorType `json:"type" binding:"required"`
	Datacenter     string         `json:"datacenter" binding:"required"`
	Endpoint       string         `json:"endpoint" binding:"required"`
	AuthUser       string         `json:"auth_user"`
	AuthSecret     string         `json:"auth_secret"`
	InsecureSSL    bool           `json:"insecure_ssl"`
	Version        string         `json:"version"`
	TotalCPUCores  int            `json:"total_cpu_cores"`
	TotalRAMGB     int            `json:"total_ram_gb"`
	TotalStorageTB float64        `json:"total_storage_tb"`
	Description    string         `json:"description"`
	AutoDiscover   bool           `json:"auto_discover"`
}

type TestClusterConnectionRequest struct {
	ClusterID   string         `json:"cluster_id"`
	Type        HypervisorType `json:"type" binding:"required"`
	Endpoint    string         `json:"endpoint" binding:"required"`
	AuthUser    string         `json:"auth_user"`
	AuthSecret  string         `json:"auth_secret"`
	InsecureSSL bool           `json:"insecure_ssl"`
	Datacenter  string         `json:"datacenter"`
}

type TestClusterConnectionResponse struct {
	Success         bool    `json:"success"`
	Message         string  `json:"message"`
	Version         string  `json:"version,omitempty"`
	NodeCount       int     `json:"node_count"`
	VMCount         int     `json:"vm_count"`
	DiscoveredNodes []Node  `json:"discovered_nodes,omitempty"`
}


type CreateNodeRequest struct {
	ID             string `json:"id"`
	Name           string `json:"name" binding:"required"`
	IPAddress      string `json:"ip_address" binding:"required"`
	CPUModel       string `json:"cpu_model"`
	CPUCores       int    `json:"cpu_cores" binding:"required"`
	RAMTotalGB     int    `json:"ram_total_gb" binding:"required"`
	StorageTotalGB int    `json:"storage_total_gb" binding:"required"`
}

type VMActionRequest struct {
	Action string `json:"action" binding:"required"` // "start", "stop", "restart"
	Force  bool   `json:"force"`
}

type ConsoleSessionResponse struct {
	VMID         string `json:"vm_id"`
	VMName       string `json:"vm_name"`
	Ticket       string `json:"ticket"`
	Token        string `json:"token,omitempty"`
	WebSocketURL string `json:"websocket_url"`
	Protocol     string `json:"protocol"` // "vnc" or "webmks"
	Host         string `json:"host"`
	Port         int    `json:"port"`
	NoVNCURL     string `json:"novnc_url,omitempty"`
}

type DashboardSummaryResponse struct {
	TotalClusters   int       `json:"total_clusters"`
	TotalNodes      int       `json:"total_nodes"`
	TotalVMs        int       `json:"total_vms"`
	RunningVMs      int       `json:"running_vms"`
	StoppedVMs      int       `json:"stopped_vms"`
	TotalCPUCores   int       `json:"total_cpu_cores"`
	AllocatedCPU    int       `json:"allocated_cpu"`
	TotalRAMGB      int       `json:"total_ram_gb"`
	AllocatedRAMGB  int       `json:"allocated_ram_gb"`
	TotalStorageTB  float64   `json:"total_storage_tb"`
	AllocatedDiskGB int       `json:"allocated_disk_gb"`
	Clusters        []Cluster `json:"clusters"`
	RecentLogs      []VMActivityLog `json:"recent_logs"`
}

type MeteringTenantSummary struct {
	TenantID        uuid.UUID `json:"tenant_id"`
	TenantName      string    `json:"tenant_name"`
	ActiveVMCount   int       `json:"active_vm_count"`
	TotalVCPUHours  float64   `json:"total_vcpu_hours"`
	TotalRAMGBHours float64   `json:"total_ram_gb_hours"`
	TotalDiskGBDays float64   `json:"total_disk_gb_days"`
	EstimatedCost   float64   `json:"estimated_cost"`
	PeriodStart     time.Time `json:"period_start"`
	PeriodEnd       time.Time `json:"period_end"`
}

type BillingRates struct {
	ID                string    `json:"id" db:"id"`
	Currency          string    `json:"currency" db:"currency"`
	CPURateHourly     float64   `json:"cpu_rate_hourly" db:"cpu_rate_hourly"`
	RAMRateHourly     float64   `json:"ram_rate_hourly" db:"ram_rate_hourly"`
	StorageRateHourly float64   `json:"storage_rate_hourly" db:"storage_rate_hourly"`
	NetworkRateHourly float64   `json:"network_rate_hourly" db:"network_rate_hourly"`
	ActiveTier        string    `json:"active_tier" db:"active_tier"`
	StorageType       string    `json:"storage_type" db:"storage_type"`
	VirtRateMonthly   float64   `json:"virt_rate_monthly" db:"virt_rate_monthly"`
	ManCostMonthly    float64   `json:"man_cost_monthly" db:"man_cost_monthly"`
	BandwidthMonthly  float64   `json:"bandwidth_monthly" db:"bandwidth_monthly"`
	SetupFeeOTC       float64   `json:"setup_fee_otc" db:"setup_fee_otc"`
	HoursPerMonth     float64   `json:"hours_per_month" db:"hours_per_month"`
	UpdatedAt         time.Time `json:"updated_at" db:"updated_at"`
}

type UpdateBillingRatesRequest struct {
	Currency          string  `json:"currency"`
	CPURateHourly     float64 `json:"cpu_rate_hourly"`
	RAMRateHourly     float64 `json:"ram_rate_hourly"`
	StorageRateHourly float64 `json:"storage_rate_hourly"`
	NetworkRateHourly float64 `json:"network_rate_hourly"`
	ActiveTier        string  `json:"active_tier"`
	StorageType       string  `json:"storage_type"`
	VirtRateMonthly   float64 `json:"virt_rate_monthly"`
	ManCostMonthly    float64 `json:"man_cost_monthly"`
	BandwidthMonthly  float64 `json:"bandwidth_monthly"`
	SetupFeeOTC       float64 `json:"setup_fee_otc"`
	HoursPerMonth     float64 `json:"hours_per_month"`
}

type VMBillingItem struct {
	VMID               uuid.UUID `json:"vm_id"`
	VMName             string    `json:"vm_name"`
	Status             string    `json:"status"`
	NodeName           string    `json:"node_name"`
	ClusterName        string    `json:"cluster_name"`
	CPUCores           int       `json:"cpu_cores"`
	RAMMB              int       `json:"ram_mb"`
	DiskGB             int       `json:"disk_gb"`
	IPAddress          string    `json:"ip_address"`
	CPUCostHourly      float64   `json:"cpu_cost_hourly"`
	RAMCostHourly      float64   `json:"ram_cost_hourly"`
	StorageCostHourly  float64   `json:"storage_cost_hourly"`
	VirtCostHourly     float64   `json:"virt_cost_hourly"`
	ManCostHourly      float64   `json:"man_cost_hourly"`
	BandwidthCostHourly float64  `json:"bandwidth_cost_hourly"`
	NetworkCostHourly  float64   `json:"network_cost_hourly"`
	SetupFeeOTC        float64   `json:"setup_fee_otc"`
	TotalHourly        float64   `json:"total_hourly"`
	TotalMonthly       float64   `json:"total_monthly"`
	AssignedUserName   string    `json:"assigned_user_name,omitempty"`
	HypervisorType     string    `json:"hypervisor_type,omitempty"`
	BackupMode         string    `json:"backup_mode,omitempty"`
	BackupProvider     string    `json:"backup_provider,omitempty"`
	BackupQuotaGB      int       `json:"backup_quota_gb,omitempty"`
	BackupCostHourly   float64   `json:"backup_cost_hourly"`
	BackupCostMonthly  float64   `json:"backup_cost_monthly"`
}

type UserBillingReport struct {
	UserID        uuid.UUID       `json:"user_id"`
	Username      string          `json:"username"`
	Role          string          `json:"role"`
	TotalVMs      int             `json:"total_vms"`
	TotalCPUCores int             `json:"total_cpu_cores"`
	TotalRAMGB    float64         `json:"total_ram_gb"`
	TotalDiskGB   int             `json:"total_disk_gb"`
	TotalHourly   float64         `json:"total_hourly"`
	TotalMonthly  float64         `json:"total_monthly"`
	TotalSetupOTC float64         `json:"total_setup_otc"`
	TotalBackupMonthly float64    `json:"total_backup_monthly"`
	ActiveTier    string          `json:"active_tier"`
	VMs           []VMBillingItem `json:"vms"`
	Rates         BillingRates    `json:"rates"`
}
