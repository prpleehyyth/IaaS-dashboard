package services

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"iaas-dashboard/internal/database"
	"iaas-dashboard/internal/drivers"
	"iaas-dashboard/internal/models"

	"github.com/google/uuid"
	"github.com/gorilla/websocket"
	"github.com/jmoiron/sqlx"
)

type VNCProxyTicketPayload struct {
	VMID      string `json:"vm_id"`
	ClusterID string `json:"cluster_id"`
	NodeID    string `json:"node_id"`
	GuestType string `json:"guest_type"`
	PVEVMID   int    `json:"pve_vmid"`
	Port      string `json:"port"`
	PVETicket string `json:"pve_ticket"`
}

type VNCProxySessionResponse struct {
	VMID        string `json:"vm_id"`
	VMName      string `json:"vm_name"`
	WSURL       string `json:"ws_url"`
	VNCPassword string `json:"vnc_password"`
	Protocol    string `json:"protocol"`
}

type ConsoleService struct {
	db            *sqlx.DB
	redis         *database.RedisClient
	driverFactory *drivers.DriverFactory
	vmService     *VMService
}

func NewConsoleService(db *sqlx.DB, redis *database.RedisClient, driverFactory *drivers.DriverFactory, vmService *VMService) *ConsoleService {
	return &ConsoleService{
		db:            db,
		redis:         redis,
		driverFactory: driverFactory,
		vmService:     vmService,
	}
}

func (s *ConsoleService) RequestConsoleTicket(ctx context.Context, vmID uuid.UUID, userID, tenantID uuid.UUID, role models.UserRole) (*models.ConsoleSessionResponse, error) {
	vm, err := s.vmService.GetVMByID(ctx, vmID)
	if err != nil {
		return nil, err
	}

	// Operator role must only connect to their explicitly assigned VMs
	if role == models.RoleOperator {
		var isAssigned int
		_ = s.db.GetContext(ctx, &isAssigned, `SELECT COUNT(*) FROM user_vm_assignments WHERE user_id = $1 AND vm_id = $2`, userID, vmID)
		if isAssigned == 0 {
			return nil, errors.New("access denied: cannot access console of a virtual machine not assigned to you")
		}
	}

	var cluster models.Cluster
	query := `
		SELECT id, name, type, datacenter, endpoint, 
		       COALESCE(auth_user, '') as auth_user, 
		       COALESCE(auth_secret, '') as auth_secret, 
		       insecure_ssl, 
		       COALESCE(version, '') as version, 
		       status, total_cpu_cores, total_ram_gb, total_storage_tb, 
		       COALESCE(description, '') as description, 
		       created_at 
		FROM clusters WHERE id = $1
	`
	_ = s.db.GetContext(ctx, &cluster, query, vm.ClusterID)
	var node models.Node
	if vm.NodeID != "" {
		_ = s.db.GetContext(ctx, &node, `SELECT * FROM nodes WHERE id = $1 OR cluster_id = $2 LIMIT 1`, vm.NodeID, cluster.ID)
	}
	if node.ID == "" {
		node.ID = vm.NodeID
	}

	driver := s.driverFactory.GetDriverForCluster(&cluster)

	// Auto-heal status if hypervisor reports VM is running even if local DB is desynced
	if vm.Status != models.VMStatusRunning {
		if cluster.Type == models.HypervisorProxmox {
			if proxmoxDriver, ok := driver.(*drivers.ProxmoxDriver); ok {
				pveVMs, errDisc := proxmoxDriver.DiscoverVMs(ctx, &cluster)
				if errDisc == nil {
					for _, pv := range pveVMs {
						if pv.VMID == vm.VMID && pv.Status == models.VMStatusRunning {
							vm.Status = models.VMStatusRunning
							_, _ = s.db.ExecContext(ctx, `UPDATE virtual_machines SET status = 'RUNNING' WHERE id = $1`, vm.ID)
							break
						}
					}
				}
			}
		}
	}

	if vm.Status != models.VMStatusRunning {
		return nil, errors.New("cannot open console: virtual machine is currently powered off. Please start the VM first.")
	}

	connInfo, err := driver.GetConsoleTicket(ctx, &cluster, &node, vm.VMID, vm.Name)
	if err != nil {
		return nil, fmt.Errorf("failed to generate hypervisor console ticket: %w", err)
	}

	// Cache ticket in Redis with 60 second expiration
	_ = s.redis.SetTicket(ctx, connInfo.Ticket, vm.ID.String(), 60*time.Second)

	// Log audit event
	s.vmService.LogActivity(ctx, vm.TenantID, &vm.ID, userID, "OPEN_CONSOLE", "SUCCESS", fmt.Sprintf("Remote console ticket generated for VM '%s' (%s)", vm.Name, connInfo.Protocol))

	wsURL := fmt.Sprintf("/api/v1/vms/%s/console/ws?ticket=%s", vm.ID.String(), connInfo.Ticket)
	return &models.ConsoleSessionResponse{
		VMID:         vm.ID.String(),
		VMName:       vm.Name,
		Ticket:       connInfo.Ticket,
		Token:        connInfo.Ticket,
		WebSocketURL: wsURL,
		Protocol:     connInfo.Protocol,
		Host:         connInfo.TargetHost,
		Port:         connInfo.TargetPort,
		NoVNCURL:     connInfo.NoVNCURL,
	}, nil
}

