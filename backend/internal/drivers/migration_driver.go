package drivers

import (
	"context"

	"iaas-dashboard/internal/models"
)

type MigrationDiskInfo struct {
	Index     int    `json:"index"`
	Path      string `json:"path"`
	Storage   string `json:"storage"`
	Format    string `json:"format"`
	SizeBytes int64  `json:"size_bytes"`
	BusType   string `json:"bus_type"`
}

type MigrationNICInfo struct {
	Index       int    `json:"index"`
	Name        string `json:"name"`
	Model       string `json:"model"`
	MACAddress  string `json:"mac_address"`
	NetworkName string `json:"network_name"`
	VLANTag     int    `json:"vlan_tag"`
}

type MigrationVMSpec struct {
	VMID           int                   `json:"vmid"`
	Name           string                `json:"name"`
	HypervisorType models.HypervisorType `json:"hypervisor_type"`
	CPUCores       int                   `json:"cpu_cores"`
	RAMMB          int                   `json:"ram_mb"`
	BIOSMode       string                `json:"bios_mode"`
	OSType         string                `json:"os_type"`
	Disks          []MigrationDiskInfo   `json:"disks"`
	NICs           []MigrationNICInfo    `json:"nics"`
	MACAddress     string                `json:"mac_address"`
	VLANTag        int                   `json:"vlan_tag"`
	NetworkName    string                `json:"network_name"`
}

type TargetStorageInfo struct {
	ID      string  `json:"id"`
	Name    string  `json:"name"`
	Type    string  `json:"type"`
	TotalGB float64 `json:"total_gb"`
	FreeGB  float64 `json:"free_gb"`
	Active  bool    `json:"active"`
}

type TargetNetworkInfo struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Type string `json:"type"`
}

type CBTExtent struct {
	StartOffset int64 `json:"start_offset"`
	Length      int64 `json:"length"`
}

type TargetVMProvisionPlan struct {
	Name        string `json:"name"`
	CPUCores    int    `json:"cpu_cores"`
	RAMMB       int    `json:"ram_mb"`
	BIOSMode    string `json:"bios_mode"`
	OSType      string `json:"os_type"`
	Storage     string `json:"storage"`
	DiskBus     string `json:"disk_bus"`
	NetworkName string `json:"network_name"`
	VLANTag     int    `json:"vlan_tag"`
	MACAddress  string `json:"mac_address"`
	DiskSizesGB []int  `json:"disk_sizes_gb"`
}

type MigrationProgressUpdate struct {
	Phase            string  `json:"phase"`
	BytesTransferred int64   `json:"bytes_transferred"`
	BytesTotal       int64   `json:"bytes_total"`
	SpeedMBps        float64 `json:"speed_mbps"`
	Message          string  `json:"message"`
}

type MigrationDriver interface {
	InspectVMForMigration(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int) (*MigrationVMSpec, error)
	ListMigrationStorages(ctx context.Context, cluster *models.Cluster, node *models.Node) ([]TargetStorageInfo, error)
	ListMigrationNetworks(ctx context.Context, cluster *models.Cluster, node *models.Node) ([]TargetNetworkInfo, error)
	CreateMigrationSnapshot(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int, snapName string) (string, error)
	RemoveMigrationSnapshot(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int, snapName string) error
	QueryChangedDiskAreas(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int, snapRef string, diskIndex int, changeID string) ([]CBTExtent, string, error)
	AttachDiskToWorker(ctx context.Context, cluster *models.Cluster, node *models.Node, workerVMID int, diskPath string, readOnly bool) (string, error)
	DetachDiskFromWorker(ctx context.Context, cluster *models.Cluster, node *models.Node, workerVMID int, slot string) error
	ProvisionMigrationTargetVM(ctx context.Context, cluster *models.Cluster, node *models.Node, plan TargetVMProvisionPlan) (int, []string, error)
	ImportFromESXiNative(ctx context.Context, targetCluster *models.Cluster, targetNode *models.Node, esxiHost, esxiUser, esxiPass, sourceVMName string, plan TargetVMProvisionPlan, onProgress func(MigrationProgressUpdate)) (int, error)
	AcquireVMDKUploadLease(ctx context.Context, cluster *models.Cluster, node *models.Node, plan TargetVMProvisionPlan) (leaseID, uploadURL string, err error)
	CompleteVMDKUploadLease(ctx context.Context, cluster *models.Cluster, leaseID string, abort bool) error
}

var (
	_ MigrationDriver = (*ProxmoxDriver)(nil)
	_ MigrationDriver = (*VMwareDriver)(nil)
	_ MigrationDriver = (*SimulatorDriver)(nil)
)
