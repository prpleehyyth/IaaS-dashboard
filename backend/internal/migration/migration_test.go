package migration

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"iaas-dashboard/internal/config"
	"iaas-dashboard/internal/models"

	"github.com/google/uuid"
)

// =========================================================================
// 1. Hardware & Guest OS Translator Tests
// =========================================================================

func TestTranslateSpec_WindowsToProxmox_UEFI_AntiBSOD(t *testing.T) {
	src := &VMSpec{
		VMID:           401,
		Name:           "win-sql-01",
		HypervisorType: models.HypervisorVMware,
		CPUCores:       8,
		Sockets:        2,
		RAMMB:          16384,
		BIOSMode:       "efi",
		CPUModel:       "host",
		OSType:         "Windows Server 2022",
		MACAddress:     "00:50:56:aa:bb:cc",
		VLANTag:        20,
		NetworkName:    "DPortGroup-VLAN20",
	}

	mapping := models.JSONBMap{
		"net0": map[string]any{
			"bridge":       "vmbr1",
			"vlan_tag":     20,
			"preserve_mac": true,
		},
	}

	tr := TranslateSpec(src, models.HypervisorProxmox, mapping, "")

	if tr.Firmware != BIOSModeUEFI || tr.ProxmoxBIOS != "ovmf" || !tr.CreateEFIDisk {
		t.Fatalf("expected UEFI/ovmf with efidisk0, got firmware=%s proxmoxBIOS=%s createEFI=%v",
			tr.Firmware, tr.ProxmoxBIOS, tr.CreateEFIDisk)
	}
	if !tr.IsWindows || !tr.WindowsSafeBootApplied {
		t.Fatalf("expected Windows anti-BSOD safe boot to be applied")
	}
	if tr.DiskBus != DiskBusSATA {
		t.Fatalf("expected SATA disk bus for Windows->Proxmox safe boot, got %s", tr.DiskBus)
	}
	if tr.CPUModel != SafeCrossVendorCPUModel {
		t.Fatalf("expected host CPU flags to reset to %s, got %s", SafeCrossVendorCPUModel, tr.CPUModel)
	}
	if tr.Sockets != 2 || tr.CoresPerSocket != 4 {
		t.Fatalf("expected 2 sockets x 4 cores, got %d x %d", tr.Sockets, tr.CoresPerSocket)
	}
	if len(tr.NetworkMappings) != 1 {
		t.Fatalf("expected 1 translated NIC, got %d", len(tr.NetworkMappings))
	}
	nic := tr.NetworkMappings[0]
	if nic.Bridge != "vmbr1" || nic.VLANTag != 20 || nic.MACAddress != "00:50:56:aa:bb:cc" || !nic.PreserveMAC {
		t.Fatalf("unexpected translated NIC: %+v", nic)
	}
	if nic.AdapterModel != NICModelE1000 {
		t.Fatalf("expected safe Windows Proxmox NIC model e1000, got %s", nic.AdapterModel)
	}
}

func TestTranslateSpec_WindowsToVMware_BIOS_LSISAS(t *testing.T) {
	src := &VMSpec{
		VMID:           105,
		Name:           "win-erp-02",
		HypervisorType: models.HypervisorProxmox,
		CPUCores:       4,
		Sockets:        1,
		RAMMB:          8192,
		BIOSMode:       "seabios",
		OSType:         "Windows 10 Pro",
		MACAddress:     "52:54:00:11:22:33",
		NetworkName:    "vmbr0",
	}

	mapping := models.JSONBMap{
		"net0": map[string]any{
			"portgroup":    "DPortGroup-VLAN10-Prod",
			"preserve_mac": true,
		},
	}

	tr := TranslateSpec(src, models.HypervisorVMware, mapping, "")

	if tr.Firmware != BIOSModeLegacy || tr.VMwareFirmware != "bios" || tr.CreateEFIDisk {
		t.Fatalf("expected legacy BIOS mapping, got firmware=%s vmware=%s createEFI=%v",
			tr.Firmware, tr.VMwareFirmware, tr.CreateEFIDisk)
	}
	if tr.DiskBus != DiskBusLSILogicSAS {
		t.Fatalf("expected lsilogicsas for Windows->VMware, got %s", tr.DiskBus)
	}
	if tr.NetworkMappings[0].PortGroup != "DPortGroup-VLAN10-Prod" {
		t.Fatalf("expected PortGroup DPortGroup-VLAN10-Prod, got %s", tr.NetworkMappings[0].PortGroup)
	}
	if tr.NetworkMappings[0].AdapterModel != NICModelE1000E {
		t.Fatalf("expected e1000e for Windows->VMware, got %s", tr.NetworkMappings[0].AdapterModel)
	}
	if tr.NetworkMappings[0].MACAddress != "52:54:00:11:22:33" {
		t.Fatalf("expected MAC address preserved")
	}
}

