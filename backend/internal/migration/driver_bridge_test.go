package migration

import (
	"context"
	"testing"

	"iaas-dashboard/internal/drivers"
	"iaas-dashboard/internal/models"
)

func TestDriverAdapter_BridgesSimulatorMigrationDriver(t *testing.T) {
	sim := drivers.NewSimulatorDriver()
	adapter := NewDriverAdapter(sim, true)

	// SimulatorDriver must NOT report as a live hypervisor driver
	if adapter.IsLiveDriver() {
		t.Fatalf("expected IsLiveDriver() == false for SimulatorDriver")
	}

	ctx := context.Background()
	pveCluster := &models.Cluster{ID: "pve-1", Name: "Proxmox SAN", Type: models.HypervisorProxmox}
	vmwCluster := &models.Cluster{ID: "vmw-1", Name: "VMware vSphere", Type: models.HypervisorVMware}
	pveNode := &models.Node{ID: "pve-n1", ClusterID: "pve-1", Name: "pve01"}
	vmwNode := &models.Node{ID: "vmw-n1", ClusterID: "vmw-1", Name: "esxi01"}

	spec, err := adapter.InspectVMForMigration(ctx, pveCluster, pveNode, 101)
	if err != nil || spec == nil {
		t.Fatalf("InspectVMForMigration via bridge failed: spec=%v err=%v", spec, err)
	}
	if spec.BIOSMode != "uefi" || len(spec.Disks) == 0 || spec.Disks[0].Storage != "san-lvm-thin" {
		t.Fatalf("unexpected bridged spec from SimulatorDriver: %+v", spec)
	}

	storages, err := adapter.ListMigrationStorages(ctx, vmwCluster, vmwNode)
	if err != nil || len(storages) < 2 {
		t.Fatalf("ListMigrationStorages via bridge failed: len=%d err=%v", len(storages), err)
	}

	networks, err := adapter.ListMigrationNetworks(ctx, vmwCluster, vmwNode)
	if err != nil || len(networks) < 2 {
		t.Fatalf("ListMigrationNetworks via bridge failed: len=%d err=%v", len(networks), err)
	}

	extents, nextID, err := adapter.QueryChangedDiskAreas(ctx, vmwCluster, vmwNode, 101, "snap-1", 0, "*")
	if err != nil || len(extents) == 0 || nextID == "" {
		t.Fatalf("QueryChangedDiskAreas via bridge failed: extents=%d nextID=%q err=%v", len(extents), nextID, err)
	}

	var progressCount int
	importedVMID, err := adapter.ImportFromESXiNative(ctx, pveCluster, pveNode, "esxi.local", "root", "pass", "vm-101", TargetVMProvisionPlan{
		Name:        "vm-101",
		Storage:     "san-lvm-thin",
		DiskSizesGB: []int{40},
	}, func(u ProgressUpdate) {
		progressCount++
	})
	if err != nil || importedVMID <= 0 || progressCount == 0 {
		t.Fatalf("ImportFromESXiNative via bridge failed: vmid=%d progress=%d err=%v", importedVMID, progressCount, err)
	}
}

func TestDriverAdapter_MarksProxmoxAndVMwareAsLiveWhenNotSimulator(t *testing.T) {
	pve := drivers.NewProxmoxDriver("https://pve.local:8006", "root@pam!tok", "secret", true)
	pveAdapter := NewDriverAdapter(pve, false)
	if !pveAdapter.IsLiveDriver() {
		t.Fatalf("expected ProxmoxDriver with simulator=false to report IsLiveDriver() == true")
	}
	if NewDriverAdapter(pve, true).IsLiveDriver() {
		t.Fatalf("expected ProxmoxDriver with simulator=true to report IsLiveDriver() == false")
	}

	vmw := drivers.NewVMwareDriver("https://vcenter.local", "admin", "secret", true, "DC1")
	vmwAdapter := NewDriverAdapter(vmw, false)
	if !vmwAdapter.IsLiveDriver() {
		t.Fatalf("expected VMwareDriver with simulator=false to report IsLiveDriver() == true")
	}
}
