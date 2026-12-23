package drivers

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"iaas-dashboard/internal/models"

	"github.com/google/uuid"
)

var (
	pveDiskKeyRe    = regexp.MustCompile(`^(scsi|virtio|sata|ide)(\d+)$`)
	pveNetKeyRe     = regexp.MustCompile(`^net(\d+)$`)
	pveProgressPctRe = regexp.MustCompile(`(\d+(?:\.\d+)?)%`)
)

func (p *ProxmoxDriver) resolveMigrationNode(ctx context.Context, node *models.Node, vmid int) string {
	if node != nil && strings.TrimSpace(node.ID) != "" {
		return sanitizePVEIdentifier(node.ID, "pve")
	}
	if vmid > 0 {
		if resp, err := p.doRequest(ctx, http.MethodGet, "/cluster/resources?type=vm", nil); err == nil {
			defer resp.Body.Close()
			var res struct {
				Data []struct {
					VMID int    `json:"vmid"`
					Node string `json:"node"`
				} `json:"data"`
			}
			if json.NewDecoder(resp.Body).Decode(&res) == nil {
				for _, item := range res.Data {
					if item.VMID == vmid && item.Node != "" {
						return sanitizePVEIdentifier(item.Node, "pve")
					}
				}
			}
		}
	}
	return "pve"
}

func (p *ProxmoxDriver) waitForUPID(ctx context.Context, nodeName, upid string, totalBytes int64, onProgress func(MigrationProgressUpdate)) error {
	if !strings.HasPrefix(upid, "UPID:") {
		return nil
	}

	statusPath := fmt.Sprintf("/nodes/%s/tasks/%s/status", nodeName, url.PathEscape(upid))
	logPath := fmt.Sprintf("/nodes/%s/tasks/%s/log?start=0&limit=50", nodeName, url.PathEscape(upid))
	startTime := time.Now()
	lastPct := -1.0

	for attempt := 0; attempt < 7200; attempt++ {
		if attempt > 0 {
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(250 * time.Millisecond):
			}
		}

		resp, err := p.doRequest(ctx, http.MethodGet, statusPath, nil)
		if err != nil {
			return fmt.Errorf("failed polling Proxmox task %s: %w", upid, err)
		}
		var taskStatus struct {
			Data struct {
				Status     string `json:"status"`
				ExitStatus string `json:"exitstatus"`
			} `json:"data"`
		}
		decErr := json.NewDecoder(resp.Body).Decode(&taskStatus)
		resp.Body.Close()
		if decErr != nil {
			return fmt.Errorf("failed decoding Proxmox task status %s: %w", upid, decErr)
		}

		if onProgress != nil {
			if logResp, lErr := p.doRequest(ctx, http.MethodGet, logPath, nil); lErr == nil {
				var logEntries struct {
					Data []struct {
						N int    `json:"n"`
						T string `json:"t"`
					} `json:"data"`
				}
				if json.NewDecoder(logResp.Body).Decode(&logEntries) == nil && len(logEntries.Data) > 0 {
					latest := logEntries.Data[len(logEntries.Data)-1].T
					pct := lastPct
					for i := len(logEntries.Data) - 1; i >= 0; i-- {
						if m := pveProgressPctRe.FindStringSubmatch(logEntries.Data[i].T); len(m) == 2 {
							if v, err := strconv.ParseFloat(m[1], 64); err == nil {
								pct = v
								break
							}
						}
					}
					if pct > lastPct || (attempt == 0 && latest != "") {
						if pct < 0 {
							pct = 0
						}
						lastPct = pct
						transferred := int64(float64(totalBytes) * (pct / 100.0))
						elapsed := time.Since(startTime).Seconds()
						speed := 0.0
						if elapsed > 0 && transferred > 0 {
							speed = math.Round((float64(transferred)/(1024*1024)/elapsed)*100) / 100
						}
						onProgress(MigrationProgressUpdate{
							Phase:            "IMPORTING",
							BytesTransferred: transferred,
							BytesTotal:       totalBytes,
							SpeedMBps:        speed,
							Message:          strings.TrimSpace(latest),
						})
					}
				}
				logResp.Body.Close()
			}
		}

		if strings.EqualFold(taskStatus.Data.Status, "stopped") {
			if taskStatus.Data.ExitStatus != "" && !strings.EqualFold(taskStatus.Data.ExitStatus, "OK") {
				return fmt.Errorf("Proxmox task %s failed: %s", upid, taskStatus.Data.ExitStatus)
			}
			return nil
		}
	}

	return fmt.Errorf("timed out waiting for Proxmox task %s", upid)
}

func parsePVEInt(val interface{}, fallback int) int {
	switch v := val.(type) {
	case float64:
		return int(v)
	case int:
		return v
	case string:
		if n, err := strconv.Atoi(strings.TrimSpace(v)); err == nil {
			return n
		}
	}
	return fallback
}

