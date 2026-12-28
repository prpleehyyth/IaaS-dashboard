package migration

import (
	"context"

	"iaas-dashboard/internal/drivers"
	"iaas-dashboard/internal/models"
)

// DriversMigrationBridge adapts a drivers.HypervisorDriver that implements
// drivers.MigrationDriver (ProxmoxDriver, VMwareDriver, SimulatorDriver)
// into the control-plane MigrationHypervisor interface.
type DriversMigrationBridge struct {
	base drivers.HypervisorDriver
	md   drivers.MigrationDriver
	live bool
}

var _ MigrationHypervisor = (*DriversMigrationBridge)(nil)

// NewDriversMigrationBridge wraps a MigrationDriver-capable HypervisorDriver.
func NewDriversMigrationBridge(base drivers.HypervisorDriver, md drivers.MigrationDriver, live bool) *DriversMigrationBridge {
	return &DriversMigrationBridge{
		base: base,
		md:   md,
		live: live,
	}
}

func (b *DriversMigrationBridge) IsLiveDriver() bool {
	return b.live
}

func (b *DriversMigrationBridge) InspectVMForMigration(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int) (*VMSpec, error) {
	spec, err := b.md.InspectVMForMigration(ctx, cluster, node, vmid)
	if err != nil || spec == nil {
		return nil, err
	}

	disks := make([]DiskInfo, 0, len(spec.Disks))
	for _, d := range spec.Disks {
		disks = append(disks, DiskInfo{
			Index:     d.Index,
			Path:      d.Path,
			Storage:   d.Storage,
			Format:    d.Format,
			SizeBytes: d.SizeBytes,
			BusType:   d.BusType,
		})
	}

	nics := make([]NICInfo, 0, len(spec.NICs))
	for _, n := range spec.NICs {
		nics = append(nics, NICInfo{
			Index:      n.Index,
			Name:       n.Name,
			Bridge:     n.NetworkName,
			PortGroup:  n.NetworkName,
			VLANTag:    n.VLANTag,
			MACAddress: n.MACAddress,
			Model:      n.Model,
		})
	}

	return &VMSpec{
		VMID:           spec.VMID,
		Name:           spec.Name,
		HypervisorType: spec.HypervisorType,
		CPUCores:       spec.CPUCores,
		Sockets:        1,
		RAMMB:          spec.RAMMB,
		BIOSMode:       spec.BIOSMode,
		CPUModel:       "host",
		OSType:         spec.OSType,
		Disks:          disks,
		NICs:           nics,
		MACAddress:     spec.MACAddress,
		VLANTag:        spec.VLANTag,
		NetworkName:    spec.NetworkName,
	}, nil
}

func (b *DriversMigrationBridge) ListMigrationStorages(ctx context.Context, cluster *models.Cluster, node *models.Node) ([]StorageInfo, error) {
	raw, err := b.md.ListMigrationStorages(ctx, cluster, node)
	if err != nil {
		return nil, err
	}
	out := make([]StorageInfo, 0, len(raw))
	for _, st := range raw {
		out = append(out, StorageInfo{
			ID:      st.ID,
			Name:    st.Name,
			Type:    st.Type,
			TotalGB: st.TotalGB,
			FreeGB:  st.FreeGB,
			Active:  st.Active,
		})
	}
	return out, nil
}

func (b *DriversMigrationBridge) ListMigrationNetworks(ctx context.Context, cluster *models.Cluster, node *models.Node) ([]NetworkInfo, error) {
	raw, err := b.md.ListMigrationNetworks(ctx, cluster, node)
	if err != nil {
		return nil, err
	}
	out := make([]NetworkInfo, 0, len(raw))
	for _, nw := range raw {
		out = append(out, NetworkInfo{
			ID:   nw.ID,
			Name: nw.Name,
			Type: nw.Type,
		})
	}
	return out, nil
}

func (b *DriversMigrationBridge) CreateMigrationSnapshot(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int, snapName string) (string, error) {
	return b.md.CreateMigrationSnapshot(ctx, cluster, node, vmid, snapName)
}

func (b *DriversMigrationBridge) RemoveMigrationSnapshot(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int, snapName string) error {
	return b.md.RemoveMigrationSnapshot(ctx, cluster, node, vmid, snapName)
}

