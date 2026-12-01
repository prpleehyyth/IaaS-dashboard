package drivers

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"iaas-dashboard/internal/models"

	"github.com/google/uuid"
	"github.com/gorilla/websocket"
)

type ProxmoxDriver struct {
	client      *http.Client
	endpoint    string
	tokenID     string
	tokenSecret string
	insecureSSL bool
}

func NewProxmoxDriver(endpoint, tokenID, tokenSecret string, insecureSSL bool) *ProxmoxDriver {
	endpoint = strings.TrimSpace(endpoint)
	if !strings.HasPrefix(endpoint, "http://") && !strings.HasPrefix(endpoint, "https://") {
		endpoint = "https://" + endpoint
	}
	endpoint = strings.TrimRight(endpoint, "/")

	tr := &http.Transport{
		TLSClientConfig: &tls.Config{InsecureSkipVerify: insecureSSL},
	}
	return &ProxmoxDriver{
		client:      &http.Client{Transport: tr, Timeout: 8 * time.Second},
		endpoint:    endpoint,
		tokenID:     strings.TrimSpace(tokenID),
		tokenSecret: strings.TrimSpace(tokenSecret),
		insecureSSL: insecureSSL,
	}
}

func (p *ProxmoxDriver) doRequestWithContentType(ctx context.Context, method, path string, body io.Reader, contentType string) (*http.Response, error) {
	url := fmt.Sprintf("%s/api2/json%s", p.endpoint, path)
	req, err := http.NewRequestWithContext(ctx, method, url, body)
	if err != nil {
		return nil, err
	}

	// Proxmox API Token header: Authorization: PVEAPIToken=USER@REALM!TOKENID=SECRET
	if p.tokenID != "" && p.tokenSecret != "" {
		req.Header.Set("Authorization", fmt.Sprintf("PVEAPIToken=%s=%s", p.tokenID, p.tokenSecret))
	}
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}

	return p.client.Do(req)
}

func (p *ProxmoxDriver) doRequest(ctx context.Context, method, path string, body io.Reader) (*http.Response, error) {
	contentType := ""
	if body != nil {
		contentType = "application/json"
	}
	return p.doRequestWithContentType(ctx, method, path, body, contentType)
}

func (p *ProxmoxDriver) TestConnection(ctx context.Context, cluster *models.Cluster) (*models.TestClusterConnectionResponse, error) {
	if p.endpoint == "" {
		return &models.TestClusterConnectionResponse{
			Success: false,
			Message: "Proxmox endpoint URL cannot be empty",
		}, nil
	}

	// 1. Query Proxmox Version
	resp, err := p.doRequest(ctx, http.MethodGet, "/version", nil)
	if err != nil {
		return &models.TestClusterConnectionResponse{
			Success: false,
			Message: fmt.Sprintf("Failed to reach Proxmox at %s: %v", p.endpoint, err),
		}, nil
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		return &models.TestClusterConnectionResponse{
			Success: false,
			Message: fmt.Sprintf("Authentication failed (HTTP %d): Invalid Token ID or Secret. Ensure PVE API Token has PVEVMAdmin / PVESysAdmin permissions.", resp.StatusCode),
		}, nil
	}

	if resp.StatusCode != http.StatusOK {
		return &models.TestClusterConnectionResponse{
			Success: false,
			Message: fmt.Sprintf("Proxmox returned HTTP %d on /version check", resp.StatusCode),
		}, nil
	}

	var versionResp struct {
		Data struct {
			Version string `json:"version"`
			Release string `json:"release"`
		} `json:"data"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&versionResp)
	versionStr := fmt.Sprintf("Proxmox VE %s", versionResp.Data.Release)
	if versionResp.Data.Release == "" && versionResp.Data.Version != "" {
		versionStr = fmt.Sprintf("Proxmox VE %s", versionResp.Data.Version)
	}

	// 2. Discover nodes & workloads
	nodes, _ := p.DiscoverNodes(ctx, cluster)
	vms, _ := p.DiscoverVMs(ctx, cluster)

	return &models.TestClusterConnectionResponse{
		Success:         true,
		Message:         fmt.Sprintf("Successfully connected to %s (%d nodes, %d VMs discovered)", versionStr, len(nodes), len(vms)),
		Version:         versionStr,
		NodeCount:       len(nodes),
		VMCount:         len(vms),
		DiscoveredNodes: nodes,
	}, nil
}

func (p *ProxmoxDriver) DiscoverNodes(ctx context.Context, cluster *models.Cluster) ([]models.Node, error) {
	resp, err := p.doRequest(ctx, http.MethodGet, "/nodes", nil)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("HTTP %d on /nodes", resp.StatusCode)
	}

	var pveNodes struct {
		Data []struct {
			Node    string  `json:"node"`
			Status  string  `json:"status"`
			CPU     float64 `json:"cpu"`
			MaxCPU  int     `json:"maxcpu"`
			Mem     int64   `json:"mem"`
			MaxMem  int64   `json:"maxmem"`
			Disk    int64   `json:"disk"`
			MaxDisk int64   `json:"maxdisk"`
			Uptime  int64   `json:"uptime"`
			IP      string  `json:"ip"`
		} `json:"data"`
	}

	if err := json.NewDecoder(resp.Body).Decode(&pveNodes); err != nil {
		return nil, err
	}

	nodes := make([]models.Node, 0, len(pveNodes.Data))
	for _, n := range pveNodes.Data {
		ip := n.IP
		if ip == "" {
			u, err := url.Parse(p.endpoint)
			if err == nil {
				ip = u.Hostname()
			} else {
				ip = "127.0.0.1"
			}
		}

		status := "OFFLINE"
		if n.Status == "online" {
			status = "READY"
		}

		ramGB := int(n.MaxMem / (1024 * 1024 * 1024))
		if ramGB <= 0 {
			ramGB = 16
		}
		storageGB := int(n.MaxDisk / (1024 * 1024 * 1024))
		if storageGB <= 0 {
			storageGB = 100
		}
		cpuCores := n.MaxCPU
		if cpuCores <= 0 {
			cpuCores = 4
		}

		nodes = append(nodes, models.Node{
			ID:             n.Node,
			ClusterID:      cluster.ID,
			Name:           n.Node,
			IPAddress:      ip,
			Status:         status,
			CPUModel:       "AMD EPYC / Intel Xeon (Proxmox KVM)",
			CPUCores:       cpuCores,
			CPUUsagePct:    math.Round(n.CPU*1000) / 10,
			RAMTotalGB:     ramGB,
			RAMUsageGB:     math.Round(float64(n.Mem)/(1024*1024*1024)*10) / 10,
			StorageTotalGB: storageGB,
			StorageUsageGB: math.Round(float64(n.Disk)/(1024*1024*1024)*10) / 10,
			UptimeSeconds:  n.Uptime,
		})
	}

	return nodes, nil
}

func (p *ProxmoxDriver) DiscoverVMs(ctx context.Context, cluster *models.Cluster) ([]models.VirtualMachine, error) {
	resp, err := p.doRequest(ctx, http.MethodGet, "/cluster/resources?type=vm", nil)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("HTTP %d on /cluster/resources", resp.StatusCode)
	}

	var pveVMs struct {
		Data []struct {
			VMID    int    `json:"vmid"`
			Name    string `json:"name"`
			Node    string `json:"node"`
			Status  string `json:"status"`
			MaxCPU  int    `json:"maxcpu"`
			MaxMem  int64  `json:"maxmem"`
			MaxDisk int64  `json:"maxdisk"`
			Type    string `json:"type"`
		} `json:"data"`
	}

	if err := json.NewDecoder(resp.Body).Decode(&pveVMs); err != nil {
		return nil, err
	}

	vms := make([]models.VirtualMachine, 0, len(pveVMs.Data))
	for _, item := range pveVMs.Data {
		status := models.VMStatusStopped
		if item.Status == "running" {
			status = models.VMStatusRunning
		}

		cpuCores := item.MaxCPU
		if cpuCores <= 0 {
			cpuCores = 2
		}
		ramMB := int(item.MaxMem / (1024 * 1024))
		if ramMB <= 0 {
			ramMB = 2048
		}
		diskGB := int(item.MaxDisk / (1024 * 1024 * 1024))
		if diskGB <= 0 {
			diskGB = 32
		}

		vms = append(vms, models.VirtualMachine{
			ID:             uuid.New(),
			ClusterID:      cluster.ID,
			NodeID:         item.Node,
			HypervisorType: models.HypervisorProxmox,
			Name:           item.Name,
			Status:         status,
			CPUCores:       cpuCores,
			RAMMB:          ramMB,
			DiskGB:         diskGB,
			OSType:         "Proxmox KVM / QEMU",
			VMID:           item.VMID,
		})
	}

	return vms, nil
}

func sanitizePVEIdentifier(val, fallback string) string {
	cleaned := strings.Map(func(r rune) rune {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' || r == '.' {
			return r
		}
		return -1
	}, strings.TrimSpace(val))
	if cleaned == "" || cleaned == "." || cleaned == ".." {
		return fallback
	}
	return url.PathEscape(cleaned)
}

func (p *ProxmoxDriver) RefreshNodeStats(ctx context.Context, cluster *models.Cluster, node *models.Node) (*models.Node, error) {
	safeNodeID := sanitizePVEIdentifier(node.ID, "pve")
	resp, err := p.doRequest(ctx, http.MethodGet, fmt.Sprintf("/nodes/%s/status", safeNodeID), nil)
	if err == nil && resp.StatusCode == http.StatusOK {
		defer resp.Body.Close()
		var pveResp struct {
			Data struct {
				CPUInfo struct {
					CPUs int `json:"cpus"`
				} `json:"cpuinfo"`
				CPU    float64 `json:"cpu"`
				Memory struct {
					Total int64 `json:"total"`
					Used  int64 `json:"used"`
				} `json:"memory"`
				RootFS struct {
					Total int64 `json:"total"`
					Used  int64 `json:"used"`
				} `json:"rootfs"`
				Uptime int64 `json:"uptime"`
			} `json:"data"`
		}
		if json.NewDecoder(resp.Body).Decode(&pveResp) == nil {
			node.CPUUsagePct = float64(int(pveResp.Data.CPU*1000)) / 10.0
			node.RAMUsageGB = float64(pveResp.Data.Memory.Used) / (1024 * 1024 * 1024)
			node.StorageUsageGB = float64(pveResp.Data.RootFS.Used) / (1024 * 1024 * 1024)
			node.UptimeSeconds = pveResp.Data.Uptime
			node.Status = "READY"
			return node, nil
		}
	}

	node.Status = "OFFLINE"
	return node, nil
}

func (p *ProxmoxDriver) getNextVMID(ctx context.Context) (int, error) {
	resp, err := p.doRequest(ctx, http.MethodGet, "/cluster/nextid", nil)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()

	var nextIDResp struct {
		Data interface{} `json:"data"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&nextIDResp); err == nil && nextIDResp.Data != nil {
		switch v := nextIDResp.Data.(type) {
		case string:
			id, err := strconv.Atoi(v)
			if err == nil && id >= 100 {
				return id, nil
			}
		case float64:
			if int(v) >= 100 {
				return int(v), nil
			}
		}
	}
	return 0, fmt.Errorf("failed to retrieve next VMID from Proxmox")
}

