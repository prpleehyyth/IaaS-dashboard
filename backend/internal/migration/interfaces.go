package migration

import (
	"context"
	"fmt"
	"strings"
	"time"

	"iaas-dashboard/internal/drivers"
	"iaas-dashboard/internal/models"
)

// DiskInfo describes a single source or target virtual disk discovered on a hypervisor.
type DiskInfo struct {
	Index     int    `json:"index"`
	Path      string `json:"path"`
	Storage   string `json:"storage"`
	Format    string `json:"format"`
	SizeBytes int64  `json:"size_bytes"`
	BusType   string `json:"bus_type"`
}

// NICInfo describes a virtual network interface attached to a VM.
type NICInfo struct {
	Index       int    `json:"index"`
	Name        string `json:"name"`
	Bridge      string `json:"bridge"`
	PortGroup   string `json:"portgroup"`
	VLANTag     int    `json:"vlan_tag"`
	MACAddress  string `json:"mac_address"`
	Model       string `json:"model"`
}

// VMSpec represents normalized VM hardware & guest OS metadata inspected from a hypervisor.
type VMSpec struct {
	VMID           int                   `json:"vmid"`
	Name           string                `json:"name"`
	HypervisorType models.HypervisorType `json:"hypervisor_type"`
	CPUCores       int                   `json:"cpu_cores"`
	Sockets        int                   `json:"sockets"`
	RAMMB          int                   `json:"ram_mb"`
	BIOSMode       string                `json:"bios_mode"` // "bios" or "uefi"
	CPUModel       string                `json:"cpu_model"`
	OSType         string                `json:"os_type"`
	Disks          []DiskInfo            `json:"disks"`
	NICs           []NICInfo             `json:"nics"`
	MACAddress     string                `json:"mac_address"`
	VLANTag        int                   `json:"vlan_tag"`
	NetworkName    string                `json:"network_name"`
}

// StorageInfo represents an eligible SAN / Datastore target on a hypervisor node.
type StorageInfo struct {
	ID      string  `json:"id"`
	Name    string  `json:"name"`
	Type    string  `json:"type"`
	TotalGB float64 `json:"total_gb"`
	FreeGB  float64 `json:"free_gb"`
	Active  bool    `json:"active"`
}

// NetworkInfo represents an eligible target network bridge or portgroup.
type NetworkInfo struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Type string `json:"type"`
}

// CBTExtent represents a byte offset & length region reported by Changed Block Tracking.
type CBTExtent struct {
	StartOffset int64 `json:"start_offset"`
	Length      int64 `json:"length"`
}

// TargetVMProvisionPlan contains the translated hardware configuration for provisioning on the target hypervisor.
type TargetVMProvisionPlan struct {
	Name          string `json:"name"`
	CPUCores      int    `json:"cpu_cores"`
	RAMMB         int    `json:"ram_mb"`
	BIOSMode      string `json:"bios_mode"` // "bios" or "uefi"
	CPUModel      string `json:"cpu_model"`
	OSType        string `json:"os_type"`
	Storage       string `json:"storage"`
	DiskBus       string `json:"disk_bus"`
	NetworkName   string `json:"network_name"`
	NetworkModel  string `json:"network_model"`
	VLANTag       int    `json:"vlan_tag"`
	MACAddress    string `json:"mac_address"`
	DiskSizesGB   []int  `json:"disk_sizes_gb"`
	CreateEFIDisk bool   `json:"create_efi_disk"`
}

// ProgressUpdate reports incremental byte transfer progress from native or driver-led imports.
type ProgressUpdate struct {
	Phase            string  `json:"phase"`
	BytesTransferred int64   `json:"bytes_transferred"`
	BytesTotal       int64   `json:"bytes_total"`
	SpeedMBps        float64 `json:"speed_mbps"`
	Message          string  `json:"message"`
}

