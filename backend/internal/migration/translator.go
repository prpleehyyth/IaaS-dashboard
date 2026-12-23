package migration

import (
	"fmt"
	"strings"

	"iaas-dashboard/internal/models"
)

const (
	BIOSModeLegacy = "bios"
	BIOSModeUEFI   = "uefi"

	DiskBusVirtIOSCSI  = "virtio-scsi"
	DiskBusSATA        = "sata"
	DiskBusIDE         = "ide"
	DiskBusPVSCSI      = "pvscsi"
	DiskBusLSILogicSAS = "lsilogicsas"

	NICModelVirtIO  = "virtio"
	NICModelE1000   = "e1000"
	NICModelVMXNet3 = "vmxnet3"
	NICModelE1000E  = "e1000e"

	SafeCrossVendorCPUModel = "x86-64-v2-AES"
)

// TranslatedNIC represents a deterministic network interface translation for the target hypervisor.
type TranslatedNIC struct {
	Index         int    `json:"index"`
	Name          string `json:"name"`
	SourceNetwork string `json:"source_network"`
	TargetNetwork string `json:"target_network"`
	Bridge        string `json:"bridge,omitempty"`
	PortGroup     string `json:"portgroup,omitempty"`
	VLANTag       int    `json:"vlan_tag"`
	MACAddress    string `json:"mac_address"`
	PreserveMAC   bool   `json:"preserve_mac"`
	AdapterModel  string `json:"adapter_model"`
}

// TranslatedSpec holds the complete hardware & guest OS translation output for target VM provisioning.
type TranslatedSpec struct {
	SourceHypervisor       models.HypervisorType `json:"source_hypervisor"`
	TargetHypervisor       models.HypervisorType `json:"target_hypervisor"`
	Firmware               string                `json:"firmware"`          // "bios" or "uefi"
	ProxmoxBIOS            string                `json:"proxmox_bios"`      // "seabios" or "ovmf"
	VMwareFirmware         string                `json:"vmware_firmware"`   // "bios" or "efi"
	CreateEFIDisk          bool                  `json:"create_efi_disk"`   // true when target is Proxmox + UEFI
	CPUCores               int                   `json:"cpu_cores"`
	Sockets                int                   `json:"sockets"`
	CoresPerSocket         int                   `json:"cores_per_socket"`
	RAMMB                  int                   `json:"ram_mb"`
	CPUModel               string                `json:"cpu_model"`
	IsWindows              bool                  `json:"is_windows"`
	TargetOSType           string                `json:"target_os_type"`
	DiskBus                string                `json:"disk_bus"`
	DiskBusReason          string                `json:"disk_bus_reason"`
	WindowsSafeBootApplied bool                  `json:"windows_safe_boot_applied"`
	NetworkMappings        []TranslatedNIC       `json:"network_mappings"`
	Warnings               []string              `json:"warnings"`
	PostMigrationChecklist []string              `json:"post_migration_checklist"`
}

// IsWindowsOS detects whether a guest OS identifier represents a Windows guest.
func IsWindowsOS(osType string) bool {
	lower := strings.ToLower(strings.TrimSpace(osType))
	if lower == "" {
		return false
	}
	windowsTokens := []string{
		"win", "windows", "w2k", "ms-windows", "server 2016", "server 2019", "server 2022", "server 2025",
	}
	for _, tok := range windowsTokens {
		if strings.Contains(lower, tok) {
			return true
		}
	}
	return false
}

// NormalizeBIOSMode maps Proxmox/VMware firmware strings to canonical "bios" or "uefi".
func NormalizeBIOSMode(raw string) string {
	lower := strings.ToLower(strings.TrimSpace(raw))
	switch lower {
	case "uefi", "efi", "ovmf":
		return BIOSModeUEFI
	default:
		return BIOSModeLegacy
	}
}