func TestTranslateSpec_LinuxBothDirections_AndDiskBusOverride(t *testing.T) {
	srcLinux := &VMSpec{
		VMID:           200,
		Name:           "ubuntu-api-01",
		HypervisorType: models.HypervisorProxmox,
		CPUCores:       4,
		RAMMB:          8192,
		BIOSMode:       "ovmf",
		OSType:         "Ubuntu 22.04 LTS",
		MACAddress:     "bc:24:11:aa:bb:cc",
	}

	toVMware := TranslateSpec(srcLinux, models.HypervisorVMware, nil, "")
	if toVMware.DiskBus != DiskBusPVSCSI {
		t.Fatalf("expected pvscsi for Linux->VMware, got %s", toVMware.DiskBus)
	}
	if toVMware.Firmware != BIOSModeUEFI || toVMware.VMwareFirmware != "efi" {
		t.Fatalf("expected UEFI/efi 1:1 mapping, got %s/%s", toVMware.Firmware, toVMware.VMwareFirmware)
	}
	if toVMware.NetworkMappings[0].AdapterModel != NICModelVMXNet3 {
		t.Fatalf("expected vmxnet3 for Linux->VMware, got %s", toVMware.NetworkMappings[0].AdapterModel)
	}

	srcLinux.HypervisorType = models.HypervisorVMware
	toProxmox := TranslateSpec(srcLinux, models.HypervisorProxmox, nil, "")
	if toProxmox.DiskBus != DiskBusVirtIOSCSI {
		t.Fatalf("expected virtio-scsi for Linux->Proxmox, got %s", toProxmox.DiskBus)
	}
	if !toProxmox.CreateEFIDisk {
		t.Fatalf("expected efidisk0 creation for UEFI->Proxmox")
	}

	// Verify explicit Windows disk bus override emits warning
	srcWin := &VMSpec{HypervisorType: models.HypervisorVMware, OSType: "Windows 2019", CPUCores: 2, RAMMB: 4096}
	overridden := TranslateSpec(srcWin, models.HypervisorProxmox, nil, "virtio-scsi")
	if overridden.DiskBus != DiskBusVirtIOSCSI || overridden.WindowsSafeBootApplied {
		t.Fatalf("expected override to virtio-scsi disabling safe boot flag")
	}
	if len(overridden.Warnings) == 0 {
		t.Fatalf("expected warning when overriding Windows safe boot to virtio-scsi")
	}
}

// =========================================================================
// 2. 4MB Block Chunker, Sparse Zero Detector & Delta Stream Tests
// =========================================================================

type memReadWriteSeeker struct {
	buf []byte
	pos int64
}

func (m *memReadWriteSeeker) Read(p []byte) (int, error) {
	if m.pos >= int64(len(m.buf)) {
		return 0, io.EOF
	}
	n := copy(p, m.buf[m.pos:])
	m.pos += int64(n)
	return n, nil
}

func (m *memReadWriteSeeker) Write(p []byte) (int, error) {
	end := int(m.pos) + len(p)
	if end > len(m.buf) {
		grown := make([]byte, end)
		copy(grown, m.buf)
		m.buf = grown
	}
	n := copy(m.buf[m.pos:], p)
	m.pos += int64(n)
	return n, nil
}

