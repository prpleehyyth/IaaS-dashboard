import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  RotateCcw,
  Trash2,
  AlertCircle,
  RefreshCw,
  Search
} from 'lucide-react';
import { api } from '../api/client';

export default function BackupCenter({
  vms = [],
  user,
  onNavigateVM,
  onRefresh,
  showToast
}) {
  const isAdmin = user?.role ? user.role.toUpperCase() === 'ADMIN' : api.isAdmin();

  const [backups, setBackups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [syncingEnv, setSyncingEnv] = useState(false);
  const [error, setError] = useState('');

  const [searchTerm, setSearchTerm] = useState('');
  const [filterMode, setFilterMode] = useState('ALL');
  const [filterProvider, setFilterProvider] = useState('ALL');
  const [filterVMId, setFilterVMId] = useState('ALL');

  const [confirmRestoreBackup, setConfirmRestoreBackup] = useState(null);
  const [startAfterRestore, setStartAfterRestore] = useState(true);
  const [restoringId, setRestoringId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);

  const loadAllBackups = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const list = await api.getAllBackups();
      setBackups(Array.isArray(list) ? list : []);
    } catch (err) {
      setError(err.message || 'Gagal memuat katalog backup');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAllBackups();
  }, [loadAllBackups]);

  const handleSyncEnvironment = async () => {
    setSyncingEnv(true);
    setError('');
    try {
      const res = await api.syncEnvironmentBackups();
      if (showToast) {
        showToast(res.message || 'Sinkronisasi arsip lingkungan selesai');
      }
      await loadAllBackups();
      if (onRefresh) await onRefresh();
    } catch (err) {
      setError(err.message || 'Gagal menyinkronkan arsip backup lingkungan');
    } finally {
      setSyncingEnv(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!confirmRestoreBackup) return;
    setError('');
    setRestoringId(confirmRestoreBackup.id);
    try {
      const res = await api.restoreVMBackup(
        confirmRestoreBackup.vm_id,
        confirmRestoreBackup.id,
        { start_after: startAfterRestore }
      );
      if (showToast) {
        showToast(
          res.message ||
            `VM '${confirmRestoreBackup.vm_name}' dipulihkan dari '${confirmRestoreBackup.snapshot_name}'`
        );
      }
      setConfirmRestoreBackup(null);
      await loadAllBackups();
      if (onRefresh) await onRefresh();
    } catch (err) {
      setError(err.message || 'Gagal melakukan restore VM');
      if (showToast) showToast(err.message || 'Gagal melakukan restore', 'error');
    } finally {
      setRestoringId(null);
    }
  };

  const handleDeleteBackup = async (backup) => {
    if (!window.confirm(`Hapus arsip backup '${backup.snapshot_name}' milik VM '${backup.vm_name}'?`)) {
      return;
    }
    setDeletingId(backup.id);
    setError('');
    try {
      await api.deleteVMBackup(backup.vm_id, backup.id);
      if (showToast) {
        showToast(`Arsip '${backup.snapshot_name}' dihapus`);
      }
      await loadAllBackups();
      if (onRefresh) await onRefresh();
    } catch (err) {
      setError(err.message || 'Gagal menghapus arsip backup');
    } finally {
      setDeletingId(null);
    }
  };

  const filteredBackups = useMemo(() => {
    return backups.filter((b) => {
      const matchSearch =
        !searchTerm ||
        (b.snapshot_name || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
        (b.vm_name || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
        (b.notes || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
        (b.storage_repo || '').toLowerCase().includes(searchTerm.toLowerCase());
      const matchMode = filterMode === 'ALL' || b.backup_mode === filterMode;
      const matchProvider = filterProvider === 'ALL' || b.backup_provider === filterProvider;
      const matchVM = filterVMId === 'ALL' || b.vm_id === filterVMId;
      return matchSearch && matchMode && matchProvider && matchVM;
    });
  }, [backups, searchTerm, filterMode, filterProvider, filterVMId]);

  const stats = useMemo(() => {
    const warmCount = backups.filter((b) => b.backup_mode === 'WARM').length;
    const coldCount = backups.filter((b) => b.backup_mode === 'COLD').length;
    const totalSizeGB = backups.reduce((acc, b) => acc + Number(b.size_gb || 0), 0);
    const protectedVMs = vms.filter(
      (v) => v.backup_mode === 'WARM' || v.backup_mode === 'COLD' || (v.backup_count || 0) > 0
    ).length;
    return { warmCount, coldCount, totalSizeGB, protectedVMs };
  }, [backups, vms]);

  return (
    <div>
      {/* Clean Page Header */}
      <div className="page-header">
        <div>
          <h1 className="page-title">Backup &amp; Pemulihan</h1>
          <p className="page-subtitle">
            {isAdmin
              ? 'Katalog arsip Proxmox PBS, NetApp ONTAP, dan Veeam B&R pada seluruh cluster.'
              : 'Daftar restore point Warm dan Cold untuk virtual machine yang ditugaskan.'}
          </p>
        </div>

        <div style={{ display: 'flex', gap: '8px' }}>
          {isAdmin && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleSyncEnvironment}
              disabled={syncingEnv}
            >
              <RefreshCw size={12} className={syncingEnv ? 'spin' : ''} />
              <span>{syncingEnv ? 'Menyinkronkan...' : 'Sinkronkan Storage'}</span>
            </button>
          )}
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={loadAllBackups}
            disabled={loading}
          >
            <RefreshCw size={12} className={loading ? 'spin' : ''} />
            <span>Muat Ulang</span>
          </button>
        </div>
      </div>

      {/* Utilitarian KPI Strip */}
      <div className="stat-grid">
        <div className="stat-card">
          <div className="stat-lbl">Total Restore Point</div>
          <div className="stat-val">{backups.length}</div>
          <div style={{ fontSize: '0.74rem', color: 'var(--text-dim)' }}>
            Arsip terindeks
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-lbl">Warm Backup (Live)</div>
          <div className="stat-val">{stats.warmCount}</div>
          <div style={{ fontSize: '0.74rem', color: 'var(--text-dim)' }}>
            Snapshot tanpa downtime
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-lbl">Cold Backup (Archive)</div>
          <div className="stat-val">{stats.coldCount}</div>
          <div style={{ fontSize: '0.74rem', color: 'var(--text-dim)' }}>
            Arsip konsisten penuh
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-lbl">Konsumsi Repository</div>
          <div className="stat-val">
            {stats.totalSizeGB.toFixed(1)} <span style={{ fontSize: '0.8rem', fontWeight: 400, color: 'var(--text-dim)' }}>GB</span>
          </div>
          <div style={{ fontSize: '0.74rem', color: 'var(--text-dim)' }}>
            {stats.protectedVMs} dari {vms.length} VM terlindungi
          </div>
        </div>
      </div>

      {error && (
        <div className="error-banner" style={{ marginBottom: '14px' }}>
          <AlertCircle size={15} />
          <span>{error}</span>
        </div>
      )}

      {/* Restore Confirmation Box */}
      {confirmRestoreBackup && (
        <div style={{
          background: '#fffbeb',
          border: '1px solid #f59e0b',
          borderRadius: '4px',
          padding: '14px 16px',
          marginBottom: '14px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '16px',
          flexWrap: 'wrap'
        }}>
          <div>
            <div style={{ fontWeight: 600, color: '#92400e', fontSize: '0.88rem' }}>
              Konfirmasi Pemulihan VM: {confirmRestoreBackup.vm_name}
            </div>
            <div style={{ fontSize: '0.8rem', color: '#78350f', marginTop: '3px' }}>
              Target arsip: <code style={{ background: '#fef3c7', padding: '1px 5px', borderRadius: '3px' }}>{confirmRestoreBackup.snapshot_name}</code> ({confirmRestoreBackup.backup_provider} / {confirmRestoreBackup.backup_mode})
            </div>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '7px', cursor: 'pointer', fontSize: '0.79rem', fontWeight: 500, color: '#78350f', marginTop: '8px' }}>
              <input
                type="checkbox"
                checked={startAfterRestore}
                onChange={(e) => setStartAfterRestore(e.target.checked)}
              />
              <span>Nyalakan ulang VM secara otomatis setelah pemulihan selesai</span>
            </label>
          </div>

          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setConfirmRestoreBackup(null)}
              disabled={restoringId !== null}
            >
              Batal
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={handleConfirmRestore}
              disabled={restoringId !== null}
            >
              <RotateCcw size={12} className={restoringId === confirmRestoreBackup.id ? 'spin' : ''} aria-hidden="true" />
              <span>{restoringId === confirmRestoreBackup.id ? 'Memulihkan...' : 'Jalankan Restore'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Filter Bar */}
      <div className="glass-panel" style={{ padding: '10px 14px', marginBottom: '14px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' }}>
        <div style={{ position: 'relative', flex: 1, minWidth: '240px', maxWidth: '360px' }}>
          <label htmlFor="backup-search-input" className="sr-only">Cari arsip backup</label>
          <Search size={14} color="#4b5563" aria-hidden="true" style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
          <input
            id="backup-search-input"
            type="text"
            className="form-input"
            placeholder="Cari arsip snapshot, VM, atau repository..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            style={{ paddingLeft: '30px', height: '32px', fontSize: '0.82rem' }}
          />
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <select
            aria-label="Filter virtual machine"
            className="form-select"
            style={{ width: 'auto', height: '32px', padding: '0 10px', fontSize: '0.8rem' }}
            value={filterVMId}
            onChange={(e) => setFilterVMId(e.target.value)}
          >
            <option value="ALL">Semua VM ({vms.length})</option>
            {vms.map((v) => (
              <option key={v.id} value={v.id}>{v.name}</option>
            ))}
          </select>

          <select
            aria-label="Filter mode backup"
            className="form-select"
            style={{ width: 'auto', height: '32px', padding: '0 10px', fontSize: '0.8rem' }}
            value={filterMode}
            onChange={(e) => setFilterMode(e.target.value)}
          >
            <option value="ALL">Semua Mode</option>
            <option value="WARM">WARM (Live)</option>
            <option value="COLD">COLD (Archive)</option>
          </select>

          <select
            aria-label="Filter engine backup"
            className="form-select"
            style={{ width: 'auto', height: '32px', padding: '0 10px', fontSize: '0.8rem' }}
            value={filterProvider}
            onChange={(e) => setFilterProvider(e.target.value)}
          >
            <option value="ALL">Semua Engine</option>
            <option value="PBS">Proxmox PBS</option>
            <option value="NETAPP">NetApp ONTAP</option>
            <option value="VEEAM">Veeam B&amp;R</option>
          </select>
        </div>
      </div>

      {/* Backups Table */}
      <div className="table-container">
        <table>
          <thead>
            <tr>
              <th>Instance VM</th>
              <th>ID Arsip / Snapshot</th>
              <th>Tipe &amp; Engine</th>
              <th>Repository &amp; Ukuran</th>
              <th>Waktu Dibuat</th>
              <th style={{ textAlign: 'right' }}>Tindakan</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan="6" style={{ textAlign: 'center', padding: '32px', color: 'var(--text-muted)' }}>
                  Memuat katalog arsip backup...
                </td>
              </tr>
            ) : filteredBackups.length === 0 ? (
              <tr>
                <td colSpan="6" style={{ textAlign: 'center', padding: '36px 20px', color: 'var(--text-dim)' }}>
                  Tidak ada arsip backup yang ditemukan pada filter saat ini.
                </td>
              </tr>
            ) : (
              filteredBackups.map((b) => {
                const isWarm = b.backup_mode === 'WARM';
                const isVMware = b.hypervisor_type === 'VMWARE';
                return (
                  <tr key={b.id}>
                    <td>
                      <button
                        type="button"
                        className="vm-link-title"
                        onClick={() => onNavigateVM && onNavigateVM(b.vm_id)}
                      >
                        {b.vm_name || 'Instance'}
                      </button>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '5px', marginTop: '2px' }}>
                        <span className={isVMware ? 'badge-vmware' : 'badge-proxmox'}>
                          {b.hypervisor_type}
                        </span>
                        {b.vmid > 0 && (
                          <span style={{ fontSize: '0.72rem', color: 'var(--text-dim)', fontFamily: 'var(--font-mono)' }}>
                            #{b.vmid}
                          </span>
                        )}
                      </div>
                    </td>

                    <td>
                      <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.78rem', fontWeight: 500 }}>
                        {b.snapshot_name}
                      </div>
                      <div style={{ fontSize: '0.73rem', color: 'var(--text-dim)', marginTop: '2px' }}>
                        {b.notes || '-'}
                      </div>
                      {b.restore_count > 0 && (
                        <div style={{ fontSize: '0.7rem', color: '#15803d', fontFamily: 'var(--font-mono)', marginTop: '2px' }}>
                          Dipulihkan {b.restore_count}x
                        </div>
                      )}
                    </td>

                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }}>
                        <span className={isWarm ? 'tag-warm' : 'tag-cold'}>
                          {isWarm ? 'WARM' : 'COLD'}
                        </span>
                        <span className="tag-neutral">
                          {b.backup_provider}
                        </span>
                      </div>
                    </td>

                    <td>
                      <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.78rem' }}>
                        <strong>{Number(b.size_gb || 0).toFixed(2)} GB</strong> • {b.storage_repo}
                      </div>
                      <div style={{ fontSize: '0.71rem', color: 'var(--text-dim)', marginTop: '2px' }}>
                        {b.compression}
                      </div>
                    </td>

                    <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.76rem' }}>
                      <div>
                        {new Date(b.created_at).toLocaleString('id-ID', {
                          dateStyle: 'short',
                          timeStyle: 'short'
                        })}
                      </div>
                      <div style={{ fontSize: '0.7rem', color: 'var(--text-dim)', fontFamily: 'var(--font-sans)' }}>
                        {b.created_by_name || 'Scheduler'}
                      </div>
                    </td>

                    <td style={{ textAlign: 'right' }}>
                      <div className="action-btn-group">
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => setConfirmRestoreBackup(b)}
                          disabled={restoringId !== null}
                        >
                          <RotateCcw size={12} color="#15803d" />
                          <span>Restore {isWarm ? 'Warm' : 'Cold'}</span>
                        </button>

                        {isAdmin && (
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={() => handleDeleteBackup(b)}
                            disabled={deletingId === b.id}
                            title="Hapus Arsip"
                            aria-label={`Hapus arsip ${b.snapshot_name}`}
                          >
                            <Trash2 size={12} aria-hidden="true" />
                          </button>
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