// TranslateSpec deterministically translates source VM hardware and guest OS configuration
// for the target hypervisor following anti-BSOD boot safety and 1:1 firmware rules.
func TranslateSpec(
	source *VMSpec,
	targetHypervisor models.HypervisorType,
	networkMapping models.JSONBMap,
	diskBusOverride string,
) *TranslatedSpec {
	if source == nil {
		source = &VMSpec{
			CPUCores: 2,
			Sockets:  1,
			RAMMB:    4096,
			BIOSMode: BIOSModeLegacy,
			OSType:   "Ubuntu",
		}
	}

	crossHypervisor := source.HypervisorType != "" && source.HypervisorType != targetHypervisor
	firmware := NormalizeBIOSMode(source.BIOSMode)
	isWindows := IsWindowsOS(source.OSType)

	res := &TranslatedSpec{
		SourceHypervisor:       source.HypervisorType,
		TargetHypervisor:       targetHypervisor,
		Firmware:               firmware,
		CPUCores:               source.CPUCores,
		RAMMB:                  source.RAMMB,
		IsWindows:              isWindows,
		Warnings:               []string{},
		PostMigrationChecklist: []string{},
	}

	if res.CPUCores < 1 {
		res.CPUCores = 1
	}
	if res.RAMMB < 512 {
		res.RAMMB = 512
	}

	// 1. CPU & Socket Topology + Safe Cross-Vendor CPU Flags
	res.Sockets = source.Sockets
	if res.Sockets < 1 {
		res.Sockets = 1
	}
	if res.CPUCores%res.Sockets == 0 {
		res.CoresPerSocket = res.CPUCores / res.Sockets
	} else {
		res.Sockets = 1
		res.CoresPerSocket = res.CPUCores
	}

	srcCPU := strings.TrimSpace(source.CPUModel)
	if crossHypervisor || strings.EqualFold(srcCPU, "host") || srcCPU == "" {
		res.CPUModel = SafeCrossVendorCPUModel
		if strings.EqualFold(srcCPU, "host") && crossHypervisor {
			res.Warnings = append(res.Warnings,
				fmt.Sprintf("Host-passthrough CPU flags reset to '%s' for safe cross-hypervisor boot compatibility.", SafeCrossVendorCPUModel))
		}
	} else {
		res.CPUModel = srcCPU
	}

	// 2. Firmware 1:1 Mapping (BIOS <-> SeaBIOS, EFI <-> OVMF + efidisk0)
	if firmware == BIOSModeUEFI {
		res.ProxmoxBIOS = "ovmf"
		res.VMwareFirmware = "efi"
		if targetHypervisor == models.HypervisorProxmox {
			res.CreateEFIDisk = true
		}
	} else {
		res.ProxmoxBIOS = "seabios"
		res.VMwareFirmware = "bios"
		res.CreateEFIDisk = false
	}

	// 3. Guest OS Identifier Translation
	res.TargetOSType = translateGuestOSID(source.OSType, targetHypervisor, isWindows)

	// 4. Disk Controller Selection (Linux PVSCSI/virtio-scsi vs Windows Anti-BSOD SATA/LSI SAS)
	override := normalizeDiskBus(diskBusOverride)
	if targetHypervisor == models.HypervisorProxmox {
		if isWindows {
			res.DiskBus = DiskBusSATA
			res.DiskBusReason = "Windows Anti-BSOD safe boot: mounting boot disk on SATA (sata0) because VirtIO SCSI drivers may not be pre-installed."
			res.WindowsSafeBootApplied = true
			res.Warnings = append(res.Warnings,
				"Windows guest detected: using SATA (sata0) boot controller to prevent INACCESSIBLE_BOOT_DEVICE BSOD. Install VirtIO drivers post-migration to switch to virtio-scsi.")
		} else {
			res.DiskBus = DiskBusVirtIOSCSI
			res.DiskBusReason = "Linux kernel includes native VirtIO SCSI drivers (virtio-scsi-pci / scsi0)."
		}
	} else {
		// Target: VMware vSphere
		if isWindows {
			res.DiskBus = DiskBusLSILogicSAS
			res.DiskBusReason = "Windows Anti-BSOD safe boot: using LSI Logic SAS controller natively supported by Windows."
			res.WindowsSafeBootApplied = true
			res.Warnings = append(res.Warnings,
				"Windows guest detected: using LSI Logic SAS disk controller to guarantee safe first boot on ESXi.")
		} else {
			res.DiskBus = DiskBusPVSCSI
			res.DiskBusReason = "Linux kernel includes native VMware Paravirtual SCSI (pvscsi) drivers."
		}
	}

	if override != "" {
		res.DiskBus = override
		res.DiskBusReason = fmt.Sprintf("Administrator disk bus override applied (%s).", override)
		if isWindows && (override == DiskBusVirtIOSCSI || override == DiskBusPVSCSI) {
			res.WindowsSafeBootApplied = false
			res.Warnings = append(res.Warnings,
				fmt.Sprintf("Windows safe-boot override: '%s' requires pre-installed paravirtual storage drivers inside the guest OS to avoid BSOD.", override))
		}
	}

	// 5. Network Adapter & Bridge+VLAN <-> PortGroup Translation (Preserve MAC by default)
	res.NetworkMappings = translateNICs(source, targetHypervisor, networkMapping, isWindows)

	// 6. Guest Tools Post-Migration Checklist
	if targetHypervisor == models.HypervisorProxmox {
		res.PostMigrationChecklist = append(res.PostMigrationChecklist,
			"Install and enable qemu-guest-agent inside the guest OS for live IP discovery and clean shutdowns.")
		if isWindows {
			res.PostMigrationChecklist = append(res.PostMigrationChecklist,
				"Install Proxmox VirtIO-Win guest tools (virtio-win-guest-tools.exe) and optionally switch disk/NIC to VirtIO.")
		}
	} else {
		res.PostMigrationChecklist = append(res.PostMigrationChecklist,
			"Install or verify open-vm-tools / VMware Tools for vSphere heartbeat and graceful shutdown support.")
	}

	return res
}

