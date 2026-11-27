import React, { useState } from 'react';
import {
  Plus,
  Search,
  Play,
  Square,
  RotateCw,
  Terminal,
  Edit3,
  Trash2,
  Activity,
  Disc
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

  const isAdmin = (user?.role || '').toUpperCase() === 'ADMIN';

  const filteredVMs = vms.filter((vm) => {
    const matchesSearch =
      vm.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (vm.ip_address && vm.ip_address.includes(searchTerm)) ||
      (vm.os_type && vm.os_type.toLowerCase().includes(searchTerm.toLowerCase()));
    const matchesCluster = filterCluster === 'ALL' || vm.cluster_id === filterCluster;
    const matchesStatus = filterStatus === 'ALL' || vm.status === filterStatus;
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

  return (
    <div>
      {/* Clean Page Header */}
      <div className="page-header">
        <div>
          <h1 className="page-title">Virtual Machines</h1>
          <p className="page-subtitle">
            Menampilkan {filteredVMs.length} dari {vms.length} instance virtual machine terdaftar.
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

      {/* Compact Toolbar */}
      <div className="glass-panel" style={{ padding: '10px 14px', marginBottom: '14px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
        <div style={{ position: 'relative', flex: 1, minWidth: '240px', maxWidth: '360px' }}>
          <Search size={14} color="#6b7280" style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }} />
          <input
            type="text"
            placeholder="Cari nama instance, IP, atau OS..."
            className="form-input"
            style={{ paddingLeft: '30px', height: '32px', fontSize: '0.82rem' }}
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          {isAdmin && (
            <select
              className="form-select"
              style={{ width: 'auto', height: '32px', padding: '0 10px', fontSize: '0.8rem' }}
              value={filterCluster}
              onChange={(e) => setFilterCluster(e.target.value)}
            >
              <option value="ALL">Semua Cluster</option>
              {clusters.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          )}

          <select
            className="form-select"
            style={{ width: 'auto', height: '32px', padding: '0 10px', fontSize: '0.8rem' }}
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
          >
            <option value="ALL">Semua Status</option>
            <option value="RUNNING">RUNNING</option>
            <option value="STOPPED">STOPPED</option>
          </select>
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
              <th>Spesifikasi</th>
              <th>Kebijakan Backup</th>
              <th>Status</th>
              <th style={{ textAlign: 'right' }}>Kontrol</th>
            </tr>
          </thead>
          <tbody>
            {filteredVMs.length === 0 ? (
              <tr>
                <td colSpan="7" style={{ textAlign: 'center', color: 'var(--text-dim)', padding: '36px 20px' }}>
                  {vms.length === 0
                    ? (isAdmin ? 'Belum ada virtual machine yang dibuat.' : 'Tidak ada virtual machine yang ditugaskan.')
                    : 'Tidak ada virtual machine yang sesuai filter.'}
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

                return (
                  <tr key={vm.id}>
                    <td>
                      <div
                        onClick={() => onNavigateVM && onNavigateVM(vm.id)}
                        style={{
                          fontWeight: 600,
                          color: '#1e3a8a',
                          cursor: onNavigateVM ? 'pointer' : 'default'
                        }}
                      >
                        {vm.name}
                      </div>
                      <div style={{ fontSize: '0.73rem', color: 'var(--text-dim)' }}>
                        {vm.os_type} {vm.vmid > 0 ? `• #${vm.vmid}` : ''}
                      </div>
                    </td>

                    <td>
                      <span className={isVMware ? 'badge-vmware' : 'badge-proxmox'}>
                        {vm.hypervisor_type}
                      </span>
                      {isAdmin && (
                        <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', marginTop: '2px' }}>
                          {vm.node_name || vm.node_id}
                        </div>
                      )}
                    </td>

                    <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.78rem' }}>
                      <div>{vm.ip_address || '-'}</div>
                      <div style={{ fontSize: '0.7rem', color: 'var(--text-dim)' }}>{vm.mac_address || '-'}</div>
                    </td>

                    <td>
                      <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.78rem' }}>
                        {vm.cpu_cores} vCPU • {Math.round(vm.ram_mb / 1024)} GB • {vm.disk_gb} GB
                      </div>
                      {isRunning && telem && (
                        <div style={{ fontSize: '0.71rem', color: 'var(--text-dim)', fontFamily: 'var(--font-mono)', marginTop: '2px' }}>
                          Load: CPU {telem.cpu_usage_pct}% | RAM {telem.ram_usage_pct}%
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
                            style={{ height: '24px', padding: '0 7px', fontSize: '0.72rem' }}
                          >
                            Restore ({vm.backup_count || 0})
                          </button>
                        )}
                      </div>
                    </td>

                    <td>
                      <span style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        fontSize: '0.75rem',
                        fontWeight: 600,
                        fontFamily: 'var(--font-mono)',
                        color: isRunning ? '#15803d' : '#6b7280'
                      }}>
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
                            title="Stop VM"
                            disabled={isLoading}
                            onClick={() => handleAction(onStopVM, vm)}
                          >
                            <Square size={11} color="#b91c1c" />
                            <span>Stop</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            title="Start VM"
                            disabled={isLoading}
                            onClick={() => handleAction(onStartVM, vm)}
                          >
                            <Play size={11} color="#15803d" />
                            <span>Start</span>
                          </button>
                        )}

                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          title="Reboot VM"
                          disabled={!isRunning || isLoading}
                          onClick={() => handleAction(onRestartVM, vm)}
                        >
                          <RotateCw size={12} />
                        </button>

                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          title={isRunning ? 'Buka Web Console' : 'VM harus menyala untuk konsol'}
                          disabled={!isRunning}
                          onClick={() => onOpenConsole(vm)}
                        >
                          <Terminal size={12} />
                          <span>Konsol</span>
                        </button>

                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          title="Metrik Resource"
                          onClick={() => onOpenResourceModal && onOpenResourceModal(vm)}
                        >
                          <Activity size={12} />
                        </button>

                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          title="Rebuild OS"
                          onClick={() => onOpenRebuildModal && onOpenRebuildModal(vm)}
                        >
                          <Disc size={12} />
                        </button>

                        {isAdmin && (
                          <>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              title="Ubah Spesifikasi VM"
                              onClick={() => onOpenEditModal(vm)}
                            >
                              <Edit3 size={12} />
                            </button>
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              title="Hapus VM"
                              onClick={() => onDeleteVM(vm)}
                            >
                              <Trash2 size={12} />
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