func (b *DriversMigrationBridge) QueryChangedDiskAreas(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int, snapRef string, diskIndex int, changeID string) ([]CBTExtent, string, error) {
	raw, nextChangeID, err := b.md.QueryChangedDiskAreas(ctx, cluster, node, vmid, snapRef, diskIndex, changeID)
	if err != nil {
		return nil, nextChangeID, err
	}
	out := make([]CBTExtent, 0, len(raw))
	for _, e := range raw {
		out = append(out, CBTExtent{
			StartOffset: e.StartOffset,
			Length:      e.Length,
		})
	}
	return out, nextChangeID, nil
}

func (b *DriversMigrationBridge) AttachDiskToWorker(ctx context.Context, cluster *models.Cluster, node *models.Node, workerVMID int, diskPath string, readOnly bool) (string, error) {
	return b.md.AttachDiskToWorker(ctx, cluster, node, workerVMID, diskPath, readOnly)
}

func (b *DriversMigrationBridge) DetachDiskFromWorker(ctx context.Context, cluster *models.Cluster, node *models.Node, workerVMID int, slot string) error {
	return b.md.DetachDiskFromWorker(ctx, cluster, node, workerVMID, slot)
}

func toDriverProvisionPlan(plan TargetVMProvisionPlan) drivers.TargetVMProvisionPlan {
	return drivers.TargetVMProvisionPlan{
		Name:        plan.Name,
		CPUCores:    plan.CPUCores,
		RAMMB:       plan.RAMMB,
		BIOSMode:    plan.BIOSMode,
		OSType:      plan.OSType,
		Storage:     plan.Storage,
		DiskBus:     plan.DiskBus,
		NetworkName: plan.NetworkName,
		VLANTag:     plan.VLANTag,
		MACAddress:  plan.MACAddress,
		DiskSizesGB: plan.DiskSizesGB,
	}
}

func (b *DriversMigrationBridge) ProvisionMigrationTargetVM(ctx context.Context, cluster *models.Cluster, node *models.Node, plan TargetVMProvisionPlan) (int, []string, error) {
	return b.md.ProvisionMigrationTargetVM(ctx, cluster, node, toDriverProvisionPlan(plan))
}

func (b *DriversMigrationBridge) ImportFromESXiNative(ctx context.Context, targetCluster *models.Cluster, targetNode *models.Node, esxiHost, esxiUser, esxiPass, sourceVMName string, plan TargetVMProvisionPlan, onProgress func(ProgressUpdate)) (int, error) {
	var cb func(drivers.MigrationProgressUpdate)
	if onProgress != nil {
		cb = func(u drivers.MigrationProgressUpdate) {
			onProgress(ProgressUpdate{
				Phase:            u.Phase,
				BytesTransferred: u.BytesTransferred,
				BytesTotal:       u.BytesTotal,
				SpeedMBps:        u.SpeedMBps,
				Message:          u.Message,
			})
		}
	}
	return b.md.ImportFromESXiNative(ctx, targetCluster, targetNode, esxiHost, esxiUser, esxiPass, sourceVMName, toDriverProvisionPlan(plan), cb)
}

func (b *DriversMigrationBridge) AcquireVMDKUploadLease(ctx context.Context, cluster *models.Cluster, node *models.Node, plan TargetVMProvisionPlan) (string, string, error) {
	return b.md.AcquireVMDKUploadLease(ctx, cluster, node, toDriverProvisionPlan(plan))
}

func (b *DriversMigrationBridge) CompleteVMDKUploadLease(ctx context.Context, cluster *models.Cluster, leaseID string, abort bool) error {
	return b.md.CompleteVMDKUploadLease(ctx, cluster, leaseID, abort)
}

func (b *DriversMigrationBridge) StopVM(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int, force bool) error {
	if b.base != nil {
		return b.base.StopVM(ctx, cluster, node, vmid, force)
	}
	return nil
}

func (b *DriversMigrationBridge) StartVM(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int) error {
	if b.base != nil {
		return b.base.StartVM(ctx, cluster, node, vmid)
	}
	return nil
}

func (b *DriversMigrationBridge) DeleteVM(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int) error {
	if b.base != nil {
		return b.base.DeleteVM(ctx, cluster, node, vmid)
	}
	return nil
}

func (b *DriversMigrationBridge) GetVMTelemetry(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int, vm *models.VirtualMachine) (*models.VMTelemetry, error) {
	if b.base != nil {
		return b.base.GetVMTelemetry(ctx, cluster, node, vmid, vm)
	}
	return &models.VMTelemetry{Status: string(models.VMStatusRunning)}, nil
}