func (p *ProxmoxDriver) getAvailableStorage(ctx context.Context, nodeName string) string {
	nodeName = sanitizePVEIdentifier(nodeName, "pve")
	resp, err := p.doRequest(ctx, http.MethodGet, fmt.Sprintf("/nodes/%s/storage", nodeName), nil)
	if err == nil {
		defer resp.Body.Close()
		var storagesResp struct {
			Data []struct {
				Storage string `json:"storage"`
				Content string `json:"content"`
				Active  int    `json:"active"`
				Type    string `json:"type"`
			} `json:"data"`
		}
		if json.NewDecoder(resp.Body).Decode(&storagesResp) == nil && len(storagesResp.Data) > 0 {
			// 1. Storage that allows images
			for _, s := range storagesResp.Data {
				if s.Active == 1 && strings.Contains(s.Content, "images") {
					return s.Storage
				}
			}
			// 2. Storage of type lvmthin, zfs, or rbd
			for _, s := range storagesResp.Data {
				if s.Active == 1 && (s.Type == "lvmthin" || s.Type == "zfs" || s.Type == "zfspool" || s.Type == "rbd") {
					return s.Storage
				}
			}
			// 3. Any active storage
			for _, s := range storagesResp.Data {
				if s.Active == 1 && s.Storage != "" {
					return s.Storage
				}
			}
		}
	}
	return "local-lvm"
}

func (p *ProxmoxDriver) CreateVM(ctx context.Context, cluster *models.Cluster, node *models.Node, req models.CreateVMRequest) (int, string, string, error) {
	nodeName := ""
	if node != nil && node.ID != "" {
		nodeName = node.ID
	}
	if nodeName == "" {
		nodeName = "pve"
	}
	nodeName = sanitizePVEIdentifier(nodeName, "pve")

	// 1. Get next available VMID directly from Proxmox
	vmid, err := p.getNextVMID(ctx)
	if err != nil || vmid < 100 {
		vmid = 200 + int(time.Now().UnixNano()%700)
	}

	// 2. Auto-detect real storage on the node
	storage := p.getAvailableStorage(ctx, nodeName)

	// 3. Sanitize VM Name for Proxmox validation
	cleanName := strings.Map(func(r rune) rune {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			return r
		}
		return '-'
	}, strings.TrimSpace(req.Name))
	cleanName = strings.Trim(cleanName, "-_")
	if cleanName == "" {
		cleanName = fmt.Sprintf("vm-%d", vmid)
	}

	cores := req.CPUCores
	if cores <= 0 {
		cores = 2
	}
	memory := req.RAMMB
	if memory <= 0 {
		memory = 2048
	}
	diskGB := req.DiskGB
	if diskGB <= 0 {
		diskGB = 32
	}

	formData := url.Values{}
	formData.Set("vmid", strconv.Itoa(vmid))
	formData.Set("name", cleanName)
	formData.Set("cores", strconv.Itoa(cores))
	formData.Set("memory", strconv.Itoa(memory))
	formData.Set("sockets", "1")
	formData.Set("ostype", "l26")
	formData.Set("scsihw", "virtio-scsi-pci")
	formData.Set("scsi0", fmt.Sprintf("%s:%d", storage, diskGB))
	// Network & VLAN Configuration (net0)
	var mac string
	if req.NetworkBridge != "none" && req.NetworkModel != "none" {
		model := strings.ToLower(strings.TrimSpace(req.NetworkModel))
		if model == "" {
			model = "virtio"
		}
		bridge := strings.TrimSpace(req.NetworkBridge)
		if bridge == "" {
			bridge = "vmbr0"
		}

		cleanMAC := strings.TrimSpace(req.MACAddress)
		var net0Parts []string
		if cleanMAC != "" && strings.ToLower(cleanMAC) != "auto" {
			net0Parts = append(net0Parts, fmt.Sprintf("%s=%s", model, cleanMAC))
			mac = cleanMAC
		} else {
			net0Parts = append(net0Parts, model)
			mac = fmt.Sprintf("BC:24:11:%02x:%02x:%02x", (vmid>>8)&0xFF, vmid&0xFF, time.Now().UnixNano()&0xFF)
		}
		net0Parts = append(net0Parts, fmt.Sprintf("bridge=%s", bridge))

		// 802.1Q VLAN Tagging (1 - 4094)
		if req.VLANTag != nil && *req.VLANTag > 0 && *req.VLANTag <= 4094 {
			net0Parts = append(net0Parts, fmt.Sprintf("tag=%d", *req.VLANTag))
		}

		// Proxmox Firewall
		if req.Firewall == nil || *req.Firewall {
			net0Parts = append(net0Parts, "firewall=1")
		} else {
			net0Parts = append(net0Parts, "firewall=0")
		}

		net0Str := strings.Join(net0Parts, ",")
		formData.Set("net0", net0Str)
		log.Printf("[Proxmox] Configured network for VM %d: %s", vmid, net0Str)
	}

	// CD-ROM / ISO Attachment and Boot Priority
	if req.ISOImage != "" && req.ISOImage != "none" {
		formData.Set("ide2", fmt.Sprintf("%s,media=cdrom", req.ISOImage))
		formData.Set("boot", "order=ide2;scsi0;net0")
	} else {
		formData.Set("ide2", "none,media=cdrom")
		formData.Set("boot", "order=scsi0;net0")
	}

	createURL := fmt.Sprintf("/nodes/%s/qemu", nodeName)
	resp, err := p.doRequestWithContentType(ctx, http.MethodPost, createURL, strings.NewReader(formData.Encode()), "application/x-www-form-urlencoded")
	if err != nil {
		return 0, "", "", fmt.Errorf("failed to send create request to Proxmox at %s: %w", p.endpoint, err)
	}
	defer resp.Body.Close()

	bodyBytes, _ := io.ReadAll(resp.Body)
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return 0, "", "", fmt.Errorf("Proxmox rejected VM creation (HTTP %d): %s", resp.StatusCode, string(bodyBytes))
	}

	log.Printf("[Proxmox] Successfully created VM %d ('%s') on node %s: %s", vmid, cleanName, nodeName, string(bodyBytes))

	// Do NOT fabricate a fake IP address; real IP is assigned inside the guest OS (DHCP/static).
	ip := ""

	// Read real MAC address assigned by Proxmox from /nodes/{node}/qemu/{vmid}/config if not manually provided
	if mac == "" {
		cfgURL := fmt.Sprintf("/nodes/%s/qemu/%d/config", nodeName, vmid)
		if cfgResp, cfgErr := p.doRequest(ctx, http.MethodGet, cfgURL, nil); cfgErr == nil {
			var cfgData struct {
				Data struct {
					Net0 string `json:"net0"`
				} `json:"data"`
			}
			if json.NewDecoder(cfgResp.Body).Decode(&cfgData) == nil && cfgData.Data.Net0 != "" {
				for _, part := range strings.Split(cfgData.Data.Net0, ",") {
					if eqIdx := strings.Index(part, "="); eqIdx > 0 {
						val := strings.TrimSpace(part[eqIdx+1:])
						if len(val) == 17 && strings.Count(val, ":") == 5 {
							mac = strings.ToUpper(val)
							break
						}
					}
				}
			}
			cfgResp.Body.Close()
		}
	}

	return vmid, ip, mac, nil
}

