package drivers

import (
	"context"
	"encoding/xml"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"iaas-dashboard/internal/models"
)

func TestProxmoxInspectVMForMigration(t *testing.T) {
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api2/json/nodes/pve01/qemu/105/config" {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{
			"data": {
				"name": "prod-erp-db",
				"cores": 4,
				"sockets": 2,
				"memory": 16384,
				"bios": "ovmf",
				"ostype": "l26",
				"scsi0": "san-lvm-thin:vm-105-disk-0,size=100G,discard=on",
				"virtio1": "ceph-rbd:vm-105-disk-1,size=51200M,format=raw",
				"ide2": "local:iso/ubuntu-24.04.iso,media=cdrom",
				"ide0": "local-lvm:vm-105-cloudinit,media=cdrom",
				"net0": "virtio=bc:24:11:aa:bb:cc,bridge=vmbr0,tag=20,firewall=1"
			}
		}`)
	}))
	defer ts.Close()

	drv := NewProxmoxDriver(ts.URL, "root@pam!mig", "secret", true)
	spec, err := drv.InspectVMForMigration(context.Background(), &models.Cluster{ID: "pve-c1"}, &models.Node{ID: "pve01"}, 105)
	if err != nil {
		t.Fatalf("InspectVMForMigration failed: %v", err)
	}

	if spec.Name != "prod-erp-db" {
		t.Fatalf("expected name prod-erp-db, got %q", spec.Name)
	}
	if spec.CPUCores != 8 {
		t.Fatalf("expected 8 total vCPUs (4 cores * 2 sockets), got %d", spec.CPUCores)
	}
	if spec.RAMMB != 16384 {
		t.Fatalf("expected 16384 MB RAM, got %d", spec.RAMMB)
	}
	if spec.BIOSMode != "uefi" {
		t.Fatalf("expected uefi BIOSMode for ovmf, got %q", spec.BIOSMode)
	}
	if len(spec.Disks) != 2 {
		t.Fatalf("expected 2 data disks (excluding cdrom/cloudinit), got %d: %+v", len(spec.Disks), spec.Disks)
	}
	if spec.Disks[0].Storage != "san-lvm-thin" || spec.Disks[0].SizeBytes != 100*1024*1024*1024 || spec.Disks[0].BusType != "scsi" {
		t.Fatalf("unexpected disk 0: %+v", spec.Disks[0])
	}
	if spec.Disks[1].Storage != "ceph-rbd" || spec.Disks[1].SizeBytes != 51200*1024*1024 || spec.Disks[1].BusType != "virtio" {
		t.Fatalf("unexpected disk 1: %+v", spec.Disks[1])
	}
	if spec.MACAddress != "BC:24:11:AA:BB:CC" || spec.NetworkName != "vmbr0" || spec.VLANTag != 20 {
		t.Fatalf("unexpected NIC parsed: mac=%q net=%q vlan=%d", spec.MACAddress, spec.NetworkName, spec.VLANTag)
	}
}

func TestProxmoxListStoragesAndNetworks(t *testing.T) {
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api2/json/nodes/pve01/storage":
			_, _ = io.WriteString(w, `{
				"data": [
					{"storage":"san-lvm","type":"lvmthin","content":"images,rootdir","total":4398046511104,"avail":2199023255552,"active":1},
					{"storage":"local","type":"dir","content":"iso,vztmpl","total":107374182400,"avail":53687091200,"active":1},
					{"storage":"offline-nfs","type":"nfs","content":"images","total":107374182400,"avail":53687091200,"active":0}
				]
			}`)
		case "/api2/json/nodes/pve01/network":
			_, _ = io.WriteString(w, `{
				"data": [
					{"iface":"eno1","type":"eth"},
					{"iface":"vmbr0","type":"bridge"},
					{"iface":"vmbr10","type":"OVSBridge"}
				]
			}`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer ts.Close()

	drv := NewProxmoxDriver(ts.URL, "root@pam!mig", "secret", true)
	storages, err := drv.ListMigrationStorages(context.Background(), nil, &models.Node{ID: "pve01"})
	if err != nil {
		t.Fatalf("ListMigrationStorages failed: %v", err)
	}
	if len(storages) != 1 || storages[0].ID != "san-lvm" || storages[0].TotalGB != 4096 || storages[0].FreeGB != 2048 {
		t.Fatalf("unexpected storages: %+v", storages)
	}

	nets, err := drv.ListMigrationNetworks(context.Background(), nil, &models.Node{ID: "pve01"})
	if err != nil {
		t.Fatalf("ListMigrationNetworks failed: %v", err)
	}
	if len(nets) != 2 || nets[0].ID != "vmbr0" || nets[1].ID != "vmbr10" {
		t.Fatalf("unexpected networks: %+v", nets)
	}
}

func TestProxmoxWorkerAttachDetachAndProvision(t *testing.T) {
	var mu sync.Mutex
	attachedSlot := ""
	attachedValue := ""
	detachedSlot := ""
	provisionedForm := ""

	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/api2/json/nodes/pve01/qemu/900/config":
			_, _ = io.WriteString(w, `{"data":{"scsi0":"local-lvm:vm-900-disk-0,size=16G","scsi1":"san-lvm:vm-101-disk-0"}}`)
		case r.Method == http.MethodPut && r.URL.Path == "/api2/json/nodes/pve01/qemu/900/config":
			_ = r.ParseForm()
			mu.Lock()
			if v := r.FormValue("scsi2"); v != "" {
				attachedSlot = "scsi2"
				attachedValue = v
			}
			if d := r.FormValue("delete"); d != "" {
				detachedSlot = d
			}
			mu.Unlock()
			_, _ = io.WriteString(w, `{"data":null}`)
		case r.Method == http.MethodGet && r.URL.Path == "/api2/json/cluster/nextid":
			_, _ = io.WriteString(w, `{"data":"305"}`)
		case r.Method == http.MethodPost && r.URL.Path == "/api2/json/nodes/pve01/qemu":
			body, _ := io.ReadAll(r.Body)
			mu.Lock()
			provisionedForm = string(body)
			mu.Unlock()
			_, _ = io.WriteString(w, `{"data":"UPID:pve01:00001:00001:66000000:qmcreate:305:root@pam:"}`)
		case r.Method == http.MethodGet && strings.Contains(r.URL.Path, "/tasks/") && strings.HasSuffix(r.URL.Path, "/status"):
			_, _ = io.WriteString(w, `{"data":{"status":"stopped","exitstatus":"OK"}}`)
		case r.Method == http.MethodGet && r.URL.Path == "/api2/json/nodes/pve01/qemu/305/config":
			_, _ = io.WriteString(w, `{"data":{"name":"migrated-app","bios":"ovmf","scsi0":"san-lvm:vm-305-disk-0,size=80G","scsi1":"san-lvm:vm-305-disk-1,size=40G"}}`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer ts.Close()

	drv := NewProxmoxDriver(ts.URL, "root@pam!mig", "secret", true)
	node := &models.Node{ID: "pve01"}

	// Attach should skip scsi0 (root) and scsi1 (occupied) and pick scsi2 with ,ro=1
	slot, err := drv.AttachDiskToWorker(context.Background(), nil, node, 900, "san-lvm:vm-105-disk-0", true)
	if err != nil {
		t.Fatalf("AttachDiskToWorker failed: %v", err)
	}
	if slot != "scsi2" {
		t.Fatalf("expected slot scsi2, got %q", slot)
	}
	if attachedSlot != "scsi2" || attachedValue != "san-lvm:vm-105-disk-0,ro=1" {
		t.Fatalf("unexpected attach params: slot=%q val=%q", attachedSlot, attachedValue)
	}

	// Detaching scsi0 must be refused
	if err := drv.DetachDiskFromWorker(context.Background(), nil, node, 900, "scsi0"); err == nil {
		t.Fatal("expected error when attempting to detach boot slot scsi0")
	}

	// Detach scsi2
	if err := drv.DetachDiskFromWorker(context.Background(), nil, node, 900, "scsi2"); err != nil {
		t.Fatalf("DetachDiskFromWorker failed: %v", err)
	}
	if detachedSlot != "scsi2" {
		t.Fatalf("expected delete=scsi2, got %q", detachedSlot)
	}

	// Provision target VM with UEFI -> verify ovmf + efidisk0 + q35
	vmid, disks, err := drv.ProvisionMigrationTargetVM(context.Background(), nil, node, TargetVMProvisionPlan{
		Name:        "migrated-app",
		CPUCores:    4,
		RAMMB:       8192,
		BIOSMode:    "uefi",
		OSType:      "ubuntu",
		Storage:     "san-lvm",
		DiskBus:     "scsi",
		NetworkName: "vmbr0",
		VLANTag:     30,
		MACAddress:  "00:50:56:11:22:33",
		DiskSizesGB: []int{80, 40},
	})
	if err != nil {
		t.Fatalf("ProvisionMigrationTargetVM failed: %v", err)
	}
	if vmid != 305 || len(disks) != 2 {
		t.Fatalf("unexpected provision result: vmid=%d disks=%v", vmid, disks)
	}
	if !strings.Contains(provisionedForm, "bios=ovmf") || !strings.Contains(provisionedForm, "efidisk0=san-lvm") || !strings.Contains(provisionedForm, "tag%3D30") {
		t.Fatalf("expected ovmf, efidisk0, and VLAN tag in form: %s", provisionedForm)
	}
}

func TestProxmoxImportFromESXiNative(t *testing.T) {
	var mu sync.Mutex
	registeredESXi := ""
	cleanedUpESXi := ""
	importFromSeen := false
	pollCount := 0

	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/api2/json/storage":
			_ = r.ParseForm()
			mu.Lock()
			registeredESXi = r.FormValue("storage")
			mu.Unlock()
			if r.FormValue("type") != "esxi" {
				t.Errorf("expected storage type=esxi, got %q", r.FormValue("type"))
			}
			_, _ = io.WriteString(w, `{"data":null}`)
		case r.Method == http.MethodGet && strings.Contains(r.URL.Path, "/storage/esxi-mig-") && strings.HasSuffix(r.URL.Path, "/content"):
			mu.Lock()
			stID := registeredESXi
			mu.Unlock()
			_, _ = fmt.Fprintf(w, `{"data":[{"volid":"%s:ha-datacenter/SAN-01/app-server/app-server.vmdk","format":"vmdk","size":53687091200}]}`, stID)
		case r.Method == http.MethodGet && r.URL.Path == "/api2/json/cluster/nextid":
			_, _ = io.WriteString(w, `{"data":"401"}`)
		case r.Method == http.MethodPost && r.URL.Path == "/api2/json/nodes/pve01/qemu":
			_ = r.ParseForm()
			if strings.Contains(r.FormValue("scsi0"), "import-from=") {
				mu.Lock()
				importFromSeen = true
				mu.Unlock()
			}
			_, _ = io.WriteString(w, `{"data":"UPID:pve01:00002:00002:66000001:qmcreate:401:root@pam:"}`)
		case r.Method == http.MethodGet && strings.HasSuffix(r.URL.Path, "/status"):
			mu.Lock()
			pollCount++
			cur := pollCount
			mu.Unlock()
			if cur == 1 {
				_, _ = io.WriteString(w, `{"data":{"status":"running"}}`)
			} else {
				_, _ = io.WriteString(w, `{"data":{"status":"stopped","exitstatus":"OK"}}`)
			}
		case r.Method == http.MethodGet && strings.HasSuffix(r.URL.Path, "/log"):
			_, _ = io.WriteString(w, `{"data":[{"n":1,"t":"transferred 25.0 GiB of 50.0 GiB (50.00%)"}]}`)
		case r.Method == http.MethodDelete && strings.HasPrefix(r.URL.Path, "/api2/json/storage/esxi-mig-"):
			mu.Lock()
			cleanedUpESXi = strings.TrimPrefix(r.URL.Path, "/api2/json/storage/")
			mu.Unlock()
			_, _ = io.WriteString(w, `{"data":null}`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer ts.Close()

	drv := NewProxmoxDriver(ts.URL, "root@pam!mig", "secret", true)
	var updates []MigrationProgressUpdate
	vmid, err := drv.ImportFromESXiNative(
		context.Background(),
		&models.Cluster{ID: "pve-c1"},
		&models.Node{ID: "pve01"},
		"192.168.10.11", "root", "esxi-pass", "app-server",
		TargetVMProvisionPlan{
			Name:        "app-server",
			CPUCores:    4,
			RAMMB:       8192,
			BIOSMode:    "uefi",
			OSType:      "ubuntu",
			Storage:     "san-lvm",
			DiskBus:     "scsi",
			NetworkName: "vmbr0",
		},
		func(u MigrationProgressUpdate) {
			updates = append(updates, u)
		},
	)
	if err != nil {
		t.Fatalf("ImportFromESXiNative failed: %v", err)
	}
	if vmid != 401 {
		t.Fatalf("expected imported VMID 401, got %d", vmid)
	}
	if !importFromSeen {
		t.Fatal("expected import-from= parameter in Proxmox create request")
	}
	if registeredESXi == "" || cleanedUpESXi != registeredESXi {
		t.Fatalf("expected temporary ESXi storage %q to be deleted, got cleanup %q", registeredESXi, cleanedUpESXi)
	}
	if len(updates) < 3 {
		t.Fatalf("expected progress callbacks during import, got %d updates", len(updates))
	}
}

func TestVMwareGenerateOVFDescriptor(t *testing.T) {
	// Case 1: Linux UEFI + PVSCSI + Preserved MAC
	ovfLinux, err := GenerateOVFDescriptor(TargetVMProvisionPlan{
		Name:        "linux-web-01",
		CPUCores:    4,
		RAMMB:       8192,
		BIOSMode:    "uefi",
		OSType:      "Ubuntu 24.04",
		DiskBus:     "pvscsi",
		NetworkName: "VLAN-10-Prod",
		MACAddress:  "bc:24:11:aa:bb:cc",
		DiskSizesGB: []int{80, 120},
	})
	if err != nil {
		t.Fatalf("GenerateOVFDescriptor linux failed: %v", err)
	}
	// Must parse as valid XML
	var dummy interface{}
	if err := xml.Unmarshal([]byte(ovfLinux), &dummy); err != nil {
		t.Fatalf("generated OVF is not valid XML: %v", err)
	}
	for _, mustContain := range []string{
		`streamOptimized`,
		`ovf:capacity="80"`,
		`ovf:capacity="120"`,
		`vmw:key="firmware" vmw:value="efi"`,
		`<rasd:ResourceSubType>VirtualSCSI</rasd:ResourceSubType>`,
		`<rasd:Address>BC:24:11:AA:BB:CC</rasd:Address>`,
		`<rasd:Connection>VLAN-10-Prod</rasd:Connection>`,
	} {
		if !strings.Contains(ovfLinux, mustContain) {
			t.Errorf("Linux OVF missing %q", mustContain)
		}
	}

	// Case 2: Windows BIOS + LSI Logic SAS
	ovfWin, err := GenerateOVFDescriptor(TargetVMProvisionPlan{
		Name:        "win-ad-01",
		CPUCores:    2,
		RAMMB:       4096,
		BIOSMode:    "bios",
		OSType:      "Windows Server 2022",
		DiskBus:     "lsilogicsas",
		NetworkName: "VM Network",
		DiskSizesGB: []int{100},
	})
	if err != nil {
		t.Fatalf("GenerateOVFDescriptor windows failed: %v", err)
	}
	if !strings.Contains(ovfWin, `vmw:key="firmware" vmw:value="bios"`) || !strings.Contains(ovfWin, `<rasd:ResourceSubType>lsilogicsas</rasd:ResourceSubType>`) {
		t.Fatalf("Windows OVF missing bios or lsilogicsas controller:\n%s", ovfWin)
	}
}

func TestVMwareParseCBTResponseXML(t *testing.T) {
	soapXML := `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/">
  <soapenv:Body>
    <QueryChangedDiskAreasResponse xmlns="urn:vim25">
      <returnval>
        <startOffset>0</startOffset>
        <length>85899345920</length>
        <changedArea>
          <start>0</start>
          <length>4194304</length>
        </changedArea>
        <changedArea>
          <start>16777216</start>
          <length>8388608</length>
        </changedArea>
      </returnval>
    </QueryChangedDiskAreasResponse>
  </soapenv:Body>