// RequestVNCProxySession creates an authenticated server-side Proxmox VNC proxy ticket
// stored atomically in Redis (60s single-use) so the browser never needs to log into Proxmox.
func (s *ConsoleService) RequestVNCProxySession(ctx context.Context, vmID, userID, tenantID uuid.UUID, role models.UserRole) (*VNCProxySessionResponse, error) {
	vm, err := s.vmService.GetVMByID(ctx, vmID)
	if err != nil {
		return nil, err
	}

	if role == models.RoleOperator {
		if vm.TenantID != tenantID {
			return nil, errors.New("access denied: cannot access console of another tenant")
		}
		var isAssigned int
		_ = s.db.GetContext(ctx, &isAssigned, `SELECT COUNT(*) FROM user_vm_assignments WHERE user_id = $1 AND vm_id = $2`, userID, vmID)
		if isAssigned == 0 {
			return nil, errors.New("access denied: this virtual machine is not assigned to your operator account")
		}
	}

	var cluster models.Cluster
	query := `
		SELECT id, name, type, datacenter, endpoint,
		       COALESCE(auth_user, '') as auth_user,
		       COALESCE(auth_secret, '') as auth_secret,
		       insecure_ssl,
		       COALESCE(version, '') as version,
		       status, total_cpu_cores, total_ram_gb, total_storage_tb,
		       COALESCE(description, '') as description,
		       created_at
		FROM clusters WHERE id = $1
	`
	if err := s.db.GetContext(ctx, &cluster, query, vm.ClusterID); err != nil {
		return nil, fmt.Errorf("cluster '%s' not found: %w", vm.ClusterID, err)
	}

	if cluster.Type != models.HypervisorProxmox {
		return nil, errors.New("embedded VNC proxy is currently supported for Proxmox VE clusters")
	}

	driver := s.driverFactory.GetDriverForCluster(&cluster)
	pveDriver, ok := driver.(*drivers.ProxmoxDriver)
	if !ok {
		return nil, errors.New("Proxmox live driver is not active for this cluster")
	}

	// Auto-heal running status from Proxmox if DB is stale
	if vm.Status != models.VMStatusRunning {
		if pveVMs, errDisc := pveDriver.DiscoverVMs(ctx, &cluster); errDisc == nil {
			for _, pv := range pveVMs {
				if pv.VMID == vm.VMID && pv.Status == models.VMStatusRunning {
					vm.Status = models.VMStatusRunning
					_, _ = s.db.ExecContext(ctx, `UPDATE virtual_machines SET status = 'RUNNING' WHERE id = $1`, vm.ID)
					break
				}
			}
		}
	}

	if vm.Status != models.VMStatusRunning {
		return nil, errors.New("VM sedang mati (STOPPED). Nyalakan VM terlebih dahulu untuk membuka layar grafis NoVNC.")
	}

	port, pveTicket, resolvedNode, guestType, err := pveDriver.CreateVNCProxy(ctx, vm.NodeID, vm.VMID)
	if err != nil {
		return nil, err
	}

	proxyKey := "vnc-" + uuid.New().String()
	payload := VNCProxyTicketPayload{
		VMID:      vm.ID.String(),
		ClusterID: cluster.ID,
		NodeID:    resolvedNode,
		GuestType: guestType,
		PVEVMID:   vm.VMID,
		Port:      port,
		PVETicket: pveTicket,
	}
	payloadBytes, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}

	if err := s.redis.SetTicket(ctx, proxyKey, string(payloadBytes), 60*time.Second); err != nil {
		return nil, fmt.Errorf("gagal menyimpan tiket VNC di Redis: %w", err)
	}

	s.vmService.LogActivity(ctx, vm.TenantID, &vm.ID, userID, "OPEN_CONSOLE", "SUCCESS", fmt.Sprintf("Embedded NoVNC graphical proxy session opened for VM '%s' (Node %s)", vm.Name, resolvedNode))

	return &VNCProxySessionResponse{
		VMID:        vm.ID.String(),
		VMName:      vm.Name,
		WSURL:       fmt.Sprintf("/api/v1/vms/%s/console/vnc?ticket=%s", vm.ID.String(), proxyKey),
		VNCPassword: pveTicket,
		Protocol:    "vnc",
	}, nil
}