// MigrationHypervisor defines the migration control-plane operations supported by a hypervisor driver.
// Standard Go/models types are used so hypervisor drivers or a thin bridge satisfy it cleanly.
type MigrationHypervisor interface {
	InspectVMForMigration(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int) (*VMSpec, error)
	ListMigrationStorages(ctx context.Context, cluster *models.Cluster, node *models.Node) ([]StorageInfo, error)
	ListMigrationNetworks(ctx context.Context, cluster *models.Cluster, node *models.Node) ([]NetworkInfo, error)
	CreateMigrationSnapshot(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int, snapName string) (string, error)
	RemoveMigrationSnapshot(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int, snapName string) error
	QueryChangedDiskAreas(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int, snapRef string, diskIndex int, changeID string) ([]CBTExtent, string, error)
	AttachDiskToWorker(ctx context.Context, cluster *models.Cluster, node *models.Node, workerVMID int, diskPath string, readOnly bool) (string, error)
	DetachDiskFromWorker(ctx context.Context, cluster *models.Cluster, node *models.Node, workerVMID int, slot string) error
	ProvisionMigrationTargetVM(ctx context.Context, cluster *models.Cluster, node *models.Node, plan TargetVMProvisionPlan) (int, []string, error)
	ImportFromESXiNative(ctx context.Context, targetCluster *models.Cluster, targetNode *models.Node, esxiHost, esxiUser, esxiPass, sourceVMName string, plan TargetVMProvisionPlan, onProgress func(ProgressUpdate)) (int, error)
	AcquireVMDKUploadLease(ctx context.Context, cluster *models.Cluster, node *models.Node, plan TargetVMProvisionPlan) (leaseID, uploadURL string, err error)
	CompleteVMDKUploadLease(ctx context.Context, cluster *models.Cluster, leaseID string, abort bool) error

	// Base lifecycle helpers needed by the orchestrator
	StopVM(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int, force bool) error
	StartVM(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int) error
	DeleteVM(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int) error
	GetVMTelemetry(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int, vm *models.VirtualMachine) (*models.VMTelemetry, error)

	// IsLiveDriver returns true when backed by a real live hypervisor migration implementation
	// rather than the simulator/fallback adapter.
	IsLiveDriver() bool
}

// HypervisorResolver resolves a MigrationHypervisor for a given cluster.
type HypervisorResolver func(cluster *models.Cluster) MigrationHypervisor

// DriverAdapter wraps any standard drivers.HypervisorDriver and provides MigrationHypervisor
// capabilities. If the wrapped driver already implements MigrationHypervisor directly, calls
// are delegated to it; otherwise safe deterministic fallback/simulator behavior is used.
type DriverAdapter struct {
	base       drivers.HypervisorDriver
	liveHook   MigrationHypervisor
	simulator  bool
}

// NewDriverAdapter creates a MigrationHypervisor backed by a standard HypervisorDriver.
func NewDriverAdapter(base drivers.HypervisorDriver, simulator bool) *DriverAdapter {
	adapter := &DriverAdapter{
		base:      base,
		simulator: simulator,
	}
	if mh, ok := base.(MigrationHypervisor); ok {
		adapter.liveHook = mh
	} else if md, ok := base.(drivers.MigrationDriver); ok {
		_, isSimDriver := base.(*drivers.SimulatorDriver)
		adapter.liveHook = NewDriversMigrationBridge(base, md, !simulator && !isSimDriver)
	}
	return adapter
}

func (a *DriverAdapter) IsLiveDriver() bool {
	if a.simulator {
		return false
	}
	return a.liveHook != nil && a.liveHook.IsLiveDriver()
}