func parsePVESizeBytes(raw string) int64 {
	s := strings.TrimSpace(strings.ToUpper(raw))
	if s == "" {
		return 0
	}
	multiplier := int64(1)
	switch {
	case strings.HasSuffix(s, "T"):
		multiplier = 1024 * 1024 * 1024 * 1024
		s = strings.TrimSuffix(s, "T")
	case strings.HasSuffix(s, "G"):
		multiplier = 1024 * 1024 * 1024
		s = strings.TrimSuffix(s, "G")
	case strings.HasSuffix(s, "M"):
		multiplier = 1024 * 1024
		s = strings.TrimSuffix(s, "M")
	case strings.HasSuffix(s, "K"):
		multiplier = 1024
		s = strings.TrimSuffix(s, "K")
	}
	f, err := strconv.ParseFloat(strings.TrimSpace(s), 64)
	if err != nil || f < 0 {
		return 0
	}
	return int64(f * float64(multiplier))
}

func parsePVEDiskValue(busType string, busIndex int, raw string) (MigrationDiskInfo, bool) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || strings.HasPrefix(trimmed, "none") {
		return MigrationDiskInfo{}, false
	}
	parts := strings.Split(trimmed, ",")
	volID := strings.TrimSpace(parts[0])
	if volID == "" || strings.EqualFold(volID, "none") || strings.Contains(strings.ToLower(volID), "cloudinit") {
		return MigrationDiskInfo{}, false
	}

	format := ""
	var sizeBytes int64
	for _, opt := range parts[1:] {
		kv := strings.SplitN(strings.TrimSpace(opt), "=", 2)
		if len(kv) != 2 {
			continue
		}
		k := strings.ToLower(strings.TrimSpace(kv[0]))
		v := strings.TrimSpace(kv[1])
		switch k {
		case "media":
			if strings.EqualFold(v, "cdrom") {
				return MigrationDiskInfo{}, false
			}
		case "format":
			format = strings.ToLower(v)
		case "size":
			sizeBytes = parsePVESizeBytes(v)
		}
	}

	storage := ""
	if idx := strings.Index(volID, ":"); idx > 0 {
		storage = volID[:idx]
	}
	if format == "" {
		lowerVol := strings.ToLower(volID)
		switch {
		case strings.HasSuffix(lowerVol, ".qcow2"):
			format = "qcow2"
		case strings.HasSuffix(lowerVol, ".vmdk"):
			format = "vmdk"
		default:
			format = "raw"
		}
	}

	return MigrationDiskInfo{
		Index:     busIndex,
		Path:      volID,
		Storage:   storage,
		Format:    format,
		SizeBytes: sizeBytes,
		BusType:   busType,
	}, true
}

func parsePVENetValue(index int, raw string) MigrationNICInfo {
	nic := MigrationNICInfo{
		Index: index,
		Name:  fmt.Sprintf("net%d", index),
	}
	for _, part := range strings.Split(raw, ",") {
		kv := strings.SplitN(strings.TrimSpace(part), "=", 2)
		if len(kv) != 2 {
			continue
		}
		k := strings.ToLower(strings.TrimSpace(kv[0]))
		v := strings.TrimSpace(kv[1])
		switch k {
		case "bridge":
			nic.NetworkName = v
		case "tag":
			if tag, err := strconv.Atoi(v); err == nil {
				nic.VLANTag = tag
			}
		case "virtio", "e1000", "e1000e", "vmxnet3", "rtl8139":
			nic.Model = k
			if len(v) == 17 && strings.Count(v, ":") == 5 {
				nic.MACAddress = strings.ToUpper(v)
			}
		case "macaddr":
			nic.MACAddress = strings.ToUpper(v)
		}
	}
	return nic
}

func sanitizePVESnapshotName(name string) string {
	cleaned := strings.Map(func(r rune) rune {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			return r
		}
		return '_'
	}, strings.TrimSpace(name))
	if cleaned == "" {
		cleaned = fmt.Sprintf("mig_%d", time.Now().Unix())
	}
	first := cleaned[0]
	if !((first >= 'a' && first <= 'z') || (first >= 'A' && first <= 'Z')) {
		cleaned = "mig_" + cleaned
	}
	if len(cleaned) > 40 {
		cleaned = cleaned[:40]
	}
	return cleaned
}

func sanitizePVEVMName(name string, fallbackVMID int) string {
	cleaned := strings.Map(func(r rune) rune {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			return r
		}
		return '-'
	}, strings.TrimSpace(name))
	cleaned = strings.Trim(cleaned, "-_")
	if cleaned == "" {
		return fmt.Sprintf("vm-%d", fallbackVMID)
	}
	return cleaned
}

func mapPVEOSType(osType string) string {
	lower := strings.ToLower(strings.TrimSpace(osType))
	switch {
	case strings.Contains(lower, "win11") || strings.Contains(lower, "2022") || strings.Contains(lower, "2025"):
		return "win11"
	case strings.Contains(lower, "win10") || strings.Contains(lower, "2019") || strings.Contains(lower, "2016"):
		return "win10"
	case strings.Contains(lower, "win"):
		return "win10"
	case lower == "l26" || lower == "l24" || lower == "other":
		return lower
	default:
		return "l26"
	}
}

func normalizePVEDiskBus(bus string) string {
	switch strings.ToLower(strings.TrimSpace(bus)) {
	case "sata", "ahci":
		return "sata"
	case "virtio", "virtio-blk":
		return "virtio"
	case "ide":
		return "ide"
	default:
		return "scsi"
	}
}