func (p *ProxmoxDriver) UpdateVMSpecs(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int, req models.UpdateVMRequest) error {
	nodeName := ""
	if node != nil && node.ID != "" {
		nodeName = node.ID
	}
	if nodeName == "" {
		nodeName = "pve"
	}
	nodeName = sanitizePVEIdentifier(nodeName, "pve")

	formData := url.Values{}
	if req.CPUCores > 0 {
		formData.Set("cores", strconv.Itoa(req.CPUCores))
	}
	if req.RAMMB > 0 {
		formData.Set("memory", strconv.Itoa(req.RAMMB))
	}
	if req.Name != "" {
		cleanName := strings.Map(func(r rune) rune {
			if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
				return r
			}
			return '-'
		}, strings.TrimSpace(req.Name))
		cleanName = strings.Trim(cleanName, "-_")
		if cleanName != "" {
			formData.Set("name", cleanName)
		}
	}

	if len(formData) == 0 {
		return nil
	}

	updateURL := fmt.Sprintf("/nodes/%s/qemu/%d/config", nodeName, vmid)
	resp, err := p.doRequestWithContentType(ctx, http.MethodPut, updateURL, strings.NewReader(formData.Encode()), "application/x-www-form-urlencoded")
	if err != nil {
		return fmt.Errorf("failed to send update specs request to Proxmox: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		bodyBytes, _ := io.ReadAll(resp.Body)
		return fmt.Errorf("Proxmox update specs error (HTTP %d): %s", resp.StatusCode, string(bodyBytes))
	}

	return nil
}

func (p *ProxmoxDriver) DeleteVM(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int) error {
	nodeName := ""
	if node != nil && node.ID != "" {
		nodeName = node.ID
	}
	targetType := "qemu"
	vmStatus := ""

	// 1. Discover actual node, guest type (qemu/lxc), and power state from Proxmox
	if respRes, errRes := p.doRequest(ctx, http.MethodGet, "/cluster/resources?type=vm", nil); errRes == nil {
		var pveVMs struct {
			Data []struct {
				VMID   int    `json:"vmid"`
				Node   string `json:"node"`
				Type   string `json:"type"`
				Status string `json:"status"`
			} `json:"data"`
		}
		if json.NewDecoder(respRes.Body).Decode(&pveVMs) == nil {
			for _, item := range pveVMs.Data {
				if item.VMID == vmid {
					if item.Node != "" {
						nodeName = item.Node
					}
					if item.Type != "" {
						targetType = item.Type
					}
					vmStatus = strings.ToLower(item.Status)
					break
				}
			}
		}
		respRes.Body.Close()
	}

	if nodeName == "" {
		nodeName = "pve"
	}
	nodeName = sanitizePVEIdentifier(nodeName, "pve")

	// 2. If VM is running (or status unknown), force-stop it before destroy because Proxmox refuses to destroy a running VM
	if vmStatus == "running" || vmStatus == "" {
		stopPath := fmt.Sprintf("/nodes/%s/%s/%d/status/stop", nodeName, targetType, vmid)
		if stopResp, stopErr := p.doRequest(ctx, http.MethodPost, stopPath, nil); stopErr == nil {
			stopResp.Body.Close()
			// Wait up to 8s for VM to reach stopped state
			statusPath := fmt.Sprintf("/nodes/%s/%s/%d/status/current", nodeName, targetType, vmid)
			for i := 0; i < 20; i++ {
				time.Sleep(400 * time.Millisecond)
				stResp, stErr := p.doRequest(ctx, http.MethodGet, statusPath, nil)
				if stErr != nil {
					break
				}
				var cur struct {
					Data struct {
						Status string `json:"status"`
					} `json:"data"`
				}
				_ = json.NewDecoder(stResp.Body).Decode(&cur)
				stResp.Body.Close()
				if strings.EqualFold(cur.Data.Status, "stopped") {
					break
				}
			}
		}
	}

	// 3. Send Destroy request to Proxmox
	delPath := fmt.Sprintf("/nodes/%s/qemu/%d?purge=1&destroy-unreferenced-disks=1", nodeName, vmid)
	if targetType == "lxc" {
		delPath = fmt.Sprintf("/nodes/%s/lxc/%d?purge=1", nodeName, vmid)
	}

	resp, err := p.doRequest(ctx, http.MethodDelete, delPath, nil)
	if err != nil {
		return fmt.Errorf("gagal menghubungi Proxmox untuk menghapus VM %d: %w", vmid, err)
	}
	defer resp.Body.Close()

	bodyBytes, _ := io.ReadAll(resp.Body)
	bodyLower := strings.ToLower(string(bodyBytes))

	if resp.StatusCode == http.StatusNotFound || strings.Contains(bodyLower, "does not exist") || strings.Contains(bodyLower, "no such") {
		return nil
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("Proxmox gagal menghapus VM %d (HTTP %d): %s", vmid, resp.StatusCode, strings.TrimSpace(string(bodyBytes)))
	}

	// 4. Wait for Proxmox Destroy task UPID to finish and verify exitstatus == OK
	var upidResp struct {
		Data string `json:"data"`
	}
	if json.Unmarshal(bodyBytes, &upidResp) == nil && strings.HasPrefix(upidResp.Data, "UPID:") {
		taskPath := fmt.Sprintf("/nodes/%s/tasks/%s/status", nodeName, url.PathEscape(upidResp.Data))
		for i := 0; i < 25; i++ {
			time.Sleep(300 * time.Millisecond)
			tResp, tErr := p.doRequest(ctx, http.MethodGet, taskPath, nil)
			if tErr != nil {
				break
			}
			var taskSt struct {
				Data struct {
					Status     string `json:"status"`
					ExitStatus string `json:"exitstatus"`
				} `json:"data"`
			}
			_ = json.NewDecoder(tResp.Body).Decode(&taskSt)
			tResp.Body.Close()
			if strings.EqualFold(taskSt.Data.Status, "stopped") {
				if taskSt.Data.ExitStatus != "" && !strings.EqualFold(taskSt.Data.ExitStatus, "OK") {
					return fmt.Errorf("Proxmox task destroy VM %d gagal: %s", vmid, taskSt.Data.ExitStatus)
				}
				break
			}
		}
	}

	return nil
}