func (a *DriverAdapter) InspectVMForMigration(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int) (*VMSpec, error) {
	if a.liveHook != nil {
		return a.liveHook.InspectVMForMigration(ctx, cluster, node, vmid)
	}

	// Best-effort discovery via base driver
	var matched *models.VirtualMachine
	if a.base != nil && cluster != nil {
		if vms, err := a.base.DiscoverVMs(ctx, cluster); err == nil {
			for i := range vms {
				if vms[i].VMID == vmid && vmid > 0 {
					matched = &vms[i]
					break
				}
			}
		}
	}

	hType := models.HypervisorProxmox
	if cluster != nil && cluster.Type != "" {
		hType = cluster.Type
	}

	name := fmt.Sprintf("vm-%d", vmid)
	cpuCores := 2
	ramMB := 4096
	diskGB := 50
	osType := "Ubuntu"
	macAddr := fmt.Sprintf("52:54:00:%02x:%02x:%02x", (vmid>>8)&0xff, vmid&0xff, 0x1a)
	if matched != nil {
		if matched.Name != "" {
			name = matched.Name
		}
		if matched.CPUCores > 0 {
			cpuCores = matched.CPUCores
		}
		if matched.RAMMB > 0 {
			ramMB = matched.RAMMB
		}
		if matched.DiskGB > 0 {
			diskGB = matched.DiskGB
		}
		if matched.OSType != "" {
			osType = matched.OSType
		}
		if matched.MACAddress != "" {
			macAddr = matched.MACAddress
		}
	}

	biosMode := BIOSModeLegacy
	if IsWindowsOS(osType) {
		biosMode = BIOSModeUEFI
	}

	diskPath := fmt.Sprintf("san-lvm-thin:vm-%d-disk-0", vmid)
	storageName := "san-lvm-thin"
	busType := DiskBusVirtIOSCSI
	netName := "vmbr0"
	diskFmt := "raw"
	if hType == models.HypervisorVMware {
		diskPath = fmt.Sprintf("[vsan-san-ds01] %s/%s.vmdk", name, name)
		storageName = "vsan-san-ds01"
		busType = DiskBusPVSCSI
		if IsWindowsOS(osType) {
			busType = DiskBusLSILogicSAS
		}
		netName = "VM Network"
		diskFmt = "vmdk"
	}

	return &VMSpec{
		VMID:           vmid,
		Name:           name,
		HypervisorType: hType,
		CPUCores:       cpuCores,
		Sockets:        1,
		RAMMB:          ramMB,
		BIOSMode:       biosMode,
		CPUModel:       "host",
		OSType:         osType,
		MACAddress:     macAddr,
		VLANTag:        0,
		NetworkName:    netName,
		Disks: []DiskInfo{
			{
				Index:     0,
				Path:      diskPath,
				Storage:   storageName,
				Format:    diskFmt,
				SizeBytes: int64(diskGB) * 1024 * 1024 * 1024,
				BusType:   busType,
			},
		},
		NICs: []NICInfo{
			{
				Index:      0,
				Name:       "net0",
				Bridge:     netName,
				PortGroup:  netName,
				VLANTag:    0,
				MACAddress: macAddr,
				Model:      NICModelVirtIO,
			},
		},
	}, nil
}

func (a *DriverAdapter) ListMigrationStorages(ctx context.Context, cluster *models.Cluster, node *models.Node) ([]StorageInfo, error) {
	if a.liveHook != nil {
		return a.liveHook.ListMigrationStorages(ctx, cluster, node)
	}

	totalGB := 2048.0
	freeGB := 1420.0
	if node != nil && node.StorageTotalGB > 0 {
		totalGB = float64(node.StorageTotalGB)
		freeGB = totalGB - node.StorageUsageGB
		if freeGB < 0 {
			freeGB = 0
		}
	}

	if cluster != nil && cluster.Type == models.HypervisorVMware {
		return []StorageInfo{
			{
				ID:      "datastore-san-vmfs01",
				Name:    "san-vmfs-datastore-01",
				Type:    "VMFS",
				TotalGB: totalGB,
				FreeGB:  freeGB,
				Active:  true,
			},
			{
				ID:      "datastore-nvme-02",
				Name:    "vsan-nvme-tier0",
				Type:    "vSAN",
				TotalGB: totalGB * 0.5,
				FreeGB:  freeGB * 0.6,
				Active:  true,
			},
		}, nil
	}

	return []StorageInfo{
		{
			ID:      "san-lvm-thin",
			Name:    "san-lvm-thin",
			Type:    "lvmthin",
			TotalGB: totalGB,
			FreeGB:  freeGB,
			Active:  true,
		},
		{
			ID:      "ceph-rbd-pool",
			Name:    "ceph-rbd-pool",
			Type:    "rbd",
			TotalGB: totalGB * 1.5,
			FreeGB:  freeGB * 1.2,
			Active:  true,
		},
	}, nil
}