func (p *ProxmoxDriver) InspectVMForMigration(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int) (*MigrationVMSpec, error) {
	nodeName := p.resolveMigrationNode(ctx, node, vmid)
	cfgPath := fmt.Sprintf("/nodes/%s/qemu/%d/config", nodeName, vmid)
	resp, err := p.doRequest(ctx, http.MethodGet, cfgPath, nil)
	if err != nil {
		return nil, fmt.Errorf("failed to query Proxmox VM %d config: %w", vmid, err)
	}
	defer resp.Body.Close()

	bodyBytes, _ := io.ReadAll(resp.Body)
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("Proxmox VM %d config returned HTTP %d: %s", vmid, resp.StatusCode, strings.TrimSpace(string(bodyBytes)))
	}

	var cfgResp struct {
		Data map[string]interface{} `json:"data"`
	}
	if err := json.Unmarshal(bodyBytes, &cfgResp); err != nil {
		return nil, fmt.Errorf("failed decoding Proxmox VM %d config: %w", vmid, err)
	}

	data := cfgResp.Data
	cores := parsePVEInt(data["cores"], 1)
	sockets := parsePVEInt(data["sockets"], 1)
	if cores < 1 {
		cores = 1
	}
	if sockets < 1 {
		sockets = 1
	}
	ramMB := parsePVEInt(data["memory"], 2048)

	name, _ := data["name"].(string)
	if strings.TrimSpace(name) == "" {
		name = fmt.Sprintf("vm-%d", vmid)
	}

	biosRaw, _ := data["bios"].(string)
	biosMode := "bios"
	if strings.EqualFold(strings.TrimSpace(biosRaw), "ovmf") {
		biosMode = "uefi"
	}

	osType, _ := data["ostype"].(string)
	if strings.TrimSpace(osType) == "" {
		osType = "l26"
	}

	type rawDisk struct {
		priority int
		busIdx   int
		info     MigrationDiskInfo
	}
	busPriority := map[string]int{"scsi": 0, "virtio": 1, "sata": 2, "ide": 3}

	var rawDisks []rawDisk
	var nics []MigrationNICInfo

	for k, v := range data {
		strVal, ok := v.(string)
		if !ok {
			continue
		}
		if m := pveDiskKeyRe.FindStringSubmatch(k); len(m) == 3 {
			busType := m[1]
			busIdx, _ := strconv.Atoi(m[2])
			if diskInfo, valid := parsePVEDiskValue(busType, busIdx, strVal); valid {
				rawDisks = append(rawDisks, rawDisk{
					priority: busPriority[busType],
					busIdx:   busIdx,
					info:     diskInfo,
				})
			}
		} else if m := pveNetKeyRe.FindStringSubmatch(k); len(m) == 2 {
			netIdx, _ := strconv.Atoi(m[1])
			nics = append(nics, parsePVENetValue(netIdx, strVal))
		}
	}

	sort.Slice(rawDisks, func(i, j int) bool {
		if rawDisks[i].priority != rawDisks[j].priority {
			return rawDisks[i].priority < rawDisks[j].priority
		}
		return rawDisks[i].busIdx < rawDisks[j].busIdx
	})
	disks := make([]MigrationDiskInfo, 0, len(rawDisks))
	for i, rd := range rawDisks {
		rd.info.Index = i
		disks = append(disks, rd.info)
	}

	sort.Slice(nics, func(i, j int) bool {
		return nics[i].Index < nics[j].Index
	})

	spec := &MigrationVMSpec{
		VMID:           vmid,
		Name:           name,
		HypervisorType: models.HypervisorProxmox,
		CPUCores:       cores * sockets,
		RAMMB:          ramMB,
		BIOSMode:       biosMode,
		OSType:         osType,
		Disks:          disks,
		NICs:           nics,
	}
	if len(nics) > 0 {
		spec.MACAddress = nics[0].MACAddress
		spec.VLANTag = nics[0].VLANTag
		spec.NetworkName = nics[0].NetworkName
	}

	return spec, nil
}