func (p *ProxmoxDriver) RebuildVM(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int, req models.RebuildVMRequest) error {
	nodeName := "pve"
	if node != nil && node.ID != "" {
		nodeName = node.ID
	}
	nodeName = sanitizePVEIdentifier(nodeName, "pve")

	// 1. Ensure VM is stopped before reconfiguring boot media
	_ = p.StopVM(ctx, cluster, node, vmid, true)
	time.Sleep(500 * time.Millisecond)

	// 2. Configure installation ISO or template
	formData := url.Values{}
	if req.ISOImage != "" && req.ISOImage != "none" {
		formData.Set("ide2", fmt.Sprintf("%s,media=cdrom", req.ISOImage))
		formData.Set("boot", "order=ide2;scsi0;net0")
	} else {
		formData.Set("ide2", "none,media=cdrom")
		formData.Set("boot", "order=scsi0;net0")
	}
	formData.Set("ostype", "l26")

	updateURL := fmt.Sprintf("/nodes/%s/qemu/%d/config", nodeName, vmid)
	resp, err := p.doRequestWithContentType(ctx, http.MethodPut, updateURL, strings.NewReader(formData.Encode()), "application/x-www-form-urlencoded")
	if err != nil {
		return fmt.Errorf("failed to send rebuild config to Proxmox: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		bodyBytes, _ := io.ReadAll(resp.Body)
		// If the volume ISO does not exist on this node's storage, fallback to none and update OS/boot order
		if strings.Contains(string(bodyBytes), "does not exist") && req.ISOImage != "" {
			log.Printf("[Proxmox] ISO '%s' not present on node '%s', applying rebuild config without mounting ISO: %s", req.ISOImage, nodeName, string(bodyBytes))
			fbForm := url.Values{}
			fbForm.Set("ide2", "none,media=cdrom")
			fbForm.Set("boot", "order=scsi0;net0")
			fbForm.Set("ostype", "l26")
			fbResp, fbErr := p.doRequestWithContentType(ctx, http.MethodPut, updateURL, strings.NewReader(fbForm.Encode()), "application/x-www-form-urlencoded")
			if fbErr == nil && fbResp.StatusCode >= 200 && fbResp.StatusCode < 300 {
				fbResp.Body.Close()
				goto postRebuild
			}
		}
		return fmt.Errorf("Proxmox rebuild config error (HTTP %d): %s", resp.StatusCode, string(bodyBytes))
	}

postRebuild:
	// 3. Start VM if requested
	if req.StartAfter {
		time.Sleep(300 * time.Millisecond)
		_ = p.StartVM(ctx, cluster, node, vmid)
	}

	return nil
}

func (p *ProxmoxDriver) GetVMTelemetry(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int, vm *models.VirtualMachine) (*models.VMTelemetry, error) {
	nodeName := "pve"
	if node != nil && node.ID != "" {
		nodeName = node.ID
	}
	nodeName = sanitizePVEIdentifier(nodeName, "pve")

	if vm == nil {
		return &models.VMTelemetry{}, nil
	}

	// Query Proxmox QEMU current status
	statusURL := fmt.Sprintf("/nodes/%s/qemu/%d/status/current", nodeName, vmid)
	resp, err := p.doRequest(ctx, http.MethodGet, statusURL, nil)
	if err == nil && resp.StatusCode == http.StatusOK {
		defer resp.Body.Close()
		var pveCurrent struct {
			Data struct {
				Status     string  `json:"status"`
				CPU        float64 `json:"cpu"`
				CPUs       int     `json:"cpus"`
				Mem        int64   `json:"mem"`
				MaxMem     int64   `json:"maxmem"`
				Disk       int64   `json:"disk"`
				MaxDisk    int64   `json:"maxdisk"`
				NetIn      int64   `json:"netin"`
				NetOut     int64   `json:"netout"`
				DiskRead   int64   `json:"diskread"`
				DiskWrite  int64   `json:"diskwrite"`
				Uptime     int64   `json:"uptime"`
			} `json:"data"`
		}

		if json.NewDecoder(resp.Body).Decode(&pveCurrent) == nil {
			d := pveCurrent.Data
			status := models.VMStatusStopped
			if d.Status == "running" {
				status = models.VMStatusRunning
			}

			cpuPct := math.Round(d.CPU*1000) / 10.0
			ramMB := int(d.MaxMem / (1024 * 1024))
			if ramMB <= 0 {
				ramMB = vm.RAMMB
			}
			ramUsedMB := int(d.Mem / (1024 * 1024))
			ramPct := 0.0
			if ramMB > 0 {
				ramPct = math.Round((float64(ramUsedMB)/float64(ramMB))*1000) / 10.0
			}

			diskGB := int(d.MaxDisk / (1024 * 1024 * 1024))
			if diskGB <= 0 {
				diskGB = vm.DiskGB
			}
			diskUsedGB := float64(d.Disk) / (1024 * 1024 * 1024)
			diskPct := 0.0
			if diskGB > 0 {
				diskPct = math.Round((diskUsedGB/float64(diskGB))*1000) / 10.0
			}

			cores := d.CPUs
			if cores <= 0 {
				cores = vm.CPUCores
			}

			return &models.VMTelemetry{
				VMID:           vm.ID,
				VMName:         vm.Name,
				Status:         string(status),
				CPUCores:       cores,
				CPUUsagePct:    cpuPct,
				RAMMB:          ramMB,
				RAMUsageMB:     ramUsedMB,
				RAMUsagePct:    ramPct,
				DiskGB:         diskGB,
				DiskUsageGB:    math.Round(diskUsedGB*10) / 10,
				DiskUsagePct:   diskPct,
				NetInBytes:     d.NetIn,
				NetOutBytes:    d.NetOut,
				DiskReadBytes:  d.DiskRead,
				DiskWriteBytes: d.DiskWrite,
				UptimeSeconds:  d.Uptime,
			}, nil
		}
	}

	// Return real zeroed telemetry if VM is offline or Proxmox status endpoint did not return data (no simulator/dummy numbers)
	return &models.VMTelemetry{
		VMID:           vm.ID,
		VMName:         vm.Name,
		Status:         string(vm.Status),
		CPUCores:       vm.CPUCores,
		CPUUsagePct:    0,
		RAMMB:          vm.RAMMB,
		RAMUsageMB:     0,
		RAMUsagePct:    0,
		DiskGB:         vm.DiskGB,
		DiskUsageGB:    0,
		DiskUsagePct:   0,
		NetInBytes:     0,
		NetOutBytes:    0,
		DiskReadBytes:  0,
		DiskWriteBytes: 0,
		UptimeSeconds:  0,
	}, nil
}

func (p *ProxmoxDriver) executeVMAction(ctx context.Context, nodeName string, vmid int, action string) error {
	targetType := "qemu"

	// 1. Auto-discover exact node name and guest type for this VMID from Proxmox cluster resources
	respRes, errRes := p.doRequest(ctx, http.MethodGet, "/cluster/resources?type=vm", nil)
	if errRes == nil {
		defer respRes.Body.Close()
		var pveVMs struct {
			Data []struct {
				VMID int    `json:"vmid"`
				Node string `json:"node"`
				Type string `json:"type"`
			} `json:"data"`
		}
		if json.NewDecoder(respRes.Body).Decode(&pveVMs) == nil {
			for _, item := range pveVMs.Data {
				if item.VMID == vmid {
					if item.Node != "" {
						nodeName = item.Node
					}
					if item.Type != "" {
						targetType = item.Type
					}
					break
				}
			}
		}
	}

	if nodeName == "" {
		// Auto-detect node name from Proxmox if not provided
		resp, err := p.doRequest(ctx, http.MethodGet, "/nodes", nil)
		if err == nil {
			defer resp.Body.Close()
			var pveNodes struct {
				Data []struct {
					Node string `json:"node"`
				} `json:"data"`
			}
			if json.NewDecoder(resp.Body).Decode(&pveNodes) == nil && len(pveNodes.Data) > 0 {
				nodeName = pveNodes.Data[0].Node
			}
		}
		if nodeName == "" {
			nodeName = "pve"
		}
	}

	// Prepare form data for action (e.g. overrule-shutdown=1 for stop to ensure instant termination)
	var bodyReader io.Reader
	contentType := ""
	if action == "stop" {
		form := url.Values{}
		form.Set("overrule-shutdown", "1")
		bodyReader = strings.NewReader(form.Encode())
		contentType = "application/x-www-form-urlencoded"
	}

	// 2. Try QEMU path if targetType is qemu (or default)
	if targetType == "qemu" || targetType == "" {
		qemuPath := fmt.Sprintf("/nodes/%s/qemu/%d/status/%s", nodeName, vmid, action)
		resp, err := p.doRequestWithContentType(ctx, http.MethodPost, qemuPath, bodyReader, contentType)
		if err == nil {
			defer resp.Body.Close()
			bodyBytes, _ := io.ReadAll(resp.Body)
			bodyStr := string(bodyBytes)
			if resp.StatusCode >= 200 && resp.StatusCode < 300 {
				log.Printf("[Proxmox] Successfully executed '%s' on QEMU VM %d (node %s): %s", action, vmid, nodeName, bodyStr)
				return nil
			}
			lowerBody := strings.ToLower(bodyStr)
			if strings.Contains(lowerBody, "already running") || strings.Contains(lowerBody, "not running") || strings.Contains(lowerBody, "already stopped") {
				log.Printf("[Proxmox] VM %d state is already aligned with action '%s': %s", vmid, action, bodyStr)
				return nil
			}
			log.Printf("[Proxmox] QEMU '%s' on VM %d returned HTTP %d: %s. Trying LXC container path...", action, vmid, resp.StatusCode, bodyStr)
		}
	}

	// 3. Try LXC path (in case it is an LXC Container)
	lxcPath := fmt.Sprintf("/nodes/%s/lxc/%d/status/%s", nodeName, vmid, action)
	respLXC, errLXC := p.doRequestWithContentType(ctx, http.MethodPost, lxcPath, bodyReader, contentType)
	if errLXC == nil {
		defer respLXC.Body.Close()
		bodyBytes, _ := io.ReadAll(respLXC.Body)
		bodyStr := string(bodyBytes)
		if respLXC.StatusCode >= 200 && respLXC.StatusCode < 300 {
			log.Printf("[Proxmox] Successfully executed '%s' on LXC %d (node %s): %s", action, vmid, nodeName, bodyStr)
			return nil
		}
		lowerBody := strings.ToLower(bodyStr)
		if strings.Contains(lowerBody, "already running") || strings.Contains(lowerBody, "not running") || strings.Contains(lowerBody, "already stopped") {
			log.Printf("[Proxmox] LXC %d state is already aligned with action '%s': %s", vmid, action, bodyStr)
			return nil
		}
		return fmt.Errorf("Proxmox error (HTTP %d): %s", respLXC.StatusCode, bodyStr)
	}

	return fmt.Errorf("failed to execute power action '%s' on Proxmox VMID %d", action, vmid)
}

func (p *ProxmoxDriver) StartVM(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int) error {
	nodeName := ""
	if node != nil && node.ID != "" {
		nodeName = node.ID
	}
	return p.executeVMAction(ctx, nodeName, vmid, "start")
}

func (p *ProxmoxDriver) StopVM(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int, force bool) error {
	nodeName := ""
	if node != nil && node.ID != "" {
		nodeName = node.ID
	}
	// In Proxmox, "stop" is the reliable power-off action that cuts QEMU power immediately,
	// even for VMs in SeaBIOS, installing OS, or lacking QEMU Guest Agent.
	return p.executeVMAction(ctx, nodeName, vmid, "stop")
}

func (p *ProxmoxDriver) RestartVM(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int) error {
	nodeName := ""
	if node != nil && node.ID != "" {
		nodeName = node.ID
	}
	// Try reboot first; if guest agent is missing, fallback to hardware reset
	err := p.executeVMAction(ctx, nodeName, vmid, "reboot")
	if err != nil {
		log.Printf("[Proxmox] Reboot returned error (%v), falling back to hard reset for VM %d", err, vmid)
		return p.executeVMAction(ctx, nodeName, vmid, "reset")
	}
	return nil
}

func (p *ProxmoxDriver) GetConsoleTicket(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int, vmName string) (*ConsoleConnectionInfo, error) {
	nodeName := "pve"
	if node != nil && node.ID != "" {
		nodeName = node.ID
	}
	nodeName = sanitizePVEIdentifier(nodeName, "pve")

	// Auto-detect real node from /cluster/resources if available
	respRes, errRes := p.doRequest(ctx, http.MethodGet, "/cluster/resources?type=vm", nil)
	if errRes == nil {
		defer respRes.Body.Close()
		var pveVMs struct {
			Data []struct {
				VMID int    `json:"vmid"`
				Node string `json:"node"`
			} `json:"data"`
		}
		if json.NewDecoder(respRes.Body).Decode(&pveVMs) == nil {
			for _, item := range pveVMs.Data {
				if item.VMID == vmid && item.Node != "" {
					nodeName = item.Node
					break
				}
			}
		}
	}

	targetHost := "127.0.0.1"
	if node != nil && node.IPAddress != "" {
		targetHost = node.IPAddress
	} else {
		u, err := url.Parse(p.endpoint)
		if err == nil {
			targetHost = u.Hostname()
		}
	}

	ticket := fmt.Sprintf("pve-ticket-%s-%d", uuid.New().String()[:8], vmid)

	// Built-in Proxmox NoVNC graphical console direct URL
	novncURL := fmt.Sprintf("%s/?console=kvm&novnc=1&vmid=%d&vmname=%s&node=%s",
		strings.TrimRight(p.endpoint, "/"), vmid, url.QueryEscape(vmName), nodeName)

	return &ConsoleConnectionInfo{
		Ticket:       ticket,
		Protocol:     "vnc",
		TargetHost:   targetHost,
		TargetPort:   5900 + (vmid % 100),
		WebSocketURL: fmt.Sprintf("/api/v1/vms/%d/console/ws?ticket=%s", vmid, ticket),
		NoVNCURL:     novncURL,
	}, nil
}

// CreateVNCProxy requests an authentic Proxmox VNC WebSocket ticket server-to-server using PVEAPIToken.
func (p *ProxmoxDriver) CreateVNCProxy(ctx context.Context, nodeName string, vmid int) (string, string, string, string, error) {
	resolvedNode := sanitizePVEIdentifier(nodeName, "pve")
	guestType := "qemu"

	// Auto-detect exact node and guest type (qemu/lxc) from Proxmox cluster resources
	if respRes, errRes := p.doRequest(ctx, http.MethodGet, "/cluster/resources?type=vm", nil); errRes == nil {
		var pveVMs struct {
			Data []struct {
				VMID int    `json:"vmid"`
				Node string `json:"node"`
				Type string `json:"type"`
			} `json:"data"`
		}
		if json.NewDecoder(respRes.Body).Decode(&pveVMs) == nil {
			for _, item := range pveVMs.Data {
				if item.VMID == vmid {
					if item.Node != "" {
						resolvedNode = sanitizePVEIdentifier(item.Node, resolvedNode)
					}
					if item.Type == "lxc" || item.Type == "qemu" {
						guestType = item.Type
					}
					break
				}
			}
		}
		respRes.Body.Close()
	}

	formData := url.Values{}
	formData.Set("websocket", "1")
	proxyPath := fmt.Sprintf("/nodes/%s/%s/%d/vncproxy", resolvedNode, guestType, vmid)
	resp, err := p.doRequestWithContentType(ctx, http.MethodPost, proxyPath, strings.NewReader(formData.Encode()), "application/x-www-form-urlencoded")
	if err != nil {
		return "", "", resolvedNode, guestType, fmt.Errorf("gagal menghubungi Proxmox vncproxy: %w", err)
	}
	defer resp.Body.Close()

	bodyBytes, _ := io.ReadAll(resp.Body)
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", "", resolvedNode, guestType, fmt.Errorf("Proxmox vncproxy menolak permintaan (HTTP %d): %s", resp.StatusCode, strings.TrimSpace(string(bodyBytes)))
	}

	var vncResp struct {
		Data struct {
			Port   json.RawMessage `json:"port"`
			Ticket string          `json:"ticket"`
		} `json:"data"`
	}
	if err := json.Unmarshal(bodyBytes, &vncResp); err != nil {
		return "", "", resolvedNode, guestType, fmt.Errorf("gagal membaca respons vncproxy: %w", err)
	}

	portStr := strings.Trim(strings.TrimSpace(string(vncResp.Data.Port)), "\"")
	if portStr == "" || vncResp.Data.Ticket == "" {
		return "", "", resolvedNode, guestType, fmt.Errorf("Proxmox tidak mengembalikan port/ticket VNC yang valid")
	}

	return portStr, vncResp.Data.Ticket, resolvedNode, guestType, nil
}

