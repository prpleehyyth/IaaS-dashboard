/*
 * Design Read: Multi-step VM Migration Wizard modal for PT PAL Private Cloud
 * administrators, in maritime-industrial operational-editorial style.
 * Dial: ENERGY 2 / RHYTHM 2 / MOTION 1 (aligned with DESIGN.md & index.css).
 * R-04 / R-31 Notes:
 * - Icons: lucide-react utility glyphs (X, RefreshCw) match existing console
 *   modals (EditVMModal, VMBackupModal) and carry aria-hidden="true" alongside
 *   text labels or aria-label.
 * - Typography & Palette: Plus Jakarta Sans + tabular-nums, flat #FFFFFF
 *   surface with #D9D4CA hairlines and single PT PAL Maritime Navy (#0B3D91).
 */
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { X, RefreshCw } from 'lucide-react';
import { migrationsAPI } from '../api/client';

const STEPS = [
  { id: 1, label: '1. Tujuan & Mode' },
  { id: 2, label: '2. Preflight & Pemetaan' },
  { id: 3, label: '3. Konfirmasi' },
];

const DISK_BUS_OPTIONS = {
  PROXMOX: [
    { value: 'scsi', label: 'VirtIO SCSI (scsi) - Rekomendasi Linux / Windows VirtIO' },
    { value: 'sata', label: 'SATA (sata) - Safe-Boot Windows tanpa driver VirtIO' },
    { value: 'virtio', label: 'VirtIO Block (virtio)' },
    { value: 'ide', label: 'IDE Legacy (ide)' },
  ],
  VMWARE: [
    { value: 'pvscsi', label: 'VMware ParaVirtual SCSI (pvscsi) - Rekomendasi Linux' },
    { value: 'lsilogicsas', label: 'LSI Logic SAS (lsilogicsas) - Safe-Boot Windows' },
    { value: 'lsilogic', label: 'LSI Logic Parallel (lsilogic)' },
    { value: 'sata', label: 'AHCI SATA (sata)' },
  ],
};

function normalizeStorage(item) {
  if (typeof item === 'string') {
    return { id: item, name: item, type: '', freeGB: null, totalGB: null };
  }
  const id = item.id || item.name || item.storage || '';
  const name = item.name || item.id || item.storage || '';
  const freeGB =
    item.free_gb ?? item.available_gb ?? item.avail_gb ?? null;
  const totalGB = item.total_gb ?? item.capacity_gb ?? null;
  return {
    id,
    name,
    type: item.type || item.storage_type || '',
    freeGB: freeGB !== null && freeGB !== undefined ? Number(freeGB) : null,
    totalGB: totalGB !== null && totalGB !== undefined ? Number(totalGB) : null,
  };
}

function normalizeNetwork(item) {
  if (typeof item === 'string') {
    return { id: item, name: item, vlan: '' };
  }
  const id = item.id || item.name || item.portgroup || item.bridge || '';
  const name = item.name || item.portgroup || item.bridge || item.id || '';
  return {
    id,
    name,
    vlan: item.vlan_tag ?? item.vlan ?? '',
    type: item.type || '',
  };
}

function formatNumber(val, digits = 1) {
  const num = Number(val);
  if (Number.isNaN(num)) return '-';
  return num.toLocaleString('id-ID', {
    minimumFractionDigits: 0,
    maximumFractionDigits: digits,
  });
}