func (p *ProxmoxDriver) ListMigrationStorages(ctx context.Context, cluster *models.Cluster, node *models.Node) ([]TargetStorageInfo, error) {
	nodeName := p.resolveMigrationNode(ctx, node, 0)
	resp, err := p.doRequest(ctx, http.MethodGet, fmt.Sprintf("/nodes/%s/storage", nodeName), nil)
	if err != nil {
		return nil, fmt.Errorf("failed querying Proxmox storages on node %s: %w", nodeName, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		bodyBytes, _ := io.ReadAll(resp.Body)
		return nil, fmt.Errorf("Proxmox storage query returned HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(bodyBytes)))
	}

	var storagesResp struct {
		Data []struct {
			Storage string `json:"storage"`
			Type    string `json:"type"`
			Content string `json:"content"`
			Total   int64  `json:"total"`
			Avail   int64  `json:"avail"`
			Active  int    `json:"active"`
			Enabled int    `json:"enabled"`
		} `json:"data"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&storagesResp); err != nil {
		return nil, fmt.Errorf("failed decoding Proxmox storages: %w", err)
	}

	result := make([]TargetStorageInfo, 0, len(storagesResp.Data))
	for _, s := range storagesResp.Data {
		if s.Active != 1 {
			continue
		}
		supportsImages := strings.Contains(s.Content, "images")
		if !supportsImages && s.Content == "" {
			switch strings.ToLower(s.Type) {
			case "lvmthin", "lvm", "zfs", "zfspool", "rbd", "cephfs", "nfs", "cifs", "iscsi", "iscsidirect", "btrfs", "dir":
				supportsImages = true
			}
		}
		if !supportsImages {
			continue
		}
		totalGB := math.Round((float64(s.Total)/(1024*1024*1024))*100) / 100
		freeGB := math.Round((float64(s.Avail)/(1024*1024*1024))*100) / 100
		result = append(result, TargetStorageInfo{
			ID:      s.Storage,
			Name:    s.Storage,
			Type:    s.Type,
			TotalGB: totalGB,
			FreeGB:  freeGB,
			Active:  true,
		})
	}
	return result, nil
}

func (p *ProxmoxDriver) ListMigrationNetworks(ctx context.Context, cluster *models.Cluster, node *models.Node) ([]TargetNetworkInfo, error) {
	nodeName := p.resolveMigrationNode(ctx, node, 0)
	resp, err := p.doRequest(ctx, http.MethodGet, fmt.Sprintf("/nodes/%s/network", nodeName), nil)
	if err != nil {
		return nil, fmt.Errorf("failed querying Proxmox networks on node %s: %w", nodeName, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		bodyBytes, _ := io.ReadAll(resp.Body)
		return nil, fmt.Errorf("Proxmox network query returned HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(bodyBytes)))
	}

	var netResp struct {
		Data []struct {
			Iface string `json:"iface"`
			Type  string `json:"type"`
		} `json:"data"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&netResp); err != nil {
		return nil, fmt.Errorf("failed decoding Proxmox networks: %w", err)
	}

	result := make([]TargetNetworkInfo, 0, len(netResp.Data))
	for _, n := range netResp.Data {
		lowerType := strings.ToLower(n.Type)
		if lowerType == "bridge" || lowerType == "ovsbridge" {
			result = append(result, TargetNetworkInfo{
				ID:   n.Iface,
				Name: n.Iface,
				Type: n.Type,
			})
		}
	}
	return result, nil
}

func (p *ProxmoxDriver) CreateMigrationSnapshot(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int, snapName string) (string, error) {
	nodeName := p.resolveMigrationNode(ctx, node, vmid)
	cleanSnap := sanitizePVESnapshotName(snapName)

	form := url.Values{}
	form.Set("snapname", cleanSnap)
	form.Set("description", "Cross-hypervisor migration snapshot")
	form.Set("vmstate", "0")

	snapPath := fmt.Sprintf("/nodes/%s/qemu/%d/snapshot", nodeName, vmid)
	resp, err := p.doRequestWithContentType(ctx, http.MethodPost, snapPath, strings.NewReader(form.Encode()), "application/x-www-form-urlencoded")
	if err != nil {
		return "", fmt.Errorf("failed creating Proxmox snapshot '%s' on VM %d: %w", cleanSnap, vmid, err)
	}
	defer resp.Body.Close()

	bodyBytes, _ := io.ReadAll(resp.Body)
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("Proxmox snapshot creation failed (HTTP %d): %s", resp.StatusCode, strings.TrimSpace(string(bodyBytes)))
	}

	var upidResp struct {
		Data string `json:"data"`
	}
	if json.Unmarshal(bodyBytes, &upidResp) == nil && strings.HasPrefix(upidResp.Data, "UPID:") {
		if err := p.waitForUPID(ctx, nodeName, upidResp.Data, 0, nil); err != nil {
			return "", fmt.Errorf("Proxmox snapshot task failed: %w", err)
		}
	}

	return cleanSnap, nil
}

func (p *ProxmoxDriver) RemoveMigrationSnapshot(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int, snapName string) error {
	nodeName := p.resolveMigrationNode(ctx, node, vmid)
	cleanSnap := sanitizePVESnapshotName(snapName)

	delPath := fmt.Sprintf("/nodes/%s/qemu/%d/snapshot/%s", nodeName, vmid, url.PathEscape(cleanSnap))
	resp, err := p.doRequest(ctx, http.MethodDelete, delPath, nil)
	if err != nil {
		return fmt.Errorf("failed deleting Proxmox snapshot '%s' on VM %d: %w", cleanSnap, vmid, err)
	}
	defer resp.Body.Close()

	bodyBytes, _ := io.ReadAll(resp.Body)
	bodyLower := strings.ToLower(string(bodyBytes))
	if resp.StatusCode == http.StatusNotFound || strings.Contains(bodyLower, "does not exist") || strings.Contains(bodyLower, "no such snapshot") {
		return nil
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("Proxmox snapshot removal failed (HTTP %d): %s", resp.StatusCode, strings.TrimSpace(string(bodyBytes)))
	}

	var upidResp struct {
		Data string `json:"data"`
	}
	if json.Unmarshal(bodyBytes, &upidResp) == nil && strings.HasPrefix(upidResp.Data, "UPID:") {
		if err := p.waitForUPID(ctx, nodeName, upidResp.Data, 0, nil); err != nil {
			return fmt.Errorf("Proxmox snapshot removal task failed: %w", err)
		}
	}

	return nil
}

func (p *ProxmoxDriver) QueryChangedDiskAreas(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int, snapRef string, diskIndex int, changeID string) ([]CBTExtent, string, error) {
	return nil, "", fmt.Errorf("Proxmox VE does not expose native VMware CBT QueryChangedDiskAreas; use 4MB SHA-256 block-hash delta sync via Migration Worker")
}

func (p *ProxmoxDriver) AttachDiskToWorker(ctx context.Context, cluster *models.Cluster, node *models.Node, workerVMID int, diskPath string, readOnly bool) (string, error) {
	if workerVMID <= 0 {
		return "", fmt.Errorf("invalid Proxmox worker VMID: %d", workerVMID)
	}
	diskPath = strings.TrimSpace(diskPath)
	if diskPath == "" {
		return "", fmt.Errorf("diskPath cannot be empty")
	}

	nodeName := p.resolveMigrationNode(ctx, node, workerVMID)
	cfgPath := fmt.Sprintf("/nodes/%s/qemu/%d/config", nodeName, workerVMID)
	cfgResp, err := p.doRequest(ctx, http.MethodGet, cfgPath, nil)
	if err != nil {
		return "", fmt.Errorf("failed reading worker VM %d config: %w", workerVMID, err)
	}
	bodyBytes, _ := io.ReadAll(cfgResp.Body)
	cfgResp.Body.Close()
	if cfgResp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("Proxmox worker VM %d config returned HTTP %d: %s", workerVMID, cfgResp.StatusCode, strings.TrimSpace(string(bodyBytes)))
	}

	var cfgData struct {
		Data map[string]interface{} `json:"data"`
	}
	if err := json.Unmarshal(bodyBytes, &cfgData); err != nil {
		return "", fmt.Errorf("failed decoding worker VM %d config: %w", workerVMID, err)
	}

	// Find first available scsi slot >= 1 (scsi0 is reserved for the Worker VM's root disk).
	slot := ""
	for i := 1; i <= 30; i++ {
		candidate := fmt.Sprintf("scsi%d", i)
		if _, exists := cfgData.Data[candidate]; !exists {
			slot = candidate
			break
		}
	}
	if slot == "" {
		return "", fmt.Errorf("no free SCSI slots available on Proxmox worker VM %d", workerVMID)
	}

	diskValue := diskPath
	if readOnly && !strings.Contains(diskValue, "ro=1") {
		diskValue += ",ro=1"
	}

	form := url.Values{}
	form.Set(slot, diskValue)
	putResp, err := p.doRequestWithContentType(ctx, http.MethodPut, cfgPath, strings.NewReader(form.Encode()), "application/x-www-form-urlencoded")
	if err != nil {
		return "", fmt.Errorf("failed attaching disk '%s' to worker VM %d slot %s: %w", diskPath, workerVMID, slot, err)
	}
	defer putResp.Body.Close()

	putBody, _ := io.ReadAll(putResp.Body)
	if putResp.StatusCode < 200 || putResp.StatusCode >= 300 {
		return "", fmt.Errorf("Proxmox rejected HotAdd disk attach on worker VM %d (%s, HTTP %d): %s", workerVMID, slot, putResp.StatusCode, strings.TrimSpace(string(putBody)))
	}

	var upidResp struct {
		Data string `json:"data"`
	}
	if json.Unmarshal(putBody, &upidResp) == nil && strings.HasPrefix(upidResp.Data, "UPID:") {
		if err := p.waitForUPID(ctx, nodeName, upidResp.Data, 0, nil); err != nil {
			return "", err
		}
	}

	return slot, nil
}