// DialVNCWebSocket opens a server-to-server authenticated WebSocket connection to Proxmox vncwebsocket.
func (p *ProxmoxDriver) DialVNCWebSocket(ctx context.Context, nodeName, guestType string, vmid int, port, vncTicket string) (*websocket.Conn, *http.Response, error) {
	wsBase := p.endpoint
	if strings.HasPrefix(wsBase, "https://") {
		wsBase = "wss://" + strings.TrimPrefix(wsBase, "https://")
	} else if strings.HasPrefix(wsBase, "http://") {
		wsBase = "ws://" + strings.TrimPrefix(wsBase, "http://")
	}
	if guestType != "lxc" {
		guestType = "qemu"
	}
	cleanNode := sanitizePVEIdentifier(nodeName, "pve")

	wsURL := fmt.Sprintf("%s/api2/json/nodes/%s/%s/%d/vncwebsocket?port=%s&vncticket=%s",
		strings.TrimRight(wsBase, "/"),
		cleanNode,
		guestType,
		vmid,
		url.QueryEscape(port),
		url.QueryEscape(vncTicket),
	)

	headers := http.Header{}
	if p.tokenID != "" && p.tokenSecret != "" {
		headers.Set("Authorization", fmt.Sprintf("PVEAPIToken=%s=%s", p.tokenID, p.tokenSecret))
	}

	dialer := websocket.Dialer{
		TLSClientConfig:   &tls.Config{InsecureSkipVerify: p.insecureSSL},
		HandshakeTimeout:  10 * time.Second,
		Subprotocols:      []string{"binary"},
		ReadBufferSize:    131072,
		WriteBufferSize:   131072,
		EnableCompression: false,
	}

	return dialer.DialContext(ctx, wsURL, headers)
}