func (a *DriverAdapter) ListMigrationNetworks(ctx context.Context, cluster *models.Cluster, node *models.Node) ([]NetworkInfo, error) {
	if a.liveHook != nil {
		return a.liveHook.ListMigrationNetworks(ctx, cluster, node)
	}

	if cluster != nil && cluster.Type == models.HypervisorVMware {
		return []NetworkInfo{
			{ID: "dvpg-prod-vlan10", Name: "DPortGroup-VLAN10-Prod", Type: "DISTRIBUTED_PORTGROUP"},
			{ID: "dvpg-app-vlan20", Name: "DPortGroup-VLAN20-App", Type: "DISTRIBUTED_PORTGROUP"},
			{ID: "network-vm-default", Name: "VM Network", Type: "STANDARD_PORTGROUP"},
		}, nil
	}

	return []NetworkInfo{
		{ID: "vmbr0", Name: "vmbr0", Type: "bridge"},
		{ID: "vmbr1", Name: "vmbr1 (VLAN Trunk)", Type: "bridge"},
	}, nil
}

func (a *DriverAdapter) CreateMigrationSnapshot(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int, snapName string) (string, error) {
	if a.liveHook != nil {
		return a.liveHook.CreateMigrationSnapshot(ctx, cluster, node, vmid, snapName)
	}
	return fmt.Sprintf("snap-ref-%d-%s", vmid, snapName), nil
}

func (a *DriverAdapter) RemoveMigrationSnapshot(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int, snapName string) error {
	if a.liveHook != nil {
		return a.liveHook.RemoveMigrationSnapshot(ctx, cluster, node, vmid, snapName)
	}
	return nil
}

func (a *DriverAdapter) QueryChangedDiskAreas(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int, snapRef string, diskIndex int, changeID string) ([]CBTExtent, string, error) {
	if a.liveHook != nil {
		return a.liveHook.QueryChangedDiskAreas(ctx, cluster, node, vmid, snapRef, diskIndex, changeID)
	}
	nextChangeID := fmt.Sprintf("52 3c %02x-%d/%d", vmid&0xff, diskIndex, time.Now().Unix())
	if changeID == "" || changeID == "*" {
		// Full allocated pre-seed extents
		return []CBTExtent{
			{StartOffset: 0, Length: 64 * 1024 * 1024},
			{StartOffset: 128 * 1024 * 1024, Length: 64 * 1024 * 1024},
		}, nextChangeID, nil
	}
	// Delta pass extents
	return []CBTExtent{
		{StartOffset: 16 * 1024 * 1024, Length: 8 * 1024 * 1024},
	}, nextChangeID, nil
}

func (a *DriverAdapter) AttachDiskToWorker(ctx context.Context, cluster *models.Cluster, node *models.Node, workerVMID int, diskPath string, readOnly bool) (string, error) {
	if a.liveHook != nil {
		return a.liveHook.AttachDiskToWorker(ctx, cluster, node, workerVMID, diskPath, readOnly)
	}
	return "scsi1", nil
}

func (a *DriverAdapter) DetachDiskFromWorker(ctx context.Context, cluster *models.Cluster, node *models.Node, workerVMID int, slot string) error {
	if a.liveHook != nil {
		return a.liveHook.DetachDiskFromWorker(ctx, cluster, node, workerVMID, slot)
	}
	return nil
}