func (p *ProxmoxDriver) DetachDiskFromWorker(ctx context.Context, cluster *models.Cluster, node *models.Node, workerVMID int, slot string) error {
	if workerVMID <= 0 {
		return fmt.Errorf("invalid Proxmox worker VMID: %d", workerVMID)
	}
	slot = strings.TrimSpace(slot)
	if slot == "" {
		return fmt.Errorf("slot cannot be empty")
	}
	if strings.EqualFold(slot, "scsi0") {
		return fmt.Errorf("refusing to detach boot disk slot scsi0 from worker VM %d", workerVMID)
	}

	nodeName := p.resolveMigrationNode(ctx, node, workerVMID)
	cfgPath := fmt.Sprintf("/nodes/%s/qemu/%d/config", nodeName, workerVMID)

	form := url.Values{}
	form.Set("delete", slot)

	resp, err := p.doRequestWithContentType(ctx, http.MethodPut, cfgPath, strings.NewReader(form.Encode()), "application/x-www-form-urlencoded")
	if err != nil {
		return fmt.Errorf("failed detaching slot %s from worker VM %d: %w", slot, workerVMID, err)
	}
	defer resp.Body.Close()

	bodyBytes, _ := io.ReadAll(resp.Body)
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("Proxmox rejected disk detach on worker VM %d (%s, HTTP %d): %s", workerVMID, slot, resp.StatusCode, strings.TrimSpace(string(bodyBytes)))
	}

	var upidResp struct {
		Data string `json:"data"`
	}
	if json.Unmarshal(bodyBytes, &upidResp) == nil && strings.HasPrefix(upidResp.Data, "UPID:") {
		if err := p.waitForUPID(ctx, nodeName, upidResp.Data, 0, nil); err != nil {
			return err
		}
	}

	return nil
}

