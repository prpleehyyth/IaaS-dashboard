package drivers

import (
	"context"
	"fmt"
	"math/rand"
	"strings"
	"time"

	"iaas-dashboard/internal/models"
)

func (s *SimulatorDriver) InspectVMForMigration(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int) (*MigrationVMSpec, error) {
	hType := models.HypervisorProxmox
	if cluster != nil && cluster.Type != "" {
		hType = cluster.Type
	}

	if hType == models.HypervisorVMware {
		mac := fmt.Sprintf("00:50:56:%02X:%02X:%02X", (vmid>>8)&0xFF, vmid&0xFF, 0xA1)
		return &MigrationVMSpec{
			VMID:           vmid,
			Name:           fmt.Sprintf("sim-vmware-vm-%d", vmid),
			HypervisorType: models.HypervisorVMware,
			CPUCores:       4,
			RAMMB:          8192,
			BIOSMode:       "uefi",
			OSType:         "UBUNTU_64",
			Disks: []MigrationDiskInfo{
				{
					Index:     0,
					Path:      fmt.Sprintf("[SAN-VMFS-NVMe-01] sim-vmware-vm-%d/sim-vmware-vm-%d.vmdk", vmid, vmid),
					Storage:   "SAN-VMFS-NVMe-01",
					Format:    "vmdk",
					SizeBytes: 80 * 1024 * 1024 * 1024,
					BusType:   "scsi",
				},
			},
			NICs: []MigrationNICInfo{
				{
					Index:       0,
					Name:        "Network adapter 1",
					Model:       "vmxnet3",
					MACAddress:  mac,
					NetworkName: "VLAN-10-Production",
					VLANTag:     10,
				},
			},
			MACAddress:  mac,
			VLANTag:     10,
			NetworkName: "VLAN-10-Production",
		}, nil
	}

	mac := fmt.Sprintf("BC:24:11:%02X:%02X:%02X", (vmid>>8)&0xFF, vmid&0xFF, 0xB2)
	return &MigrationVMSpec{
		VMID:           vmid,
		Name:           fmt.Sprintf("sim-proxmox-vm-%d", vmid),
		HypervisorType: models.HypervisorProxmox,
		CPUCores:       4,
		RAMMB:          8192,
		BIOSMode:       "uefi",
		OSType:         "l26",
		Disks: []MigrationDiskInfo{
			{
				Index:     0,
				Path:      fmt.Sprintf("san-lvm-thin:vm-%d-disk-0", vmid),
				Storage:   "san-lvm-thin",
				Format:    "raw",
				SizeBytes: 80 * 1024 * 1024 * 1024,
				BusType:   "scsi",
			},
		},
		NICs: []MigrationNICInfo{
			{
				Index:       0,
				Name:        "net0",
				Model:       "virtio",
				MACAddress:  mac,
				NetworkName: "vmbr0",
				VLANTag:     10,
			},
		},
		MACAddress:  mac,
		VLANTag:     10,
		NetworkName: "vmbr0",
	}, nil
}

func (s *SimulatorDriver) ListMigrationStorages(ctx context.Context, cluster *models.Cluster, node *models.Node) ([]TargetStorageInfo, error) {
	if cluster != nil && cluster.Type == models.HypervisorVMware {
		return []TargetStorageInfo{
			{
				ID:      "datastore-101",
				Name:    "SAN-VMFS-NVMe-01",
				Type:    "VMFS",
				TotalGB: 4096.0,
				FreeGB:  2910.5,
				Active:  true,
			},
			{
				ID:      "datastore-102",
				Name:    "SAN-FC-Tier1",
				Type:    "VMFS",
				TotalGB: 8192.0,
				FreeGB:  5420.25,
				Active:  true,
			},
			{
				ID:      "datastore-103",
				Name:    "NFS-Shared-01",
				Type:    "NFS",
				TotalGB: 2048.0,
				FreeGB:  1650.0,
				Active:  true,
			},
		}, nil
	}

	return []TargetStorageInfo{
		{
			ID:      "san-lvm-thin",
			Name:    "san-lvm-thin",
			Type:    "lvmthin",
			TotalGB: 4096.0,
			FreeGB:  2850.75,
			Active:  true,
		},
		{
			ID:      "ceph-rbd-pool",
			Name:    "ceph-rbd-pool",
			Type:    "rbd",
			TotalGB: 8192.0,
			FreeGB:  6120.0,
			Active:  true,
		},
		{
			ID:      "zfs-nvme-01",
			Name:    "zfs-nvme-01",
			Type:    "zfspool",
			TotalGB: 2048.0,
			FreeGB:  1420.5,
			Active:  true,
		},
	}, nil
}