// ToProvisionPlan converts a TranslatedSpec into a TargetVMProvisionPlan ready for hypervisor drivers.
func (t *TranslatedSpec) ToProvisionPlan(vmName, targetStorage string, diskSizesGB []int) TargetVMProvisionPlan {
	netName := "vmbr0"
	netModel := NICModelVirtIO
	vlanTag := 0
	macAddr := ""

	if t.TargetHypervisor == models.HypervisorVMware {
		netName = "VM Network"
		netModel = NICModelVMXNet3
	}
	if len(t.NetworkMappings) > 0 {
		first := t.NetworkMappings[0]
		if first.TargetNetwork != "" {
			netName = first.TargetNetwork
		}
		if first.AdapterModel != "" {
			netModel = first.AdapterModel
		}
		vlanTag = first.VLANTag
		if first.PreserveMAC {
			macAddr = first.MACAddress
		}
	}

	return TargetVMProvisionPlan{
		Name:          vmName,
		CPUCores:      t.CPUCores,
		RAMMB:         t.RAMMB,
		BIOSMode:      t.Firmware,
		CPUModel:      t.CPUModel,
		OSType:        t.TargetOSType,
		Storage:       targetStorage,
		DiskBus:       t.DiskBus,
		NetworkName:   netName,
		NetworkModel:  netModel,
		VLANTag:       vlanTag,
		MACAddress:    macAddr,
		DiskSizesGB:   diskSizesGB,
		CreateEFIDisk: t.CreateEFIDisk,
	}
}

func translateGuestOSID(osType string, target models.HypervisorType, isWindows bool) string {
	lower := strings.ToLower(strings.TrimSpace(osType))
	if target == models.HypervisorProxmox {
		if isWindows {
			if strings.Contains(lower, "2022") || strings.Contains(lower, "2025") || strings.Contains(lower, "11") {
				return "win11"
			}
			return "win10"
		}
		return "l26"
	}

	// Target: VMware guestId
	if isWindows {
		if strings.Contains(lower, "2022") || strings.Contains(lower, "2025") {
			return "windows2019srvNext_64Guest"
		}
		if strings.Contains(lower, "2019") {
			return "windows2019srv_64Guest"
		}
		if strings.Contains(lower, "11") {
			return "windows11_64Guest"
		}
		return "windows9_64Guest"
	}
	switch {
	case strings.Contains(lower, "ubuntu"):
		return "ubuntu64Guest"
	case strings.Contains(lower, "debian"):
		return "debian11_64Guest"
	case strings.Contains(lower, "rocky"), strings.Contains(lower, "rhel"), strings.Contains(lower, "centos"), strings.Contains(lower, "alma"):
		return "rhel9_64Guest"
	default:
		return "otherLinux64Guest"
	}
}