func (a *DriverAdapter) ProvisionMigrationTargetVM(ctx context.Context, cluster *models.Cluster, node *models.Node, plan TargetVMProvisionPlan) (int, []string, error) {
	if a.liveHook != nil {
		return a.liveHook.ProvisionMigrationTargetVM(ctx, cluster, node, plan)
	}

	diskGB := 50
	if len(plan.DiskSizesGB) > 0 && plan.DiskSizesGB[0] > 0 {
		diskGB = plan.DiskSizesGB[0]
	}

	var targetVMID int
	if a.base != nil && cluster != nil && node != nil {
		var vlanPtr *int
		if plan.VLANTag > 0 {
			v := plan.VLANTag
			vlanPtr = &v
		}
		vmid, _, _, err := a.base.CreateVM(ctx, cluster, node, models.CreateVMRequest{
			Name:           plan.Name,
			ClusterID:      cluster.ID,
			NodeID:         node.ID,
			HypervisorType: cluster.Type,
			CPUCores:       plan.CPUCores,
			RAMMB:          plan.RAMMB,
			DiskGB:         diskGB,
			OSType:         plan.OSType,
			NetworkBridge:  plan.NetworkName,
			VLANTag:        vlanPtr,
			NetworkModel:   plan.NetworkModel,
			MACAddress:     plan.MACAddress,
		})
		if err != nil {
			return 0, nil, err
		}
		targetVMID = vmid
	} else {
		targetVMID = int(500 + (time.Now().UnixNano() % 4000))
	}

	storage := strings.TrimSpace(plan.Storage)
	if storage == "" {
		storage = "san-storage-01"
	}
	diskCount := len(plan.DiskSizesGB)
	if diskCount == 0 {
		diskCount = 1
	}
	paths := make([]string, diskCount)
	for i := 0; i < diskCount; i++ {
		if cluster != nil && cluster.Type == models.HypervisorVMware {
			paths[i] = fmt.Sprintf("[%s] %s/%s_%d.vmdk", storage, plan.Name, plan.Name, i)
		} else {
			paths[i] = fmt.Sprintf("%s:vm-%d-disk-%d", storage, targetVMID, i)
		}
	}
	return targetVMID, paths, nil
}

func (a *DriverAdapter) ImportFromESXiNative(ctx context.Context, targetCluster *models.Cluster, targetNode *models.Node, esxiHost, esxiUser, esxiPass, sourceVMName string, plan TargetVMProvisionPlan, onProgress func(ProgressUpdate)) (int, error) {
	if a.liveHook != nil {
		return a.liveHook.ImportFromESXiNative(ctx, targetCluster, targetNode, esxiHost, esxiUser, esxiPass, sourceVMName, plan, onProgress)
	}
	vmid, _, err := a.ProvisionMigrationTargetVM(ctx, targetCluster, targetNode, plan)
	return vmid, err
}

func (a *DriverAdapter) AcquireVMDKUploadLease(ctx context.Context, cluster *models.Cluster, node *models.Node, plan TargetVMProvisionPlan) (string, string, error) {
	if a.liveHook != nil {
		return a.liveHook.AcquireVMDKUploadLease(ctx, cluster, node, plan)
	}
	leaseID := fmt.Sprintf("nfc-lease-%d", time.Now().UnixNano())
	endpoint := "https://vcenter.local"
	if cluster != nil && cluster.Endpoint != "" {
		endpoint = strings.TrimRight(cluster.Endpoint, "/")
	}
	return leaseID, fmt.Sprintf("%s/nfc/%s/disk-0.vmdk", endpoint, leaseID), nil
}

func (a *DriverAdapter) CompleteVMDKUploadLease(ctx context.Context, cluster *models.Cluster, leaseID string, abort bool) error {
	if a.liveHook != nil {
		return a.liveHook.CompleteVMDKUploadLease(ctx, cluster, leaseID, abort)
	}
	return nil
}

func (a *DriverAdapter) StopVM(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int, force bool) error {
	if a.base != nil {
		return a.base.StopVM(ctx, cluster, node, vmid, force)
	}
	return nil
}

func (a *DriverAdapter) StartVM(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int) error {
	if a.base != nil {
		return a.base.StartVM(ctx, cluster, node, vmid)
	}
	return nil
}

func (a *DriverAdapter) DeleteVM(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int) error {
	if a.base != nil {
		return a.base.DeleteVM(ctx, cluster, node, vmid)
	}
	return nil
}

func (a *DriverAdapter) GetVMTelemetry(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int, vm *models.VirtualMachine) (*models.VMTelemetry, error) {
	if a.base != nil {
		return a.base.GetVMTelemetry(ctx, cluster, node, vmid, vm)
	}
	return &models.VMTelemetry{
		Status: string(models.VMStatusRunning),
	}, nil
}