func (p *ProxmoxDriver) ProvisionMigrationTargetVM(ctx context.Context, cluster *models.Cluster, node *models.Node, plan TargetVMProvisionPlan) (int, []string, error) {
	nodeName := p.resolveMigrationNode(ctx, node, 0)

	vmid, err := p.getNextVMID(ctx)
	if err != nil || vmid < 100 {
		vmid = 200 + int(time.Now().UnixNano()%700)
	}

	storage := strings.TrimSpace(plan.Storage)
	if storage == "" {
		storage = p.getAvailableStorage(ctx, nodeName)
	}

	cores := plan.CPUCores
	if cores <= 0 {
		cores = 2
	}
	ramMB := plan.RAMMB
	if ramMB <= 0 {
		ramMB = 2048
	}

	diskSizes := plan.DiskSizesGB
	if len(diskSizes) == 0 {
		diskSizes = []int{50}
	}

	bus := normalizePVEDiskBus(plan.DiskBus)
	vmName := sanitizePVEVMName(plan.Name, vmid)

	form := url.Values{}
	form.Set("vmid", strconv.Itoa(vmid))
	form.Set("name", vmName)
	form.Set("cores", strconv.Itoa(cores))
	form.Set("sockets", "1")
	form.Set("memory", strconv.Itoa(ramMB))
	form.Set("ostype", mapPVEOSType(plan.OSType))
	form.Set("scsihw", "virtio-scsi-pci")

	if strings.EqualFold(plan.BIOSMode, "uefi") || strings.EqualFold(plan.BIOSMode, "efi") || strings.EqualFold(plan.BIOSMode, "ovmf") {
		form.Set("bios", "ovmf")
		form.Set("machine", "q35")
		form.Set("efidisk0", fmt.Sprintf("%s:1,efitype=4m,pre-enrolled-keys=1", storage))
	} else {
		form.Set("bios", "seabios")
	}

	for i, sizeGB := range diskSizes {
		if sizeGB <= 0 {
			sizeGB = 20
		}
		form.Set(fmt.Sprintf("%s%d", bus, i), fmt.Sprintf("%s:%d", storage, sizeGB))
	}
	form.Set("boot", fmt.Sprintf("order=%s0;net0", bus))

	bridge := strings.TrimSpace(plan.NetworkName)
	if bridge == "" {
		bridge = "vmbr0"
	}
	netModel := "virtio"
	if strings.Contains(strings.ToLower(plan.OSType), "win") && bus == "sata" {
		netModel = "e1000"
	}
	var netParts []string
	if mac := strings.TrimSpace(plan.MACAddress); mac != "" && !strings.EqualFold(mac, "auto") {
		netParts = append(netParts, fmt.Sprintf("%s=%s", netModel, strings.ToUpper(mac)))
	} else {
		netParts = append(netParts, netModel)
	}
	netParts = append(netParts, fmt.Sprintf("bridge=%s", bridge))
	if plan.VLANTag > 0 && plan.VLANTag <= 4094 {
		netParts = append(netParts, fmt.Sprintf("tag=%d", plan.VLANTag))
	}
	netParts = append(netParts, "firewall=1")
	form.Set("net0", strings.Join(netParts, ","))

	createPath := fmt.Sprintf("/nodes/%s/qemu", nodeName)
	resp, err := p.doRequestWithContentType(ctx, http.MethodPost, createPath, strings.NewReader(form.Encode()), "application/x-www-form-urlencoded")
	if err != nil {
		return 0, nil, fmt.Errorf("failed creating target migration VM on Proxmox node %s: %w", nodeName, err)
	}
	defer resp.Body.Close()

	bodyBytes, _ := io.ReadAll(resp.Body)
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return 0, nil, fmt.Errorf("Proxmox rejected target VM provisioning (HTTP %d): %s", resp.StatusCode, strings.TrimSpace(string(bodyBytes)))
	}

	var upidResp struct {
		Data string `json:"data"`
	}
	if json.Unmarshal(bodyBytes, &upidResp) == nil && strings.HasPrefix(upidResp.Data, "UPID:") {
		if err := p.waitForUPID(ctx, nodeName, upidResp.Data, 0, nil); err != nil {
			return 0, nil, fmt.Errorf("Proxmox target VM provisioning task failed: %w", err)
		}
	}

	// Read back allocated disk volume paths from the newly created VM config.
	diskPaths := make([]string, 0, len(diskSizes))
	if spec, err := p.InspectVMForMigration(ctx, cluster, &models.Node{ID: nodeName}, vmid); err == nil && len(spec.Disks) > 0 {
		for _, d := range spec.Disks {
			diskPaths = append(diskPaths, d.Path)
		}
	}
	if len(diskPaths) == 0 {
		for i := range diskSizes {
			diskPaths = append(diskPaths, fmt.Sprintf("%s:vm-%d-disk-%d", storage, vmid, i))
		}
	}

	return vmid, diskPaths, nil
}