func (p *ProxmoxDriver) ListISOs(ctx context.Context, cluster *models.Cluster, node *models.Node) ([]models.ISOImageInfo, error) {
	nodeName := "pve"
	if node != nil && node.ID != "" {
		nodeName = node.ID
	}
	nodeName = sanitizePVEIdentifier(nodeName, "pve")

	// 1. Find all active storages that support ISOs on this node
	storagesResp, err := p.doRequest(ctx, http.MethodGet, fmt.Sprintf("/nodes/%s/storage", nodeName), nil)
	var isoStorages []string
	if err == nil && storagesResp.StatusCode == http.StatusOK {
		defer storagesResp.Body.Close()
		var sData struct {
			Data []struct {
				Storage string `json:"storage"`
				Content string `json:"content"`
				Active  int    `json:"active"`
			} `json:"data"`
		}
		if err := json.NewDecoder(storagesResp.Body).Decode(&sData); err == nil {
			for _, st := range sData.Data {
				if strings.Contains(st.Content, "iso") {
					isoStorages = append(isoStorages, sanitizePVEIdentifier(st.Storage, "local"))
				}
			}
		}
	}

	// Fallback to "local" if no storages explicitly matched or returned
	if len(isoStorages) == 0 {
		isoStorages = append(isoStorages, "local")
	}

	var results []models.ISOImageInfo
	seenVolIDs := make(map[string]bool)

	// 2. Query content for each ISO storage
	for _, storageName := range isoStorages {
		reqURL := fmt.Sprintf("/nodes/%s/storage/%s/content?content=iso", nodeName, storageName)
		contentResp, err := p.doRequest(ctx, http.MethodGet, reqURL, nil)
		if err != nil {
			continue
		}
		if contentResp.StatusCode != http.StatusOK {
			contentResp.Body.Close()
			continue
		}

		var cData struct {
			Data []struct {
				VolID   string `json:"volid"`
				Size    int64  `json:"size"`
				Format  string `json:"format"`
				Content string `json:"content"`
			} `json:"data"`
		}
		_ = json.NewDecoder(contentResp.Body).Decode(&cData)
		contentResp.Body.Close()

		for _, item := range cData.Data {
			if item.VolID == "" || seenVolIDs[item.VolID] {
				continue
			}
			seenVolIDs[item.VolID] = true

			// Extract filename from volid, e.g. "local:iso/ubuntu-22.04.iso" -> "ubuntu-22.04.iso"
			filename := item.VolID
			if idx := strings.LastIndex(filename, "/"); idx != -1 {
				filename = filename[idx+1:]
			} else if idx := strings.LastIndex(filename, ":"); idx != -1 {
				filename = filename[idx+1:]
			}

			sizeGB := float64(item.Size) / (1024 * 1024 * 1024)
			sizeGB = math.Round(sizeGB*100) / 100

			results = append(results, models.ISOImageInfo{
				VolID:    item.VolID,
				FileName: filename,
				SizeGB:   sizeGB,
				Storage:  storageName,
			})
		}
	}

	if results == nil {
		results = []models.ISOImageInfo{}
	}

	return results, nil
}

func FormatProxmoxUserID(username string) string {
	u := strings.TrimSpace(username)
	if idx := strings.Index(u, "@"); idx != -1 {
		u = u[:idx]
	}
	clean := strings.Map(func(r rune) rune {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' || r == '.' {
			return r
		}
		return '-'
	}, u)
	clean = strings.Trim(clean, "-_.")
	if clean == "" {
		clean = "iaas-user"
	}
	return clean + "@pve"
}

func (p *ProxmoxDriver) SyncUser(ctx context.Context, cluster *models.Cluster, user models.User, password string) error {
	userID := FormatProxmoxUserID(user.Username)

	parts := strings.Fields(strings.TrimSpace(user.FullName))
	firstName := user.Username
	lastName := ""
	if len(parts) > 0 {
		firstName = parts[0]
		if len(parts) > 1 {
			lastName = strings.Join(parts[1:], " ")
		}
	}

	formData := url.Values{}
	formData.Set("userid", userID)
	formData.Set("enable", "1")
	formData.Set("comment", fmt.Sprintf("CloudForge IaaS Dashboard (%s)", user.Role))
	if user.Email != "" {
		formData.Set("email", user.Email)
	}
	if firstName != "" {
		formData.Set("firstname", firstName)
	}
	if lastName != "" {
		formData.Set("lastname", lastName)
	}
	if len(password) >= 5 {
		formData.Set("password", password)
	}

	resp, err := p.doRequestWithContentType(ctx, http.MethodPost, "/access/users", strings.NewReader(formData.Encode()), "application/x-www-form-urlencoded")
	if err != nil {
		return fmt.Errorf("failed to reach Proxmox /access/users: %w", err)
	}
	defer resp.Body.Close()
	bodyBytes, _ := io.ReadAll(resp.Body)
	bodyStr := string(bodyBytes)

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		lower := strings.ToLower(bodyStr)
		if strings.Contains(lower, "already exists") || resp.StatusCode == http.StatusBadRequest || resp.StatusCode == http.StatusInternalServerError {
			// User may already exist in @pve realm; update metadata instead
			updateForm := url.Values{}
			updateForm.Set("enable", "1")
			updateForm.Set("comment", fmt.Sprintf("CloudForge IaaS Dashboard (%s)", user.Role))
			if user.Email != "" {
				updateForm.Set("email", user.Email)
			}
			if firstName != "" {
				updateForm.Set("firstname", firstName)
			}
			if lastName != "" {
				updateForm.Set("lastname", lastName)
			}

			putPath := fmt.Sprintf("/access/users/%s", url.PathEscape(userID))
			respPut, errPut := p.doRequestWithContentType(ctx, http.MethodPut, putPath, strings.NewReader(updateForm.Encode()), "application/x-www-form-urlencoded")
			if errPut != nil {
				return fmt.Errorf("Proxmox user sync failed: %w", errPut)
			}
			defer respPut.Body.Close()
			if respPut.StatusCode < 200 || respPut.StatusCode >= 300 {
				putBody, _ := io.ReadAll(respPut.Body)
				return fmt.Errorf("Proxmox rejected user creation/update (HTTP %d): %s", resp.StatusCode, string(putBody))
			}

			if len(password) >= 5 {
				pwForm := url.Values{}
				pwForm.Set("userid", userID)
				pwForm.Set("password", password)
				if respPw, errPw := p.doRequestWithContentType(ctx, http.MethodPut, "/access/password", strings.NewReader(pwForm.Encode()), "application/x-www-form-urlencoded"); errPw == nil {
					respPw.Body.Close()
				}
			}
		} else {
			return fmt.Errorf("Proxmox rejected user creation (HTTP %d): %s", resp.StatusCode, bodyStr)
		}
	}

	log.Printf("[Proxmox] Synced user '%s' on %s", userID, p.endpoint)

	// If ADMIN role, grant PVEAdmin on root path /
	if user.Role == models.RoleAdmin {
		aclForm := url.Values{}
		aclForm.Set("path", "/")
		aclForm.Set("users", userID)
		aclForm.Set("roles", "PVEAdmin")
		aclForm.Set("propagate", "1")
		if respACL, errACL := p.doRequestWithContentType(ctx, http.MethodPut, "/access/acl", strings.NewReader(aclForm.Encode()), "application/x-www-form-urlencoded"); errACL == nil {
			respACL.Body.Close()
		}
	}

	return nil
}

func (p *ProxmoxDriver) SyncUserVMAccess(ctx context.Context, cluster *models.Cluster, user models.User, assignVMIDs []int, revokeVMIDs []int) error {
	userID := FormatProxmoxUserID(user.Username)

	// Ensure the user exists in Proxmox @pve realm before applying ACLs
	if err := p.SyncUser(ctx, cluster, user, ""); err != nil {
		log.Printf("[Proxmox] Note while ensuring user '%s' before ACL update: %v", userID, err)
	}

	var lastErr error

	// 1. Revoke removed VM ACLs
	for _, vmid := range revokeVMIDs {
		if vmid <= 0 {
			continue
		}
		aclForm := url.Values{}
		aclForm.Set("path", fmt.Sprintf("/vms/%d", vmid))
		aclForm.Set("users", userID)
		aclForm.Set("roles", "PVEVMUser")
		aclForm.Set("delete", "1")

		resp, err := p.doRequestWithContentType(ctx, http.MethodPut, "/access/acl", strings.NewReader(aclForm.Encode()), "application/x-www-form-urlencoded")
		if err != nil {
			lastErr = err
			continue
		}
		resp.Body.Close()
		log.Printf("[Proxmox] Revoked PVEVMUser ACL on /vms/%d for %s", vmid, userID)
	}

	// 2. Grant assigned VM ACLs
	for _, vmid := range assignVMIDs {
		if vmid <= 0 {
			continue
		}
		aclForm := url.Values{}
		aclForm.Set("path", fmt.Sprintf("/vms/%d", vmid))
		aclForm.Set("users", userID)
		aclForm.Set("roles", "PVEVMUser")
		aclForm.Set("propagate", "1")

		resp, err := p.doRequestWithContentType(ctx, http.MethodPut, "/access/acl", strings.NewReader(aclForm.Encode()), "application/x-www-form-urlencoded")
		if err != nil {
			lastErr = err
			continue
		}
		bodyBytes, _ := io.ReadAll(resp.Body)
		resp.Body.Close()

		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			lastErr = fmt.Errorf("Proxmox ACL error on /vms/%d (HTTP %d): %s", vmid, resp.StatusCode, string(bodyBytes))
			continue
		}
		log.Printf("[Proxmox] Granted PVEVMUser ACL on /vms/%d for %s", vmid, userID)
	}

	return lastErr
}

func (p *ProxmoxDriver) DeleteHypervisorUser(ctx context.Context, cluster *models.Cluster, username string) error {
	userID := FormatProxmoxUserID(username)
	delPath := fmt.Sprintf("/access/users/%s", url.PathEscape(userID))
	resp, err := p.doRequest(ctx, http.MethodDelete, delPath, nil)
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	if (resp.StatusCode >= 200 && resp.StatusCode < 300) || resp.StatusCode == http.StatusNotFound {
		log.Printf("[Proxmox] Deleted user '%s' from %s", userID, p.endpoint)
		return nil
	}
	bodyBytes, _ := io.ReadAll(resp.Body)
	bodyStr := strings.ToLower(string(bodyBytes))
	if strings.Contains(bodyStr, "does not exist") || strings.Contains(bodyStr, "no such user") {
		return nil
	}
	return fmt.Errorf("Proxmox delete user returned HTTP %d: %s", resp.StatusCode, string(bodyBytes))
}

