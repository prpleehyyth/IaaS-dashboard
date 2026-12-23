package drivers

import (
	"bytes"
	"context"
	"encoding/json"
	"encoding/xml"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"iaas-dashboard/internal/models"
)

type vmwareSOAPSession struct {
	Cookie            string
	SessionManager    string
	PropertyCollector string
	OvfManager        string
	RootFolder        string
}

type vmwareMigrationStore struct {
	mu       sync.RWMutex
	sessions map[string]*vmwareSOAPSession
	leases   map[string]string // leaseID -> host key
}

var vmwMigStore = &vmwareMigrationStore{
	sessions: make(map[string]*vmwareSOAPSession),
	leases:   make(map[string]string),
}

func (v *VMwareDriver) soapKey() string {
	return v.host + "|" + v.user
}

func (v *VMwareDriver) doSOAP(ctx context.Context, cookie string, bodyXML string) ([]byte, http.Header, error) {
	envelope := `<?xml version="1.0" encoding="UTF-8"?>` +
		`<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:vim25="urn:vim25" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
		`<soapenv:Body>` + bodyXML + `</soapenv:Body></soapenv:Envelope>`

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, fmt.Sprintf("%s/sdk", v.host), strings.NewReader(envelope))
	if err != nil {
		return nil, nil, err
	}
	req.Header.Set("Content-Type", "text/xml; charset=utf-8")
	req.Header.Set("SOAPAction", `"urn:vim25/8.0"`)
	if cookie != "" {
		req.Header.Set("Cookie", cookie)
	}

	resp, err := v.client.Do(req)
	if err != nil {
		return nil, nil, err
	}
	defer resp.Body.Close()

	respBytes, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, resp.Header, err
	}
	if resp.StatusCode >= 400 {
		if fault := extractSOAPFault(respBytes); fault != "" {
			return respBytes, resp.Header, fmt.Errorf("vSphere SOAP fault (HTTP %d): %s", resp.StatusCode, fault)
		}
		return respBytes, resp.Header, fmt.Errorf("vSphere SOAP error (HTTP %d): %s", resp.StatusCode, strings.TrimSpace(string(respBytes)))
	}
	return respBytes, resp.Header, nil
}

func extractSOAPFault(xmlData []byte) string {
	decoder := xml.NewDecoder(bytes.NewReader(xmlData))
	for {
		tok, err := decoder.Token()
		if err != nil {
			break
		}
		if se, ok := tok.(xml.StartElement); ok && se.Name.Local == "faultstring" {
			var msg string
			if err := decoder.DecodeElement(&msg, &se); err == nil {
				return strings.TrimSpace(msg)
			}
		}
	}
	return ""
}

func extractXMLTextByLocalName(xmlData []byte, localName string) string {
	decoder := xml.NewDecoder(bytes.NewReader(xmlData))
	for {
		tok, err := decoder.Token()
		if err != nil {
			break
		}
		if se, ok := tok.(xml.StartElement); ok && se.Name.Local == localName {
			var text string
			if err := decoder.DecodeElement(&text, &se); err == nil {
				return strings.TrimSpace(text)
			}
		}
	}
	return ""
}

func xmlEscapeString(s string) string {
	var buf bytes.Buffer
	_ = xml.EscapeText(&buf, []byte(s))
	return buf.String()
}

func (v *VMwareDriver) ensureSOAPSession(ctx context.Context) (*vmwareSOAPSession, error) {
	key := v.soapKey()
	vmwMigStore.mu.RLock()
	if existing, ok := vmwMigStore.sessions[key]; ok && existing.Cookie != "" {
		vmwMigStore.mu.RUnlock()
		return existing, nil
	}
	vmwMigStore.mu.RUnlock()

	// 1. RetrieveServiceContent
	scBody := `<vim25:RetrieveServiceContent><vim25:_this type="ServiceInstance">ServiceInstance</vim25:_this></vim25:RetrieveServiceContent>`
	scResp, _, err := v.doSOAP(ctx, "", scBody)
	if err != nil {
		return nil, fmt.Errorf("vSphere RetrieveServiceContent failed: %w", err)
	}

	sessMgr := extractXMLTextByLocalName(scResp, "sessionManager")
	if sessMgr == "" {
		sessMgr = "SessionManager"
	}
	propCol := extractXMLTextByLocalName(scResp, "propertyCollector")
	if propCol == "" {
		propCol = "propertyCollector"
	}
	ovfMgr := extractXMLTextByLocalName(scResp, "ovfManager")
	if ovfMgr == "" {
		ovfMgr = "OvfManager"
	}
	rootFolder := extractXMLTextByLocalName(scResp, "rootFolder")
	if rootFolder == "" {
		rootFolder = "group-d1"
	}

	// 2. Login
	loginBody := fmt.Sprintf(
		`<vim25:Login><vim25:_this type="SessionManager">%s</vim25:_this><vim25:userName>%s</vim25:userName><vim25:password>%s</vim25:password></vim25:Login>`,
		xmlEscapeString(sessMgr),
		xmlEscapeString(v.user),
		xmlEscapeString(v.password),
	)
	_, headers, err := v.doSOAP(ctx, "", loginBody)
	if err != nil {
		return nil, fmt.Errorf("vSphere SOAP Login failed: %w", err)
	}

	cookie := ""
	for _, c := range headers.Values("Set-Cookie") {
		if idx := strings.Index(c, ";"); idx > 0 {
			c = c[:idx]
		}
		if strings.Contains(c, "vmware_soap_session") {
			cookie = c
			break
		}
		if cookie == "" && c != "" {
			cookie = c
		}
	}
	if cookie == "" {
		cookie = "vmware_soap_session=active"
	}

	sess := &vmwareSOAPSession{
		Cookie:            cookie,
		SessionManager:    sessMgr,
		PropertyCollector: propCol,
		OvfManager:        ovfMgr,
		RootFolder:        rootFolder,
	}

	vmwMigStore.mu.Lock()
	vmwMigStore.sessions[key] = sess
	vmwMigStore.mu.Unlock()
	return sess, nil
}

func (v *VMwareDriver) waitForVSphereTask(ctx context.Context, sess *vmwareSOAPSession, taskMoRef string) (string, error) {
	if taskMoRef == "" {
		return "", nil
	}

	propBody := fmt.Sprintf(
		`<vim25:RetrievePropertiesEx>`+
			`<vim25:_this type="PropertyCollector">%s</vim25:_this>`+
			`<vim25:specSet>`+
			`<vim25:propSet><vim25:type>Task</vim25:type><vim25:pathSet>info.state</vim25:pathSet><vim25:pathSet>info.result</vim25:pathSet><vim25:pathSet>info.error</vim25:pathSet></vim25:propSet>`+
			`<vim25:objectSet><vim25:obj type="Task">%s</vim25:obj></vim25:objectSet>`+
			`</vim25:specSet>`+
			`<vim25:options/>`+
			`</vim25:RetrievePropertiesEx>`,
		xmlEscapeString(sess.PropertyCollector),
		xmlEscapeString(taskMoRef),
	)

	for attempt := 0; attempt < 3600; attempt++ {
		if attempt > 0 {
			select {
			case <-ctx.Done():
				return "", ctx.Err()
			case <-time.After(250 * time.Millisecond):
			}
		}

		respBytes, _, err := v.doSOAP(ctx, sess.Cookie, propBody)
		if err != nil {
			return "", fmt.Errorf("failed polling vSphere task %s: %w", taskMoRef, err)
		}

		state := ""
		result := ""
		errMsg := ""
		decoder := xml.NewDecoder(bytes.NewReader(respBytes))
		currentProp := ""
		for {
			tok, derr := decoder.Token()
			if derr != nil {
				break
			}
			se, ok := tok.(xml.StartElement)
			if !ok {
				continue
			}
			switch se.Name.Local {
			case "name":
				var n string
				if decoder.DecodeElement(&n, &se) == nil {
					currentProp = strings.TrimSpace(n)
				}
			case "val":
				if currentProp == "info.state" {
					var s string
					if decoder.DecodeElement(&s, &se) == nil {
						state = strings.TrimSpace(s)
					}
				} else if currentProp == "info.result" {
					var r string
					if decoder.DecodeElement(&r, &se) == nil {
						result = strings.TrimSpace(r)
					}
				}
			case "localizedMessage":
				var m string
				if decoder.DecodeElement(&m, &se) == nil {
					errMsg = strings.TrimSpace(m)
				}
			}
		}

		switch strings.ToLower(state) {
		case "success":
			return result, nil
		case "error":
			if errMsg == "" {
				errMsg = "unknown vSphere task error"
			}
			return "", fmt.Errorf("vSphere task %s failed: %s", taskMoRef, errMsg)
		case "queued", "running":
			continue
		default:
			if result != "" {
				return result, nil
			}
		}
	}

	return "", fmt.Errorf("timed out waiting for vSphere task %s", taskMoRef)
}

func decodeVSphereValueOrRaw(body []byte, target interface{}) error {
	var wrapper struct {
		Value json.RawMessage `json:"value"`
	}
	if err := json.Unmarshal(body, &wrapper); err == nil && len(wrapper.Value) > 0 && string(wrapper.Value) != "null" {
		return json.Unmarshal(wrapper.Value, target)
	}
	return json.Unmarshal(body, target)
}

func extractVSphereDatastoreFromPath(vmdkPath string) string {
	start := strings.Index(vmdkPath, "[")
	end := strings.Index(vmdkPath, "]")
	if start >= 0 && end > start+1 {
		return strings.TrimSpace(vmdkPath[start+1 : end])
	}
	return ""
}

func (v *VMwareDriver) InspectVMForMigration(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int) (*MigrationVMSpec, error) {
	resp, err := v.doRequest(ctx, http.MethodGet, fmt.Sprintf("/vcenter/vm/vm-%d", vmid), nil)
	if err != nil {
		return nil, fmt.Errorf("failed inspecting vCenter VM vm-%d: %w", vmid, err)
	}
	defer resp.Body.Close()

	bodyBytes, _ := io.ReadAll(resp.Body)
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("vCenter /vcenter/vm/vm-%d returned HTTP %d: %s", vmid, resp.StatusCode, strings.TrimSpace(string(bodyBytes)))
	}

	var raw struct {
		Name    string `json:"name"`
		GuestOS string `json:"guest_OS"`
		CPU     struct {
			Count int `json:"count"`
		} `json:"cpu"`
		Memory struct {
			SizeMiB int `json:"size_MiB"`
		} `json:"memory"`
		Boot struct {
			Type string `json:"type"`
		} `json:"boot"`
		Disks map[string]struct {
			Label    string `json:"label"`
			Type     string `json:"type"`
			Capacity int64  `json:"capacity"`
			Backing  struct {
				Type     string `json:"type"`
				VMDKFile string `json:"vmdk_file"`
			} `json:"backing"`
		} `json:"disks"`
		NICs map[string]struct {
			Label      string `json:"label"`
			Type       string `json:"type"`
			MACAddress string `json:"mac_address"`
			Backing    struct {
				Type        string `json:"type"`
				Network     string `json:"network"`
				NetworkName string `json:"network_name"`
			} `json:"backing"`
		} `json:"nics"`
	}

	if err := decodeVSphereValueOrRaw(bodyBytes, &raw); err != nil {
		return nil, fmt.Errorf("failed decoding vCenter VM vm-%d spec: %w", vmid, err)
	}

	biosMode := "bios"
	if strings.EqualFold(raw.Boot.Type, "EFI") || strings.EqualFold(raw.Boot.Type, "UEFI") {
		biosMode = "uefi"
	}

	diskKeys := make([]string, 0, len(raw.Disks))
	for k := range raw.Disks {
		diskKeys = append(diskKeys, k)
	}
	sort.Strings(diskKeys)

	disks := make([]MigrationDiskInfo, 0, len(diskKeys))
	for i, k := range diskKeys {
		d := raw.Disks[k]
		bus := strings.ToLower(strings.TrimSpace(d.Type))
		if bus == "" {
			bus = "scsi"
		}
		disks = append(disks, MigrationDiskInfo{
			Index:     i,
			Path:      d.Backing.VMDKFile,
			Storage:   extractVSphereDatastoreFromPath(d.Backing.VMDKFile),
			Format:    "vmdk",
			SizeBytes: d.Capacity,
			BusType:   bus,
		})
	}

	nicKeys := make([]string, 0, len(raw.NICs))
	for k := range raw.NICs {
		nicKeys = append(nicKeys, k)
	}
	sort.Strings(nicKeys)

	nics := make([]MigrationNICInfo, 0, len(nicKeys))
	for i, k := range nicKeys {
		n := raw.NICs[k]
		netName := n.Backing.NetworkName
		if netName == "" {
			netName = n.Backing.Network
		}
		nics = append(nics, MigrationNICInfo{
			Index:       i,
			Name:        n.Label,
			Model:       strings.ToLower(n.Type),
			MACAddress:  strings.ToUpper(n.MACAddress),
			NetworkName: netName,
		})
	}

	name := raw.Name
	if name == "" {
		name = fmt.Sprintf("vm-%d", vmid)
	}
	cpuCores := raw.CPU.Count
	if cpuCores <= 0 {
		cpuCores = 2
	}
	ramMB := raw.Memory.SizeMiB
	if ramMB <= 0 {
		ramMB = 4096
	}

	spec := &MigrationVMSpec{
		VMID:           vmid,
		Name:           name,
		HypervisorType: models.HypervisorVMware,
		CPUCores:       cpuCores,
		RAMMB:          ramMB,
		BIOSMode:       biosMode,
		OSType:         raw.GuestOS,
		Disks:          disks,
		NICs:           nics,
	}
	if len(nics) > 0 {
		spec.MACAddress = nics[0].MACAddress
		spec.NetworkName = nics[0].NetworkName
	}

	return spec, nil
}

func (v *VMwareDriver) ListMigrationStorages(ctx context.Context, cluster *models.Cluster, node *models.Node) ([]TargetStorageInfo, error) {
	resp, err := v.doRequest(ctx, http.MethodGet, "/vcenter/datastore", nil)
	if err != nil {
		return nil, fmt.Errorf("failed querying vCenter datastores: %w", err)
	}
	defer resp.Body.Close()

	bodyBytes, _ := io.ReadAll(resp.Body)
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("vCenter /vcenter/datastore returned HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(bodyBytes)))
	}

	var datastores []struct {
		Datastore string `json:"datastore"`
		Name      string `json:"name"`
		Type      string `json:"type"`
		FreeSpace int64  `json:"free_space"`
		Capacity  int64  `json:"capacity"`
	}
	if err := decodeVSphereValueOrRaw(bodyBytes, &datastores); err != nil {
		return nil, fmt.Errorf("failed decoding vCenter datastores: %w", err)
	}

	result := make([]TargetStorageInfo, 0, len(datastores))
	for _, ds := range datastores {
		result = append(result, TargetStorageInfo{
			ID:      ds.Datastore,
			Name:    ds.Name,
			Type:    ds.Type,
			TotalGB: math.Round((float64(ds.Capacity)/(1024*1024*1024))*100) / 100,
			FreeGB:  math.Round((float64(ds.FreeSpace)/(1024*1024*1024))*100) / 100,
			Active:  true,
		})
	}
	return result, nil
}

func (v *VMwareDriver) ListMigrationNetworks(ctx context.Context, cluster *models.Cluster, node *models.Node) ([]TargetNetworkInfo, error) {
	resp, err := v.doRequest(ctx, http.MethodGet, "/vcenter/network", nil)
	if err != nil {
		return nil, fmt.Errorf("failed querying vCenter networks: %w", err)
	}
	defer resp.Body.Close()

	bodyBytes, _ := io.ReadAll(resp.Body)
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("vCenter /vcenter/network returned HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(bodyBytes)))
	}

	var networks []struct {
		Network string `json:"network"`
		Name    string `json:"name"`
		Type    string `json:"type"`
	}
	if err := decodeVSphereValueOrRaw(bodyBytes, &networks); err != nil {
		return nil, fmt.Errorf("failed decoding vCenter networks: %w", err)
	}

	result := make([]TargetNetworkInfo, 0, len(networks))
	for _, n := range networks {
		result = append(result, TargetNetworkInfo{
			ID:   n.Network,
			Name: n.Name,
			Type: n.Type,
		})
	}
	return result, nil
}

func (v *VMwareDriver) enableVMChangedBlockTracking(ctx context.Context, sess *vmwareSOAPSession, vmid int) error {
	reconfigBody := fmt.Sprintf(
		`<vim25:ReconfigVM_Task>`+
			`<vim25:_this type="VirtualMachine">vm-%d</vim25:_this>`+
			`<vim25:spec><vim25:changeTrackingEnabled>true</vim25:changeTrackingEnabled></vim25:spec>`+
			`</vim25:ReconfigVM_Task>`,
		vmid,
	)
	respBytes, _, err := v.doSOAP(ctx, sess.Cookie, reconfigBody)
	if err != nil {
		return err
	}
	taskRef := extractXMLTextByLocalName(respBytes, "returnval")
	if taskRef != "" {
		_, err = v.waitForVSphereTask(ctx, sess, taskRef)
		return err
	}
	return nil
}

func (v *VMwareDriver) CreateMigrationSnapshot(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int, snapName string) (string, error) {
	sess, err := v.ensureSOAPSession(ctx)
	if err != nil {
		return "", err
	}

	// Enable CBT before taking the migration snapshot so QueryChangedDiskAreas succeeds.
	_ = v.enableVMChangedBlockTracking(ctx, sess, vmid)

	if strings.TrimSpace(snapName) == "" {
		snapName = fmt.Sprintf("cbt-mig-%d", time.Now().Unix())
	}

	snapBody := fmt.Sprintf(
		`<vim25:CreateSnapshot_Task>`+
			`<vim25:_this type="VirtualMachine">vm-%d</vim25:_this>`+
			`<vim25:name>%s</vim25:name>`+
			`<vim25:description>Cross-hypervisor migration CBT snapshot</vim25:description>`+
			`<vim25:memory>false</vim25:memory>`+
			`<vim25:quiesce>true</vim25:quiesce>`+
			`</vim25:CreateSnapshot_Task>`,
		vmid,
		xmlEscapeString(snapName),
	)

	respBytes, _, err := v.doSOAP(ctx, sess.Cookie, snapBody)
	if err != nil {
		return "", fmt.Errorf("vSphere CreateSnapshot_Task failed for vm-%d: %w", vmid, err)
	}

	taskRef := extractXMLTextByLocalName(respBytes, "returnval")
	snapRef, err := v.waitForVSphereTask(ctx, sess, taskRef)
	if err != nil {
		return "", fmt.Errorf("vSphere snapshot creation task failed for vm-%d: %w", vmid, err)
	}
	if snapRef == "" {
		snapRef = snapName
	}
	return snapRef, nil
}

func (v *VMwareDriver) RemoveMigrationSnapshot(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int, snapName string) error {
	sess, err := v.ensureSOAPSession(ctx)
	if err != nil {
		return err
	}
	if strings.TrimSpace(snapName) == "" {
		return nil
	}

	removeBody := fmt.Sprintf(
		`<vim25:RemoveSnapshot_Task>`+
			`<vim25:_this type="VirtualMachineSnapshot">%s</vim25:_this>`+
			`<vim25:removeChildren>false</vim25:removeChildren>`+
			`<vim25:consolidate>true</vim25:consolidate>`+
			`</vim25:RemoveSnapshot_Task>`,
		xmlEscapeString(snapName),
	)

	respBytes, _, err := v.doSOAP(ctx, sess.Cookie, removeBody)
	if err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "managedobjectnotfound") {
			return nil
		}
		return fmt.Errorf("vSphere RemoveSnapshot_Task failed for '%s': %w", snapName, err)
	}

	taskRef := extractXMLTextByLocalName(respBytes, "returnval")
	if taskRef != "" {
		if _, err := v.waitForVSphereTask(ctx, sess, taskRef); err != nil {
			return fmt.Errorf("vSphere snapshot removal task failed: %w", err)
		}
	}
	return nil
}

// ParseCBTResponseXML extracts CBT disk extents from a vSphere SOAP QueryChangedDiskAreasResponse payload.
func ParseCBTResponseXML(xmlBytes []byte) ([]CBTExtent, string, error) {
	decoder := xml.NewDecoder(bytes.NewReader(xmlBytes))
	extents := make([]CBTExtent, 0)
	nextChangeID := ""

	for {
		tok, err := decoder.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, "", fmt.Errorf("failed parsing CBT XML response: %w", err)
		}
		se, ok := tok.(xml.StartElement)
		if !ok {
			continue
		}
		switch se.Name.Local {
		case "changedArea":
			var area struct {
				Start  int64 `xml:"start"`
				Length int64 `xml:"length"`
			}
			if err := decoder.DecodeElement(&area, &se); err != nil {
				return nil, "", fmt.Errorf("failed decoding changedArea element: %w", err)
			}
			if area.Length > 0 {
				extents = append(extents, CBTExtent{
					StartOffset: area.Start,
					Length:      area.Length,
				})
			}
		case "changeId":
			var cid string
			if err := decoder.DecodeElement(&cid, &se); err == nil && strings.TrimSpace(cid) != "" {
				nextChangeID = strings.TrimSpace(cid)
			}
		}
	}
	return extents, nextChangeID, nil
}

func (v *VMwareDriver) QueryChangedDiskAreas(ctx context.Context, cluster *models.Cluster, node *models.Node, vmid int, snapRef string, diskIndex int, changeID string) ([]CBTExtent, string, error) {
	sess, err := v.ensureSOAPSession(ctx)
	if err != nil {
		return nil, "", err
	}

	if strings.TrimSpace(changeID) == "" {
		changeID = "*"
	}
	deviceKey := 2000 + diskIndex

	queryBody := fmt.Sprintf(
		`<vim25:QueryChangedDiskAreas>`+
			`<vim25:_this type="VirtualMachine">vm-%d</vim25:_this>`+
			`<vim25:snapshot type="VirtualMachineSnapshot">%s</vim25:snapshot>`+
			`<vim25:deviceKey>%d</vim25:deviceKey>`+
			`<vim25:startOffset>0</vim25:startOffset>`+
			`<vim25:changeId>%s</vim25:changeId>`+
			`</vim25:QueryChangedDiskAreas>`,
		vmid,
		xmlEscapeString(snapRef),
		deviceKey,
		xmlEscapeString(changeID),
	)

	respBytes, _, err := v.doSOAP(ctx, sess.Cookie, queryBody)
	if err != nil {
		return nil, "", fmt.Errorf("vSphere QueryChangedDiskAreas failed for vm-%d disk %d: %w", vmid, diskIndex, err)
	}

	extents, nextChangeID, err := ParseCBTResponseXML(respBytes)
	if err != nil {
		return nil, "", err
	}
	if nextChangeID == "" {
		nextChangeID = fmt.Sprintf("cbt-%d-%s-%d", vmid, snapRef, diskIndex)
	}
	return extents, nextChangeID, nil
}

func (v *VMwareDriver) AttachDiskToWorker(ctx context.Context, cluster *models.Cluster, node *models.Node, workerVMID int, diskPath string, readOnly bool) (string, error) {
	if workerVMID <= 0 {
		return "", fmt.Errorf("invalid VMware proxy worker VMID: %d", workerVMID)
	}
	payload := map[string]interface{}{
		"spec": map[string]interface{}{
			"type": "SCSI",
			"backing": map[string]interface{}{
				"type":      "VMDK_FILE",
				"vmdk_file": diskPath,
			},
		},
	}
	raw, _ := json.Marshal(payload)
	resp, err := v.doRequest(ctx, http.MethodPost, fmt.Sprintf("/vcenter/vm/vm-%d/hardware/disk", workerVMID), bytes.NewReader(raw))
	if err != nil {
		return "", fmt.Errorf("failed HotAdd attach disk '%s' to VMware proxy vm-%d: %w", diskPath, workerVMID, err)
	}
	defer resp.Body.Close()

	bodyBytes, _ := io.ReadAll(resp.Body)
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("vCenter HotAdd disk attach failed (HTTP %d): %s", resp.StatusCode, strings.TrimSpace(string(bodyBytes)))
	}

	var diskID string
	if err := decodeVSphereValueOrRaw(bodyBytes, &diskID); err != nil || diskID == "" {
		diskID = strings.Trim(strings.TrimSpace(string(bodyBytes)), "\"")
	}
	return diskID, nil
}

func (v *VMwareDriver) DetachDiskFromWorker(ctx context.Context, cluster *models.Cluster, node *models.Node, workerVMID int, slot string) error {
	if workerVMID <= 0 {
		return fmt.Errorf("invalid VMware proxy worker VMID: %d", workerVMID)
	}
	if strings.TrimSpace(slot) == "" {
		return fmt.Errorf("disk slot/key cannot be empty")
	}
	resp, err := v.doRequest(ctx, http.MethodDelete, fmt.Sprintf("/vcenter/vm/vm-%d/hardware/disk/%s", workerVMID, url.PathEscape(slot)), nil)
	if err != nil {
		return fmt.Errorf("failed detaching disk %s from VMware proxy vm-%d: %w", slot, workerVMID, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusNoContent && resp.StatusCode != http.StatusNotFound {
		bodyBytes, _ := io.ReadAll(resp.Body)
		return fmt.Errorf("vCenter HotAdd disk detach failed (HTTP %d): %s", resp.StatusCode, strings.TrimSpace(string(bodyBytes)))
	}
	return nil
}

func (v *VMwareDriver) ProvisionMigrationTargetVM(ctx context.Context, cluster *models.Cluster, node *models.Node, plan TargetVMProvisionPlan) (int, []string, error) {
	datastoreMOID := strings.TrimSpace(plan.Storage)
	if datastoreMOID == "" {
		var err error
		datastoreMOID, err = v.findDefaultDatastore(ctx)
		if err != nil {
			return 0, nil, fmt.Errorf("failed resolving target vCenter datastore: %w", err)
		}
	}

	folderMOID, _ := v.findDefaultFolder(ctx)
	resPoolMOID, _ := v.findDefaultResourcePool(ctx)

	placement := map[string]interface{}{
		"datastore": datastoreMOID,
	}
	if folderMOID != "" {
		placement["folder"] = folderMOID
	}
	if node != nil && strings.HasPrefix(node.ID, "host-") {
		placement["host"] = node.ID
	}
	if resPoolMOID != "" {
		placement["resource_pool"] = resPoolMOID
	}

	diskSizes := plan.DiskSizesGB
	if len(diskSizes) == 0 {
		diskSizes = []int{50}
	}
	disks := make([]map[string]interface{}, 0, len(diskSizes))
	for _, sz := range diskSizes {
		if sz <= 0 {
			sz = 20
		}
		disks = append(disks, map[string]interface{}{
			"type": "SCSI",
			"new_vmdk": map[string]interface{}{
				"capacity": int64(sz) * 1024 * 1024 * 1024,
			},
		})
	}

	bootType := "BIOS"
	if strings.EqualFold(plan.BIOSMode, "uefi") || strings.EqualFold(plan.BIOSMode, "efi") || strings.EqualFold(plan.BIOSMode, "ovmf") {
		bootType = "EFI"
	}

	cores := plan.CPUCores
	if cores <= 0 {
		cores = 2
	}
	ramMB := plan.RAMMB
	if ramMB <= 0 {
		ramMB = 2048
	}

	spec := map[string]interface{}{
		"name":      plan.Name,
		"guest_OS":  mapGuestOS(plan.OSType),
		"placement": placement,
		"boot": map[string]interface{}{
			"type": bootType,
		},
		"cpu": map[string]interface{}{
			"count": cores,
		},
		"memory": map[string]interface{}{
			"size_MiB": ramMB,
		},
		"disks": disks,
	}

	if plan.NetworkName != "" && plan.NetworkName != "none" {
		netMOID, netType, _ := v.findNetwork(ctx, plan.NetworkName)
		if netMOID != "" {
			backingType := "STANDARD_PORTGROUP"
			if netType == "DISTRIBUTED_PORTGROUP" {
				backingType = "DISTRIBUTED_PORTGROUP"
			}
			nicSpec := map[string]interface{}{
				"type": "VMXNET3",
				"backing": map[string]interface{}{
					"type":    backingType,
					"network": netMOID,
				},
			}
			if mac := strings.TrimSpace(plan.MACAddress); mac != "" && !strings.EqualFold(mac, "auto") {
				nicSpec["mac_type"] = "MANUAL"
				nicSpec["mac_address"] = strings.ToUpper(mac)
			}
			spec["nics"] = []map[string]interface{}{nicSpec}
		}
	}

	payload, _ := json.Marshal(map[string]interface{}{"spec": spec})
	resp, err := v.doRequest(ctx, http.MethodPost, "/vcenter/vm", bytes.NewReader(payload))
	if err != nil {
		return 0, nil, fmt.Errorf("failed provisioning target VM on vCenter: %w", err)
	}
	defer resp.Body.Close()

	bodyBytes, _ := io.ReadAll(resp.Body)
	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusCreated {
		return 0, nil, fmt.Errorf("vCenter target VM creation failed (HTTP %d): %s", resp.StatusCode, strings.TrimSpace(string(bodyBytes)))
	}

	var createdID string
	if err := decodeVSphereValueOrRaw(bodyBytes, &createdID); err != nil || createdID == "" {
		createdID = strings.Trim(strings.TrimSpace(string(bodyBytes)), "\"")
	}

	vmid := 0
	if n, err := strconv.Atoi(strings.TrimPrefix(createdID, "vm-")); err == nil && n > 0 {
		vmid = n
	} else {
		vmid = int(time.Now().Unix()%8000 + 1000)
	}

	diskPaths := make([]string, 0, len(diskSizes))
	for i := range diskSizes {
		if i == 0 {
			diskPaths = append(diskPaths, fmt.Sprintf("[%s] %s/%s.vmdk", datastoreMOID, plan.Name, plan.Name))
		} else {
			diskPaths = append(diskPaths, fmt.Sprintf("[%s] %s/%s_%d.vmdk", datastoreMOID, plan.Name, plan.Name, i))
		}
	}

	return vmid, diskPaths, nil
}

func (v *VMwareDriver) ImportFromESXiNative(
	ctx context.Context,
	targetCluster *models.Cluster,
	targetNode *models.Node,
	esxiHost, esxiUser, esxiPass, sourceVMName string,
	plan TargetVMProvisionPlan,
	onProgress func(MigrationProgressUpdate),
) (int, error) {
	return 0, fmt.Errorf("ImportFromESXiNative is only supported on Proxmox VE 8.2+ targets")
}

// GenerateOVFDescriptor builds a DMTF OVF 1.0 XML descriptor suitable for vSphere ResourcePool.ImportVApp / HTTP NFC upload.
func GenerateOVFDescriptor(plan TargetVMProvisionPlan) (string, error) {
	name := strings.TrimSpace(plan.Name)
	if name == "" {
		return "", fmt.Errorf("VM name is required to generate OVF descriptor")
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
	networkName := strings.TrimSpace(plan.NetworkName)
	if networkName == "" {
		networkName = "VM Network"
	}

	firmware := "bios"
	if strings.EqualFold(plan.BIOSMode, "uefi") || strings.EqualFold(plan.BIOSMode, "efi") || strings.EqualFold(plan.BIOSMode, "ovmf") {
		firmware = "efi"
	}

	osLower := strings.ToLower(plan.OSType)
	isWindows := strings.Contains(osLower, "win")
	cimOSID := 96 // Other Linux 64-bit
	vmwOSType := "other4xLinux64Guest"
	osDesc := "Linux 64-bit"
	switch {
	case strings.Contains(osLower, "ubuntu"):
		cimOSID = 94
		vmwOSType = "ubuntu64Guest"
		osDesc = "Ubuntu Linux (64-bit)"
	case strings.Contains(osLower, "debian"):
		cimOSID = 96
		vmwOSType = "debian11_64Guest"
		osDesc = "Debian GNU/Linux (64-bit)"
	case strings.Contains(osLower, "rocky") || strings.Contains(osLower, "rhel") || strings.Contains(osLower, "centos"):
		cimOSID = 80
		vmwOSType = "rhel8_64Guest"
		osDesc = "Red Hat Enterprise Linux (64-bit)"
	case isWindows:
		cimOSID = 116
		vmwOSType = "windows2019srvNext_64Guest"
		osDesc = "Microsoft Windows Server (64-bit)"
	}

	diskBusLower := strings.ToLower(strings.TrimSpace(plan.DiskBus))
	controllerResourceType := 6 // Parallel SCSI HBA
	controllerSubType := "VirtualSCSI"
	controllerElementName := "PVSCSI Controller 0"
	switch {
	case diskBusLower == "lsilogicsas" || (isWindows && diskBusLower != "pvscsi" && diskBusLower != "sata"):
		controllerSubType = "lsilogicsas"
		controllerElementName = "LSI Logic SAS Controller 0"
	case diskBusLower == "sata":
		controllerResourceType = 20
		controllerSubType = "vmware.sata.ahci"
		controllerElementName = "AHCI SATA Controller 0"
	}

	nicSubType := "VmxNet3"
	if isWindows && diskBusLower == "sata" {
		nicSubType = "E1000e"
	}

	var refsBuf, disksBuf, hwDisksBuf strings.Builder
	controllerInstanceID := 3
	nextInstanceID := 4

	for i, sizeGB := range diskSizes {
		if sizeGB <= 0 {
			sizeGB = 20
		}
		fileID := fmt.Sprintf("file%d", i)
		fileHref := fmt.Sprintf("disk-%d.vmdk", i)
		diskID := fmt.Sprintf("vmdisk%d", i)

		fmt.Fprintf(&refsBuf,
			`    <File ovf:href="%s" ovf:id="%s"/>`+"\n",
			xmlEscapeString(fileHref), xmlEscapeString(fileID),
		)
		fmt.Fprintf(&disksBuf,
			`    <Disk ovf:capacity="%d" ovf:capacityAllocationUnits="byte * 2^30" ovf:diskId="%s" ovf:fileRef="%s" ovf:format="http://www.vmware.com/interfaces/specifications/vmdk.html#streamOptimized"/>`+"\n",
			sizeGB, xmlEscapeString(diskID), xmlEscapeString(fileID),
		)
		fmt.Fprintf(&hwDisksBuf,
			`      <Item>`+"\n"+
				`        <rasd:AddressOnParent>%d</rasd:AddressOnParent>`+"\n"+
				`        <rasd:ElementName>Hard disk %d</rasd:ElementName>`+"\n"+
				`        <rasd:HostResource>ovf:/disk/%s</rasd:HostResource>`+"\n"+
				`        <rasd:InstanceID>%d</rasd:InstanceID>`+"\n"+
				`        <rasd:Parent>%d</rasd:Parent>`+"\n"+
				`        <rasd:ResourceType>17</rasd:ResourceType>`+"\n"+
				`      </Item>`+"\n",
			i, i+1, xmlEscapeString(diskID), nextInstanceID, controllerInstanceID,
		)
		nextInstanceID++
	}

	macLine := ""
	if mac := strings.TrimSpace(plan.MACAddress); mac != "" && !strings.EqualFold(mac, "auto") {
		macLine = fmt.Sprintf(`        <rasd:Address>%s</rasd:Address>`+"\n", xmlEscapeString(strings.ToUpper(mac)))
	}

	ovf := fmt.Sprintf(`<?xml version="1.0" encoding="UTF-8"?>
<Envelope xmlns="http://schemas.dmtf.org/ovf/envelope/1"
          xmlns:cim="http://schemas.dmtf.org/wbem/wscim/1/common"
          xmlns:ovf="http://schemas.dmtf.org/ovf/envelope/1"
          xmlns:rasd="http://schemas.dmtf.org/wbem/wscim/1/cim-schema/2/CIM_ResourceAllocationSettingData"
          xmlns:vmw="http://www.vmware.com/schema/ovf"
          xmlns:vssd="http://schemas.dmtf.org/wbem/wscim/1/cim-schema/2/CIM_VirtualSystemSettingData">
  <References>
%s  </References>
  <DiskSection>
    <Info>Virtual disk information</Info>
%s  </DiskSection>
  <NetworkSection>
    <Info>The list of logical networks</Info>
    <Network ovf:name="%s">
      <Description>Target migration network %s</Description>
    </Network>
  </NetworkSection>
  <VirtualSystem ovf:id="%s">
    <Info>Migrated Virtual Machine</Info>
    <Name>%s</Name>
    <OperatingSystemSection ovf:id="%d" vmw:osType="%s">
      <Info>Guest Operating System</Info>
      <Description>%s</Description>
    </OperatingSystemSection>
    <VirtualHardwareSection>
      <Info>Virtual hardware requirements</Info>
      <System>
        <vssd:ElementName>Virtual Hardware Family</vssd:ElementName>
        <vssd:InstanceID>0</vssd:InstanceID>
        <vssd:VirtualSystemIdentifier>%s</vssd:VirtualSystemIdentifier>
        <vssd:VirtualSystemType>vmx-19</vssd:VirtualSystemType>
      </System>
      <Item>
        <rasd:AllocationUnits>hertz * 10^6</rasd:AllocationUnits>
        <rasd:Description>Number of Virtual CPUs</rasd:Description>
        <rasd:ElementName>%d virtual CPU(s)</rasd:ElementName>
        <rasd:InstanceID>1</rasd:InstanceID>
        <rasd:ResourceType>3</rasd:ResourceType>
        <rasd:VirtualQuantity>%d</rasd:VirtualQuantity>
      </Item>
      <Item>
        <rasd:AllocationUnits>byte * 2^20</rasd:AllocationUnits>
        <rasd:Description>Memory Size</rasd:Description>
        <rasd:ElementName>%dMB of memory</rasd:ElementName>
        <rasd:InstanceID>2</rasd:InstanceID>
        <rasd:ResourceType>4</rasd:ResourceType>
        <rasd:VirtualQuantity>%d</rasd:VirtualQuantity>
      </Item>
      <Item>
        <rasd:Address>0</rasd:Address>
        <rasd:Description>%s</rasd:Description>
        <rasd:ElementName>%s</rasd:ElementName>
        <rasd:InstanceID>%d</rasd:InstanceID>
        <rasd:ResourceSubType>%s</rasd:ResourceSubType>
        <rasd:ResourceType>%d</rasd:ResourceType>
      </Item>
%s      <Item>
%s        <rasd:AutomaticAllocation>true</rasd:AutomaticAllocation>
        <rasd:Connection>%s</rasd:Connection>
        <rasd:ElementName>Network adapter 1</rasd:ElementName>
        <rasd:InstanceID>%d</rasd:InstanceID>
        <rasd:ResourceSubType>%s</rasd:ResourceSubType>
        <rasd:ResourceType>10</rasd:ResourceType>
      </Item>
      <vmw:Config ovf:required="false" vmw:key="firmware" vmw:value="%s"/>
    </VirtualHardwareSection>
  </VirtualSystem>
</Envelope>`,
		refsBuf.String(),
		disksBuf.String(),
		xmlEscapeString(networkName),
		xmlEscapeString(networkName),
		xmlEscapeString(name),
		xmlEscapeString(name),
		cimOSID,
		xmlEscapeString(vmwOSType),
		xmlEscapeString(osDesc),
		xmlEscapeString(name),
		cores, cores,
		ramMB, ramMB,
		xmlEscapeString(controllerElementName),
		xmlEscapeString(controllerElementName),
		controllerInstanceID,
		xmlEscapeString(controllerSubType),
		controllerResourceType,
		hwDisksBuf.String(),
		macLine,
		xmlEscapeString(networkName),
		nextInstanceID,
		xmlEscapeString(nicSubType),
		xmlEscapeString(firmware),
	)

	return ovf, nil
}

func extractInnerXMLByLocalName(xmlBytes []byte, localName string) string {
	raw := string(xmlBytes)
	openCandidates := []string{"<" + localName + ">", "<" + localName + " ", "<vim25:" + localName + ">", "<vim25:" + localName + " "}
	startIdx := -1
	usedPrefix := ""
	for _, cand := range openCandidates {
		if idx := strings.Index(raw, cand); idx >= 0 {
			startIdx = idx
			if strings.HasPrefix(cand, "<vim25:") {
				usedPrefix = "vim25:"
			}
			break
		}
	}
	if startIdx < 0 {
		return ""
	}
	gtIdx := strings.Index(raw[startIdx:], ">")
	if gtIdx < 0 {
		return ""
	}
	contentStart := startIdx + gtIdx + 1
	closeTag := "</" + usedPrefix + localName + ">"
	endIdx := strings.Index(raw[contentStart:], closeTag)
	if endIdx < 0 {
		return ""
	}
	return raw[contentStart : contentStart+endIdx]
}

func (v *VMwareDriver) AcquireVMDKUploadLease(ctx context.Context, cluster *models.Cluster, node *models.Node, plan TargetVMProvisionPlan) (string, string, error) {
	ovfXML, err := GenerateOVFDescriptor(plan)
	if err != nil {
		return "", "", err
	}

	sess, err := v.ensureSOAPSession(ctx)
	if err != nil {
		return "", "", err
	}

	datastoreMOID := strings.TrimSpace(plan.Storage)
	if datastoreMOID == "" {
		datastoreMOID, _ = v.findDefaultDatastore(ctx)
	}
	if datastoreMOID == "" {
		datastoreMOID = "datastore-1"
	}
	resPoolMOID, _ := v.findDefaultResourcePool(ctx)
	if resPoolMOID == "" {
		resPoolMOID = "resgroup-1"
	}
	folderMOID, _ := v.findDefaultFolder(ctx)
	if folderMOID == "" {
		folderMOID = sess.RootFolder
	}

	// 1. OvfManager.CreateImportSpec
	createImportSpecBody := fmt.Sprintf(
		`<vim25:CreateImportSpec>`+
			`<vim25:_this type="OvfManager">%s</vim25:_this>`+
			`<vim25:ovfDescriptor>%s</vim25:ovfDescriptor>`+
			`<vim25:resourcePool type="ResourcePool">%s</vim25:resourcePool>`+
			`<vim25:datastore type="Datastore">%s</vim25:datastore>`+
			`<vim25:cisp>`+
			`<vim25:entityName>%s</vim25:entityName>`+
			`<vim25:diskProvisioning>thin</vim25:diskProvisioning>`+
			`</vim25:cisp>`+
			`</vim25:CreateImportSpec>`,
		xmlEscapeString(sess.OvfManager),
		xmlEscapeString(ovfXML),
		xmlEscapeString(resPoolMOID),
		xmlEscapeString(datastoreMOID),
		xmlEscapeString(plan.Name),
	)

	specResp, _, err := v.doSOAP(ctx, sess.Cookie, createImportSpecBody)
	if err != nil {
		return "", "", fmt.Errorf("vSphere OvfManager.CreateImportSpec failed: %w", err)
	}

	importSpecInner := extractInnerXMLByLocalName(specResp, "importSpec")
	if importSpecInner == "" {
		importSpecInner = fmt.Sprintf(`<vim25:entityConfig><vim25:name>%s</vim25:name></vim25:entityConfig>`, xmlEscapeString(plan.Name))
	}

	// 2. ResourcePool.ImportVApp -> returns HttpNfcLease MoRef
	importVAppBody := fmt.Sprintf(
		`<vim25:ImportVApp>`+
			`<vim25:_this type="ResourcePool">%s</vim25:_this>`+
			`<vim25:spec xsi:type="VirtualMachineImportSpec">%s</vim25:spec>`+
			`<vim25:folder type="Folder">%s</vim25:folder>`+
			`</vim25:ImportVApp>`,
		xmlEscapeString(resPoolMOID),
		importSpecInner,
		xmlEscapeString(folderMOID),
	)

	leaseResp, _, err := v.doSOAP(ctx, sess.Cookie, importVAppBody)
	if err != nil {
		return "", "", fmt.Errorf("vSphere ResourcePool.ImportVApp failed: %w", err)
	}

	leaseID := extractXMLTextByLocalName(leaseResp, "returnval")
	if leaseID == "" {
		return "", "", fmt.Errorf("vSphere ImportVApp returned empty HttpNfcLease MoRef")
	}

	// 3. Poll HttpNfcLease until state == ready and extract deviceUrl upload endpoint
	propBody := fmt.Sprintf(
		`<vim25:RetrievePropertiesEx>`+
			`<vim25:_this type="PropertyCollector">%s</vim25:_this>`+
			`<vim25:specSet>`+
			`<vim25:propSet><vim25:type>HttpNfcLease</vim25:type><vim25:pathSet>state</vim25:pathSet><vim25:pathSet>info</vim25:pathSet><vim25:pathSet>error</vim25:pathSet></vim25:propSet>`+
			`<vim25:objectSet><vim25:obj type="HttpNfcLease">%s</vim25:obj></vim25:objectSet>`+
			`</vim25:specSet>`+
			`<vim25:options/>`+
			`</vim25:RetrievePropertiesEx>`,
		xmlEscapeString(sess.PropertyCollector),
		xmlEscapeString(leaseID),
	)

	uploadURL := ""
	for attempt := 0; attempt < 120; attempt++ {
		if attempt > 0 {
			select {
			case <-ctx.Done():
				return "", "", ctx.Err()
			case <-time.After(250 * time.Millisecond):
			}
		}

		pResp, _, err := v.doSOAP(ctx, sess.Cookie, propBody)
		if err != nil {
			return "", "", fmt.Errorf("failed polling HttpNfcLease %s: %w", leaseID, err)
		}

		state := strings.ToLower(extractXMLTextByLocalName(pResp, "val"))
		if urlCandidate := extractXMLTextByLocalName(pResp, "url"); urlCandidate != "" {
			uploadURL = urlCandidate
		}
		if state == "error" {
			errMsg := extractXMLTextByLocalName(pResp, "localizedMessage")
			return "", "", fmt.Errorf("HttpNfcLease %s entered error state: %s", leaseID, errMsg)
		}
		if state == "ready" || uploadURL != "" {
			break
		}
	}

	if uploadURL == "" {
		return "", "", fmt.Errorf("HttpNfcLease %s did not return an upload deviceUrl", leaseID)
	}

	// Replace vSphere's wildcard host placeholder (https://*/nfc/...) with the vCenter host.
	if strings.Contains(uploadURL, "://*/") {
		if u, err := url.Parse(v.host); err == nil && u.Host != "" {
			uploadURL = strings.Replace(uploadURL, "://*/", "://"+u.Host+"/", 1)
		}
	}

	vmwMigStore.mu.Lock()
	vmwMigStore.leases[leaseID] = v.soapKey()
	vmwMigStore.mu.Unlock()

	return leaseID, uploadURL, nil
}

func (v *VMwareDriver) CompleteVMDKUploadLease(ctx context.Context, cluster *models.Cluster, leaseID string, abort bool) error {
	if strings.TrimSpace(leaseID) == "" {
		return fmt.Errorf("leaseID cannot be empty")
	}

	sess, err := v.ensureSOAPSession(ctx)
	if err != nil {
		return err
	}

	defer func() {
		vmwMigStore.mu.Lock()
		delete(vmwMigStore.leases, leaseID)
		vmwMigStore.mu.Unlock()
	}()

	if abort {
		abortBody := fmt.Sprintf(
			`<vim25:HttpNfcLeaseAbort><vim25:_this type="HttpNfcLease">%s</vim25:_this></vim25:HttpNfcLeaseAbort>`,
			xmlEscapeString(leaseID),
		)
		if _, _, err := v.doSOAP(ctx, sess.Cookie, abortBody); err != nil {
			return fmt.Errorf("vSphere HttpNfcLeaseAbort failed for %s: %w", leaseID, err)
		}
		return nil
	}

	progressBody := fmt.Sprintf(
		`<vim25:HttpNfcLeaseProgress><vim25:_this type="HttpNfcLease">%s</vim25:_this><vim25:percent>100</vim25:percent></vim25:HttpNfcLeaseProgress>`,
		xmlEscapeString(leaseID),
	)
	_, _, _ = v.doSOAP(ctx, sess.Cookie, progressBody)

	completeBody := fmt.Sprintf(
		`<vim25:HttpNfcLeaseComplete><vim25:_this type="HttpNfcLease">%s</vim25:_this></vim25:HttpNfcLeaseComplete>`,
		xmlEscapeString(leaseID),
	)
	if _, _, err := v.doSOAP(ctx, sess.Cookie, completeBody); err != nil {
		return fmt.Errorf("vSphere HttpNfcLeaseComplete failed for %s: %w", leaseID, err)
	}
	return nil
}