func (s *SimulatorDriver) ListMigrationNetworks(ctx context.Context, cluster *models.Cluster, node *models.Node) ([]TargetNetworkInfo, error) {
	if cluster != nil && cluster.Type == models.HypervisorVMware {
		return []TargetNetworkInfo{
			{ID: "network-10", Name: "VM Network", Type: "STANDARD_PORTGROUP"},
			{ID: "network-20", Name: "VLAN-10-Production", Type: "DISTRIBUTED_PORTGROUP"},
			{ID: "network-30", Name: "VLAN-20-DMZ", Type: "DISTRIBUTED_PORTGROUP"},
		}, nil
	}

	return []TargetNetworkInfo{
		{ID: "vmbr0", Name: "vmbr0", Type: "bridge"},
		{ID: "vmbr1", Name: "vmbr1", Type: "bridge"},
		{ID: "vmbr100", Name: "vmbr100", Type: "OVSBridge"},
	}, nil
}

func (s *SimulatorDriver) CreateMigrationSnapshot(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int, snapName string) (string, error) {
	if strings.TrimSpace(snapName) == "" {
		snapName = fmt.Sprintf("mig-%d", time.Now().Unix())
	}
	return fmt.Sprintf("sim-snap-%d-%s", vmid, snapName), nil
}

func (s *SimulatorDriver) RemoveMigrationSnapshot(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int, snapName string) error {
	return nil
}

func (s *SimulatorDriver) QueryChangedDiskAreas(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int, snapRef string, diskIndex int, changeID string) ([]CBTExtent, string, error) {
	const block4MB int64 = 4 * 1024 * 1024
	if strings.TrimSpace(changeID) == "" || strings.TrimSpace(changeID) == "*" {
		// Full pre-seed allocated extents
		extents := []CBTExtent{
			{StartOffset: 0, Length: 16 * block4MB},
			{StartOffset: 32 * block4MB, Length: 24 * block4MB},
			{StartOffset: 128 * block4MB, Length: 8 * block4MB},
		}
		nextID := fmt.Sprintf("52 1a 2b 3c-sim-cbt-%d-pass1", vmid)
		return extents, nextID, nil
	}

	// Incremental delta extents changed since previous changeID
	extents := []CBTExtent{
		{StartOffset: 4 * block4MB, Length: 2 * block4MB},
		{StartOffset: 40 * block4MB, Length: block4MB},
	}
	nextID := fmt.Sprintf("52 1a 2b 3c-sim-cbt-%d-delta-%d", vmid, time.Now().Unix())
	return extents, nextID, nil
}

func (s *SimulatorDriver) AttachDiskToWorker(ctx context.Context, cluster *models.Cluster, node *models.Node, workerVMID int, diskPath string, readOnly bool) (string, error) {
	if cluster != nil && cluster.Type == models.HypervisorVMware {
		return "2001", nil
	}
	return "scsi1", nil
}

func (s *SimulatorDriver) DetachDiskFromWorker(ctx context.Context, cluster *models.Cluster, node *models.Node, workerVMID int, slot string) error {
	return nil
}