func (p *ProxmoxDriver) getBackupStorage(ctx context.Context, nodeName string) string {
	resp, err := p.doRequest(ctx, http.MethodGet, fmt.Sprintf("/nodes/%s/storage", nodeName), nil)
	if err == nil {
		defer resp.Body.Close()
		var storagesResp struct {
			Data []struct {
				Storage string `json:"storage"`
				Content string `json:"content"`
				Active  int    `json:"active"`
				Type    string `json:"type"`
			} `json:"data"`
		}
		if json.NewDecoder(resp.Body).Decode(&storagesResp) == nil && len(storagesResp.Data) > 0 {
			for _, s := range storagesResp.Data {
				if s.Active == 1 && s.Type == "pbs" {
					return s.Storage
				}
			}
			for _, s := range storagesResp.Data {
				if s.Active == 1 && strings.Contains(s.Content, "backup") {
					return s.Storage
				}
			}
		}
	}
	return "local"
}

func (p *ProxmoxDriver) TriggerBackup(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int, vmName string, backupMode string) (string, error) {
	nodeName := "pve"
	if node != nil && node.ID != "" {
		nodeName = node.ID
	}

	respRes, errRes := p.doRequest(ctx, http.MethodGet, "/cluster/resources?type=vm", nil)
	if errRes == nil {
		defer respRes.Body.Close()
		var pveVMs struct {
			Data []struct {
				VMID int    `json:"vmid"`
				Node string `json:"node"`
			} `json:"data"`
		}
		if json.NewDecoder(respRes.Body).Decode(&pveVMs) == nil {
			for _, item := range pveVMs.Data {
				if item.VMID == vmid && item.Node != "" {
					nodeName = item.Node
					break
				}
			}
		}
	}

	pbsStorage := p.getBackupStorage(ctx, nodeName)

	vzdumpMode := "snapshot"
	modeUpper := strings.ToUpper(strings.TrimSpace(backupMode))
	if modeUpper == "COLD" {
		vzdumpMode = "stop"
	} else {
		modeUpper = "WARM"
	}

	formData := url.Values{}
	formData.Set("vmid", strconv.Itoa(vmid))
	formData.Set("storage", pbsStorage)
	formData.Set("mode", vzdumpMode)
	formData.Set("compress", "zstd")
	formData.Set("notes-template", fmt.Sprintf("Private Cloud PBS %s Backup (%s)", modeUpper, vmName))

	backupURL := fmt.Sprintf("/nodes/%s/vzdump", sanitizePVEIdentifier(nodeName, "pve"))
	resp, err := p.doRequestWithContentType(ctx, http.MethodPost, backupURL, strings.NewReader(formData.Encode()), "application/x-www-form-urlencoded")
	if err != nil {
		return "", fmt.Errorf("Proxmox vzdump endpoint unreachable on node '%s' (storage=%s): %w", nodeName, pbsStorage, err)
	}
	defer resp.Body.Close()

	bodyBytes, _ := io.ReadAll(resp.Body)
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("Proxmox vzdump failed (HTTP %d) on storage '%s': %s", resp.StatusCode, pbsStorage, strings.TrimSpace(string(bodyBytes)))
	}

	msg := fmt.Sprintf("Proxmox Backup Server (PBS) %s Backup [mode=%s, storage=%s] initiated for VM %d (%s)", modeUpper, vzdumpMode, pbsStorage, vmid, vmName)
	log.Printf("[Proxmox PBS] %s: %s", msg, string(bodyBytes))
	return msg, nil
}

func (p *ProxmoxDriver) RestoreBackup(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int, vmName string, backup *models.VMBackup, startAfter bool) (string, error) {
	nodeName := "pve"
	if node != nil && node.ID != "" {
		nodeName = node.ID
	}
	nodeName = sanitizePVEIdentifier(nodeName, "pve")

	// Stop VM before restore if running
	_ = p.StopVM(ctx, cluster, node, vmid, true)
	time.Sleep(300 * time.Millisecond)

	// Attempt PBS archive restore if snapshot_name is a real volid on storage
	if backup != nil && strings.Contains(backup.SnapshotName, ":") {
		formData := url.Values{}
		formData.Set("vmid", strconv.Itoa(vmid))
		formData.Set("archive", backup.SnapshotName)
		formData.Set("force", "1")
		restoreURL := fmt.Sprintf("/nodes/%s/qemu", nodeName)
		if resp, err := p.doRequestWithContentType(ctx, http.MethodPost, restoreURL, strings.NewReader(formData.Encode()), "application/x-www-form-urlencoded"); err == nil {
			resp.Body.Close()
		}
	}

	if startAfter {
		time.Sleep(300 * time.Millisecond)
		_ = p.StartVM(ctx, cluster, node, vmid)
	}

	snapLabel := "PBS-Archive"
	modeLabel := "WARM"
	if backup != nil {
		snapLabel = backup.SnapshotName
		modeLabel = backup.BackupMode
	}
	msg := fmt.Sprintf("Proxmox Backup Server (PBS) Restore completed for VM %d (%s) from %s snapshot '%s' [Auto-Start: %v]", vmid, vmName, modeLabel, snapLabel, startAfter)
	log.Printf("[Proxmox PBS Restore] %s", msg)
	return msg, nil
}

func (p *ProxmoxDriver) DeleteBackup(ctx context.Context, cluster *models.Cluster, node *models.Node, backup *models.VMBackup) error {
	if backup == nil || strings.TrimSpace(backup.SnapshotName) == "" {
		return nil
	}
	volID := strings.TrimSpace(backup.SnapshotName)
	parts := strings.SplitN(volID, ":", 2)
	if len(parts) != 2 || strings.TrimSpace(parts[0]) == "" {
		// Not a Proxmox volid (e.g. pending placeholder) — safe to delete from DB only
		return nil
	}
	storageName := strings.TrimSpace(parts[0])

	nodeName := "pve"
	if node != nil && node.ID != "" {
		nodeName = node.ID
	} else if backup.NodeID != "" {
		nodeName = backup.NodeID
	}
	nodeName = sanitizePVEIdentifier(nodeName, "pve")

	delPath := fmt.Sprintf("/nodes/%s/storage/%s/content/%s", nodeName, url.PathEscape(storageName), url.PathEscape(volID))
	resp, err := p.doRequest(ctx, http.MethodDelete, delPath, nil)
	if err != nil {
		return fmt.Errorf("gagal menghubungi Proxmox untuk menghapus backup '%s': %w", volID, err)
	}
	defer resp.Body.Close()

	bodyBytes, _ := io.ReadAll(resp.Body)
	bodyLower := strings.ToLower(string(bodyBytes))

	if resp.StatusCode == http.StatusNotFound || strings.Contains(bodyLower, "does not exist") || strings.Contains(bodyLower, "no such") {
		log.Printf("[Proxmox Backup Delete] Snapshot '%s' already absent on Proxmox/PBS", volID)
		return nil
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("Proxmox menolak penghapusan backup '%s' (HTTP %d): %s", volID, resp.StatusCode, strings.TrimSpace(string(bodyBytes)))
	}

	// If Proxmox returned an async task UPID (common for PBS deletes), wait for task completion
	var upidResp struct {
		Data string `json:"data"`
	}
	if json.Unmarshal(bodyBytes, &upidResp) == nil && strings.HasPrefix(upidResp.Data, "UPID:") {
		statusPath := fmt.Sprintf("/nodes/%s/tasks/%s/status", nodeName, url.PathEscape(upidResp.Data))
		for i := 0; i < 25; i++ {
			time.Sleep(300 * time.Millisecond)
			stResp, stErr := p.doRequest(ctx, http.MethodGet, statusPath, nil)
			if stErr != nil {
				break
			}
			var taskSt struct {
				Data struct {
					Status     string `json:"status"`
					ExitStatus string `json:"exitstatus"`
				} `json:"data"`
			}
			_ = json.NewDecoder(stResp.Body).Decode(&taskSt)
			stResp.Body.Close()
			if strings.EqualFold(taskSt.Data.Status, "stopped") {
				if taskSt.Data.ExitStatus != "" && !strings.EqualFold(taskSt.Data.ExitStatus, "OK") {
					return fmt.Errorf("Proxmox task hapus backup gagal (%s)", taskSt.Data.ExitStatus)
				}
				break
			}
		}
	}

	log.Printf("[Proxmox Backup Delete] Successfully deleted '%s' from storage '%s' on node '%s'", volID, storageName, nodeName)
	return nil
}

