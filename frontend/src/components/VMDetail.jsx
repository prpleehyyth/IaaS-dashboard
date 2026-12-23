import React, { useState, useEffect, useCallback } from 'react';
import { Trash2 } from 'lucide-react';
import { api } from '../api/client';

export default function VMDetail({
  vmId,
  user,
  onBack,
  onNavigateCluster,
  onOpenConsole,
  onOpenEditModal,
  onOpenRebuildModal,
  onOpenResourceModal,
  onOpenBackupModal,
  onOpenMigrateModal,
  onNavigateMigrations,
  onDeleteVM,
  onRefresh,
  showToast
}) {
  const [vm, setVm] = useState(null);
  const [telemetry, setTelemetry] = useState(null);
  const [auditLogs, setAuditLogs] = useState([]);
  const [backups, setBackups] = useState([]);
  const [backupsLoading, setBackupsLoading] = useState(false);
  const [backupsError, setBackupsError] = useState('');
  const [billingReport, setBillingReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [actionLoading, setActionLoading] = useState(false);
  const [activeTab, setActiveTab] = useState('overview');
  const [copiedIP, setCopiedIP] = useState(false);

  const [restoringBackupId, setRestoringBackupId] = useState(null);
  const [confirmRestoreBackup, setConfirmRestoreBackup] = useState(null);
  const [startAfterRestore, setStartAfterRestore] = useState(true);

  const isAdmin = user?.role ? user.role.toUpperCase() === 'ADMIN' : api.isAdmin();

  const fetchVMBackups = useCallback(async () => {
    if (!vmId) return;
    setBackupsLoading(true);
    setBackupsError('');
    try {
      const list = await api.getVMBackups(vmId);
      setBackups(Array.isArray(list) ? list : []);
    } catch (err) {
      console.warn('Failed to refresh VM backups:', err);
      setBackupsError(err.message || 'Gagal memuat daftar snapshot backup.');
    } finally {
      setBackupsLoading(false);
    }
  }, [vmId]);

  const loadVMData = useCallback(async () => {
    if (!vmId) return;
    setLoadError('');
    try {
      const [vmData, telemData, auditData, backupData] = await Promise.all([
        api.getVM(vmId),
        api.getVMTelemetry(vmId).catch(() => null),
        api.getAuditLogs({ limit: 10, search: vmId }).catch(() => ({ logs: [] })),
        api.getVMBackups(vmId).catch(() => [])
      ]);

      setVm(vmData);
      setTelemetry(telemData);
      setAuditLogs(auditData?.logs || []);
      setBackups(Array.isArray(backupData) ? backupData : []);

      if (isAdmin) {
        try {
          const bill = await api.getBillingReport();
          setBillingReport(bill);
        } catch {
          // non-blocking
        }
      }
    } catch (err) {
      console.error('Failed to load VM detail:', err);
      const msg = err.message || 'Gagal memuat detail virtual machine.';
      setLoadError(msg);
      if (showToast) showToast('Gagal memuat detail VM: ' + msg, 'error');
    } finally {
      setLoading(false);
    }
  }, [vmId, isAdmin, showToast]);

  useEffect(() => {
    if (vmId) {
      setLoading(true);
      loadVMData();
    }
  }, [vmId, loadVMData]);

  const handlePowerAction = async (action) => {
    if (!vm) return;
    setActionLoading(true);
    try {
      await api.executeVMAction(vm.id, action);
      if (showToast) showToast(`Perintah ${action} berhasil dikirim ke hypervisor.`);
      await loadVMData();
      if (onRefresh) onRefresh();
    } catch (err) {
      if (showToast) showToast(`Gagal mengeksekusi ${action}: ` + err.message, 'error');
    } finally {
      setActionLoading(false);
    }
  };

  const handleRestoreInline = async (backup) => {
    if (!vm) return;
    setRestoringBackupId(backup.id);
    try {
      const res = await api.restoreVMBackup(vm.id, backup.id, { start_after: startAfterRestore });
      if (showToast) {
        showToast(res.message || `VM '${vm.name}' berhasil dipulihkan dari '${backup.snapshot_name}'.`);
      }
      setConfirmRestoreBackup(null);
      await loadVMData();
      if (onRefresh) onRefresh();
    } catch (err) {
      if (showToast) showToast('Gagal memulihkan backup: ' + err.message, 'error');
    } finally {
      setRestoringBackupId(null);
    }
  };

  const handleDeleteBackupInline = async (backup) => {
    if (!vm) return;
    if (!window.confirm(`Hapus snapshot backup '${backup.snapshot_name}'?`)) return;
    try {
      await api.deleteVMBackup(vm.id, backup.id);
      if (showToast) showToast(`Snapshot '${backup.snapshot_name}' berhasil dihapus.`);
      await loadVMData();
      if (onRefresh) onRefresh();
    } catch (err) {
      if (showToast) showToast('Gagal menghapus snapshot: ' + err.message, 'error');
    }
  };

  const copyToClipboard = (text) => {
    if (!text) return;
    navigator.clipboard?.writeText(text);
    setCopiedIP(true);
    setTimeout(() => setCopiedIP(false), 2000);
  };

  if (loading) {
    return (
      <div role="status" aria-label="Memuat detail virtual machine">
        <span className="sr-only">Memuat informasi detail virtual machine...</span>
        <div className="page-header">
          <div>
            <div className="skeleton-block" style={{ width: '240px', height: '24px', marginBottom: '8px' }} />
            <div className="skeleton-block" style={{ width: '320px', maxWidth: '100%', height: '14px' }} />
          </div>
        </div>
        <div className="stat-grid">
          {[1, 2, 3].map((i) => (
            <div key={i} className="stat-card" style={{ gap: '8px' }}>
              <div className="skeleton-block" style={{ width: '50%', height: '12px' }} />
              <div className="skeleton-block" style={{ width: '35%', height: '24px' }} />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (loadError && !vm) {
    return (
      <div
        className="glass-panel"
        style={{ padding: '24px', borderTop: '3px solid var(--accent-rose)' }}
        role="alert"
      >
        <h1 style={{ fontSize: '1.08rem', fontWeight: 700, color: 'var(--text-main)' }}>
          Gagal Memuat Detail Virtual Machine
        </h1>
        <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem', marginTop: '6px', marginBottom: '16px' }}>
          {loadError}
        </p>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-primary btn-sm" onClick={loadVMData}>
            Coba Muat Ulang
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onBack}>
            Kembali ke Daftar VM
          </button>
        </div>
      </div>
    );
  }

  if (!vm) {
    return (
      <div className="glass-panel" style={{ padding: '32px 24px', textAlign: 'center' }}>
        <h1 style={{ fontSize: '1.12rem', fontWeight: 700, color: 'var(--text-main)', marginBottom: '8px' }}>
          Virtual Machine Tidak Ditemukan
        </h1>
        <p style={{ color: 'var(--text-muted)', fontSize: '0.86rem', marginBottom: '18px' }}>
          Instance mungkin sudah dihapus atau akun Anda tidak memiliki hak akses ke VM ini.
        </p>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onBack}>
          Kembali ke Daftar VM
        </button>
      </div>
    );
  }

  const isRunning = vm.status === 'RUNNING';
  const isMigrating = vm.status === 'MIGRATING';
  const isVMware = vm.hypervisor_type === 'VMWARE';
  const lockTitle = 'Tidak tersedia saat VM sedang dimigrasi';
  const hasCpuTelemetry = isRunning && telemetry && telemetry.cpu_usage_pct !== undefined && telemetry.cpu_usage_pct !== null;
  const hasRamTelemetry = isRunning && telemetry && telemetry.ram_usage_pct !== undefined && telemetry.ram_usage_pct !== null;
  const cpuUsage = hasCpuTelemetry ? telemetry.cpu_usage_pct : null;
  const ramUsage = hasRamTelemetry ? telemetry.ram_usage_pct : null;

  const vmBilling = billingReport?.vms?.find((v) => v.vm_id === vm.id);
  const currency = billingReport?.rates?.currency || 'IDR';

  const formatPrice = (val, fractionDigits = 0) => {
    const num = val ?? 0;
    if (currency === 'IDR') {
      return new Intl.NumberFormat('id-ID', {
        style: 'currency',
        currency: 'IDR',
        minimumFractionDigits: fractionDigits,
        maximumFractionDigits: fractionDigits
      }).format(num);
    }
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: Math.max(fractionDigits, 2),
      maximumFractionDigits: Math.max(fractionDigits, 2)
    }).format(num);
  };

  const tabs = [
    { id: 'overview', label: 'Hardware & Metrik' },
    { id: 'backups', label: `Backup & Pemulihan (${backups.length})` },
    { id: 'network', label: 'Jaringan & Akses' },
    { id: 'placement', label: 'Host & Cluster' },
    { id: 'audit', label: 'Log Audit' },
    ...(isAdmin ? [{ id: 'billing', label: 'Estimasi Biaya' }] : [])
  ];

  const rowStyle = {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 210px), 1fr))',
    gap: '4px 20px',
    alignItems: 'baseline',
    padding: '13px 0',
    borderBottom: '1px solid var(--border-subtle)'
  };

  const rowLastStyle = {
    ...rowStyle,
    borderBottom: 'none',
    paddingBottom: '2px'
  };

  const termStyle = {
    fontSize: '0.82rem',
    fontWeight: 600,
    color: 'var(--text-muted)'
  };

  const descStyle = {
    fontSize: '0.86rem',
    color: 'var(--text-main)',
    margin: 0,
    wordBreak: 'break-word'
  };

  const providerLabel = (prov) => {
    if (prov === 'PBS') return 'Proxmox Backup Server (PBS)';
    if (prov === 'NETAPP') return 'NetApp ONTAP SnapCenter';
    if (prov === 'VEEAM') return 'Veeam Backup & Replication';
    return prov || '-';
  };

  return (
    <div>
      {/* Top Action & Back Bar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: '16px',
          flexWrap: 'wrap',
          gap: '10px'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onBack}
          >
            Kembali ke Daftar VM
          </button>
          <span style={{ fontSize: '0.84rem', color: 'var(--text-dim)' }} aria-hidden="true">/</span>
          <span style={{ fontSize: '0.84rem', fontWeight: 600, color: 'var(--text-main)' }}>{vm.name}</span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
          {isRunning ? (
            <button
              type="button"
              className="btn btn-danger btn-sm"
              disabled={actionLoading || isMigrating}
              title={isMigrating ? lockTitle : 'Matikan VM'}
              onClick={() => handlePowerAction('stop')}
            >
              Matikan
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-success btn-sm"
              disabled={actionLoading || isMigrating}
              title={isMigrating ? lockTitle : 'Nyalakan VM'}
              onClick={() => handlePowerAction('start')}
            >
              Nyalakan
            </button>
          )}

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={!isRunning || actionLoading || isMigrating}
            title={isMigrating ? lockTitle : 'Mulai ulang VM'}
            onClick={() => handlePowerAction('restart')}
          >
            Mulai Ulang
          </button>

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={isMigrating}
            title={isMigrating ? lockTitle : 'Kelola backup VM'}
            onClick={() => (onOpenBackupModal ? onOpenBackupModal(vm) : setActiveTab('backups'))}
          >
            Backup ({backups.length})
          </button>

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={isMigrating}
            title={isMigrating ? lockTitle : 'Rebuild OS VM'}
            onClick={() => onOpenRebuildModal && onOpenRebuildModal(vm)}
          >
            Rebuild OS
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
            className="btn btn-primary btn-sm"
            disabled={!isRunning || isMigrating}
            title={isMigrating ? lockTitle : 'Buka konsol VM'}
            onClick={() => onOpenConsole && onOpenConsole(vm)}
          >
            Konsol
          </button>

          {isAdmin && (
            <>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={isMigrating || actionLoading}
                title={isMigrating ? lockTitle : 'Migrasi VM ke cluster atau hypervisor lain'}
                onClick={() => onOpenMigrateModal && onOpenMigrateModal(vm)}
              >
                Migrate
              </button>

              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={isMigrating}
                title={isMigrating ? lockTitle : 'Ubah spesifikasi VM'}
                onClick={() => onOpenEditModal && onOpenEditModal(vm)}
              >
                Ubah Spesifikasi
              </button>

              <button
                type="button"
                className="btn btn-danger btn-sm"
                disabled={isMigrating}
                onClick={() => onDeleteVM && onDeleteVM(vm)}
                title={isMigrating ? lockTitle : 'Hapus Virtual Machine'}
                aria-label={`Hapus virtual machine ${vm.name}`}
              >
                <Trash2 size={13} aria-hidden="true" />
              </button>
            </>
          )}
        </div>
      </div>

      {isMigrating && (
        <div
          role="status"
          style={{
            background: 'var(--navy-light)',
            border: '1px solid var(--navy-border)',
            borderTop: '3px solid var(--navy-primary)',
            borderRadius: '4px',
            padding: '12px 16px',
            marginBottom: '16px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '12px',
            flexWrap: 'wrap',
          }}
        >
          <div style={{ fontSize: '0.83rem', color: 'var(--text-main)' }}>
            <strong>Migrasi Sedang Berjalan:</strong> Kontrol daya, backup, edit spesifikasi, dan penghapusan VM dikunci sementara hingga proses migrasi selesai atau dibatalkan.
          </div>
          {isAdmin && onNavigateMigrations && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={onNavigateMigrations}
            >
              Pantau di Migration Center
            </button>
          )}
        </div>
      )}

      {/* Editorial VM Identity Header */}
      <div className="page-header" style={{ alignItems: 'center' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <h1 className="page-title" style={{ margin: 0 }}>{vm.name}</h1>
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
            <span className={isVMware ? 'badge-vmware' : 'badge-proxmox'}>
              {vm.hypervisor_type}
            </span>
          </div>
          <p className="page-subtitle">
            {vm.vmid ? `VMID ${vm.vmid}, ` : ''}
            OS: <strong style={{ color: 'var(--text-main)' }}>{vm.os_type || 'Tidak diketahui'}</strong>
            {vm.tenant_name ? `, Tenant: ${vm.tenant_name}` : ''}
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '20px', flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontSize: '0.74rem', color: 'var(--text-dim)', fontWeight: 600 }}>vCPU</div>
            <div style={{ fontSize: '1.15rem', fontWeight: 700, color: 'var(--text-main)' }}>{vm.cpu_cores} Core</div>
          </div>
          <div style={{ borderLeft: '1px solid var(--border-subtle)', paddingLeft: '20px' }}>
            <div style={{ fontSize: '0.74rem', color: 'var(--text-dim)', fontWeight: 600 }}>Memori RAM</div>
            <div style={{ fontSize: '1.15rem', fontWeight: 700, color: 'var(--text-main)' }}>{Math.round(vm.ram_mb / 1024)} GB</div>
          </div>
          <div style={{ borderLeft: '1px solid var(--border-subtle)', paddingLeft: '20px' }}>
            <div style={{ fontSize: '0.74rem', color: 'var(--text-dim)', fontWeight: 600 }}>Volume Disk</div>
            <div style={{ fontSize: '1.15rem', fontWeight: 700, color: 'var(--text-main)' }}>{vm.disk_gb} GB</div>
          </div>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div
        role="tablist"
        aria-label="Bagian detail virtual machine"
        style={{
          display: 'flex',
          gap: '4px',
          borderBottom: '1px solid var(--border-subtle)',
          marginBottom: '20px',
          overflowX: 'auto'
        }}
      >
        {tabs.map(({ id, label }) => {
          const isActive = activeTab === id;
          return (
            <button
              key={id}
              id={`vmdetail-tab-${id}`}
              type="button"
              role="tab"
              aria-selected={isActive}
              aria-controls={`vmdetail-panel-${id}`}
              onClick={() => setActiveTab(id)}
              style={{
                padding: '10px 14px',
                border: 'none',
                background: 'transparent',
                fontSize: '0.84rem',
                fontWeight: isActive ? 600 : 500,
                color: isActive ? 'var(--navy-primary)' : 'var(--text-dim)',
                borderBottom: isActive ? '2px solid var(--navy-primary)' : '2px solid transparent',
                whiteSpace: 'nowrap'
              }}
            >
              {label}
            </button>
          );
        })}
      </div>

      {/* Tab 1: Hardware & Metrik */}
      {activeTab === 'overview' && (
        <div id="vmdetail-panel-overview" role="tabpanel" aria-labelledby="vmdetail-tab-overview">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
            <h2 style={{ fontSize: '0.96rem', fontWeight: 600, color: 'var(--text-main)', margin: 0 }}>
              Penggunaan Sumber Daya
            </h2>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={loadVMData}
            >
              Segarkan Metrik
            </button>
          </div>

          <div className="stat-grid">
            <div className="stat-card">
              <div className="stat-lbl">Beban CPU</div>
              <div className="stat-val" style={{ color: hasCpuTelemetry && cpuUsage > 80 ? 'var(--accent-rose)' : 'var(--navy-primary)' }}>
                {!isRunning ? 'Mati' : hasCpuTelemetry ? `${cpuUsage}%` : '-'}
              </div>
              {hasCpuTelemetry && (
                <div className="progress-track">
                  <div
                    className="progress-fill"
                    style={{
                      width: `${Math.min(cpuUsage, 100)}%`,
                      background: cpuUsage > 80 ? 'var(--accent-rose)' : 'var(--navy-primary)'
                    }}
                  />
                </div>
              )}
              <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
                Alokasi {vm.cpu_cores} vCPU core
              </div>
            </div>

            <div className="stat-card">
              <div className="stat-lbl">Memori RAM Terpakai</div>
              <div className="stat-val" style={{ color: hasRamTelemetry && ramUsage > 85 ? 'var(--accent-rose)' : 'var(--text-main)' }}>
                {!isRunning ? 'Mati' : hasRamTelemetry ? `${ramUsage}%` : '-'}
              </div>
              {hasRamTelemetry && (
                <div className="progress-track">
                  <div
                    className="progress-fill"
                    style={{
                      width: `${Math.min(ramUsage, 100)}%`,
                      background: ramUsage > 85 ? 'var(--accent-rose)' : 'var(--navy-primary)'
                    }}
                  />
                </div>
              )}
              <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
                Alokasi {Math.round(vm.ram_mb / 1024)} GB ({vm.ram_mb} MB)
              </div>
            </div>

            <div className="stat-card">
              <div className="stat-lbl">Volume Penyimpanan</div>
              <div className="stat-val">{vm.disk_gb} GB</div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
                Kapasitas virtual disk teralokasi
              </div>
            </div>
          </div>

          <div className="glass-panel" style={{ padding: '20px 22px' }}>
            <h2 style={{ fontSize: '0.96rem', fontWeight: 600, color: 'var(--text-main)', marginBottom: '6px' }}>
              Spesifikasi Hardware &amp; Profil Virtual
            </h2>
            <dl style={{ margin: 0 }}>
              <div style={rowStyle}>
                <dt style={termStyle}>Alokasi CPU</dt>
                <dd style={descStyle}>
                  <strong>{vm.cpu_cores} vCPU Core</strong>
                </dd>
              </div>
              <div style={rowStyle}>
                <dt style={termStyle}>Alokasi Memori</dt>
                <dd style={descStyle}>
                  <strong>{Math.round(vm.ram_mb / 1024)} GB</strong> ({vm.ram_mb} MB)
                </dd>
              </div>
              <div style={rowStyle}>
                <dt style={termStyle}>Platform Hypervisor</dt>
                <dd style={descStyle}>
                  <strong>{isVMware ? 'VMware vSphere / ESXi' : 'Proxmox VE (KVM)'}</strong>
                </dd>
              </div>
              <div style={rowStyle}>
                <dt style={termStyle}>Sistem Operasi</dt>
                <dd style={descStyle}>
                  <strong>{vm.os_type || 'Tidak diketahui'}</strong>
                </dd>
              </div>
              <div style={rowStyle}>
                <dt style={termStyle}>Waktu Dibuat</dt>
                <dd style={descStyle}>
                  {vm.created_at
                    ? new Date(vm.created_at).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })
                    : '-'}
                </dd>
              </div>
              <div style={rowLastStyle}>
                <dt style={termStyle}>ID Instance</dt>
                <dd style={{ ...descStyle, color: 'var(--text-muted)', fontSize: '0.81rem' }}>
                  {vm.id}
                </dd>
              </div>
            </dl>
          </div>
        </div>
      )}

      {/* Tab 2: Backup & Pemulihan */}
      {activeTab === 'backups' && (
        <div id="vmdetail-panel-backups" role="tabpanel" aria-labelledby="vmdetail-tab-backups">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap', gap: '10px' }}>
            <div>
              <h2 style={{ fontSize: '0.96rem', fontWeight: 600, color: 'var(--text-main)', margin: 0 }}>
                Daftar Snapshot Backup ({backups.length})
              </h2>
              <p style={{ fontSize: '0.8rem', color: 'var(--text-dim)', marginTop: '2px' }}>
                Arsip titik pemulihan yang tersedia untuk virtual machine ini.
              </p>
            </div>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              {onOpenBackupModal && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => onOpenBackupModal(vm)}
                >
                  Kelola / Buat Backup
                </button>
              )}
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={fetchVMBackups}
                disabled={backupsLoading}
              >
                {backupsLoading ? 'Memuat...' : 'Muat Ulang'}
              </button>
            </div>
          </div>

          {backupsError && (
            <div className="error-banner" role="alert" style={{ marginBottom: '12px' }}>
              <span>{backupsError}</span>
            </div>
          )}

          {confirmRestoreBackup && (
            <div
              style={{
                background: 'var(--navy-light)',
                border: '1px solid var(--navy-border)',
                borderTop: '3px solid var(--navy-primary)',
                borderRadius: '4px',
                padding: '14px 16px',
                marginBottom: '14px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '12px'
              }}
            >
              <div>
                <div style={{ fontWeight: 600, color: 'var(--text-main)', fontSize: '0.9rem' }}>
                  Konfirmasi Pemulihan VM {vm.name}
                </div>
                <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', marginTop: '3px' }}>
                  Target snapshot: <strong>{confirmRestoreBackup.snapshot_name}</strong> ({confirmRestoreBackup.backup_provider}, {confirmRestoreBackup.backup_mode})
                </div>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontSize: '0.8rem', fontWeight: 500, color: 'var(--text-main)', marginTop: '8px' }}>
                  <input
                    type="checkbox"
                    checked={startAfterRestore}
                    onChange={(e) => setStartAfterRestore(e.target.checked)}
                  />
                  <span>Nyalakan VM otomatis setelah pemulihan selesai</span>
                </label>
              </div>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setConfirmRestoreBackup(null)}
                  disabled={restoringBackupId !== null}
                >
                  Batal
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => handleRestoreInline(confirmRestoreBackup)}
                  disabled={restoringBackupId !== null}
                >
                  {restoringBackupId === confirmRestoreBackup.id ? 'Memulihkan...' : 'Pulihkan VM'}
                </button>
              </div>
            </div>
          )}

          <div className="table-container">
            <table>
              <thead>
                <tr>
                  <th>Nama Snapshot &amp; Catatan</th>
                  <th>Mode</th>
                  <th>Penyedia &amp; Repository</th>
                  <th>Ukuran</th>
                  <th>Waktu &amp; Pembuat</th>
                  <th style={{ textAlign: 'right' }}>Tindakan</th>
                </tr>
              </thead>
              <tbody>
                {backupsLoading ? (
                  <tr>
                    <td colSpan="6" style={{ textAlign: 'center', padding: '28px', color: 'var(--text-muted)' }}>
                      Memuat daftar snapshot...
                    </td>
                  </tr>
                ) : backups.length === 0 ? (
                  <tr>
                    <td colSpan="6" style={{ padding: 0 }}>
                      <div className="empty-state">
                        <div style={{ fontWeight: 600, color: 'var(--text-main)', fontSize: '0.92rem' }}>
                          Belum ada arsip backup untuk VM ini
                        </div>
                        <div style={{ fontSize: '0.82rem', color: 'var(--text-dim)', maxWidth: '380px' }}>
                          Atur kebijakan Warm atau Cold backup untuk mulai menyimpan titik pemulihan.
                        </div>
                        {onOpenBackupModal && (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            style={{ marginTop: '6px' }}
                            onClick={() => onOpenBackupModal(vm)}
                          >
                            Buat Backup Pertama
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ) : (
                  backups.map((b) => (
                    <tr key={b.id}>
                      <td>
                        <div style={{ fontWeight: 600, fontSize: '0.82rem', color: 'var(--text-main)' }}>
                          {b.snapshot_name}
                        </div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)', marginTop: '2px' }}>
                          {b.notes || '-'}
                        </div>
                      </td>
                      <td style={{ fontWeight: 600, fontSize: '0.8rem', color: 'var(--text-main)' }}>
                        {b.backup_mode === 'WARM' ? 'Warm' : 'Cold'}
                      </td>
                      <td>
                        <div style={{ fontWeight: 600, fontSize: '0.8rem', color: 'var(--text-main)' }}>
                          {providerLabel(b.backup_provider)}
                        </div>
                        <div style={{ fontSize: '0.74rem', color: 'var(--text-dim)' }}>
                          {b.storage_repo || '-'}
                        </div>
                      </td>
                      <td style={{ fontWeight: 600, fontSize: '0.82rem' }}>
                        {Number(b.size_gb || 0).toFixed(2)} GB
                      </td>
                      <td>
                        <div style={{ fontSize: '0.8rem', color: 'var(--text-main)' }}>
                          {new Date(b.created_at).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}
                        </div>
                        <div style={{ fontSize: '0.74rem', color: 'var(--text-dim)' }}>
                          {b.created_by_name || 'Scheduler'}
                        </div>
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <div className="action-btn-group">
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={restoringBackupId === b.id || isMigrating}
                            title={isMigrating ? lockTitle : 'Pulihkan snapshot'}
                            onClick={() => setConfirmRestoreBackup(b)}
                          >
                            {restoringBackupId === b.id ? 'Memulihkan...' : 'Pulihkan'}
                          </button>
                          {isAdmin && (
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              disabled={isMigrating}
                              onClick={() => handleDeleteBackupInline(b)}
                              title={isMigrating ? lockTitle : 'Hapus snapshot'}
                              aria-label={`Hapus snapshot ${b.snapshot_name}`}
                            >
                              <Trash2 size={12} aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab 3: Jaringan & Akses */}
      {activeTab === 'network' && (
        <div
          id="vmdetail-panel-network"
          role="tabpanel"
          aria-labelledby="vmdetail-tab-network"
          className="glass-panel"
          style={{ padding: '20px 22px' }}
        >
          <h2 style={{ fontSize: '0.96rem', fontWeight: 600, color: 'var(--text-main)', marginBottom: '6px' }}>
            Konfigurasi Jaringan &amp; Akses Konsol
          </h2>
          <dl style={{ margin: 0 }}>
            <div style={rowStyle}>
              <dt style={termStyle}>Alamat IP Privat</dt>
              <dd style={descStyle}>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  <strong style={{ fontSize: '0.95rem' }}>{vm.ip_address || 'Belum diatur'}</strong>
                  {vm.ip_address && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => copyToClipboard(vm.ip_address)}
                    >
                      {copiedIP ? 'Tersalin' : 'Salin IP'}
                    </button>
                  )}
                </div>
                <div style={{ fontSize: '0.76rem', color: 'var(--text-dim)', marginTop: '3px' }}>
                  Digunakan untuk akses SSH, manajemen internal, dan komunikasi antarlayanan.
                </div>
              </dd>
            </div>

            <div style={rowStyle}>
              <dt style={termStyle}>Alamat MAC Virtual NIC</dt>
              <dd style={descStyle}>
                <strong>{vm.mac_address || 'Belum tersedia'}</strong>
                <div style={{ fontSize: '0.76rem', color: 'var(--text-dim)', marginTop: '3px' }}>
                  Terdaftar pada bridge jaringan virtual hypervisor.
                </div>
              </dd>
            </div>

            <div style={rowLastStyle}>
              <dt style={termStyle}>Akses Konsol Interaktif</dt>
              <dd style={descStyle}>
                <strong style={{ color: 'var(--navy-primary)' }}>
                  {vm.console_port ? `Port ${vm.console_port}` : 'Melalui proxy konsol hypervisor'}
                </strong>
                <div style={{ fontSize: '0.76rem', color: 'var(--text-dim)', marginTop: '3px' }}>
                  {isRunning
                    ? 'Konsol NoVNC dan Web Shell tersedia langsung dari tombol Konsol.'
                    : 'Nyalakan VM terlebih dahulu untuk membuka sesi konsol.'}
                </div>
              </dd>
            </div>
          </dl>
        </div>
      )}

      {/* Tab 4: Host & Cluster */}
      {activeTab === 'placement' && (
        <div
          id="vmdetail-panel-placement"
          role="tabpanel"
          aria-labelledby="vmdetail-tab-placement"
          className="glass-panel"
          style={{ padding: '20px 22px' }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px', flexWrap: 'wrap', gap: '10px' }}>
            <h2 style={{ fontSize: '0.96rem', fontWeight: 600, color: 'var(--text-main)', margin: 0 }}>
              Penempatan Host Fisik &amp; Cluster
            </h2>
            {isAdmin && onNavigateCluster && vm.cluster_id && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => onNavigateCluster(vm.cluster_id)}
              >
                Buka Detail Cluster
              </button>
            )}
          </div>

          <dl style={{ margin: 0 }}>
            <div style={rowStyle}>
              <dt style={termStyle}>Cluster</dt>
              <dd style={descStyle}>
                <strong style={{ color: 'var(--navy-primary)' }}>{vm.cluster_name || vm.cluster_id || '-'}</strong>
              </dd>
            </div>
            <div style={rowStyle}>
              <dt style={termStyle}>Platform Hypervisor</dt>
              <dd style={descStyle}>
                <span className={isVMware ? 'badge-vmware' : 'badge-proxmox'}>{vm.hypervisor_type}</span>
              </dd>
            </div>
            <div style={rowStyle}>
              <dt style={termStyle}>Host Fisik / Compute Node</dt>
              <dd style={descStyle}>
                <strong>{vm.node_name || vm.node_id || 'Belum ditetapkan'}</strong>
              </dd>
            </div>
            <div style={rowStyle}>
              <dt style={termStyle}>Tenant Pemilik</dt>
              <dd style={descStyle}>
                <strong>{vm.tenant_name || 'Belum ditetapkan'}</strong>
              </dd>
            </div>
            <div style={rowLastStyle}>
              <dt style={termStyle}>ID Tenant</dt>
              <dd style={{ ...descStyle, color: 'var(--text-muted)', fontSize: '0.81rem' }}>
                {vm.tenant_id || '-'}
              </dd>
            </div>
          </dl>
        </div>
      )}

      {/* Tab 5: Log Audit */}
      {activeTab === 'audit' && (
        <div id="vmdetail-panel-audit" role="tabpanel" aria-labelledby="vmdetail-tab-audit">
          <h2 style={{ fontSize: '0.96rem', fontWeight: 600, color: 'var(--text-main)', marginBottom: '10px' }}>
            Riwayat Aktivitas &amp; Audit VM
          </h2>

          <div className="table-container">
            <table>
              <thead>
                <tr>
                  <th>Operasi</th>
                  <th>Operator</th>
                  <th>Status</th>
                  <th>Detail Aktivitas</th>
                  <th>Waktu</th>
                </tr>
              </thead>
              <tbody>
                {auditLogs.length === 0 ? (
                  <tr>
                    <td colSpan="5" style={{ textAlign: 'center', color: 'var(--text-dim)', padding: '30px' }}>
                      Belum ada catatan aktivitas audit untuk virtual machine ini.
                    </td>
                  </tr>
                ) : (
                  auditLogs.map((log) => (
                    <tr key={log.id}>
                      <td style={{ fontWeight: 600, fontSize: '0.78rem', color: 'var(--text-main)', whiteSpace: 'nowrap' }}>
                        {log.action}
                      </td>
                      <td style={{ fontWeight: 500, color: 'var(--text-main)' }}>
                        {log.username || 'system'}
                      </td>
                      <td>
                        <span
                          style={{
                            fontSize: '0.75rem',
                            fontWeight: 600,
                            color: log.status === 'SUCCESS' ? 'var(--accent-emerald)' : 'var(--accent-rose)'
                          }}
                        >
                          {log.status}
                        </span>
                      </td>
                      <td style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                        {log.details || '-'}
                      </td>
                      <td style={{ fontSize: '0.78rem', color: 'var(--text-dim)', whiteSpace: 'nowrap' }}>
                        {new Date(log.created_at).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' })}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab 6: Estimasi Biaya (Admin Only) */}
      {activeTab === 'billing' && isAdmin && (
        <div id="vmdetail-panel-billing" role="tabpanel" aria-labelledby="vmdetail-tab-billing">
          <h2 style={{ fontSize: '0.96rem', fontWeight: 600, color: 'var(--text-main)', marginBottom: '10px' }}>
            Rincian Estimasi Biaya Pemakaian (730 Jam / Bulan)
          </h2>

          {vmBilling ? (
            <div className="table-container">
              <table>
                <thead>
                  <tr>
                    <th>Komponen Biaya</th>
                    <th>Alokasi</th>
                    <th style={{ textAlign: 'right' }}>Tarif per Jam</th>
                    <th style={{ textAlign: 'right' }}>Estimasi Bulanan</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td style={{ fontWeight: 600 }}>Komputasi (vCPU)</td>
                    <td style={{ color: 'var(--text-muted)' }}>{vm.cpu_cores} Core</td>
                    <td style={{ textAlign: 'right', color: 'var(--text-muted)' }}>
                      {formatPrice(vmBilling.cpu_cost_hourly, 2)}
                    </td>
                    <td style={{ textAlign: 'right', fontWeight: 600 }}>
                      {formatPrice((vmBilling.cpu_cost_hourly || 0) * 730)}
                    </td>
                  </tr>
                  <tr>
                    <td style={{ fontWeight: 600 }}>Memori (RAM)</td>
                    <td style={{ color: 'var(--text-muted)' }}>{Math.round(vm.ram_mb / 1024)} GB</td>
                    <td style={{ textAlign: 'right', color: 'var(--text-muted)' }}>
                      {formatPrice(vmBilling.ram_cost_hourly, 2)}
                    </td>
                    <td style={{ textAlign: 'right', fontWeight: 600 }}>
                      {formatPrice((vmBilling.ram_cost_hourly || 0) * 730)}
                    </td>
                  </tr>
                  <tr>
                    <td style={{ fontWeight: 600 }}>Penyimpanan (Disk)</td>
                    <td style={{ color: 'var(--text-muted)' }}>{vm.disk_gb} GB</td>
                    <td style={{ textAlign: 'right', color: 'var(--text-muted)' }}>
                      {formatPrice(vmBilling.storage_cost_hourly, 2)}
                    </td>
                    <td style={{ textAlign: 'right', fontWeight: 600 }}>
                      {formatPrice((vmBilling.storage_cost_hourly || 0) * 730)}
                    </td>
                  </tr>
                  <tr>
                    <td style={{ fontWeight: 600 }}>Virtualisasi, Operasional &amp; Bandwidth</td>
                    <td style={{ color: 'var(--text-muted)' }}>VRT, Man Cost, Bandwidth</td>
                    <td style={{ textAlign: 'right', color: 'var(--text-muted)' }}>
                      {formatPrice(
                        (vmBilling.virt_cost_hourly || 0) +
                          (vmBilling.man_cost_hourly || 0) +
                          (vmBilling.bandwidth_cost_hourly || 0),
                        2
                      )}
                    </td>
                    <td style={{ textAlign: 'right', fontWeight: 600 }}>
                      {formatPrice(
                        ((vmBilling.virt_cost_hourly || 0) +
                          (vmBilling.man_cost_hourly || 0) +
                          (vmBilling.bandwidth_cost_hourly || 0)) *
                          730
                      )}
                    </td>
                  </tr>
                  <tr style={{ background: 'var(--navy-light)' }}>
                    <td colSpan="2" style={{ fontWeight: 700, color: 'var(--navy-primary)' }}>
                      Total Estimasi Bulanan
                    </td>
                    <td style={{ textAlign: 'right', fontWeight: 600, color: 'var(--text-muted)' }}>
                      {formatPrice(vmBilling.total_hourly, 2)} / jam
                    </td>
                    <td style={{ textAlign: 'right', fontWeight: 700, fontSize: '1rem', color: 'var(--navy-primary)' }}>
                      {formatPrice(vmBilling.total_monthly)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          ) : (
            <div className="glass-panel" style={{ padding: '24px' }}>
              <div style={{ fontWeight: 600, color: 'var(--text-main)', marginBottom: '4px' }}>
                Data rincian biaya belum tersedia
              </div>
              <p style={{ fontSize: '0.84rem', color: 'var(--text-muted)', margin: 0 }}>
                Estimasi biaya untuk VM ini ({vm.cpu_cores} vCPU, {Math.round(vm.ram_mb / 1024)} GB RAM, {vm.disk_gb} GB Disk) akan muncul setelah laporan billing berhasil dimuat.
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