export default function MigrateVMModal({
  vm,
  clusters = [],
  onClose,
  onMigrationCreated,
  showToast,
}) {
  const sourceHypervisor = (vm?.hypervisor_type || 'PROXMOX').toUpperCase();

  // Prefer a cross-hypervisor cluster by default when available
  const initialCluster = useMemo(() => {
    const cross = clusters.find(
      (c) => (c.type || '').toUpperCase() !== sourceHypervisor && c.id !== vm?.cluster_id
    );
    if (cross) return cross;
    const other = clusters.find((c) => c.id !== vm?.cluster_id);
    return other || clusters[0] || null;
  }, [clusters, sourceHypervisor, vm?.cluster_id]);

  const [step, setStep] = useState(1);

  // Step 1 state
  const [targetClusterId, setTargetClusterId] = useState(initialCluster?.id || '');
  const [targetNodeId, setTargetNodeId] = useState(initialCluster?.nodes?.[0]?.id || '');
  const [migrationMode, setMigrationMode] = useState('WARM');

  // Step 2 preflight & mapping state
  const [preflightLoading, setPreflightLoading] = useState(false);
  const [preflightError, setPreflightError] = useState('');
  const [preflightData, setPreflightData] = useState(null);

  const [targetStorage, setTargetStorage] = useState('');
  const [targetNetwork, setTargetNetwork] = useState('');
  const [targetVlanTag, setTargetVlanTag] = useState('');
  const [preserveMac, setPreserveMac] = useState(true);
  const [diskBusOverride, setDiskBusOverride] = useState('');
  const [bandwidthLimitMbps, setBandwidthLimitMbps] = useState('0');
  const [autoCutover, setAutoCutover] = useState(false);
  const [keepSourceVm, setKeepSourceVm] = useState(true);

  // Submission state
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');

  const modalRef = useRef(null);

  // Manage initial focus, restore focus on close, Escape guard, and Tab focus trap (R-32)
  useEffect(() => {
    const previousFocused = document.activeElement;
    const dialogEl = modalRef.current;
    if (dialogEl) {
      const focusables = dialogEl.querySelectorAll(
        'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
      );
      if (focusables.length > 0) {
        focusables[0].focus();
      } else {
        dialogEl.focus();
      }
    }
    return () => {
      if (previousFocused && typeof previousFocused.focus === 'function') {
        previousFocused.focus();
      }
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && !isSubmitting) {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === 'Tab' && modalRef.current) {
        const focusables = Array.from(
          modalRef.current.querySelectorAll(
            'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
          )
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey) {
          if (document.activeElement === first || !modalRef.current.contains(document.activeElement)) {
            e.preventDefault();
            last.focus();
          }
        } else if (document.activeElement === last || !modalRef.current.contains(document.activeElement)) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, isSubmitting]);

  const selectedTargetCluster = useMemo(
    () => clusters.find((c) => c.id === targetClusterId) || null,
    [clusters, targetClusterId]
  );

  const availableNodes = useMemo(
    () => selectedTargetCluster?.nodes || [],
    [selectedTargetCluster]
  );

  const targetHypervisor = (selectedTargetCluster?.type || 'VMWARE').toUpperCase();
  const isCrossHypervisor = Boolean(
    selectedTargetCluster && targetHypervisor !== sourceHypervisor
  );

  const selectedTargetNode = useMemo(
    () => availableNodes.find((n) => n.id === targetNodeId) || null,
    [availableNodes, targetNodeId]
  );

  // Keep target node aligned when cluster changes
  const handleClusterChange = (newClusterId) => {
    setTargetClusterId(newClusterId);
    const nextCluster = clusters.find((c) => c.id === newClusterId);
    const nextNodes = nextCluster?.nodes || [];
    setTargetNodeId(nextNodes[0]?.id || '');
    setPreflightData(null);
    setPreflightError('');
    setTargetStorage('');
    setTargetNetwork('');
    setDiskBusOverride('');
  };

  const runPreflight = useCallback(async () => {
    if (!vm?.id || !targetClusterId || !targetNodeId) return;
    setPreflightLoading(true);
    setPreflightError('');
    try {
      const resp = await migrationsAPI.preflight({
        vm_id: vm.id,
        target_cluster_id: targetClusterId,
        target_node_id: targetNodeId,
        migration_mode: migrationMode,
      });
      setPreflightData(resp);

      const storages = Array.isArray(resp?.target_storages)
        ? resp.target_storages.map(normalizeStorage).filter((s) => s.id)
        : [];
      if (storages.length > 0) {
        setTargetStorage((prev) =>
          storages.some((s) => s.id === prev) ? prev : storages[0].id
        );
      }

      const networks = Array.isArray(resp?.target_networks)
        ? resp.target_networks.map(normalizeNetwork).filter((n) => n.id)
        : [];
      if (networks.length > 0) {
        setTargetNetwork((prev) =>
          networks.some((n) => n.id === prev) ? prev : networks[0].id
        );
      }
    } catch (err) {
      setPreflightError(err.message || 'Gagal menjalankan pemeriksaan preflight migrasi.');
      setPreflightData(null);
    } finally {
      setPreflightLoading(false);
    }
  }, [vm?.id, targetClusterId, targetNodeId, migrationMode]);

  // Auto-run preflight upon entering Step 2
  useEffect(() => {
    if (step === 2) {
      runPreflight();
    }
  }, [step, runPreflight]);

  const storages = useMemo(() => {
    if (!Array.isArray(preflightData?.target_storages)) return [];
    return preflightData.target_storages.map(normalizeStorage).filter((s) => s.id);
  }, [preflightData]);

  const networks = useMemo(() => {
    if (!Array.isArray(preflightData?.target_networks)) return [];
    return preflightData.target_networks.map(normalizeNetwork).filter((n) => n.id);
  }, [preflightData]);

  const warnings = Array.isArray(preflightData?.warnings) ? preflightData.warnings : [];
  const preflightErrors = Array.isArray(preflightData?.errors) ? preflightData.errors : [];
  const availableWorkers = Array.isArray(preflightData?.available_workers)
    ? preflightData.available_workers
    : [];

  const sourceFirmwareRaw = (
    preflightData?.source_vm?.firmware ||
    preflightData?.source_vm?.bios ||
    'seabios'
  ).toLowerCase();
  const isUefi = sourceFirmwareRaw.includes('efi') || sourceFirmwareRaw.includes('ovmf');

  const detectedOs =
    preflightData?.source_vm?.os_type ||
    preflightData?.source_vm?.guest_os ||
    vm?.os_type ||
    'Tidak diketahui';
  const isWindowsGuest =
    Boolean(preflightData?.source_vm?.is_windows) ||
    detectedOs.toLowerCase().includes('windows');

  const recommendedBus =
    preflightData?.recommended_disk_bus ||
    (isWindowsGuest
      ? targetHypervisor === 'VMWARE'
        ? 'lsilogicsas'
        : 'sata'
      : targetHypervisor === 'VMWARE'
        ? 'pvscsi'
        : 'scsi');

  const isCompatible =
    preflightData !== null &&
    preflightData.compatible !== false &&
    preflightErrors.length === 0;

  const canAdvanceStep1 = Boolean(targetClusterId && targetNodeId);
  const canAdvanceStep2 = Boolean(
    !preflightLoading &&
      !preflightError &&
      isCompatible &&
      targetStorage.trim() !== ''
  );

  const handleStartMigration = async () => {
    setSubmitError('');
    setIsSubmitting(true);
    try {
      const parsedBandwidth = Math.max(0, parseInt(bandwidthLimitMbps, 10) || 0);
      const parsedVlan = targetVlanTag.trim() ? parseInt(targetVlanTag.trim(), 10) : 0;

      const netEntry = {
        preserve_mac: preserveMac,
      };
      if (targetNetwork.trim()) {
        if (targetHypervisor === 'VMWARE') {
          netEntry.portgroup = targetNetwork.trim();
        } else {
          netEntry.bridge = targetNetwork.trim();
          netEntry.portgroup = targetNetwork.trim();
        }
      }
      if (targetHypervisor === 'PROXMOX' && parsedVlan > 0 && !Number.isNaN(parsedVlan)) {
        netEntry.vlan_tag = parsedVlan;
      }

      const payload = {
        vm_id: vm.id,
        target_cluster_id: targetClusterId,
        target_node_id: targetNodeId,
        target_storage: targetStorage.trim(),
        target_network_mapping: { net0: netEntry },
        migration_mode: migrationMode,
        auto_cutover: migrationMode === 'WARM' ? autoCutover : true,
        keep_source_vm: keepSourceVm,
        bandwidth_limit_mbps: parsedBandwidth,
        disk_bus_override: diskBusOverride || '',
      };

      const resp = await migrationsAPI.create(payload);
      const createdJob = resp?.migration || resp;
      if (showToast) {
        showToast(
          `Migrasi ${migrationMode} untuk '${vm.name}' ke ${selectedTargetCluster?.name || targetClusterId} dimulai.`
        );
      }
      if (onMigrationCreated) {
        onMigrationCreated(createdJob);
      } else {
        onClose();
      }
    } catch (err) {
      setSubmitError(err.message || 'Gagal memulai job migrasi VM.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const busOptions = DISK_BUS_OPTIONS[targetHypervisor] || DISK_BUS_OPTIONS.PROXMOX;

  return (
    <div className="modal-overlay">
      <div
        ref={modalRef}
        tabIndex={-1}
        className="modal-content"
        role="dialog"
        aria-modal="true"
        aria-labelledby="migrate-vm-modal-title"
        style={{ maxWidth: '760px', maxHeight: '92vh' }}
      >
        {/* Modal Header */}
        <div className="modal-header">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <h2
                id="migrate-vm-modal-title"
                style={{ fontSize: '1.08rem', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}
              >
                Migrasi Virtual Machine: {vm?.name}
              </h2>
              <span className={sourceHypervisor === 'VMWARE' ? 'badge-vmware' : 'badge-proxmox'}>
                {sourceHypervisor}
              </span>
            </div>
            <p style={{ fontSize: '0.8rem', color: 'var(--text-dim)', marginTop: '2px' }}>
              {vm?.cpu_cores} vCPU, {Math.round((vm?.ram_mb || 0) / 1024)} GB RAM, {vm?.disk_gb} GB Disk
              {vm?.cluster_name ? `, Sumber: ${vm.cluster_name}` : ''}
            </p>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm mig-icon-close"
            onClick={onClose}
            disabled={isSubmitting}
            title="Tutup"
            aria-label="Tutup wizard migrasi VM"
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        {/* Stepper Bar */}
        <nav
          aria-label="Langkah wizard migrasi"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
            borderBottom: '1px solid var(--border-subtle)',
            background: '#ffffff',
            flexShrink: 0,
          }}
        >
          {STEPS.map((s) => {
            if (step === s.id) {
              return (
                <div
                  key={s.id}
                  className="mig-stepper-item active"
                  aria-current="step"
                >
                  {s.label}
                </div>
              );
            }
            if (s.id < step) {
              return (
                <button
                  key={s.id}
                  type="button"
                  className="mig-stepper-btn past"
                  disabled={isSubmitting}
                  onClick={() => setStep(s.id)}
                >
                  {s.label}
                </button>
              );
            }
            return (
              <button
                key={s.id}
                type="button"
                className="mig-stepper-btn future"
                disabled
              >
                {s.label}
              </button>
            );
          })}
        </nav>

        {/* Modal Body */}
        <div className="modal-body">
          {/* STEP 1: Target Destination & Mode */}
          {step === 1 && (
            <div>
              {/* Source Overview Strip */}
              <div
                style={{
                  padding: '12px 14px',
                  background: 'var(--bg-deck)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: '4px',
                  marginBottom: '18px',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '10px',
                }}
              >
                <div>
                  <div style={{ fontSize: '0.74rem', fontWeight: 600, color: 'var(--text-dim)' }}>
                    Lokasi Sumber Saat Ini
                  </div>
                  <div style={{ fontSize: '0.86rem', fontWeight: 600, color: 'var(--text-main)', marginTop: '2px' }}>
                    {vm?.cluster_name || vm?.cluster_id} / {vm?.node_name || vm?.node_id}
                  </div>
                </div>
                {selectedTargetCluster && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                    <span
                      style={{
                        fontSize: '0.75rem',
                        fontWeight: 700,
                        padding: '3px 9px',
                        borderRadius: '2px',
                        background: isCrossHypervisor ? 'var(--navy-light)' : 'var(--bg-surface)',
                        color: isCrossHypervisor ? 'var(--navy-primary)' : 'var(--text-muted)',
                        border: isCrossHypervisor
                          ? '1px solid var(--navy-border)'
                          : '1px solid var(--border-subtle)',
                      }}
                    >
                      {isCrossHypervisor
                        ? `Lintas Hypervisor: ${sourceHypervisor} -> ${targetHypervisor}`
                        : `Sesama Hypervisor: ${sourceHypervisor} -> ${targetHypervisor}`}
                    </span>
                  </div>
                )}
              </div>

              {clusters.length === 0 ? (
                <div className="error-banner" role="alert">
                  <span>Belum ada cluster tujuan yang terdaftar pada sistem.</span>
                </div>
              ) : (
                <>
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))',
                      gap: '14px',
                      marginBottom: '18px',
                    }}
                  >
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label htmlFor="mig-target-cluster" className="form-label">
                        Cluster Tujuan
                      </label>
                      <select
                        id="mig-target-cluster"
                        className="form-select"
                        value={targetClusterId}
                        onChange={(e) => handleClusterChange(e.target.value)}
                      >
                        <option value="">Pilih cluster tujuan...</option>
                        {clusters.map((c) => {
                          const cType = (c.type || '').toUpperCase();
                          const tag = cType !== sourceHypervisor ? 'Lintas Hypervisor' : 'Sesama Hypervisor';
                          return (
                            <option key={c.id} value={c.id}>
                              {c.name} ({cType}, {tag})
                            </option>
                          );
                        })}
                      </select>
                      {selectedTargetCluster && (
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)', marginTop: '5px' }}>
                          Datacenter: {selectedTargetCluster.datacenter || '-'}, Status: {selectedTargetCluster.status}
                        </div>
                      )}
                    </div>

                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label htmlFor="mig-target-node" className="form-label">
                        Host / Compute Node Tujuan
                      </label>
                      <select
                        id="mig-target-node"
                        className="form-select"
                        value={targetNodeId}
                        onChange={(e) => setTargetNodeId(e.target.value)}
                        disabled={availableNodes.length === 0}
                      >
                        {availableNodes.length === 0 ? (
                          <option value="">Tidak ada node aktif pada cluster ini</option>
                        ) : (
                          availableNodes.map((n) => (
                            <option key={n.id} value={n.id}>
                              {n.name} ({n.ip_address}, {n.cpu_cores} Core / {n.ram_total_gb} GB RAM)
                            </option>
                          ))
                        )}
                      </select>
                      {selectedTargetNode && (
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)', marginTop: '5px' }}>
                          Status Node: {selectedTargetNode.status}, Beban CPU: {formatNumber(selectedTargetNode.cpu_usage_pct, 0)}%
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Mode Selection */}
                  <div style={{ paddingTop: '14px', borderTop: '1px solid var(--border-subtle)' }}>
                    <div className="form-label" style={{ marginBottom: '8px' }}>
                      Mode Migrasi
                    </div>
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))',
                        gap: '10px',
                      }}
                    >
                      {[
                        {
                          id: 'WARM',
                          title: 'Migrasi Warm (Downtime Minimal)',
                          meta: 'Pre-Seed CBT / Delta',
                          desc: 'Menyalin blok disk utama saat VM sumber tetap berjalan. Downtime hanya terjadi sebentar saat Final Delta Sync dan cutover.',
                        },
                        {
                          id: 'COLD',
                          title: 'Migrasi Cold (Single Pass)',
                          meta: 'Transfer Penuh / Native Import',
                          desc: 'VM sumber dimatikan secara graceful, seluruh disk dialirkan dan dikonversi langsung ke SAN target, lalu VM dinyalakan di target.',
                        },
                      ].map((mode) => {
                        const active = migrationMode === mode.id;
                        return (
                          <button
                            key={mode.id}
                            type="button"
                            className={`mig-mode-card ${active ? 'active' : ''}`}
                            aria-pressed={active}
                            onClick={() => setMigrationMode(mode.id)}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                              <span
                                style={{
                                  fontSize: '0.85rem',
                                  fontWeight: 700,
                                  color: active ? 'var(--navy-primary)' : 'var(--text-main)',
                                }}
                              >
                                {mode.title}
                              </span>
                              <span className={mode.id === 'WARM' ? 'tag-warm' : 'tag-cold'}>
                                {mode.id}
                              </span>
                            </div>
                            <span style={{ fontSize: '0.73rem', fontWeight: 600, color: 'var(--text-dim)' }}>
                              {mode.meta}
                            </span>
                            <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)', lineHeight: 1.45 }}>
                              {mode.desc}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* STEP 2: Preflight Check & Resource Mapping */}
          {step === 2 && (
            <div>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '10px',
                  marginBottom: '14px',
                  flexWrap: 'wrap',
                }}
              >
                <div>
                  <h3 style={{ fontSize: '0.94rem', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
                    Hasil Pemeriksaan Preflight
                  </h3>
                  <div style={{ fontSize: '0.77rem', color: 'var(--text-dim)', marginTop: '2px' }}>
                    {sourceHypervisor} ({vm?.cluster_name || vm?.cluster_id}) -&gt; {targetHypervisor} ({selectedTargetCluster?.name || targetClusterId} / {selectedTargetNode?.name || targetNodeId})
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={runPreflight}
                  disabled={preflightLoading}
                >
                  <RefreshCw size={13} className={preflightLoading ? 'spin' : ''} aria-hidden="true" />
                  <span>{preflightLoading ? 'Memeriksa...' : 'Cek Ulang'}</span>
                </button>
              </div>

              {preflightLoading && (
                <div
                  role="status"
                  aria-label="Menjalankan preflight check migrasi"
                  style={{
                    padding: '18px',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: '4px',
                    background: 'var(--bg-deck)',
                    marginBottom: '16px',
                  }}
                >
                  <div style={{ fontSize: '0.84rem', fontWeight: 600, color: 'var(--text-main)', marginBottom: '8px' }}>
                    Memvalidasi kapasitas SAN target, status worker, dan kompatibilitas hardware...
                  </div>
                  <div className="skeleton-block" style={{ width: '72%', height: '12px', marginBottom: '6px' }} />
                  <div className="skeleton-block" style={{ width: '48%', height: '12px' }} />
                </div>
              )}

              {preflightError && !preflightLoading && (
                <div
                  className="error-banner"
                  role="alert"
                  style={{ marginBottom: '16px', justifyContent: 'space-between', flexWrap: 'wrap' }}
                >
                  <span>{preflightError}</span>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={runPreflight}>
                    Coba Lagi
                  </button>
                </div>
              )}

              {preflightData && !preflightLoading && (
                <>
                  {/* Compatibility Banner & Hardware Translation Badges */}
                  <div
                    style={{
                      padding: '12px 14px',
                      borderRadius: '4px',
                      border: isCompatible ? '1px solid #bbf7d0' : '1px solid #fecaca',
                      background: isCompatible ? '#ecfdf5' : '#fef2f2',
                      marginBottom: '14px',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: '8px',
                      }}
                    >
                      <strong
                        style={{
                          fontSize: '0.86rem',
                          color: isCompatible ? '#14532d' : '#991b1b',
                        }}
                      >
                        {isCompatible
                          ? 'Preflight Lolos: VM kompatibel untuk dimigrasi'
                          : 'Preflight Gagal: Perbaiki kendala di bawah sebelum melanjutkan'}
                      </strong>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        <span className="tag-neutral">
                          Firmware: {isUefi ? 'UEFI (OVMF / EFI)' : 'BIOS (SeaBIOS)'}
                        </span>
                        <span className="tag-neutral">
                          OS: {detectedOs}
                        </span>
                        {preflightData.estimated_size_gb !== undefined && preflightData.estimated_size_gb !== null && (
                          <span className="tag-neutral">
                            Estimasi Data: {formatNumber(preflightData.estimated_size_gb, 1)} GB
                          </span>
                        )}
                      </div>
                    </div>

                    {preflightData.estimated_downtime_note && (
                      <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: '6px' }}>
                        Estimasi Downtime: {preflightData.estimated_downtime_note}
                      </div>
                    )}

                    <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginTop: '4px' }}>
                      Migration Worker tersedia:{' '}
                      <strong>
                        {availableWorkers.length > 0
                          ? `${availableWorkers.length} worker terdaftar`
                          : 'Mode direct / simulator'}
                      </strong>
                    </div>
                  </div>

                  {/* Windows Safe-Boot Recommendation */}
                  {isWindowsGuest && (
                    <div
                      role="note"
                      style={{
                        padding: '10px 13px',
                        borderRadius: '4px',
                        background: '#fffbeb',
                        border: '1px solid #f5d08a',
                        color: '#78350f',
                        fontSize: '0.8rem',
                        marginBottom: '14px',
                        lineHeight: 1.45,
                      }}
                    >
                      <strong>Rekomendasi Safe-Boot Windows:</strong> Guest OS terdeteksi sebagai Windows ({detectedOs}).
                      Gunakan controller disk{' '}
                      <strong>{targetHypervisor === 'VMWARE' ? 'LSI Logic SAS (lsilogicsas)' : 'SATA (sata)'}</strong>{' '}
                      untuk mencegah BSOD INACCESSIBLE_BOOT_DEVICE jika driver VirtIO/PVSCSI belum terpasang.
                    </div>
                  )}

                  {/* Preflight Blocking Errors */}
                  {preflightErrors.length > 0 && (
                    <div className="error-banner" role="alert" style={{ flexDirection: 'column', alignItems: 'flex-start', marginBottom: '14px' }}>
                      <strong style={{ fontSize: '0.82rem' }}>Kendala Kompatibilitas ({preflightErrors.length}):</strong>
                      <ul style={{ margin: '4px 0 0 18px', padding: 0, fontSize: '0.8rem' }}>
                        {preflightErrors.map((errMsg, idx) => (
                          <li key={idx}>{errMsg}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Preflight Warnings */}
                  {warnings.length > 0 && (
                    <div
                      style={{
                        padding: '10px 13px',
                        borderRadius: '4px',
                        background: '#fffbeb',
                        border: '1px solid #f5d08a',
                        color: '#78350f',
                        fontSize: '0.8rem',
                        marginBottom: '16px',
                      }}
                    >
                      <strong>Peringatan Preflight ({warnings.length}):</strong>
                      <ul style={{ margin: '4px 0 0 18px', padding: 0 }}>
                        {warnings.map((w, idx) => (
                          <li key={idx}>{w}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Resource Mapping Form */}
                  <div style={{ paddingTop: '14px', borderTop: '1px solid var(--border-subtle)' }}>
                    <h4 style={{ fontSize: '0.86rem', fontWeight: 700, color: 'var(--text-main)', marginBottom: '12px' }}>
                      Pemetaan Storage, Jaringan &amp; Kebijakan Transfer
                    </h4>

                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))',
                        gap: '14px',
                        marginBottom: '14px',
                      }}
                    >
                      {/* Target SAN Storage */}
                      <div className="form-group" style={{ marginBottom: 0 }}>
                        <label htmlFor="mig-target-storage" className="form-label">
                          Target SAN Storage / Datastore
                        </label>
                        {storages.length > 0 ? (
                          <select
                            id="mig-target-storage"
                            className="form-select"
                            value={targetStorage}
                            onChange={(e) => setTargetStorage(e.target.value)}
                            required
                          >
                            {storages.map((st) => (
                              <option key={st.id} value={st.id}>
                                {st.name}
                                {st.type ? ` (${st.type})` : ''}
                                {st.freeGB !== null ? ` - Bebas ${formatNumber(st.freeGB, 0)} GB` : ''}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            id="mig-target-storage"
                            type="text"
                            className="form-input"
                            placeholder={targetHypervisor === 'VMWARE' ? 'datastore-san-01' : 'san-lvm-thin'}
                            value={targetStorage}
                            onChange={(e) => setTargetStorage(e.target.value)}
                            required
                          />
                        )}
                      </div>

                      {/* Target Network / VLAN / PortGroup */}
                      <div className="form-group" style={{ marginBottom: 0 }}>
                        <label htmlFor="mig-target-network" className="form-label">
                          {targetHypervisor === 'VMWARE'
                            ? 'Target vSphere PortGroup'
                            : 'Target Proxmox Bridge / Jaringan'}
                        </label>
                        {networks.length > 0 ? (
                          <select
                            id="mig-target-network"
                            className="form-select"
                            value={targetNetwork}
                            onChange={(e) => setTargetNetwork(e.target.value)}
                          >
                            {networks.map((net) => (
                              <option key={net.id} value={net.id}>
                                {net.name}
                                {net.vlan ? ` (VLAN ${net.vlan})` : ''}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            id="mig-target-network"
                            type="text"
                            className="form-input"
                            placeholder={targetHypervisor === 'VMWARE' ? 'VLAN-10-Prod' : 'vmbr0'}
                            value={targetNetwork}
                            onChange={(e) => setTargetNetwork(e.target.value)}
                          />
                        )}
                      </div>

                      {/* Proxmox optional VLAN tag */}
                      {targetHypervisor === 'PROXMOX' && (
                        <div className="form-group" style={{ marginBottom: 0 }}>
                          <label htmlFor="mig-vlan-tag" className="form-label">
                            VLAN Tag Proxmox (Opsional)
                          </label>
                          <input
                            id="mig-vlan-tag"
                            type="number"
                            min="1"
                            max="4094"
                            className="form-input"
                            placeholder="Kosongkan jika untagged"
                            value={targetVlanTag}
                            onChange={(e) => setTargetVlanTag(e.target.value)}
                          />
                        </div>
                      )}

                      {/* Disk Bus Override */}
                      <div className="form-group" style={{ marginBottom: 0 }}>
                        <label htmlFor="mig-disk-bus" className="form-label">
                          Controller Disk Target (Override)
                        </label>
                        <select
                          id="mig-disk-bus"
                          className="form-select"
                          value={diskBusOverride}
                          onChange={(e) => setDiskBusOverride(e.target.value)}
                        >
                          <option value="">
                            Otomatis (Rekomendasi: {recommendedBus})
                          </option>
                          {busOptions.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      {/* Bandwidth Limit */}
                      <div className="form-group" style={{ marginBottom: 0 }}>
                        <label htmlFor="mig-bandwidth" className="form-label">
                          Batas Bandwidth Transfer (MB/s)
                        </label>
                        <input
                          id="mig-bandwidth"
                          type="number"
                          min="0"
                          max="10000"
                          step="10"
                          className="form-input"
                          value={bandwidthLimitMbps}
                          onChange={(e) => setBandwidthLimitMbps(e.target.value)}
                        />
                        <div style={{ fontSize: '0.73rem', color: 'var(--text-dim)', marginTop: '4px' }}>
                          Isi 0 untuk kecepatan penuh tanpa pembatasan.
                        </div>
                      </div>
                    </div>

                    {/* Policy Checkboxes */}
                    <div
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '10px',
                        padding: '12px 14px',
                        background: 'var(--bg-deck)',
                        border: '1px solid var(--border-subtle)',
                        borderRadius: '4px',
                      }}
                    >
                      <label
                        htmlFor="mig-preserve-mac"
                        style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', fontSize: '0.82rem', color: 'var(--text-main)' }}
                      >
                        <input
                          id="mig-preserve-mac"
                          type="checkbox"
                          checked={preserveMac}
                          onChange={(e) => setPreserveMac(e.target.checked)}
                          style={{ marginTop: '3px', width: '15px', height: '15px' }}
                        />
                        <span>
                          <strong>Pertahankan MAC Address (Preserve MAC)</strong>
                          {vm?.mac_address ? ` (${vm.mac_address})` : ''} agar reservasi DHCP dan lisensi tetap cocok.
                        </span>
                      </label>

                      {migrationMode === 'WARM' && (
                        <label
                          htmlFor="mig-auto-cutover"
                          style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', fontSize: '0.82rem', color: 'var(--text-main)' }}
                        >
                          <input
                            id="mig-auto-cutover"
                            type="checkbox"
                            checked={autoCutover}
                            onChange={(e) => setAutoCutover(e.target.checked)}
                            style={{ marginTop: '3px', width: '15px', height: '15px' }}
                          />
                          <span>
                            <strong>Cutover Otomatis setelah Pre-Seed selesai</strong>. Jika dimatikan, job berhenti di status READY_FOR_CUTOVER menunggu konfirmasi manual admin.
                          </span>
                        </label>
                      )}

                      <label
                        htmlFor="mig-keep-source"
                        style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', fontSize: '0.82rem', color: 'var(--text-main)' }}
                      >
                        <input
                          id="mig-keep-source"
                          type="checkbox"
                          checked={keepSourceVm}
                          onChange={(e) => setKeepSourceVm(e.target.checked)}
                          style={{ marginTop: '3px', width: '15px', height: '15px' }}
                        />
                        <span>
                          <strong>Simpan VM Sumber sebagai Rollback Standby</strong>. VM sumber dibiarkan dalam keadaan STOPPED sampai admin menjalankan Cleanup Source VM.
                        </span>
                      </label>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* STEP 3: Confirmation Summary */}
          {step === 3 && (
            <div>
              {submitError && (
                <div className="error-banner" role="alert" style={{ marginBottom: '14px' }}>
                  <span>{submitError}</span>
                </div>
              )}

              <div
                style={{
                  padding: '14px 16px',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: '4px',
                  background: '#ffffff',
                  marginBottom: '14px',
                }}
              >
                <h3 style={{ fontSize: '0.94rem', fontWeight: 700, color: 'var(--text-main)', marginBottom: '10px' }}>
                  Ringkasan Konfigurasi Migrasi
                </h3>

                <dl style={{ margin: 0 }}>
                  {[
                    {
                      dt: 'Virtual Machine',
                      dd: `${vm?.name} (${vm?.cpu_cores} vCPU, ${Math.round((vm?.ram_mb || 0) / 1024)} GB RAM, ${vm?.disk_gb} GB Disk)`,
                    },
                    {
                      dt: 'Rute Hypervisor',
                      dd: `${sourceHypervisor} (${vm?.cluster_name || vm?.cluster_id}) -> ${targetHypervisor} (${selectedTargetCluster?.name || targetClusterId})`,
                    },
                    {
                      dt: 'Node & Storage Target',
                      dd: `${selectedTargetNode?.name || targetNodeId} / ${targetStorage}`,
                    },
                    {
                      dt: 'Mode Migrasi',
                      dd:
                        migrationMode === 'WARM'
                          ? `WARM Pre-Seed (${autoCutover ? 'Cutover otomatis aktif' : 'Cutover manual oleh admin'})`
                          : 'COLD (Single Pass)',
                    },
                    {
                      dt: 'Jaringan & MAC',
                      dd: `${targetNetwork || 'Default'}${
                        targetHypervisor === 'PROXMOX' && targetVlanTag ? `, VLAN ${targetVlanTag}` : ''
                      } (${preserveMac ? 'Pertahankan MAC' : 'Buat MAC Baru'})`,
                    },
                    {
                      dt: 'Firmware & Controller Disk',
                      dd: `${isUefi ? 'UEFI (1:1)' : 'BIOS (1:1)'}, Bus: ${diskBusOverride || `${recommendedBus} (otomatis)`}`,
                    },
                    {
                      dt: 'Batas Bandwidth',
                      dd:
                        Number(bandwidthLimitMbps) > 0
                          ? `${bandwidthLimitMbps} MB/s`
                          : 'Tanpa batas',
                    },
                    {
                      dt: 'Kebijakan VM Sumber',
                      dd: keepSourceVm
                        ? 'Disimpan dalam keadaan STOPPED (Rollback Standby)'
                        : 'Tidak ditandai sebagai standby permanen',
                    },
                  ].map((item, idx, arr) => (
                    <div
                      key={item.dt}
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))',
                        gap: '4px 16px',
                        padding: '9px 0',
                        borderBottom: idx === arr.length - 1 ? 'none' : '1px solid var(--border-subtle)',
                      }}
                    >
                      <dt style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-muted)' }}>
                        {item.dt}
                      </dt>
                      <dd style={{ fontSize: '0.84rem', fontWeight: 600, color: 'var(--text-main)', margin: 0 }}>
                        {item.dd}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>

              <div
                style={{
                  padding: '11px 14px',
                  borderRadius: '4px',
                  background: 'var(--navy-light)',
                  border: '1px solid var(--navy-border)',
                  fontSize: '0.8rem',
                  color: 'var(--text-main)',
                  lineHeight: 1.5,
                }}
              >
                Selama proses berlangsung, status VM akan terkunci menjadi <strong>MIGRATING</strong> untuk
                mencegah perubahan daya, edit spesifikasi, atau penghapusan bersamaan. Ownership tenant dan
                riwayat billing tetap terjaga utuh setelah cutover selesai.
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="modal-footer" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <div>
            {step > 1 && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setSubmitError('');
                  setStep((s) => Math.max(1, s - 1));
                }}
                disabled={isSubmitting}
              >
                Kembali
              </button>
            )}
          </div>

          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onClose}
              disabled={isSubmitting}
            >
              Batal
            </button>

            {step === 1 && (
              <button
                type="button"
                className="btn btn-primary"
                disabled={!canAdvanceStep1}
                onClick={() => setStep(2)}
              >
                Lanjut ke Preflight
              </button>
            )}

            {step === 2 && (
              <button
                type="button"
                className="btn btn-primary"
                disabled={!canAdvanceStep2}
                onClick={() => setStep(3)}
              >
                Tinjau &amp; Konfirmasi
              </button>
            )}

            {step === 3 && (
              <button
                type="button"
                className="btn btn-primary"
                disabled={isSubmitting}
                onClick={handleStartMigration}
              >
                {isSubmitting ? 'Memulai Migrasi...' : 'Mulai Migrasi'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