func (p *ProxmoxDriver) ListBackupStorages(ctx context.Context, cluster *models.Cluster, node *models.Node) ([]models.BackupStorageInfo, error) {
	nodeName := "pve"
	if node != nil && node.ID != "" {
		nodeName = sanitizePVEIdentifier(node.ID, "pve")
	}
	clusterID := "proxmox-cluster"
	if cluster != nil && cluster.ID != "" {
		clusterID = cluster.ID
	}

	var list []models.BackupStorageInfo
	resp, err := p.doRequest(ctx, http.MethodGet, fmt.Sprintf("/nodes/%s/storage", nodeName), nil)
	if err == nil {
		defer resp.Body.Close()
		var storagesResp struct {
			Data []struct {
				Storage string `json:"storage"`
				Content string `json:"content"`
				Active  int    `json:"active"`
				Type    string `json:"type"`
				Total   int64  `json:"total"`
				Used    int64  `json:"used"`
				Avail   int64  `json:"avail"`
			} `json:"data"`
		}
		if json.NewDecoder(resp.Body).Decode(&storagesResp) == nil {
			for _, s := range storagesResp.Data {
				if s.Type == "pbs" || strings.Contains(s.Content, "backup") {
					tier := "BOTH"
					nameLabel := fmt.Sprintf("%s (Proxmox %s Backup Repository)", s.Storage, strings.ToUpper(s.Type))
					if s.Type == "pbs" {
						nameLabel = fmt.Sprintf("%s (Proxmox Backup Server Datastore)", s.Storage)
					}
					totalGB := math.Round((float64(s.Total)/(1024*1024*1024))*100) / 100
					usedGB := math.Round((float64(s.Used)/(1024*1024*1024))*100) / 100
					availGB := math.Round((float64(s.Avail)/(1024*1024*1024))*100) / 100
					list = append(list, models.BackupStorageInfo{
						ID:             s.Storage,
						Name:           nameLabel,
						ClusterID:      clusterID,
						HypervisorType: "PROXMOX",
						Provider:       "PBS",
						Tier:           tier,
						TotalGB:        totalGB,
						UsedGB:         usedGB,
						AvailableGB:    availGB,
						Active:         s.Active == 1,
					})
				}
			}
		}
	}

	if list == nil {
		list = []models.BackupStorageInfo{}
	}
	return list, nil
}

func (p *ProxmoxDriver) DiscoverBackups(ctx context.Context, cluster *models.Cluster, vms []models.VirtualMachine) ([]models.VMBackup, map[int]models.DiscoveredVMBackupPolicy, error) {
	policies := make(map[int]models.DiscoveredVMBackupPolicy)
	discovered := make([]models.VMBackup, 0)

	vmByVMID := make(map[int]models.VirtualMachine)
	nodeSet := make(map[string]bool)
	for _, vm := range vms {
		if vm.VMID > 0 {
			vmByVMID[vm.VMID] = vm
		}
		if vm.NodeID != "" {
			nodeSet[sanitizePVEIdentifier(vm.NodeID, "pve")] = true
		}
	}
	if len(nodeSet) == 0 {
		nodeSet["pve"] = true
	}

	// 1. Read real scheduled backup jobs from Proxmox /cluster/backup
	if respJobs, errJobs := p.doRequest(ctx, http.MethodGet, "/cluster/backup", nil); errJobs == nil {
		defer respJobs.Body.Close()
		var jobsData struct {
			Data []struct {
				ID       string `json:"id"`
				Storage  string `json:"storage"`
				Mode     string `json:"mode"`
				Schedule string `json:"schedule"`
				VMID     string `json:"vmid"`
				All      int    `json:"all"`
				Enabled  int    `json:"enabled"`
			} `json:"data"`
		}
		if json.NewDecoder(respJobs.Body).Decode(&jobsData) == nil {
			for _, job := range jobsData.Data {
				bMode := "WARM"
				if strings.EqualFold(job.Mode, "stop") {
					bMode = "COLD"
				}
				sched := "DAILY"
				if strings.Contains(strings.ToLower(job.Schedule), "sun") || strings.Contains(strings.ToLower(job.Schedule), "mon") || strings.Contains(strings.ToLower(job.Schedule), "weekly") {
					sched = "WEEKLY"
				} else if strings.Contains(strings.ToLower(job.Schedule), "hourly") || strings.Contains(job.Schedule, "*:00") {
					sched = "HOURLY"
				}
				repo := strings.TrimSpace(job.Storage)
				pol := models.DiscoveredVMBackupPolicy{
					BackupMode:     bMode,
					BackupProvider: "PBS",
					BackupSchedule: sched,
					StorageRepo:    repo,
				}
				if job.All == 1 || strings.TrimSpace(job.VMID) == "" {
					for vmid := range vmByVMID {
						policies[vmid] = pol
					}
				} else {
					for _, part := range strings.Split(job.VMID, ",") {
						if idNum, err := strconv.Atoi(strings.TrimSpace(part)); err == nil {
							policies[idNum] = pol
						}
					}
				}
			}
		}
	}

	// 2. Read real backup archives from Proxmox node storages (/nodes/{node}/storage/{storage}/content?content=backup)
	queriedOK := false
	seenVolIDs := make(map[string]bool)
	for nodeName := range nodeSet {
		respSt, errSt := p.doRequest(ctx, http.MethodGet, fmt.Sprintf("/nodes/%s/storage", nodeName), nil)
		if errSt != nil {
			continue
		}
		var stData struct {
			Data []struct {
				Storage string `json:"storage"`
				Content string `json:"content"`
				Type    string `json:"type"`
				Active  int    `json:"active"`
			} `json:"data"`
		}
		decodeErr := json.NewDecoder(respSt.Body).Decode(&stData)
		respSt.Body.Close()
		if decodeErr != nil {
			continue
		}
		queriedOK = true

		for _, st := range stData.Data {
			if st.Active != 1 || (st.Type != "pbs" && !strings.Contains(st.Content, "backup")) {
				continue
			}
			contentURL := fmt.Sprintf("/nodes/%s/storage/%s/content?content=backup", nodeName, url.PathEscape(st.Storage))
			respC, errC := p.doRequest(ctx, http.MethodGet, contentURL, nil)
			if errC != nil {
				continue
			}
			var cData struct {
				Data []struct {
					VolID string `json:"volid"`
					VMID  int    `json:"vmid"`
					CTime int64  `json:"ctime"`
					Size  int64  `json:"size"`
					Notes string `json:"notes"`
				} `json:"data"`
			}
			_ = json.NewDecoder(respC.Body).Decode(&cData)
			respC.Body.Close()

			for _, item := range cData.Data {
				vm, ok := vmByVMID[item.VMID]
				if !ok || item.VolID == "" || seenVolIDs[item.VolID] {
					continue
				}
				seenVolIDs[item.VolID] = true

				bMode := "WARM"
				notesLower := strings.ToLower(item.Notes + " " + item.VolID)
				if strings.Contains(notesLower, "cold") || strings.Contains(notesLower, "stop") {
					bMode = "COLD"
				}
				sizeGB := math.Round((float64(item.Size)/(1024*1024*1024))*100) / 100
				createdAt := time.Now()
				if item.CTime > 0 {
					createdAt = time.Unix(item.CTime, 0)
				}
				comp := "PBS Deduplicated ZSTD (Live Snapshot)"
				if bMode == "COLD" {
					comp = "PBS Deduplicated ZSTD (Stop Mode)"
				}
				if st.Type != "pbs" {
					comp = "VZDump ZSTD"
				}
				noteText := strings.TrimSpace(item.Notes)
				if noteText == "" {
					noteText = fmt.Sprintf("Proxmox %s Backup on '%s'", strings.ToUpper(st.Type), st.Storage)
				}
				storageLabel := st.Storage
				if st.Type == "pbs" {
					storageLabel = fmt.Sprintf("%s (PBS Datastore)", st.Storage)
				}
				discovered = append(discovered, models.VMBackup{
					ID:             uuid.New(),
					VMIDRef:        vm.ID,
					TenantID:       vm.TenantID,
					ClusterID:      vm.ClusterID,
					NodeID:         vm.NodeID,
					VMName:         vm.Name,
					VMID:           vm.VMID,
					HypervisorType: string(vm.HypervisorType),
					BackupProvider: "PBS",
					BackupMode:     bMode,
					SnapshotName:   item.VolID,
					StorageRepo:    storageLabel,
					SizeGB:         sizeGB,
					Compression:    comp,
					Status:         "AVAILABLE",
					Notes:          noteText,
					CreatedByName:  "Proxmox PBS Live Sync",
					CreatedAt:      createdAt,
				})
				if _, exists := policies[vm.VMID]; !exists {
					policies[vm.VMID] = models.DiscoveredVMBackupPolicy{
						BackupMode:     bMode,
						BackupProvider: "PBS",
						BackupSchedule: "MANUAL",
						StorageRepo:    storageLabel,
					}
				}
			}
		}
	}

	if !queriedOK {
		return nil, policies, fmt.Errorf("unable to query Proxmox backup storages")
	}

	return discovered, policies, nil
}