func normalizeDiskBus(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "":
		return ""
	case "virtio-scsi", "virtio-scsi-pci", "scsi", "virtio":
		return DiskBusVirtIOSCSI
	case "sata", "sata0":
		return DiskBusSATA
	case "ide", "ide0":
		return DiskBusIDE
	case "pvscsi", "paravirtual":
		return DiskBusPVSCSI
	case "lsilogicsas", "lsi", "lsi-sas", "sas":
		return DiskBusLSILogicSAS
	default:
		return strings.ToLower(strings.TrimSpace(raw))
	}
}

func translateNICs(source *VMSpec, target models.HypervisorType, mapping models.JSONBMap, isWindows bool) []TranslatedNIC {
	nics := source.NICs
	if len(nics) == 0 {
		nics = []NICInfo{
			{
				Index:      0,
				Name:       "net0",
				Bridge:     source.NetworkName,
				PortGroup:  source.NetworkName,
				VLANTag:    source.VLANTag,
				MACAddress: source.MACAddress,
			},
		}
	}

	defaultModel := NICModelVirtIO
	defaultNet := "vmbr0"
	if target == models.HypervisorProxmox && isWindows {
		defaultModel = NICModelE1000
	} else if target == models.HypervisorVMware {
		defaultNet = "VM Network"
		if isWindows {
			defaultModel = NICModelE1000E
		} else {
			defaultModel = NICModelVMXNet3
		}
	}

	out := make([]TranslatedNIC, 0, len(nics))
	for i, nic := range nics {
		key := nic.Name
		if key == "" {
			key = fmt.Sprintf("net%d", i)
		}

		srcNet := nic.Bridge
		if srcNet == "" {
			srcNet = nic.PortGroup
		}
		if srcNet == "" {
			srcNet = source.NetworkName
		}

		targetNet := defaultNet
		vlan := nic.VLANTag
		preserveMAC := true
		model := defaultModel

		// Extract explicit network mapping entry if provided by the user/UI
		if mapping != nil {
			if rawEntry, ok := mapping[key]; ok {
				if entryMap, ok := rawEntry.(map[string]any); ok {
					if v, ok := getStringField(entryMap, "target_network", "portgroup", "bridge", "network"); ok && v != "" {
						targetNet = v
					}
					if v, ok := getIntField(entryMap, "vlan_tag", "vlan"); ok {
						vlan = v
					}
					if v, ok := getBoolField(entryMap, "preserve_mac"); ok {
						preserveMAC = v
					}
					if v, ok := getStringField(entryMap, "adapter_model", "model"); ok && v != "" {
						model = v
					}
				} else if s, ok := rawEntry.(string); ok && strings.TrimSpace(s) != "" {
					targetNet = strings.TrimSpace(s)
				}
			}
		}

		mac := nic.MACAddress
		if mac == "" {
			mac = source.MACAddress
		}
		if !preserveMAC {
			mac = ""
		}

		tn := TranslatedNIC{
			Index:         i,
			Name:          key,
			SourceNetwork: srcNet,
			TargetNetwork: targetNet,
			VLANTag:       vlan,
			MACAddress:    mac,
			PreserveMAC:   preserveMAC,
			AdapterModel:  model,
		}
		if target == models.HypervisorProxmox {
			tn.Bridge = targetNet
		} else {
			tn.PortGroup = targetNet
		}
		out = append(out, tn)
	}

	return out
}

func getStringField(m map[string]any, keys ...string) (string, bool) {
	for _, k := range keys {
		if val, ok := m[k]; ok && val != nil {
			if s, ok := val.(string); ok {
				return strings.TrimSpace(s), true
			}
		}
	}
	return "", false
}

func getIntField(m map[string]any, keys ...string) (int, bool) {
	for _, k := range keys {
		if val, ok := m[k]; ok && val != nil {
			switch n := val.(type) {
			case float64:
				return int(n), true
			case int:
				return n, true
			case int64:
				return int(n), true
			}
		}
	}
	return 0, false
}

func getBoolField(m map[string]any, keys ...string) (bool, bool) {
	for _, k := range keys {
		if val, ok := m[k]; ok && val != nil {
			if b, ok := val.(bool); ok {
				return b, true
			}
		}
	}
	return false, false
}
