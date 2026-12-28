import React, { useState, useEffect, useRef } from 'react';
import { RotateCw, Trash2, Copy, Check, X } from 'lucide-react';

export default function VMManagement({
  vms = [],
  user,
  clusters = [],
  fleetTelemetry = {},
  onStartVM,
  onStopVM,
  onRestartVM,
  onOpenConsole,
  onOpenCreateModal,
  onOpenEditModal,
  onOpenRebuildModal,
  onOpenResourceModal,
  onOpenBackupModal,
  onOpenMigrateModal,
  onNavigateVM,
  onBackupVM,
  onDeleteVM
}) {
  const [searchTerm, setSearchTerm] = useState('');
  const [filterCluster, setFilterCluster] = useState('ALL');
  const [filterStatus, setFilterStatus] = useState('ALL');
  const [loadingActionId, setLoadingActionId] = useState(null);
  const [copiedVmId, setCopiedVmId] = useState(null);
  const searchInputRef = useRef(null);

  const isAdmin = (user?.role || '').toUpperCase() === 'ADMIN';

  // Quick "/" shortcut to focus VM search input
  useEffect(() => {
    const onKeyDown = (e) => {
      if (
        e.key === '/' &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA' &&
        document.activeElement?.tagName !== 'SELECT'
      ) {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const runningCount = vms.filter((v) => v.status === 'RUNNING').length;
  const migratingCount = vms.filter((v) => v.status === 'MIGRATING').length;
  const stoppedCount = vms.filter((v) => v.status !== 'RUNNING' && v.status !== 'MIGRATING').length;

  const filteredVMs = vms.filter((vm) => {
    const q = searchTerm.trim().toLowerCase();
    const matchesSearch =
      !q ||
      vm.name.toLowerCase().includes(q) ||
      (vm.ip_address && vm.ip_address.toLowerCase().includes(q)) ||
      (vm.os_type && vm.os_type.toLowerCase().includes(q)) ||
      (vm.vmid && String(vm.vmid).includes(q));
    const matchesCluster = filterCluster === 'ALL' || vm.cluster_id === filterCluster;
    const matchesStatus =
      filterStatus === 'ALL' ||
      (filterStatus === 'RUNNING'
        ? vm.status === 'RUNNING'
        : filterStatus === 'MIGRATING'
          ? vm.status === 'MIGRATING'
          : vm.status !== 'RUNNING' && vm.status !== 'MIGRATING');
    return matchesSearch && matchesCluster && matchesStatus;
  });

  const handleAction = async (actionFn, vm) => {
    if (!actionFn) return;
    setLoadingActionId(vm.id);
    try {
      await actionFn(vm);
    } finally {
      setLoadingActionId(null);
    }
  };

  const handleCopyIP = (vm) => {
    if (!vm.ip_address) return;
    navigator.clipboard?.writeText(vm.ip_address);
    setCopiedVmId(vm.id);
    setTimeout(() => setCopiedVmId((prev) => (prev === vm.id ? null : prev)), 1800);
  };

  const hasActiveFilters = searchTerm.trim() !== '' || filterCluster !== 'ALL' || filterStatus !== 'ALL';

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Virtual Machine</h1>
          <p className="page-subtitle">
            Menampilkan <strong>{filteredVMs.length}</strong> dari {vms.length} instance terdaftar
            {' '}({runningCount} berjalan, {stoppedCount} berhenti{migratingCount > 0 ? `, ${migratingCount} migrasi` : ''}).
          </p>
        </div>

        {isAdmin && (
          <button
            type="button"
            className="btn btn-primary"
            onClick={onOpenCreateModal}
          >
            Buat VM Baru
          </button>
        )}
      </div>

      {/* Flat Control Bar */}
      <div
        style={{
          marginBottom: '14px',
          display: 'flex',
          alignItems: 'flex-end',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '10px'
        }}
      >
        <div style={{ flex: 1, minWidth: '220px', maxWidth: '360px' }}>
          <label
            htmlFor="vm-search-input"
            className="form-label"
            style={{ marginBottom: '4px', fontSize: '0.76rem' }}
          >
            Cari VM
          </label>
          <div style={{ position: 'relative' }}>
            <input
              id="vm-search-input"
              ref={searchInputRef}
              type="text"
              placeholder="Nama VM, IP, OS, atau VMID... (tekan /)"
              className="form-input"
              style={{ paddingRight: searchTerm ? '38px' : '11px', height: '36px', fontSize: '0.82rem' }}
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                aria-label="Bersihkan pencarian"
                style={{
                  position: 'absolute',
                  right: '2px',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--text-dim)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: '32px',
                  height: '32px'
                }}
              >
                <X size={13} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <div className="filter-chip-group" role="group" aria-label="Filter status VM">
            <button
              type="button"
              className={`filter-chip ${filterStatus === 'ALL' ? 'active' : ''}`}
              aria-pressed={filterStatus === 'ALL'}
              onClick={() => setFilterStatus('ALL')}
            >
              <span>Semua</span>
              <span className="filter-chip-count">{vms.length}</span>
            </button>
            <button
              type="button"
              className={`filter-chip ${filterStatus === 'RUNNING' ? 'active' : ''}`}
              aria-pressed={filterStatus === 'RUNNING'}
              onClick={() => setFilterStatus('RUNNING')}
            >
              <span className="status-dot running" aria-hidden="true" />
              <span>Berjalan</span>
              <span className="filter-chip-count">{runningCount}</span>
            </button>
            <button
              type="button"
              className={`filter-chip ${filterStatus === 'STOPPED' ? 'active' : ''}`}
              aria-pressed={filterStatus === 'STOPPED'}
              onClick={() => setFilterStatus('STOPPED')}
            >
              <span className="status-dot stopped" aria-hidden="true" />
              <span>Berhenti</span>
              <span className="filter-chip-count">{stoppedCount}</span>
            </button>
            {migratingCount > 0 && (
              <button
                type="button"
                className={`filter-chip ${filterStatus === 'MIGRATING' ? 'active' : ''}`}
                aria-pressed={filterStatus === 'MIGRATING'}
                onClick={() => setFilterStatus('MIGRATING')}
              >
                <span className="status-dot" style={{ background: 'var(--navy-primary)' }} aria-hidden="true" />
                <span>Migrasi</span>
                <span className="filter-chip-count">{migratingCount}</span>
              </button>
            )}
          </div>

          {isAdmin && clusters.length > 1 && (
            <select
              aria-label="Filter cluster"
              className="form-select"
              style={{ width: 'auto', height: '36px', padding: '0 10px', fontSize: '0.8rem' }}
              value={filterCluster}
              onChange={(e) => setFilterCluster(e.target.value)}
            >
              <option value="ALL">Semua Cluster</option>
              {clusters.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* Primary VM Table */}
      <div className="table-container">
        <table>
          <thead>
            <tr>
              <th>Nama Instance</th>
              <th>{isAdmin ? 'Platform / Host' : 'Platform'}</th>
              <th>Alamat IP / MAC</th>
              <th>Spesifikasi &amp; Beban</th>
              <th>Kebijakan Backup</th>
              <th>Status</th>
              <th style={{ textAlign: 'right' }}>Kontrol</th>
            </tr>
          </thead>
          <tbody>
            {filteredVMs.length === 0 ? (
              <tr>
                <td colSpan="7" style={{ padding: 0 }}>
                  <div className="empty-state">
                    <div style={{ fontWeight: 700, color: 'var(--text-main)', fontSize: '0.95rem' }}>
                      {vms.length === 0
                        ? (isAdmin ? 'Belum ada virtual machine' : 'Belum ada VM ditugaskan')
                        : 'Tidak ada VM yang cocok dengan filter'}
                    </div>
                    <div style={{ color: 'var(--text-dim)', fontSize: '0.83rem', maxWidth: '400px' }}>
                      {vms.length === 0
                        ? (isAdmin
                            ? 'Buat virtual machine baru pada cluster Proxmox VE atau VMware vSphere.'
                            : 'Hubungi administrator infrastruktur untuk penugasan akses VM.')
                        : 'Ubah kata kunci pencarian atau atur ulang filter status untuk melihat seluruh instance.'}
                    </div>
                    {hasActiveFilters ? (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        style={{ marginTop: '6px' }}
                        onClick={() => {
                          setSearchTerm('');
                          setFilterCluster('ALL');
                          setFilterStatus('ALL');
                        }}
                      >
                        Reset Filter
                      </button>
                    ) : (
                      isAdmin && (
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          style={{ marginTop: '6px' }}
                          onClick={onOpenCreateModal}
                        >
                          Buat VM Baru
                        </button>
                      )
                    )}
                  </div>
                </td>
              </tr>
            ) : (
              filteredVMs.map((vm) => {
                const isRunning = vm.status === 'RUNNING';
                const isMigrating = vm.status === 'MIGRATING';
                const isVMware = vm.hypervisor_type === 'VMWARE';
                const isLoading = loadingActionId === vm.id;
                const lockTitle = 'Tidak tersedia saat VM sedang dimigrasi';
                const bMode = (vm.backup_mode || 'NONE').toUpperCase();
                const hasBackupAddon = bMode === 'WARM' || bMode === 'COLD';
                const bProvider = vm.backup_provider && vm.backup_provider !== 'NONE'
                  ? vm.backup_provider
                  : (isVMware ? 'NETAPP' : 'PBS');
                const telem = fleetTelemetry[vm.id];
                const hasTelemetry =
                  isRunning &&
                  telem &&
                  telem.cpu_usage_pct !== undefined &&
                  telem.ram_usage_pct !== undefined;
                const cpuVal = hasTelemetry ? telem.cpu_usage_pct : null;
                const ramVal = hasTelemetry ? telem.ram_usage_pct : null;

                return (
                  <tr key={vm.id}>
                    <td>
                      <button
                        type="button"
                        onClick={() => onNavigateVM && onNavigateVM(vm.id)}
                        className="vm-link-title"
                      >
                        {vm.name}
                      </button>
                      <div style={{ fontSize: '0.74rem', color: 'var(--text-dim)', marginTop: '1px' }}>
                        {vm.os_type || 'Tidak diketahui'}{vm.vmid > 0 ? ` #${vm.vmid}` : ''}
                      </div>
                    </td>

                    <td>
                      <span className={isVMware ? 'badge-vmware' : 'badge-proxmox'}>
                        {vm.hypervisor_type}
                      </span>
                      {isAdmin && (
                        <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', marginTop: '3px' }}>
                          {vm.node_name || vm.node_id || '-'}
                        </div>
                      )}
                    </td>

                    <td style={{ fontSize: '0.8rem' }}>
                      {vm.ip_address ? (
                        <button
                          type="button"
                          className="copy-ip-btn"
                          onClick={() => handleCopyIP(vm)}
                          aria-label={copiedVmId === vm.id ? `Alamat IP ${vm.ip_address} tersalin` : `Salin alamat IP ${vm.ip_address}`}
                          title="Salin alamat IP"
                        >
                          <span>{vm.ip_address}</span>
                          {copiedVmId === vm.id ? (
                            <Check size={12} style={{ color: 'var(--accent-emerald)' }} aria-hidden="true" />
                          ) : (
                            <Copy size={11} style={{ color: 'var(--text-dim)' }} aria-hidden="true" />
                          )}
                        </button>
                      ) : (
                        <div style={{ color: 'var(--text-dim)', fontSize: '0.78rem' }}>
                          Belum diatur
                        </div>
                      )}
                      <div style={{ fontSize: '0.72rem', color: 'var(--text-dim)' }}>{vm.mac_address || '-'}</div>
                    </td>

                    <td>
                      <div style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-main)' }}>
                        {vm.cpu_cores} vCPU / {Math.round(vm.ram_mb / 1024)} GB / {vm.disk_gb} GB
                      </div>
                      {hasTelemetry && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '3px', fontSize: '0.73rem' }}>
                          <span style={{ color: cpuVal > 80 ? 'var(--accent-rose)' : 'var(--text-muted)' }}>
                            CPU <strong>{cpuVal}%</strong>
                          </span>
                          <span style={{ color: 'var(--text-dim)' }}>/</span>
                          <span style={{ color: ramVal > 85 ? 'var(--accent-rose)' : 'var(--text-muted)' }}>
                            RAM <strong>{ramVal}%</strong>
                          </span>
                        </div>
                      )}
                    </td>

                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <span
                          style={{
                            fontSize: '0.78rem',
                            fontWeight: hasBackupAddon ? 600 : 500,
                            color: hasBackupAddon ? 'var(--text-main)' : 'var(--text-dim)'
                          }}
                        >
                          {hasBackupAddon
                            ? `${bMode === 'WARM' ? 'Warm' : 'Cold'} (${bProvider})`
                            : `Nonaktif (${bProvider})`}
                        </span>
                        {(onOpenBackupModal || onBackupVM) && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={isLoading || isMigrating}
                            title={isMigrating ? lockTitle : 'Kelola backup VM'}
                            onClick={() => (onOpenBackupModal ? onOpenBackupModal(vm) : handleAction(onBackupVM, vm))}
                          >
                            Backup ({vm.backup_count || 0})
                          </button>
                        )}
                      </div>
                    </td>

                    <td>
                      {isMigrating ? (
                        <span
                          className="status-pill"
                          style={{
                            background: 'var(--navy-light)',
                            color: 'var(--navy-primary)',
                            border: '1px solid var(--navy-border)',
                          }}
                        >
                          <span
                            className="status-dot"
                            style={{ background: 'var(--navy-primary)' }}
                            aria-hidden="true"
                          />
                          MIGRATING
                        </span>
                      ) : (
                        <span className={`status-pill ${isRunning ? 'running' : 'stopped'}`}>
                          <span className={`status-dot ${isRunning ? 'running' : 'stopped'}`} aria-hidden="true" />
                          {vm.status}
                        </span>
                      )}
                    </td>

                    <td style={{ textAlign: 'right' }}>
                      <div className="action-btn-group">
                        {isRunning ? (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            title={isMigrating ? lockTitle : 'Matikan VM'}
                            disabled={isLoading || isMigrating}
                            onClick={() => handleAction(onStopVM, vm)}
                          >
                            Matikan
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-success btn-sm"
                            title={isMigrating ? lockTitle : 'Nyalakan VM'}
                            disabled={isLoading || isMigrating}
                            onClick={() => handleAction(onStartVM, vm)}
                          >
                            Nyalakan
                          </button>
                        )}

                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          title={isMigrating ? lockTitle : 'Mulai ulang VM'}
                          aria-label={`Mulai ulang VM ${vm.name}`}
                          disabled={!isRunning || isLoading || isMigrating}
                          onClick={() => handleAction(onRestartVM, vm)}
                        >
                          <RotateCw size={12} className={isLoading ? 'spin' : ''} aria-hidden="true" />
                        </button>

                        <button
                          type="button"
                          className="btn btn-console btn-sm"
                          title={
                            isMigrating
                              ? lockTitle
                              : isRunning
                                ? 'Buka layar konsol VM (NoVNC / Web Shell)'
                                : 'VM harus berjalan untuk membuka konsol'
                          }
                          disabled={!isRunning || isMigrating}
                          onClick={() => onOpenConsole && onOpenConsole(vm)}
                        >
                          Konsol
                        </button>

                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => onOpenResourceModal && onOpenResourceModal(vm)}
                        >
                          Metrik
                        </button>

                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          title={isMigrating ? lockTitle : 'Rebuild OS VM'}
                          disabled={isMigrating}
                          onClick={() => onOpenRebuildModal && onOpenRebuildModal(vm)}
                        >
                          Rebuild
                        </button>

                        {isAdmin && (
                          <>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              title={isMigrating ? lockTitle : 'Migrasi VM ke cluster atau hypervisor lain'}
                              disabled={isLoading || isMigrating}
                              onClick={() => onOpenMigrateModal && onOpenMigrateModal(vm)}
                            >
                              Migrasi
                            </button>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              title={isMigrating ? lockTitle : 'Ubah spesifikasi VM'}
                              disabled={isMigrating}
                              onClick={() => onOpenEditModal && onOpenEditModal(vm)}
                            >
                              Ubah
                            </button>
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              title={isMigrating ? lockTitle : 'Hapus VM'}
                              aria-label={`Hapus VM ${vm.name}`}
                              disabled={isMigrating}
                              onClick={() => onDeleteVM && onDeleteVM(vm)}
                            >
                              <Trash2 size={12} aria-hidden="true" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