</soapenv:Envelope>`

	extents, _, err := ParseCBTResponseXML([]byte(soapXML))
	if err != nil {
		t.Fatalf("ParseCBTResponseXML failed: %v", err)
	}
	if len(extents) != 2 {
		t.Fatalf("expected 2 CBT extents, got %d", len(extents))
	}
	if extents[0].StartOffset != 0 || extents[0].Length != 4194304 {
		t.Fatalf("unexpected extent[0]: %+v", extents[0])
	}
	if extents[1].StartOffset != 16777216 || extents[1].Length != 8388608 {
		t.Fatalf("unexpected extent[1]: %+v", extents[1])
	}
}

func TestVMwareRESTAndSOAPMigrationFlow(t *testing.T) {
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/api/session":
			w.Header().Set("Content-Type", "application/json")
			_, _ = io.WriteString(w, `"mock-vc-session"`)
		case r.Method == http.MethodGet && r.URL.Path == "/api/vcenter/vm/vm-501":
			w.Header().Set("Content-Type", "application/json")
			_, _ = io.WriteString(w, `{
				"name": "vc-app-01",
				"guest_OS": "UBUNTU_64",
				"cpu": {"count": 4},
				"memory": {"size_MiB": 8192},
				"boot": {"type": "EFI"},
				"disks": {
					"2000": {
						"label": "Hard disk 1",
						"type": "SCSI",
						"capacity": 85899345920,
						"backing": {"type": "VMDK_FILE", "vmdk_file": "[SAN-VMFS-01] vc-app-01/vc-app-01.vmdk"}
					}
				},
				"nics": {
					"4000": {
						"label": "Network adapter 1",
						"type": "VMXNET3",
						"mac_address": "00:50:56:aa:bb:cc",
						"backing": {"type": "DISTRIBUTED_PORTGROUP", "network": "dvportgroup-12", "network_name": "VLAN-10-Prod"}
					}
				}
			}`)
		case r.Method == http.MethodGet && r.URL.Path == "/api/vcenter/datastore":
			w.Header().Set("Content-Type", "application/json")
			_, _ = io.WriteString(w, `[{"datastore":"datastore-10","name":"SAN-VMFS-01","type":"VMFS","capacity":4398046511104,"free_space":2199023255552}]`)
		case r.Method == http.MethodGet && r.URL.Path == "/api/vcenter/network":
			w.Header().Set("Content-Type", "application/json")
			_, _ = io.WriteString(w, `[{"network":"dvportgroup-12","name":"VLAN-10-Prod","type":"DISTRIBUTED_PORTGROUP"}]`)
		case r.Method == http.MethodGet && r.URL.Path == "/api/vcenter/resource-pool":
			w.Header().Set("Content-Type", "application/json")
			_, _ = io.WriteString(w, `[{"resource_pool":"resgroup-8","name":"Resources"}]`)
		case r.Method == http.MethodGet && r.URL.Path == "/api/vcenter/folder":
			w.Header().Set("Content-Type", "application/json")
			_, _ = io.WriteString(w, `[{"folder":"group-v4","name":"vm"}]`)
		case r.Method == http.MethodPost && r.URL.Path == "/sdk":
			bodyBytes, _ := io.ReadAll(r.Body)
			body := string(bodyBytes)
			w.Header().Set("Content-Type", "text/xml; charset=utf-8")
			switch {
			case strings.Contains(body, "RetrieveServiceContent"):
				_, _ = io.WriteString(w, `<Envelope><Body><RetrieveServiceContentResponse><returnval><sessionManager>SessionManager</sessionManager><propertyCollector>propertyCollector</propertyCollector><ovfManager>OvfManager</ovfManager><rootFolder>group-d1</rootFolder></returnval></RetrieveServiceContentResponse></Body></Envelope>`)
			case strings.Contains(body, "<vim25:Login>"):
				w.Header().Set("Set-Cookie", `vmware_soap_session="mock-soap-cookie"; Path=/`)
				_, _ = io.WriteString(w, `<Envelope><Body><LoginResponse><returnval><key>sess-1</key></returnval></LoginResponse></Body></Envelope>`)
			case strings.Contains(body, "ReconfigVM_Task"):
				_, _ = io.WriteString(w, `<Envelope><Body><ReconfigVM_TaskResponse><returnval>task-cbt</returnval></ReconfigVM_TaskResponse></Body></Envelope>`)
			case strings.Contains(body, "CreateSnapshot_Task"):
				_, _ = io.WriteString(w, `<Envelope><Body><CreateSnapshot_TaskResponse><returnval>task-snap-1</returnval></CreateSnapshot_TaskResponse></Body></Envelope>`)
			case strings.Contains(body, "RemoveSnapshot_Task"):
				_, _ = io.WriteString(w, `<Envelope><Body><RemoveSnapshot_TaskResponse><returnval>task-rmsnap-1</returnval></RemoveSnapshot_TaskResponse></Body></Envelope>`)
			case strings.Contains(body, "QueryChangedDiskAreas"):
				_, _ = io.WriteString(w, `<Envelope><Body><QueryChangedDiskAreasResponse><returnval><startOffset>0</startOffset><length>85899345920</length><changedArea><start>0</start><length>4194304</length></changedArea></returnval></QueryChangedDiskAreasResponse></Body></Envelope>`)
			case strings.Contains(body, "CreateImportSpec"):
				_, _ = io.WriteString(w, `<Envelope><Body><CreateImportSpecResponse><returnval><importSpec><entityConfig><name>mig-target</name></entityConfig></importSpec></returnval></CreateImportSpecResponse></Body></Envelope>`)
			case strings.Contains(body, "ImportVApp"):
				_, _ = io.WriteString(w, `<Envelope><Body><ImportVAppResponse><returnval>session[52a1-lease]</returnval></ImportVAppResponse></Body></Envelope>`)
			case strings.Contains(body, "HttpNfcLease"):
				if strings.Contains(body, "RetrievePropertiesEx") {
					_, _ = io.WriteString(w, `<Envelope><Body><RetrievePropertiesExResponse><returnval><objects><propSet><name>state</name><val>ready</val></propSet><propSet><name>info</name><val><deviceUrl><url>https://*/nfc/52a1/disk-0.vmdk</url></deviceUrl></val></propSet></objects></returnval></RetrievePropertiesExResponse></Body></Envelope>`)
				} else {
					_, _ = io.WriteString(w, `<Envelope><Body><HttpNfcLeaseCompleteResponse/></Body></Envelope>`)
				}
			case strings.Contains(body, "RetrievePropertiesEx"):
				_, _ = io.WriteString(w, `<Envelope><Body><RetrievePropertiesExResponse><returnval><objects><propSet><name>info.state</name><val>success</val></propSet><propSet><name>info.result</name><val>snapshot-42</val></propSet></objects></returnval></RetrievePropertiesExResponse></Body></Envelope>`)
			default:
				http.Error(w, "unexpected SOAP request: "+body, http.StatusBadRequest)
			}
		default:
			http.NotFound(w, r)
		}
	}))
	defer ts.Close()

	drv := NewVMwareDriver(ts.URL, "administrator@vsphere.local", "pass", true, "DC1")
	ctx := context.Background()

	spec, err := drv.InspectVMForMigration(ctx, nil, nil, 501)
	if err != nil {
		t.Fatalf("VMware InspectVMForMigration failed: %v", err)
	}
	if spec.BIOSMode != "uefi" || len(spec.Disks) != 1 || spec.Disks[0].Storage != "SAN-VMFS-01" || spec.MACAddress != "00:50:56:AA:BB:CC" {
		t.Fatalf("unexpected VMware spec: %+v", spec)
	}

	storages, err := drv.ListMigrationStorages(ctx, nil, nil)
	if err != nil || len(storages) != 1 || storages[0].Name != "SAN-VMFS-01" {
		t.Fatalf("unexpected VMware storages: %+v, err=%v", storages, err)
	}

	nets, err := drv.ListMigrationNetworks(ctx, nil, nil)
	if err != nil || len(nets) != 1 || nets[0].Name != "VLAN-10-Prod" {
		t.Fatalf("unexpected VMware networks: %+v, err=%v", nets, err)
	}

	snapRef, err := drv.CreateMigrationSnapshot(ctx, nil, nil, 501, "cbt-mig-1")
	if err != nil || snapRef != "snapshot-42" {
		t.Fatalf("unexpected CreateMigrationSnapshot: ref=%q err=%v", snapRef, err)
	}

	extents, nextCID, err := drv.QueryChangedDiskAreas(ctx, nil, nil, 501, snapRef, 0, "*")
	if err != nil || len(extents) != 1 || extents[0].Length != 4194304 || nextCID == "" {
		t.Fatalf("unexpected QueryChangedDiskAreas: extents=%+v nextCID=%q err=%v", extents, nextCID, err)
	}

	if err := drv.RemoveMigrationSnapshot(ctx, nil, nil, 501, snapRef); err != nil {
		t.Fatalf("RemoveMigrationSnapshot failed: %v", err)
	}

	leaseID, uploadURL, err := drv.AcquireVMDKUploadLease(ctx, nil, nil, TargetVMProvisionPlan{
		Name:        "mig-target",
		CPUCores:    2,
		RAMMB:       4096,
		BIOSMode:    "uefi",
		OSType:      "ubuntu",
		Storage:     "datastore-10",
		NetworkName: "VLAN-10-Prod",
		DiskSizesGB: []int{50},
	})
	if err != nil {
		t.Fatalf("AcquireVMDKUploadLease failed: %v", err)
	}
	if leaseID != "session[52a1-lease]" || !strings.Contains(uploadURL, "/nfc/52a1/disk-0.vmdk") || strings.Contains(uploadURL, "://*/") {
		t.Fatalf("unexpected lease result: id=%q url=%q", leaseID, uploadURL)
	}

	if err := drv.CompleteVMDKUploadLease(ctx, nil, leaseID, false); err != nil {
		t.Fatalf("CompleteVMDKUploadLease failed: %v", err)
	}
}