func (p *ProxmoxDriver) ImportFromESXiNative(
	ctx context.Context,
	targetCluster *models.Cluster,
	targetNode *models.Node,
	esxiHost, esxiUser, esxiPass, sourceVMName string,
	plan TargetVMProvisionPlan,
	onProgress func(MigrationProgressUpdate),
) (int, error) {
	if strings.TrimSpace(esxiHost) == "" {
		return 0, fmt.Errorf("esxiHost cannot be empty for Proxmox native ESXi import")
	}
	nodeName := p.resolveMigrationNode(ctx, targetNode, 0)
	tempStorageID := "esxi-mig-" + strings.ReplaceAll(uuid.New().String()[:8], "-", "")

	emit := func(phase string, transferred, total int64, speed float64, msg string) {
		if onProgress != nil {
			onProgress(MigrationProgressUpdate{
				Phase:            phase,
				BytesTransferred: transferred,
				BytesTotal:       total,
				SpeedMBps:        speed,
				Message:          msg,
			})
		}
	}

	// 1. Register temporary PVE 8.2+ ESXi storage backend
	emit("REGISTERING_ESXI", 0, 0, 0, fmt.Sprintf("Registering temporary ESXi storage '%s' for host %s", tempStorageID, esxiHost))
	regForm := url.Values{}
	regForm.Set("storage", tempStorageID)
	regForm.Set("type", "esxi")
	regForm.Set("server", strings.TrimSpace(esxiHost))
	regForm.Set("username", strings.TrimSpace(esxiUser))
	regForm.Set("password", esxiPass)
	regForm.Set("skip-cert-verification", "1")
	regForm.Set("nodes", nodeName)

	regResp, err := p.doRequestWithContentType(ctx, http.MethodPost, "/storage", strings.NewReader(regForm.Encode()), "application/x-www-form-urlencoded")
	if err != nil {
		return 0, fmt.Errorf("failed registering temporary ESXi storage '%s': %w", tempStorageID, err)
	}
	regBody, _ := io.ReadAll(regResp.Body)
	regResp.Body.Close()
	if regResp.StatusCode < 200 || regResp.StatusCode >= 300 {
		return 0, fmt.Errorf("Proxmox rejected ESXi storage registration (HTTP %d): %s", regResp.StatusCode, strings.TrimSpace(string(regBody)))
	}

	// Always clean up temporary ESXi storage when done or on error.
	defer func() {
		cleanupCtx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		delResp, delErr := p.doRequest(cleanupCtx, http.MethodDelete, fmt.Sprintf("/storage/%s", url.PathEscape(tempStorageID)), nil)
		if delErr == nil {
			delResp.Body.Close()
		}
	}()

	// 2. Discover source VM's importable VMDK/VMX volumes on the ESXi storage
	emit("DISCOVERING", 0, 0, 0, fmt.Sprintf("Discovering VMDK disks for '%s' on ESXi storage '%s'", sourceVMName, tempStorageID))
	contentPath := fmt.Sprintf("/nodes/%s/storage/%s/content?content=import", nodeName, url.PathEscape(tempStorageID))
	contResp, err := p.doRequest(ctx, http.MethodGet, contentPath, nil)
	if err != nil {
		return 0, fmt.Errorf("failed listing ESXi storage content: %w", err)
	}
	contBody, _ := io.ReadAll(contResp.Body)
	contResp.Body.Close()
	if contResp.StatusCode != http.StatusOK {
		return 0, fmt.Errorf("ESXi storage content query returned HTTP %d: %s", contResp.StatusCode, strings.TrimSpace(string(contBody)))
	}

	var contentData struct {
		Data []struct {
			VolID  string `json:"volid"`
			Format string `json:"format"`
			Size   int64  `json:"size"`
		} `json:"data"`
	}
	if err := json.Unmarshal(contBody, &contentData); err != nil {
		return 0, fmt.Errorf("failed decoding ESXi storage content: %w", err)
	}

	needle := strings.ToLower(strings.TrimSpace(sourceVMName))
	var vmdkVolIDs []string
	var vmxVolID string
	var totalBytes int64

	for _, item := range contentData.Data {
		lowerVol := strings.ToLower(item.VolID)
		if needle != "" && !strings.Contains(lowerVol, needle) {
			continue
		}
		if strings.HasSuffix(lowerVol, ".vmdk") || strings.EqualFold(item.Format, "vmdk") {
			vmdkVolIDs = append(vmdkVolIDs, item.VolID)
			totalBytes += item.Size
		} else if strings.HasSuffix(lowerVol, ".vmx") || strings.EqualFold(item.Format, "vmx") {
			vmxVolID = item.VolID
		}
	}

	// If only a .vmx manifest was returned, query PVE import-metadata to locate its disks.
	if len(vmdkVolIDs) == 0 && vmxVolID != "" {
		metaPath := fmt.Sprintf("/nodes/%s/storage/%s/import-metadata?volume=%s", nodeName, url.PathEscape(tempStorageID), url.QueryEscape(vmxVolID))
		if metaResp, mErr := p.doRequest(ctx, http.MethodGet, metaPath, nil); mErr == nil {
			var metaData struct {
				Data struct {
					CreateArgs map[string]interface{} `json:"create-args"`
					Disks      map[string]struct {
						VolID string `json:"volid"`
						Size  int64  `json:"size"`
					} `json:"disks"`
				} `json:"data"`
			}
			if json.NewDecoder(metaResp.Body).Decode(&metaData) == nil {
				for _, d := range metaData.Data.Disks {
					if d.VolID != "" {
						vmdkVolIDs = append(vmdkVolIDs, d.VolID)
						totalBytes += d.Size
					}
				}
			}
			metaResp.Body.Close()
		}
	}

	if len(vmdkVolIDs) == 0 {
		return 0, fmt.Errorf("no importable VMDK disks found for VM '%s' on ESXi host %s", sourceVMName, esxiHost)
	}
	sort.Strings(vmdkVolIDs)

	// 3. Allocate VMID and trigger native import-from VM creation
	vmid, err := p.getNextVMID(ctx)
	if err != nil || vmid < 100 {
		vmid = 200 + int(time.Now().UnixNano()%700)
	}

	targetStorage := strings.TrimSpace(plan.Storage)
	if targetStorage == "" {
		targetStorage = p.getAvailableStorage(ctx, nodeName)
	}
	bus := normalizePVEDiskBus(plan.DiskBus)
	cores := plan.CPUCores
	if cores <= 0 {
		cores = 2
	}
	ramMB := plan.RAMMB
	if ramMB <= 0 {
		ramMB = 2048
	}

	importForm := url.Values{}
	importForm.Set("vmid", strconv.Itoa(vmid))
	importForm.Set("name", sanitizePVEVMName(plan.Name, vmid))
	importForm.Set("cores", strconv.Itoa(cores))
	importForm.Set("sockets", "1")
	importForm.Set("memory", strconv.Itoa(ramMB))
	importForm.Set("ostype", mapPVEOSType(plan.OSType))
	importForm.Set("scsihw", "virtio-scsi-pci")

	if strings.EqualFold(plan.BIOSMode, "uefi") || strings.EqualFold(plan.BIOSMode, "efi") || strings.EqualFold(plan.BIOSMode, "ovmf") {
		importForm.Set("bios", "ovmf")
		importForm.Set("machine", "q35")
		importForm.Set("efidisk0", fmt.Sprintf("%s:1,efitype=4m,pre-enrolled-keys=1", targetStorage))
	} else {
		importForm.Set("bios", "seabios")
	}

	for i, vmdk := range vmdkVolIDs {
		importForm.Set(fmt.Sprintf("%s%d", bus, i), fmt.Sprintf("%s:0,import-from=%s", targetStorage, vmdk))
	}
	importForm.Set("boot", fmt.Sprintf("order=%s0;net0", bus))

	bridge := strings.TrimSpace(plan.NetworkName)
	if bridge == "" {
		bridge = "vmbr0"
	}
	var netParts []string
	if mac := strings.TrimSpace(plan.MACAddress); mac != "" && !strings.EqualFold(mac, "auto") {
		netParts = append(netParts, fmt.Sprintf("virtio=%s", strings.ToUpper(mac)))
	} else {
		netParts = append(netParts, "virtio")
	}
	netParts = append(netParts, fmt.Sprintf("bridge=%s", bridge))
	if plan.VLANTag > 0 && plan.VLANTag <= 4094 {
		netParts = append(netParts, fmt.Sprintf("tag=%d", plan.VLANTag))
	}
	netParts = append(netParts, "firewall=1")
	importForm.Set("net0", strings.Join(netParts, ","))

	emit("IMPORTING", 0, totalBytes, 0, fmt.Sprintf("Starting native Proxmox ESXi import of %d disk(s) into VM %d", len(vmdkVolIDs), vmid))

	createPath := fmt.Sprintf("/nodes/%s/qemu", nodeName)
	impResp, err := p.doRequestWithContentType(ctx, http.MethodPost, createPath, strings.NewReader(importForm.Encode()), "application/x-www-form-urlencoded")
	if err != nil {
		return 0, fmt.Errorf("failed starting native ESXi import on Proxmox: %w", err)
	}
	impBody, _ := io.ReadAll(impResp.Body)
	impResp.Body.Close()
	if impResp.StatusCode < 200 || impResp.StatusCode >= 300 {
		return 0, fmt.Errorf("Proxmox rejected native ESXi import (HTTP %d): %s", impResp.StatusCode, strings.TrimSpace(string(impBody)))
	}

	// 4. Poll UPID task until completion
	var upidResp struct {
		Data string `json:"data"`
	}
	if json.Unmarshal(impBody, &upidResp) == nil && strings.HasPrefix(upidResp.Data, "UPID:") {
		if err := p.waitForUPID(ctx, nodeName, upidResp.Data, totalBytes, onProgress); err != nil {
			return 0, fmt.Errorf("native ESXi import task failed: %w", err)
		}
	}

	emit("COMPLETED", totalBytes, totalBytes, 0, fmt.Sprintf("Native ESXi import completed for VM %d (%s)", vmid, plan.Name))
	return vmid, nil
}

func (p *ProxmoxDriver) AcquireVMDKUploadLease(ctx context.Context, cluster *models.Cluster, node *models.Node, plan TargetVMProvisionPlan) (string, string, error) {
	return "", "", fmt.Errorf("HTTP NFC VMDK upload lease is specific to VMware vSphere; use ProvisionMigrationTargetVM + AttachDiskToWorker for Proxmox SAN targets")
}

func (p *ProxmoxDriver) CompleteVMDKUploadLease(ctx context.Context, cluster *models.Cluster, leaseID string, abort bool) error {
	return fmt.Errorf("HTTP NFC VMDK upload lease is specific to VMware vSphere")
}