func (m *memReadWriteSeeker) Seek(offset int64, whence int) (int64, error) {
	var next int64
	switch whence {
	case io.SeekStart:
		next = offset
	case io.SeekCurrent:
		next = m.pos + offset
	case io.SeekEnd:
		next = int64(len(m.buf)) + offset
	}
	if next < 0 {
		return 0, errors.New("negative seek")
	}
	m.pos = next
	return m.pos, nil
}

func TestBlockChunker_ZeroSkip_And_DeltaTransfer(t *testing.T) {
	// Use 4MB chunks: 4 chunks total (16 MiB virtual disk)
	chunkSize := DefaultChunkSize
	diskPass1 := make([]byte, 4*chunkSize)
	// Chunk 0: data, Chunk 1: all zeros (sparse), Chunk 2: data, Chunk 3: all zeros (sparse)
	copy(diskPass1[0:], bytes.Repeat([]byte("BOOTSECTOR"), 100))
	copy(diskPass1[2*chunkSize:], bytes.Repeat([]byte("DB_PAGES_V1"), 200))

	if !IsZeroBlock(diskPass1[chunkSize : 2*chunkSize]) {
		t.Fatalf("expected chunk 1 to be detected as zero block")
	}
	if IsZeroBlock(diskPass1[0:chunkSize]) {
		t.Fatalf("expected chunk 0 to be non-zero")
	}

	// Pass 1 (Pre-Seed) with SHA-256
	pass1Meta, err := ScanBlocks(bytes.NewReader(diskPass1), chunkSize, HashAlgoSHA256)
	if err != nil {
		t.Fatalf("ScanBlocks pass 1 failed: %v", err)
	}
	if len(pass1Meta) != 4 {
		t.Fatalf("expected 4 chunks, got %d", len(pass1Meta))
	}

	plan1 := ComputeDelta(nil, pass1Meta)
	if plan1.ChangedChunks != 2 || plan1.SkippedZeroChunks != 2 {
		t.Fatalf("expected 2 changed and 2 zero-skipped chunks in pre-seed, got %+v", plan1)
	}

	targetDisk := &memReadWriteSeeker{buf: make([]byte, len(diskPass1))}
	written1, err := StreamTransferWithDelta(context.Background(), bytes.NewReader(diskPass1), targetDisk, plan1, nil, nil)
	if err != nil {
		t.Fatalf("pre-seed stream transfer failed: %v", err)
	}
	if written1 != int64(2*chunkSize) {
		t.Fatalf("expected %d bytes written on pre-seed, got %d", 2*chunkSize, written1)
	}
	if !bytes.Equal(diskPass1, targetDisk.buf) {
		t.Fatalf("target disk mismatch after pre-seed")
	}

	// Pass 2 (Final Delta Sync): modify only chunk 2 and write new data to chunk 3
	diskPass2 := make([]byte, len(diskPass1))
	copy(diskPass2, diskPass1)
	copy(diskPass2[2*chunkSize+1024:], []byte("DB_PAGES_V2_MUTATED"))
	copy(diskPass2[3*chunkSize:], []byte("NEW_WAL_SEGMENT"))

	pass2Meta, err := ScanBlocks(bytes.NewReader(diskPass2), chunkSize, HashAlgoSHA256)
	if err != nil {
		t.Fatalf("ScanBlocks pass 2 failed: %v", err)
	}
	plan2 := ComputeDelta(pass1Meta, pass2Meta)
	if plan2.UnchangedChunks != 1 || plan2.SkippedZeroChunks != 1 || plan2.ChangedChunks != 2 {
		t.Fatalf("expected 1 unchanged, 1 skipped-zero, 2 changed chunks in delta pass, got %+v", plan2)
	}

	written2, err := StreamTransferWithDelta(context.Background(), bytes.NewReader(diskPass2), targetDisk, plan2, nil, nil)
	if err != nil {
		t.Fatalf("delta stream transfer failed: %v", err)
	}
	if written2 != int64(2*chunkSize) {
		t.Fatalf("expected %d bytes written in delta sync, got %d", 2*chunkSize, written2)
	}
	if !bytes.Equal(diskPass2, targetDisk.buf) {
		t.Fatalf("target disk mismatch after final delta sync")
	}

	// Also verify FNV-1a hashing produces deterministic non-empty 16-hex digests
	h1 := HashBlock([]byte("proxmox-san-block"), HashAlgoFNV1a)
	h2 := HashBlock([]byte("proxmox-san-block"), HashAlgoFNV1a)
	if len(h1) != 16 || h1 != h2 {
		t.Fatalf("expected deterministic 16-char FNV-1a hash, got %q vs %q", h1, h2)
	}
}