func TestSimulatorMigrationDriver(t *testing.T) {
	sim := NewSimulatorDriver()
	ctx := context.Background()
	pveCluster := &models.Cluster{ID: "pve-sim", Type: models.HypervisorProxmox}
	vmwCluster := &models.Cluster{ID: "vmw-sim", Type: models.HypervisorVMware}

	specPVE, err := sim.InspectVMForMigration(ctx, pveCluster, nil, 101)
	if err != nil || specPVE.HypervisorType != models.HypervisorProxmox || len(specPVE.Disks) == 0 {
		t.Fatalf("unexpected PVE sim spec: %+v err=%v", specPVE, err)
	}

	specVMW, err := sim.InspectVMForMigration(ctx, vmwCluster, nil, 501)
	if err != nil || specVMW.HypervisorType != models.HypervisorVMware || len(specVMW.Disks) == 0 {
		t.Fatalf("unexpected VMW sim spec: %+v err=%v", specVMW, err)
	}

	if st, err := sim.ListMigrationStorages(ctx, pveCluster, nil); err != nil || len(st) < 2 {
		t.Fatalf("expected PVE simulated SAN storages, got %+v err=%v", st, err)
	}
	if st, err := sim.ListMigrationStorages(ctx, vmwCluster, nil); err != nil || len(st) < 2 {
		t.Fatalf("expected VMW simulated datastores, got %+v err=%v", st, err)
	}
	if nets, err := sim.ListMigrationNetworks(ctx, pveCluster, nil); err != nil || len(nets) < 2 {
		t.Fatalf("expected PVE simulated networks, got %+v err=%v", nets, err)
	}
	if nets, err := sim.ListMigrationNetworks(ctx, vmwCluster, nil); err != nil || len(nets) < 2 {
		t.Fatalf("expected VMW simulated networks, got %+v err=%v", nets, err)
	}

	snapRef, err := sim.CreateMigrationSnapshot(ctx, vmwCluster, nil, 501, "snap-1")
	if err != nil || snapRef == "" {
		t.Fatalf("unexpected sim snapshot: %q err=%v", snapRef, err)
	}

	fullExtents, changeID1, err := sim.QueryChangedDiskAreas(ctx, vmwCluster, nil, 501, snapRef, 0, "*")
	if err != nil || len(fullExtents) < 2 || changeID1 == "" {
		t.Fatalf("unexpected full CBT extents: %+v cid=%q err=%v", fullExtents, changeID1, err)
	}
	deltaExtents, changeID2, err := sim.QueryChangedDiskAreas(ctx, vmwCluster, nil, 501, snapRef, 0, changeID1)
	if err != nil || len(deltaExtents) == 0 || changeID2 == changeID1 {
		t.Fatalf("unexpected delta CBT extents: %+v cid=%q err=%v", deltaExtents, changeID2, err)
	}
	if err := sim.RemoveMigrationSnapshot(ctx, vmwCluster, nil, 501, snapRef); err != nil {
		t.Fatalf("RemoveMigrationSnapshot failed: %v", err)
	}

	slot, err := sim.AttachDiskToWorker(ctx, pveCluster, nil, 900, "san-lvm-thin:vm-101-disk-0", true)
	if err != nil || slot != "scsi1" {
		t.Fatalf("unexpected sim attach: slot=%q err=%v", slot, err)
	}
	if err := sim.DetachDiskFromWorker(ctx, pveCluster, nil, 900, slot); err != nil {
		t.Fatalf("sim detach failed: %v", err)
	}

	vmid, diskPaths, err := sim.ProvisionMigrationTargetVM(ctx, pveCluster, nil, TargetVMProvisionPlan{
		Name:        "sim-target",
		DiskSizesGB: []int{50, 100},
	})
	if err != nil || vmid <= 0 || len(diskPaths) != 2 {
		t.Fatalf("unexpected sim provision: vmid=%d paths=%v err=%v", vmid, diskPaths, err)
	}

	var progressCount int
	importedVMID, err := sim.ImportFromESXiNative(ctx, pveCluster, nil, "10.0.0.10", "root", "pass", "vm-1", TargetVMProvisionPlan{
		Name:        "imported-sim",
		DiskSizesGB: []int{60},
	}, func(u MigrationProgressUpdate) {
		progressCount++
	})
	if err != nil || importedVMID <= 0 || progressCount < 4 {
		t.Fatalf("unexpected sim ESXi import: vmid=%d updates=%d err=%v", importedVMID, progressCount, err)
	}

	leaseID, uploadURL, err := sim.AcquireVMDKUploadLease(ctx, vmwCluster, nil, TargetVMProvisionPlan{Name: "sim-upload"})
	if err != nil || leaseID == "" || uploadURL == "" {
		t.Fatalf("unexpected sim lease: id=%q url=%q err=%v", leaseID, uploadURL, err)
	}
	if err := sim.CompleteVMDKUploadLease(ctx, vmwCluster, leaseID, false); err != nil {
		t.Fatalf("sim CompleteVMDKUploadLease failed: %v", err)
	}
}
