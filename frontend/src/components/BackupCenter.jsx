import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Trash2 } from 'lucide-react';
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
      setError(err.message || 'Gagal memuat katalog backup.');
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
        showToast(res.message || 'Sinkronisasi arsip storage selesai.');
      }
      await loadAllBackups();
      if (onRefresh) await onRefresh();
    } catch (err) {
      setError(err.message || 'Gagal menyinkronkan arsip backup.');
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
            `VM '${confirmRestoreBackup.vm_name}' dipulihkan dari '${confirmRestoreBackup.snapshot_name}'.`
        );
      }
      setConfirmRestoreBackup(null);
      await loadAllBackups();
      if (onRefresh) await onRefresh();
    } catch (err) {
      const msg = err.message || 'Gagal melakukan pemulihan VM.';
      setError(msg);
      if (showToast) showToast(msg, 'error');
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
        showToast(`Arsip '${backup.snapshot_name}' dihapus.`);
      }
      await loadAllBackups();
      if (onRefresh) await onRefresh();
    } catch (err) {
      setError(err.message || 'Gagal menghapus arsip backup.');
    } finally {
      setDeletingId(null);
    }
  };

  const filteredBackups = useMemo(() => {
    return backups.filter((b) => {
      const q = searchTerm.trim().toLowerCase();
      const matchSearch =
        !q ||
        (b.snapshot_name || '').toLowerCase().includes(q) ||
        (b.vm_name || '').toLowerCase().includes(q) ||
        (b.notes || '').toLowerCase().includes(q) ||
        (b.storage_repo || '').toLowerCase().includes(q);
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

  const hasActiveFilters =
    searchTerm.trim() !== '' ||
    filterMode !== 'ALL' ||
    filterProvider !== 'ALL' ||
    filterVMId !== 'ALL';

  const providerLabel = (provider) => {
    if (provider === 'PBS') return 'Proxmox PBS';
    if (provider === 'NETAPP') return 'NetApp ONTAP';
    if (provider === 'VEEAM') return 'Veeam B&R';
    return provider || '-';
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Backup &amp; Pemulihan</h1>
          <p className="page-subtitle">
            {isAdmin
              ? 'Katalog arsip Proxmox PBS, NetApp ONTAP, dan Veeam B&R pada seluruh cluster.'
              : 'Daftar titik pemulihan Warm dan Cold untuk virtual machine yang ditugaskan.'}
          </p>
        </div>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {isAdmin && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleSyncEnvironment}
              disabled={syncingEnv}
            >
              {syncingEnv ? 'Menyinkronkan...' : 'Sinkronkan Storage'}
            </button>
          )}
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={loadAllBackups}
            disabled={loading}
          >
            {loading ? 'Memuat...' : 'Muat Ulang'}
          </button>
        </div>
      </div>

      {/* Unified KPI Strip */}
      <div className="stat-grid">
        <div className="stat-card">
          <div className="stat-lbl">Total Titik Pemulihan</div>
          <div className="stat-val">{backups.length}</div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
            Arsip terindeks
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-lbl">Backup Warm (Aktif)</div>
          <div className="stat-val">{stats.warmCount}</div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
            Snapshot tanpa henti layanan
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-lbl">Backup Cold (Arsip)</div>
          <div className="stat-val">{stats.coldCount}</div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
            Arsip penuh terkompresi
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-lbl">Total Ukuran Arsip</div>
          <div className="stat-val">
            {stats.totalSizeGB.toFixed(1)}{' '}
            <span style={{ fontSize: '0.82rem', fontWeight: 500, color: 'var(--text-dim)' }}>GB</span>
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
            {stats.protectedVMs} dari {vms.length} VM terlindungi
          </div>
        </div>
      </div>

      {error && (
        <div
          className="error-banner"
          role="alert"
          style={{ marginBottom: '14px', justifyContent: 'space-between', flexWrap: 'wrap' }}
        >
          <span>{error}</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={loadAllBackups}>
            Coba Muat Ulang
          </button>
        </div>
      )}

      {/* Flat Restore Confirmation Strip */}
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
            gap: '16px',
            flexWrap: 'wrap'
          }}
        >
          <div>
            <div style={{ fontWeight: 600, color: 'var(--text-main)', fontSize: '0.9rem' }}>
              Konfirmasi Pemulihan VM: {confirmRestoreBackup.vm_name}
            </div>
            <div style={{ fontSize: '0.81rem', color: 'var(--text-muted)', marginTop: '3px' }}>
              Target arsip: <strong>{confirmRestoreBackup.snapshot_name}</strong> ({providerLabel(confirmRestoreBackup.backup_provider)}, {confirmRestoreBackup.backup_mode})
            </div>
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '7px',
                fontSize: '0.8rem',
                fontWeight: 500,
                color: 'var(--text-main)',
                marginTop: '8px'
              }}
            >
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
              {restoringId === confirmRestoreBackup.id ? 'Memulihkan...' : 'Pulihkan VM'}
            </button>
          </div>
        </div>
      )}

      {/* Flat Filter Toolbar */}
      <div
        style={{
          marginBottom: '12px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '10px'
        }}
      >
        <div style={{ flex: 1, minWidth: '220px', maxWidth: '360px' }}>
          <label htmlFor="backup-search-input" className="sr-only">Cari arsip backup</label>
          <input
            id="backup-search-input"
            type="search"
            className="form-input"
            placeholder="Cari snapshot, VM, atau repository..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            style={{ height: '34px', fontSize: '0.82rem' }}
          />
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <select
            aria-label="Filter virtual machine"
            className="form-select"
            style={{ width: 'auto', height: '34px', padding: '0 10px', fontSize: '0.8rem' }}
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
            style={{ width: 'auto', height: '34px', padding: '0 10px', fontSize: '0.8rem' }}
            value={filterMode}
            onChange={(e) => setFilterMode(e.target.value)}
          >
            <option value="ALL">Semua Mode</option>
            <option value="WARM">Warm (Aktif)</option>
            <option value="COLD">Cold (Arsip)</option>
          </select>

          <select
            aria-label="Filter penyedia backup"
            className="form-select"
            style={{ width: 'auto', height: '34px', padding: '0 10px', fontSize: '0.8rem' }}
            value={filterProvider}
            onChange={(e) => setFilterProvider(e.target.value)}
          >
            <option value="ALL">Semua Penyedia</option>
            <option value="PBS">Proxmox PBS</option>
            <option value="NETAPP">NetApp ONTAP</option>
            <option value="VEEAM">Veeam B&amp;R</option>
          </select>

          {hasActiveFilters && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setSearchTerm('');
                setFilterMode('ALL');
                setFilterProvider('ALL');
                setFilterVMId('ALL');
              }}
            >
              Reset Filter
            </button>
          )}
        </div>
      </div>

      {/* Backups Table */}
      <div className="table-container">
        <table>
          <thead>
            <tr>
              <th>Instance VM</th>
              <th>ID Arsip / Snapshot</th>
              <th>Mode &amp; Penyedia</th>
              <th>Ukuran &amp; Repository</th>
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
                <td colSpan="6" style={{ padding: 0 }}>
                  <div className="empty-state">
                    <div style={{ fontWeight: 600, color: 'var(--text-main)', fontSize: '0.92rem' }}>
                      {backups.length === 0
                        ? 'Belum ada arsip backup tersimpan'
                        : 'Tidak ada arsip yang cocok dengan filter'}
                    </div>
                    <div style={{ color: 'var(--text-dim)', fontSize: '0.82rem', maxWidth: '380px' }}>
                      {backups.length === 0
                        ? 'Buat backup dari halaman Virtual Machine atau jalankan sinkronisasi storage.'
                        : 'Ubah kata kunci pencarian atau reset filter untuk melihat seluruh arsip.'}
                    </div>
                    {hasActiveFilters && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        style={{ marginTop: '6px' }}
                        onClick={() => {
                          setSearchTerm('');
                          setFilterMode('ALL');
                          setFilterProvider('ALL');
                          setFilterVMId('ALL');
                        }}
                      >
                        Reset Filter
                      </button>
                    )}
                  </div>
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
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '3px' }}>
                        <span className={isVMware ? 'badge-vmware' : 'badge-proxmox'}>
                          {b.hypervisor_type}
                        </span>
                        {b.vmid > 0 && (
                          <span style={{ fontSize: '0.73rem', color: 'var(--text-dim)' }}>
                            #{b.vmid}
                          </span>
                        )}
                      </div>
                    </td>

                    <td>
                      <div style={{ fontSize: '0.81rem', fontWeight: 600, color: 'var(--text-main)' }}>
                        {b.snapshot_name}
                      </div>
                      <div style={{ fontSize: '0.74rem', color: 'var(--text-dim)', marginTop: '2px' }}>
                        {b.notes || '-'}
                      </div>
                      {b.restore_count > 0 && (
                        <div style={{ fontSize: '0.73rem', color: 'var(--accent-emerald)', fontWeight: 500, marginTop: '2px' }}>
                          Dipulihkan {b.restore_count} kali
                        </div>
                      )}
                    </td>

                    <td>
                      <div style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-main)' }}>
                        {isWarm ? 'Warm' : 'Cold'}
                      </div>
                      <div style={{ fontSize: '0.74rem', color: 'var(--text-dim)', marginTop: '1px' }}>
                        {providerLabel(b.backup_provider)}
                      </div>
                    </td>

                    <td>
                      <div style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-main)' }}>
                        {Number(b.size_gb || 0).toFixed(2)} GB
                      </div>
                      <div style={{ fontSize: '0.73rem', color: 'var(--text-dim)', marginTop: '1px' }}>
                        {b.storage_repo || '-'}{b.compression ? ` (${b.compression})` : ''}
                      </div>
                    </td>

                    <td style={{ fontSize: '0.79rem' }}>
                      <div>
                        {new Date(b.created_at).toLocaleString('id-ID', {
                          dateStyle: 'short',
                          timeStyle: 'short'
                        })}
                      </div>
                      <div style={{ fontSize: '0.73rem', color: 'var(--text-dim)' }}>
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
                          Pulihkan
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