func TestRateLimiter_ThrottleAndCancel(t *testing.T) {
	// Unlimited passes immediately
	unlimited := NewRateLimiter(0)
	if err := unlimited.Wait(context.Background(), 10*1024*1024); err != nil {
		t.Fatalf("unlimited limiter returned error: %v", err)
	}

	// Throttled: 200 KB/s, burst 64 KB -> requesting 128 KB should take ~300ms (after initial 64KB burst)
	limiter := NewRateLimiterBytesPerSec(256 * 1024)
	// Drain initial burst (64 KB)
	if err := limiter.Wait(context.Background(), 64*1024); err != nil {
		t.Fatalf("burst wait failed: %v", err)
	}
	start := time.Now()
	if err := limiter.Wait(context.Background(), 32*1024); err != nil {
		t.Fatalf("throttled wait failed: %v", err)
	}
	elapsed := time.Since(start)
	if elapsed < 80*time.Millisecond {
		t.Fatalf("expected rate limiter delay >= 80ms for 32KB at 256KB/s, got %v", elapsed)
	}

	// Context cancellation aborts promptly
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	err := limiter.Wait(ctx, 256*1024)
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("expected context.DeadlineExceeded on cancelled rate limit wait, got %v", err)
	}
}

func TestWorkerClient_HMACAuthAndDispatch(t *testing.T) {
	rawToken, tokenHash, err := GenerateWorkerToken()
	if err != nil {
		t.Fatalf("GenerateWorkerToken failed: %v", err)
	}
	if !VerifyWorkerToken(rawToken, tokenHash) {
		t.Fatalf("expected raw token to verify against stored hash")
	}
	if VerifyWorkerToken("wrong-token", tokenHash) {
		t.Fatalf("expected invalid token to be rejected")
	}

	var receivedHeader string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		ts := r.Header.Get(HeaderWorkerTimestamp)
		gotSig := r.Header.Get(HeaderWorkerToken)
		receivedHeader = gotSig
		expected := ComputeWorkerHMAC(tokenHash, r.Method, r.URL.Path, ts, body)
		if gotSig != expected {
			http.Error(w, "invalid HMAC", http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"job_id":"job-123","status":"ACCEPTED","bytes_transferred":1024}`))
	}))
	defer srv.Close()

	worker := &models.MigrationWorker{
		ID:            uuid.New(),
		Name:          "pve-worker-01",
		EndpointURL:   srv.URL,
		AuthTokenHash: tokenHash,
	}

	client := NewWorkerClient(true, 5*time.Second)
	resp, err := client.StartPushJob(context.Background(), worker, "", WorkerPushJobRequest{
		JobID:           "job-123",
		MigrationID:     uuid.New().String(),
		SourceDevice:    "/dev/sdb",
		TargetUploadURL: "https://vcenter/nfc/disk.vmdk",
		Format:          "streamOptimized",
		SizeBytes:       1024,
	})
	if err != nil {
		t.Fatalf("StartPushJob failed: %v", err)
	}
	if resp.JobID != "job-123" || receivedHeader == "" {
		t.Fatalf("unexpected worker response %+v / header %q", resp, receivedHeader)
	}
}

// =========================================================================
// 3. Orchestrator Durable State Machine Tests (Cold, Warm Cutover, Rollback)
// =========================================================================

var (
	_ MigrationStore = (*PostgresStore)(nil)
	_ MigrationStore = (*memoryMigrationStore)(nil)
)

type memoryMigrationStore struct {
	mu         sync.Mutex
	migrations map[uuid.UUID]*models.VMMigration
	vms        map[uuid.UUID]*models.VirtualMachine
	clusters   map[string]*models.Cluster
	nodes      map[string]*models.Node
	disks      map[uuid.UUID][]models.VMMigrationDisk
	logs       map[uuid.UUID][]models.VMMigrationLog
	audits     []string
}

func newMemoryStore() *memoryMigrationStore {
	return &memoryMigrationStore{
		migrations: make(map[uuid.UUID]*models.VMMigration),
		vms:        make(map[uuid.UUID]*models.VirtualMachine),
		clusters:   make(map[string]*models.Cluster),
		nodes:      make(map[string]*models.Node),
		disks:      make(map[uuid.UUID][]models.VMMigrationDisk),
		logs:       make(map[uuid.UUID][]models.VMMigrationLog),
	}
}

func (s *memoryMigrationStore) GetMigration(ctx context.Context, id uuid.UUID) (*models.VMMigration, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	m, ok := s.migrations[id]
	if !ok {
		return nil, errors.New("not found")
	}
	cp := *m
	return &cp, nil
}

func (s *memoryMigrationStore) ListInProgressMigrations(ctx context.Context) ([]models.VMMigration, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var out []models.VMMigration
	for _, m := range s.migrations {
		if m.State.IsActive() {
			out = append(out, *m)
		}
	}
	return out, nil
}

func (s *memoryMigrationStore) UpdateMigrationState(ctx context.Context, mig *models.VMMigration) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	cp := *mig
	s.migrations[mig.ID] = &cp
	return nil
}

func (s *memoryMigrationStore) GetVM(ctx context.Context, id uuid.UUID) (*models.VirtualMachine, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	vm, ok := s.vms[id]
	if !ok {
		return nil, errors.New("vm not found")
	}
	cp := *vm
	return &cp, nil
}

func (s *memoryMigrationStore) SetVMStatus(ctx context.Context, vmID uuid.UUID, status models.VMStatus) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if vm, ok := s.vms[vmID]; ok {
		vm.Status = status
	}
	return nil
}

func (s *memoryMigrationStore) GetCluster(ctx context.Context, id string) (*models.Cluster, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	cl, ok := s.clusters[id]
	if !ok {
		return nil, errors.New("cluster not found")
	}
	cp := *cl
	return &cp, nil
}

func (s *memoryMigrationStore) GetNode(ctx context.Context, id string) (*models.Node, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	n, ok := s.nodes[id]
	if !ok {
		return nil, errors.New("node not found")
	}
	cp := *n
	return &cp, nil
}

func (s *memoryMigrationStore) FindAvailableWorker(ctx context.Context, clusterID string) (*models.MigrationWorker, error) {
	return nil, nil
}

func (s *memoryMigrationStore) GetWorker(ctx context.Context, id uuid.UUID) (*models.MigrationWorker, error) {
	return nil, nil
}

func (s *memoryMigrationStore) UpsertMigrationDisks(ctx context.Context, migrationID uuid.UUID, disks []models.VMMigrationDisk) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.disks[migrationID]) == 0 {
		s.disks[migrationID] = append([]models.VMMigrationDisk{}, disks...)
	}
	return nil
}

func (s *memoryMigrationStore) ListMigrationDisks(ctx context.Context, migrationID uuid.UUID) ([]models.VMMigrationDisk, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]models.VMMigrationDisk{}, s.disks[migrationID]...), nil
}

func (s *memoryMigrationStore) UpdateMigrationDiskProgress(ctx context.Context, migrationID uuid.UUID, diskIndex int, transferredBytes int64, status, targetPath, cbtChangeID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.disks[migrationID] {
		if s.disks[migrationID][i].DiskIndex == diskIndex {
			s.disks[migrationID][i].TransferredBytes = transferredBytes
			s.disks[migrationID][i].Status = status
			if targetPath != "" {
				s.disks[migrationID][i].TargetDiskPath = targetPath
			}
			if cbtChangeID != "" {
				s.disks[migrationID][i].CBTChangeID = cbtChangeID
			}
		}
	}
	return nil
}

func (s *memoryMigrationStore) AppendMigrationLog(ctx context.Context, migrationID uuid.UUID, phase, level, message string) (*models.VMMigrationLog, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	entry := models.VMMigrationLog{
		ID:          int64(len(s.logs[migrationID]) + 1),
		MigrationID: migrationID,
		Phase:       phase,
		Level:       level,
		Message:     message,
		CreatedAt:   time.Now(),
	}
	s.logs[migrationID] = append(s.logs[migrationID], entry)
	return &entry, nil
}

func (s *memoryMigrationStore) CompleteMigrationTx(ctx context.Context, mig *models.VMMigration, vmID uuid.UUID) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now()
	if vm, ok := s.vms[vmID]; ok {
		vm.ClusterID = mig.TargetClusterID
		vm.NodeID = mig.TargetNodeID
		vm.HypervisorType = mig.TargetHypervisor
		vm.VMID = mig.TargetVMID
		vm.Status = models.VMStatusRunning
		vm.UpdatedAt = now
	}
	mig.State = models.MigrationStateCompleted
	mig.ProgressPct = 100
	mig.BytesTransferred = mig.BytesTotal
	mig.CompletedAt = &now
	cp := *mig
	s.migrations[mig.ID] = &cp
	s.audits = append(s.audits, "MIGRATE_VM:SUCCESS")
	return nil
}

func (s *memoryMigrationStore) RecordAuditLog(ctx context.Context, tenantID uuid.UUID, vmID *uuid.UUID, userID *uuid.UUID, action, status, details string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.audits = append(s.audits, action+":"+status)
	return nil
}

func seedTestTopology(store *memoryMigrationStore, mode models.MigrationMode, autoCutover bool) (uuid.UUID, uuid.UUID, uuid.UUID) {
	tenantID := uuid.New()
	vmID := uuid.New()
	migID := uuid.New()

	store.clusters["pve-cluster-1"] = &models.Cluster{ID: "pve-cluster-1", Name: "Proxmox SAN", Type: models.HypervisorProxmox}
	store.clusters["vmw-cluster-1"] = &models.Cluster{ID: "vmw-cluster-1", Name: "VMware vSphere", Type: models.HypervisorVMware}
	store.nodes["pve-node-1"] = &models.Node{ID: "pve-node-1", ClusterID: "pve-cluster-1", Name: "pve01", StorageTotalGB: 2000, StorageUsageGB: 400}
	store.nodes["vmw-node-1"] = &models.Node{ID: "vmw-node-1", ClusterID: "vmw-cluster-1", Name: "esxi01", StorageTotalGB: 2000, StorageUsageGB: 500}

	store.vms[vmID] = &models.VirtualMachine{
		ID:             vmID,
		TenantID:       tenantID,
		ClusterID:      "pve-cluster-1",
		NodeID:         "pve-node-1",
		HypervisorType: models.HypervisorProxmox,
		Name:           "app-prod-01",
		Status:         models.VMStatusRunning,
		CPUCores:       4,
		RAMMB:          8192,
		DiskGB:         80,
		OSType:         "Ubuntu 22.04",
		MACAddress:     "52:54:00:aa:bb:cc",
		VMID:           101,
	}

	store.migrations[migID] = &models.VMMigration{
		ID:               migID,
		VMID:             &vmID,
		TenantID:         tenantID,
		SourceClusterID:  "pve-cluster-1",
		SourceNodeID:     "pve-node-1",
		SourceHypervisor: models.HypervisorProxmox,
		SourceVMID:       101,
		SourceVMStatus:   models.VMStatusRunning,
		TargetClusterID:  "vmw-cluster-1",
		TargetNodeID:     "vmw-node-1",
		TargetHypervisor: models.HypervisorVMware,
		TargetStorage:    "san-vmfs-datastore-01",
		MigrationMode:    mode,
		AutoCutover:      autoCutover,
		KeepSourceVM:     true,
		State:            models.MigrationStatePending,
	}

	return tenantID, vmID, migID
}

func waitForState(t *testing.T, store *memoryMigrationStore, migID uuid.UUID, target models.MigrationState, timeout time.Duration) *models.VMMigration {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		m, err := store.GetMigration(context.Background(), migID)
		if err == nil && m.State == target {
			return m
		}
		time.Sleep(5 * time.Millisecond)
	}
	m, _ := store.GetMigration(context.Background(), migID)
	if m == nil {
		t.Fatalf("timed out waiting for migration state %s (migration record missing)", target)
	}
	t.Fatalf("timed out waiting for migration state %s (current state: %s, error: %s)", target, m.State, m.ErrorMessage)
	return nil
}

func TestOrchestrator_ColdMigration_EndToEnd(t *testing.T) {
	store := newMemoryStore()
	tenantID, vmID, migID := seedTestTopology(store, models.MigrationModeCold, true)

	orch := NewOrchestratorWithStore(store, nil, nil, &config.Config{HypervisorMode: "SIMULATOR"})
	orch.StepDelay = 2 * time.Millisecond

	var seenStates []models.MigrationState
	var stateMu sync.Mutex
	orch.OnProgressEvent = func(evt models.MigrationProgressEvent) {
		stateMu.Lock()
		if len(seenStates) == 0 || seenStates[len(seenStates)-1] != evt.State {
			seenStates = append(seenStates, evt.State)
		}
		stateMu.Unlock()
	}

	orch.StartMigration(migID)
	finalMig := waitForState(t, store, migID, models.MigrationStateCompleted, 5*time.Second)

	if finalMig.ProgressPct != 100 || finalMig.TargetVMID == 0 {
		t.Fatalf("expected 100%% progress and assigned TargetVMID, got pct=%v targetVMID=%d", finalMig.ProgressPct, finalMig.TargetVMID)
	}

	stateMu.Lock()
	expectedOrder := []models.MigrationState{
		models.MigrationStateValidating,
		models.MigrationStateQuiescingSource,
		models.MigrationStateTransferring,
		models.MigrationStateProvisioningTarget,
		models.MigrationStateVerifying,
		models.MigrationStateCompleted,
	}
	pos := 0
	for _, st := range seenStates {
		if pos < len(expectedOrder) && st == expectedOrder[pos] {
			pos++
		}
	}
	stateMu.Unlock()
	if pos != len(expectedOrder) {
		t.Fatalf("expected state sequence %v, observed %v", expectedOrder, seenStates)
	}

	// Verify transactional VM ownership preservation + target cluster update
	vm, _ := store.GetVM(context.Background(), vmID)
	if vm.TenantID != tenantID {
		t.Fatalf("tenant ownership changed during migration!")
	}
	if vm.ClusterID != "vmw-cluster-1" || vm.NodeID != "vmw-node-1" || vm.HypervisorType != models.HypervisorVMware {
		t.Fatalf("expected VM moved to vmw-cluster-1/vmw-node-1/VMWARE, got %s/%s/%s", vm.ClusterID, vm.NodeID, vm.HypervisorType)
	}
	if vm.Status != models.VMStatusRunning {
		t.Fatalf("expected migrated VM status RUNNING, got %s", vm.Status)
	}
}

func TestOrchestrator_WarmMigration_ManualCutover(t *testing.T) {
	store := newMemoryStore()
	_, vmID, migID := seedTestTopology(store, models.MigrationModeWarm, false)

	orch := NewOrchestratorWithStore(store, nil, nil, &config.Config{HypervisorMode: "SIMULATOR"})
	orch.StepDelay = 2 * time.Millisecond

	orch.StartMigration(migID)

	// Should pause in READY_FOR_CUTOVER waiting for admin cutover trigger
	paused := waitForState(t, store, migID, models.MigrationStateReadyForCutover, 5*time.Second)
	if paused.CBTChangeID == "" {
		t.Fatalf("expected CBT/hash checkpoint saved during pre-seeding")
	}

	// Trigger manual cutover
	if err := orch.TriggerCutover(context.Background(), migID); err != nil {
		t.Fatalf("TriggerCutover failed: %v", err)
	}

	finalMig := waitForState(t, store, migID, models.MigrationStateCompleted, 5*time.Second)
	if finalMig.CutoverStartedAt == nil {
		t.Fatalf("expected CutoverStartedAt to be recorded")
	}

	vm, _ := store.GetVM(context.Background(), vmID)
	if vm.HypervisorType != models.HypervisorVMware || vm.Status != models.VMStatusRunning {
		t.Fatalf("expected VM running on VMware after warm cutover, got %s/%s", vm.HypervisorType, vm.Status)
	}
}

func TestOrchestrator_CancelAtCutover_RollsBackCleanly(t *testing.T) {
	store := newMemoryStore()
	_, vmID, migID := seedTestTopology(store, models.MigrationModeWarm, false)

	orch := NewOrchestratorWithStore(store, nil, nil, &config.Config{HypervisorMode: "SIMULATOR"})
	orch.StepDelay = 2 * time.Millisecond

	orch.StartMigration(migID)
	waitForState(t, store, migID, models.MigrationStateReadyForCutover, 5*time.Second)

	// Verify VM is locked in MIGRATING state while paused
	vmDuring, _ := store.GetVM(context.Background(), vmID)
	if vmDuring.Status != models.VMStatusMigrating {
		t.Fatalf("expected VM status MIGRATING during active job, got %s", vmDuring.Status)
	}

	// Cancel and verify rollback -> CANCELLED and source VM restored to RUNNING on source cluster
	if err := orch.CancelMigration(context.Background(), migID); err != nil {
		t.Fatalf("CancelMigration failed: %v", err)
	}

	cancelled := waitForState(t, store, migID, models.MigrationStateCancelled, 5*time.Second)
	if cancelled.CompletedAt == nil {
		t.Fatalf("expected CompletedAt populated on cancelled migration")
	}

	vmAfter, _ := store.GetVM(context.Background(), vmID)
	if vmAfter.Status != models.VMStatusRunning {
		t.Fatalf("expected source VM status restored to RUNNING after rollback, got %s", vmAfter.Status)
	}
	if vmAfter.ClusterID != "pve-cluster-1" || vmAfter.HypervisorType != models.HypervisorProxmox {
		t.Fatalf("expected source VM topology untouched after rollback")
	}
}

type failingTargetDriver struct {
	*DriverAdapter
}

func (f *failingTargetDriver) ProvisionMigrationTargetVM(ctx context.Context, cluster *models.Cluster, node *models.Node, plan TargetVMProvisionPlan) (int, []string, error) {
	return 0, nil, errors.New("simulated SAN storage write error")
}

func TestOrchestrator_FailureDuringProvision_RollsBackToFailed(t *testing.T) {
	store := newMemoryStore()
	_, vmID, migID := seedTestTopology(store, models.MigrationModeCold, true)

	orch := NewOrchestratorWithStore(store, nil, nil, &config.Config{HypervisorMode: "SIMULATOR"})
	orch.StepDelay = 2 * time.Millisecond
	orch.SetHypervisorResolver(func(cluster *models.Cluster) MigrationHypervisor {
		base := NewDriverAdapter(nil, true)
		if cluster != nil && cluster.ID == "vmw-cluster-1" {
			return &failingTargetDriver{DriverAdapter: base}
		}
		return base
	})

	orch.StartMigration(migID)
	failed := waitForState(t, store, migID, models.MigrationStateFailed, 5*time.Second)
	if failed.ErrorMessage == "" {
		t.Fatalf("expected error_message recorded on failed migration")
	}

	vmAfter, _ := store.GetVM(context.Background(), vmID)
	if vmAfter.Status != models.VMStatusRunning {
		t.Fatalf("expected source VM status restored to RUNNING after failed rollback, got %s", vmAfter.Status)
	}
}