func (s *SimulatorDriver) ProvisionMigrationTargetVM(ctx context.Context, cluster *models.Cluster, node *models.Node, plan TargetVMProvisionPlan) (int, []string, error) {
	r := rand.New(rand.NewSource(time.Now().UnixNano()))
	diskSizes := plan.DiskSizesGB
	if len(diskSizes) == 0 {
		diskSizes = []int{50}
	}

	if cluster != nil && cluster.Type == models.HypervisorVMware {
		vmid := 2000 + r.Intn(7000)
		storage := plan.Storage
		if storage == "" {
			storage = "SAN-VMFS-NVMe-01"
		}
		paths := make([]string, 0, len(diskSizes))
		for i := range diskSizes {
			if i == 0 {
				paths = append(paths, fmt.Sprintf("[%s] %s/%s.vmdk", storage, plan.Name, plan.Name))
			} else {
				paths = append(paths, fmt.Sprintf("[%s] %s/%s_%d.vmdk", storage, plan.Name, plan.Name, i))
			}
		}
		return vmid, paths, nil
	}

	vmid := 300 + r.Intn(600)
	storage := plan.Storage
	if storage == "" {
		storage = "san-lvm-thin"
	}
	paths := make([]string, 0, len(diskSizes))
	for i := range diskSizes {
		paths = append(paths, fmt.Sprintf("%s:vm-%d-disk-%d", storage, vmid, i))
	}
	return vmid, paths, nil
}

func (s *SimulatorDriver) ImportFromESXiNative(
	ctx context.Context,
	targetCluster *models.Cluster,
	targetNode *models.Node,
	esxiHost, esxiUser, esxiPass, sourceVMName string,
	plan TargetVMProvisionPlan,
	onProgress func(MigrationProgressUpdate),
) (int, error) {
	totalGB := 0
	for _, sz := range plan.DiskSizesGB {
		totalGB += sz
	}
	if totalGB <= 0 {
		totalGB = 50
	}
	totalBytes := int64(totalGB) * 1024 * 1024 * 1024

	steps := []struct {
		phase string
		pct   float64
		speed float64
		msg   string
	}{
		{"REGISTERING_ESXI", 0.0, 0.0, fmt.Sprintf("Simulated ESXi storage registered for %s", esxiHost)},
		{"DISCOVERING", 0.05, 0.0, fmt.Sprintf("Discovered VMDK disks for '%s'", sourceVMName)},
		{"IMPORTING", 0.35, 320.5, "Streaming disk blocks (35%)"},
		{"IMPORTING", 0.70, 345.2, "Streaming disk blocks (70%)"},
		{"IMPORTING", 1.00, 358.0, "Finalizing imported SAN volume (100%)"},
		{"COMPLETED", 1.00, 340.0, fmt.Sprintf("Simulated native ESXi import complete for '%s'", plan.Name)},
	}

	for _, st := range steps {
		if err := ctx.Err(); err != nil {
			return 0, err
		}
		if onProgress != nil {
			onProgress(MigrationProgressUpdate{
				Phase:            st.phase,
				BytesTransferred: int64(float64(totalBytes) * st.pct),
				BytesTotal:       totalBytes,
				SpeedMBps:        st.speed,
				Message:          st.msg,
			})
		}
		select {
		case <-ctx.Done():
			return 0, ctx.Err()
		case <-time.After(10 * time.Millisecond):
		}
	}

	vmid := 300 + int(time.Now().UnixNano()%600)
	return vmid, nil
}

func (s *SimulatorDriver) AcquireVMDKUploadLease(ctx context.Context, cluster *models.Cluster, node *models.Node, plan TargetVMProvisionPlan) (string, string, error) {
	leaseID := fmt.Sprintf("sim-nfc-lease-%d", time.Now().UnixNano()%100000)
	uploadURL := fmt.Sprintf("https://sim-vcenter.local/nfc/%s/disk-0.vmdk", leaseID)
	return leaseID, uploadURL, nil
}

func (s *SimulatorDriver) CompleteVMDKUploadLease(ctx context.Context, cluster *models.Cluster, leaseID string, abort bool) error {
	return nil
}
