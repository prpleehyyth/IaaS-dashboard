import React, { useState, useEffect, useRef } from 'react';
import {
  Plus,
  Search,
  Play,
  Square,
  RotateCw,
  Monitor,
  Edit3,
  Trash2,
  Activity,
  Disc,
  Copy,
  Check,
  X,
  HardDrive
} from 'lucide-react';

export default function VMManagement({
  vms,
  user,
  clusters,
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
  const stoppedCount = vms.filter((v) => v.status !== 'RUNNING').length;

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
      (filterStatus === 'RUNNING' ? vm.status === 'RUNNING' : vm.status !== 'RUNNING');
    return matchesSearch && matchesCluster && matchesStatus;
  });

  const handleAction = async (actionFn, vm) => {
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
      {/* Clean Page Header */}
      <div className="page-header">
        <div>
          <h1 className="page-title">Virtual Machines</h1>
          <p className="page-subtitle">
            Menampilkan <strong>{filteredVMs.length}</strong> dari {vms.length} instance terdaftar
            {' '}({runningCount} berjalan, {stoppedCount} berhenti).
          </p>
        </div>

        {isAdmin && (
          <button
            type="button"
            className="btn btn-primary"
            onClick={onOpenCreateModal}
          >
            <Plus size={15} />
            <span>Buat VM Baru</span>
          </button>
        )}
      </div>

      {/* Modern Toolbar with Quick Status Chips */}
      <div
        className="glass-panel"
        style={{
          padding: '10px 14px',
          marginBottom: '16px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '12px'
        }}
      >
        <div style={{ position: 'relative', flex: 1, minWidth: '240px', maxWidth: '380px' }}>
          <label htmlFor="vm-search-input" className="sr-only">Cari virtual machine</label>
          <Search
            size={14}
            color="#4b5563"
            aria-hidden="true"
            style={{ position: 'absolute', left: '11px', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }}
          />
          <input
            id="vm-search-input"
            ref={searchInputRef}
            type="text"
            placeholder="Cari nama VM, IP, OS, atau VMID... (tekan /)"
            className="form-input"
            style={{ paddingLeft: '32px', paddingRight: searchTerm ? '30px' : '12px', height: '34px', fontSize: '0.82rem' }}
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
                right: '8px',
                top: '50%',
                transform: 'translateY(-50%)',
                border: 'none',
                background: 'transparent',
                color: '#4b5563',
                display: 'inline-flex',
                padding: '2px'
              }}
            >
              <X size={13} aria-hidden="true" />
            </button>
          )}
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
              <span>Running</span>
              <span className="filter-chip-count">{runningCount}</span>
            </button>
            <button
              type="button"
              className={`filter-chip ${filterStatus === 'STOPPED' ? 'active' : ''}`}
              aria-pressed={filterStatus === 'STOPPED'}
              onClick={() => setFilterStatus('STOPPED')}
            >
              <span className="status-dot stopped" aria-hidden="true" />
              <span>Stopped</span>
              <span className="filter-chip-count">{stoppedCount}</span>
            </button>
          </div>

          {isAdmin && clusters.length > 1 && (
            <select
              aria-label="Filter cluster"
              className="form-select"
              style={{ width: 'auto', height: '34px', padding: '0 10px', fontSize: '0.8rem' }}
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

      {/* Dense Enterprise VM Table */}
      <div className="table-container">
        <table>
          <thead>
            <tr>
              <th>Nama Instance</th>
              <th>{isAdmin ? 'Platform / Node' : 'Platform'}</th>
              <th>Alamat IP / MAC</th>
              <th>Spesifikasi & Beban</th>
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
                    <span className="empty-state-icon">
                      <HardDrive size={22} />
                    </span>
                    <div style={{ fontWeight: 700, color: 'var(--text-main)', fontSize: '0.95rem' }}>
                      {vms.length === 0
                        ? (isAdmin ? 'Belum ada Virtual Machine' : 'Belum ada VM ditugaskan')
                        : 'Tidak ada VM yang cocok dengan filter'}
                    </div>
                    <div style={{ color: 'var(--text-dim)', fontSize: '0.82rem', maxWidth: '380px' }}>
                      {vms.length === 0
                        ? (isAdmin
                            ? 'Mulai provisioning virtual machine baru pada cluster Proxmox VE atau VMware vSphere Anda.'
                            : 'Hubungi administrator infrastruktur untuk mendapatkan penugasan akses VM.')
                        : 'Coba ubah kata kunci pencarian atau reset filter status untuk melihat seluruh instance.'}
                    </div>
                    {hasActiveFilters ? (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        style={{ marginTop: '4px' }}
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
                          style={{ marginTop: '4px' }}
                          onClick={onOpenCreateModal}
                        >
                          <Plus size={14} />
                          <span>Buat VM Baru</span>
                        </button>
                      )
                    )}
                  </div>
                </td>
              </tr>
            ) : (
              filteredVMs.map((vm) => {
                const isRunning = vm.status === 'RUNNING';
                const isVMware = vm.hypervisor_type === 'VMWARE';
                const isLoading = loadingActionId === vm.id;
                const bMode = (vm.backup_mode || 'NONE').toUpperCase();
                const hasBackupAddon = bMode === 'WARM' || bMode === 'COLD';
                const bProvider = vm.backup_provider && vm.backup_provider !== 'NONE'
                  ? vm.backup_provider
                  : (isVMware ? 'NETAPP' : 'PBS');
                const telem = fleetTelemetry[vm.id];
                const cpuVal = telem?.cpu_usage_pct ?? 0;
                const ramVal = telem?.ram_usage_pct ?? 0;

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
                      <div style={{ fontSize: '0.73rem', color: 'var(--text-dim)', marginTop: '1px' }}>
                        {vm.os_type} {vm.vmid > 0 ? `#${vm.vmid}` : ''}
                      </div>
                    </td>

                    <td>
                      <span className={isVMware ? 'badge-vmware' : 'badge-proxmox'}>
                        {vm.hypervisor_type}
                      </span>
                      {isAdmin && (
                        <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', marginTop: '3px' }}>
                          {vm.node_name || vm.node_id}
                        </div>
                      )}
                    </td>

                    <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.78rem' }}>
                      {vm.ip_address ? (
                        <button
                          type="button"
                          className="copy-ip-btn"
                          onClick={() => handleCopyIP(vm)}
                          title="Klik untuk menyalin alamat IP"
                        >
                          <span>{vm.ip_address}</span>
                          {copiedVmId === vm.id ? (
                            <Check size={12} color="#059669" />
                          ) : (
                            <Copy size={11} color="#94a3b8" />
                          )}
                        </button>
                      ) : (
                        <div style={{ color: 'var(--text-dim)', fontFamily: 'var(--font-sans)', fontSize: '0.76rem' }}>
                          Belum diatur
                        </div>
                      )}
                      <div style={{ fontSize: '0.7rem', color: 'var(--text-dim)' }}>{vm.mac_address || '-'}</div>
                    </td>

                    <td>
                      <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.78rem', fontWeight: 600 }}>
                        {vm.cpu_cores} vCPU • {Math.round(vm.ram_mb / 1024)} GB • {vm.disk_gb} GB
                      </div>
                      {isRunning && telem && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '4px', fontSize: '0.71rem', fontFamily: 'var(--font-mono)' }}>
                          <span style={{ color: cpuVal > 80 ? '#dc2626' : 'var(--text-muted)' }}>
                            CPU <strong>{cpuVal}%</strong>
                          </span>
                          <span style={{ color: 'var(--text-dim)' }}>/</span>
                          <span style={{ color: ramVal > 85 ? '#dc2626' : 'var(--text-muted)' }}>
                            RAM <strong>{ramVal}%</strong>
                          </span>
                        </div>
                      )}
                    </td>

                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        {hasBackupAddon ? (
                          <span className={bMode === 'WARM' ? 'tag-warm' : 'tag-cold'}>
                            {bMode} • {bProvider}
                          </span>
                        ) : (
                          <span className="tag-neutral">OFF • {bProvider}</span>
                        )}
                        {(onOpenBackupModal || onBackupVM) && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={isLoading}
                            onClick={() => (onOpenBackupModal ? onOpenBackupModal(vm) : handleAction(onBackupVM, vm))}
                            style={{ height: '25px', padding: '0 8px', fontSize: '0.72rem' }}
                          >
                            Restore ({vm.backup_count || 0})
                          </button>
                        )}
                      </div>
                    </td>

                    <td>
                      <span className={`status-pill ${isRunning ? 'running' : 'stopped'}`}>
                        <span className={`status-dot ${isRunning ? 'running' : 'stopped'}`} />
                        {vm.status}
                      </span>
                    </td>

                    <td style={{ textAlign: 'right' }}>
                      <div className="action-btn-group">
                        {isRunning ? (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            title="Matikan VM"
                            disabled={isLoading}
                            onClick={() => handleAction(onStopVM, vm)}
                          >
                            <Square size={11} color="#b91c1c" />
                            <span>Stop</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-success btn-sm"
                            title="Nyalakan VM"
                            disabled={isLoading}
                            onClick={() => handleAction(onStartVM, vm)}
                          >
                            <Play size={11} />
                            <span>Start</span>
                          </button>
                        )}

                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          title="Reboot VM"
                          aria-label={`Reboot VM ${vm.name}`}
                          disabled={!isRunning || isLoading}
                          onClick={() => handleAction(onRestartVM, vm)}
                        >
                          <RotateCw size={12} className={isLoading ? 'spin' : ''} aria-hidden="true" />
                        </button>

                        <button
                          type="button"
                          className="btn btn-console btn-sm"
                          title={isRunning ? 'Buka Layar Konsol VM (NoVNC / Web Shell)' : 'VM harus menyala untuk konsol'}
                          disabled={!isRunning}
                          onClick={() => onOpenConsole(vm)}
                        >
                          <Monitor size={12} aria-hidden="true" />
                          <span>Konsol</span>
                        </button>

                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          title="Metrik Resource"
                          aria-label={`Metrik resource ${vm.name}`}
                          onClick={() => onOpenResourceModal && onOpenResourceModal(vm)}
                        >
                          <Activity size={12} aria-hidden="true" />
                        </button>

                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          title="Rebuild OS"
                          aria-label={`Rebuild OS ${vm.name}`}
                          onClick={() => onOpenRebuildModal && onOpenRebuildModal(vm)}
                        >
                          <Disc size={12} aria-hidden="true" />
                        </button>

                        {isAdmin && (
                          <>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              title="Ubah Spesifikasi VM"
                              aria-label={`Ubah spesifikasi ${vm.name}`}
                              onClick={() => onOpenEditModal(vm)}
                            >
                              <Edit3 size={12} aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              title="Hapus VM"
                              aria-label={`Hapus VM ${vm.name}`}
                              onClick={() => onDeleteVM(vm)}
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