// DialVNCUpstream atomically consumes the single-use Redis VNC proxy ticket, verifies VM UUID match,
// and opens an authenticated server-to-server WebSocket connection to Proxmox vncwebsocket.
func (s *ConsoleService) DialVNCUpstream(ctx context.Context, reqVMID uuid.UUID, proxyTicket string) (*websocket.Conn, error) {
	if proxyTicket == "" || s.redis == nil {
		return nil, errors.New("tiket VNC tidak valid atau kosong")
	}

	rawPayload, err := s.redis.ValidateTicket(ctx, proxyTicket)
	if err != nil || rawPayload == "" {
		return nil, errors.New("tiket VNC sudah kedaluwarsa atau sudah digunakan")
	}

	var payload VNCProxyTicketPayload
	if err := json.Unmarshal([]byte(rawPayload), &payload); err != nil {
		return nil, errors.New("format payload tiket VNC tidak valid")
	}

	if payload.VMID != reqVMID.String() {
		return nil, errors.New("tiket VNC tidak cocok dengan VM yang diminta")
	}

	var cluster models.Cluster
	query := `
		SELECT id, name, type, datacenter, endpoint,
		       COALESCE(auth_user, '') as auth_user,
		       COALESCE(auth_secret, '') as auth_secret,
		       insecure_ssl,
		       COALESCE(version, '') as version,
		       status, total_cpu_cores, total_ram_gb, total_storage_tb,
		       COALESCE(description, '') as description,
		       created_at
		FROM clusters WHERE id = $1
	`
	if err := s.db.GetContext(ctx, &cluster, query, payload.ClusterID); err != nil {
		return nil, fmt.Errorf("cluster '%s' not found: %w", payload.ClusterID, err)
	}

	driver := s.driverFactory.GetDriverForCluster(&cluster)
	pveDriver, ok := driver.(*drivers.ProxmoxDriver)
	if !ok {
		return nil, errors.New("Proxmox driver tidak tersedia")
	}

	upstreamConn, _, err := pveDriver.DialVNCWebSocket(ctx, payload.NodeID, payload.GuestType, payload.PVEVMID, payload.Port, payload.PVETicket)
	if err != nil {
		return nil, fmt.Errorf("gagal membuka WebSocket VNC ke Proxmox: %w", err)
	}

	return upstreamConn, nil
}
