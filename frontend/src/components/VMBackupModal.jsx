import React, { useState, useEffect, useCallback } from 'react';
import { X, RefreshCw, Trash2 } from 'lucide-react';
import { api } from '../api/client';

export default function VMBackupModal({ vm, user, onClose, onBackupSuccess, showToast }) {
  const isAdmin = user?.role ? user.role.toUpperCase() === 'ADMIN' : api.isAdmin();
  const isVMware = vm?.hypervisor_type === 'VMWARE';
  const defaultProvider = vm?.backup_provider && vm.backup_provider !== 'NONE'
    ? vm.backup_provider
    : (isVMware ? 'NETAPP' : 'PBS');
  const defaultMode = vm?.backup_mode && vm.backup_mode !== 'NONE'
    ? vm.backup_mode
    : 'WARM';
  const defaultSchedule = vm?.backup_schedule && !['NONE', 'MANUAL'].includes(vm.backup_schedule)
    ? vm.backup_schedule
    : (defaultMode === 'COLD' ? 'WEEKLY' : 'DAILY');

  const [backups, setBackups] = useState([]);
  const [storages, setStorages] = useState([]);
  const [selectedStorageRepo, setSelectedStorageRepo] = useState('');
  const [filterModeTab, setFilterModeTab] = useState('ALL'); // 'ALL' | 'WARM' | 'COLD'
  const [loading, setLoading] = useState(true);
  const [restoringId, setRestoringId] = useState(null);
  const [confirmRestoreBackup, setConfirmRestoreBackup] = useState(null);
  const [startAfterRestore, setStartAfterRestore] = useState(true);
  const [deletingId, setDeletingId] = useState(null);

  const [selectedMode] = useState(defaultMode);
  const [selectedProvider] = useState(defaultProvider);
  const [selectedSchedule] = useState(defaultSchedule);
  const [error, setError] = useState('');

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && restoringId === null) {
        if (confirmRestoreBackup) {
          setConfirmRestoreBackup(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, confirmRestoreBackup, restoringId]);

  const loadBackups = useCallback(async () => {
    if (!vm?.id) return;
    setLoading(true);
    setError('');
    try {
      const [list, stList] = await Promise.all([
        api.getVMBackups(vm.id),
        api.getBackupStorages(vm.cluster_id).catch(() => [])
      ]);
      const backupArr = Array.isArray(list) ? list : [];
      setBackups(backupArr);
      const stArr = Array.isArray(stList) ? stList : [];
      setStorages(stArr);
      if (!selectedStorageRepo) {
        if (backupArr[0]?.storage_repo) {
          setSelectedStorageRepo(backupArr[0].storage_repo);
        } else if (stArr[0]?.id) {
          setSelectedStorageRepo(stArr[0].id);
        }
      }
    } catch (err) {
      setError(err.message || 'Gagal memuat daftar snapshot backup');
    } finally {
      setLoading(false);
    }
  }, [vm?.id, vm?.cluster_id, selectedStorageRepo]);

  useEffect(() => {
    loadBackups();
  }, [loadBackups]);

  const handleConfirmRestore = async () => {
    if (!confirmRestoreBackup) return;
    setError('');
    setRestoringId(confirmRestoreBackup.id);
    try {
      const res = await api.restoreVMBackup(vm.id, confirmRestoreBackup.id, {
        start_after: startAfterRestore,
      });
      if (showToast) {
        showToast(res.message || `VM '${vm.name}' berhasil dipulihkan dari snapshot '${confirmRestoreBackup.snapshot_name}'`);
      }
      setConfirmRestoreBackup(null);
      await loadBackups();
      if (onBackupSuccess) onBackupSuccess(res);
    } catch (err) {
      setError(err.message || 'Gagal melakukan restore VM dari backup');
    } finally {
      setRestoringId(null);
    }
  };

  const handleDeleteBackup = async (backup) => {
    if (!window.confirm(`Hapus snapshot backup '${backup.snapshot_name}'?`)) return;
    setDeletingId(backup.id);
    setError('');
    try {
      await api.deleteVMBackup(vm.id, backup.id);
      if (showToast) {
        showToast(`Snapshot backup '${backup.snapshot_name}' berhasil dihapus`);
      }
      await loadBackups();
      if (onBackupSuccess) onBackupSuccess();
    } catch (err) {
      setError(err.message || 'Gagal menghapus snapshot backup');
    } finally {
      setDeletingId(null);
    }
  };

  const warmCount = backups.filter((b) => b.backup_mode === 'WARM').length;
  const coldCount = backups.filter((b) => b.backup_mode === 'COLD').length;
  const filteredBackups = backups.filter((b) => filterModeTab === 'ALL' || b.backup_mode === filterModeTab);
  const isBackupActive = selectedMode !== 'NONE' || backups.length > 0;
  const repoLabel = backups[0]?.storage_repo || selectedStorageRepo || storages[0]?.id || (!isVMware ? 'pbs-datastore-01' : 'Enterprise Backup Repo');
  const lastBackupText = backups[0]?.created_at
    ? new Date(backups[0].created_at).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })
    : (vm.last_backup_at
        ? new Date(vm.last_backup_at).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })
        : 'Belum ada');

  return (
    <div className="modal-overlay">
      <div
        className="modal-content"
        role="dialog"
        aria-modal="true"
        aria-labelledby="backup-modal-title"
        style={{ maxWidth: '880px', maxHeight: '92vh' }}
      >
        {/* Header */}
        <div className="modal-header">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <h2 id="backup-modal-title" style={{ fontSize: '1.08rem', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
                {isAdmin ? `Backup & Restore: ${vm.name}` : `Restore Backup: ${vm.name}`}
              </h2>
              <span className={isVMware ? 'badge-vmware' : 'badge-proxmox'}>
                {vm.hypervisor_type}
              </span>
            </div>
            <p style={{ fontSize: '0.8rem', color: 'var(--text-dim)', marginTop: '2px' }}>
              {isAdmin
                ? 'Kelola daftar restore point Warm dan Cold serta penghapusan arsip backup VM.'
                : 'Pulihkan VM secara mandiri dari restore point Warm maupun Cold yang tersedia.'}
            </p>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onClose}
            disabled={restoringId !== null}
            style={{ padding: '6px', minWidth: '34px', minHeight: '34px' }}
            title="Tutup"
            aria-label="Tutup jendela backup"
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="modal-body">
          {error && (
            <div className="error-banner" role="alert" style={{ marginBottom: '16px' }}>
              <span>{error}</span>
            </div>
          )}

          {/* Unified Summary Strip (.stat-grid, zero nested boxes) */}
          <div className="stat-grid" style={{ marginBottom: '18px' }}>
            <div className="stat-card">
              <div className="stat-lbl">Status Backup</div>
              <div style={{ fontSize: '0.94rem', fontWeight: 700, color: isBackupActive ? 'var(--accent-emerald)' : 'var(--text-dim)' }}>
                {isBackupActive ? 'Aktif (Warm & Cold)' : 'Nonaktif'}
              </div>
              <div style={{ fontSize: '0.73rem', color: 'var(--text-dim)' }}>
                Jadwal: {selectedMode !== 'NONE' ? `${selectedSchedule} (Otomatis)` : 'Terjadwal'}
              </div>
            </div>

            <div className="stat-card">
              <div className="stat-lbl">Storage &amp; Engine</div>
              <div style={{ fontSize: '0.94rem', fontWeight: 700, color: 'var(--navy-primary)' }}>
                {!isVMware
                  ? 'Proxmox PBS'
                  : (selectedProvider === 'VEEAM' ? 'Veeam B&R (VUL)' : 'NetApp ONTAP')}
              </div>
              <div style={{ fontSize: '0.73rem', color: 'var(--text-dim)' }}>
                {repoLabel}
              </div>
            </div>

            <div className="stat-card">
              <div className="stat-lbl">Restore Point</div>
              <div style={{ fontSize: '0.94rem', fontWeight: 700, color: 'var(--text-main)' }}>
                {backups.length} titik ({warmCount} Warm, {coldCount} Cold)
              </div>
              <div style={{ fontSize: '0.73rem', color: 'var(--text-dim)' }}>
                Kuota {vm.backup_quota_gb || vm.disk_gb} GB (Disk {vm.disk_gb} GB)
              </div>
            </div>

            <div className="stat-card">
              <div className="stat-lbl">Backup Terakhir</div>
              <div style={{ fontSize: '0.9rem', fontWeight: 700, color: 'var(--text-main)' }}>
                {lastBackupText}
              </div>
              <div style={{ fontSize: '0.73rem', color: 'var(--text-dim)' }}>
                Sumber: {backups[0]?.created_by_name || 'Auto-Backup Scheduler'}
              </div>
            </div>
          </div>

          {/* Concise Restore Confirmation Strip */}
          {confirmRestoreBackup && (
            <div
              role="region"
              aria-label="Konfirmasi restore virtual machine"
              style={{
                background: '#fffbeb',
                border: '1px solid #fde68a',
                borderTop: '2px solid #b45309',
                borderRadius: '4px',
                padding: '12px 14px',
                marginBottom: '18px'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', flexWrap: 'wrap' }}>
                <div style={{ flex: 1, minWidth: '240px' }}>
                  <div style={{ color: '#92400e', fontWeight: 700, fontSize: '0.88rem' }}>
                    Konfirmasi Restore: {vm.name}
                  </div>
                  <p style={{ fontSize: '0.81rem', color: '#78350f', margin: '4px 0 8px 0', lineHeight: 1.45 }}>
                    Pulihkan disk dan konfigurasi VM ke snapshot{' '}
                    <strong style={{ fontFamily: 'var(--font-mono)' }}>{confirmRestoreBackup.snapshot_name}</strong>{' '}
                    ({confirmRestoreBackup.backup_provider}, {confirmRestoreBackup.backup_mode},{' '}
                    {new Date(confirmRestoreBackup.created_at).toLocaleString('id-ID')}).
                  </p>
                  <label
                    htmlFor="backup-start-after-restore"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '7px', fontSize: '0.8rem', fontWeight: 600, color: '#92400e' }}
                  >
                    <input
                      id="backup-start-after-restore"
                      type="checkbox"
                      checked={startAfterRestore}
                      onChange={(e) => setStartAfterRestore(e.target.checked)}
                      style={{ width: '15px', height: '15px' }}
                    />
                    <span>Nyalakan VM otomatis setelah restore selesai</span>
                  </label>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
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
                    {restoringId === confirmRestoreBackup.id ? 'Memulihkan...' : 'Pulihkan Sekarang'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Backups Table Section */}
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap', gap: '8px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <h3 style={{ fontSize: '0.94rem', fontWeight: 600, color: 'var(--text-main)', margin: 0 }}>
                  Daftar Restore Point ({filteredBackups.length})
                </h3>
                <div className="filter-chip-group" role="tablist" aria-label="Filter jenis backup">
                  {[
                    { id: 'ALL', label: `Semua (${backups.length})` },
                    { id: 'WARM', label: `Warm (${warmCount})` },
                    { id: 'COLD', label: `Cold (${coldCount})` }
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={filterModeTab === tab.id}
                      className={`filter-chip ${filterModeTab === tab.id ? 'active' : ''}`}
                      onClick={() => setFilterModeTab(tab.id)}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={loadBackups}
                disabled={loading}
                style={{ padding: '6px', minWidth: '34px', minHeight: '34px' }}
                title="Segarkan daftar backup"
                aria-label="Segarkan daftar backup"
              >
                <RefreshCw size={14} className={loading ? 'spin' : ''} aria-hidden="true" />
              </button>
            </div>

            <div className="table-container">
              <table>
                <thead>
                  <tr>
                    <th>Snapshot / Archive ID</th>
                    <th>Mode &amp; Engine</th>
                    <th>Repository &amp; Ukuran</th>
                    <th>Waktu Dibuat</th>
                    <th style={{ textAlign: 'right' }}>Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan="5" style={{ textAlign: 'center', padding: '32px', color: 'var(--text-dim)' }}>
                        Memuat daftar backup dari lingkungan...
                      </td>
                    </tr>
                  ) : filteredBackups.length === 0 ? (
                    <tr>
                      <td colSpan="5" style={{ padding: 0 }}>
                        <div className="empty-state">
                          <div style={{ fontWeight: 600, color: 'var(--text-main)' }}>
                            Belum ada snapshot backup untuk filter ini
                          </div>
                          <div style={{ fontSize: '0.8rem', color: 'var(--text-dim)' }}>
                            {isAdmin
                              ? 'Konfigurasi jadwal backup atau jalankan sinkronisasi dari halaman Backup Center.'
                              : 'Snapshot akan muncul setelah jadwal backup otomatis berjalan.'}
                          </div>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    filteredBackups.map((b) => {
                      const isWarm = b.backup_mode === 'WARM';
                      return (
                        <tr key={b.id}>
                          <td>
                            <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-main)' }}>
                              {b.snapshot_name}
                            </div>
                            <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)', marginTop: '2px' }}>
                              {b.notes || 'Snapshot Backup'}
                            </div>
                            {b.restore_count > 0 && (
                              <div style={{ fontSize: '0.72rem', color: 'var(--accent-emerald)', fontWeight: 600, marginTop: '2px' }}>
                                Dipulihkan {b.restore_count}x (terakhir: {b.restored_at ? new Date(b.restored_at).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' }) : '-'})
                              </div>
                            )}
                          </td>

                          <td>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', alignItems: 'flex-start' }}>
                              <span className={isWarm ? 'tag-warm' : 'tag-cold'}>
                                {isWarm ? 'Warm Snapshot' : 'Cold Archive'}
                              </span>
                              <span style={{ fontSize: '0.73rem', fontWeight: 500, color: 'var(--text-muted)' }}>
                                {b.backup_provider}
                              </span>
                            </div>
                          </td>

                          <td>
                            <div style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-main)' }}>
                              {b.size_gb} GB
                              <span style={{ fontWeight: 400, color: 'var(--text-dim)' }}> ({b.storage_repo})</span>
                            </div>
                            <div style={{ fontSize: '0.72rem', color: 'var(--text-dim)', marginTop: '2px' }}>
                              {b.compression}
                            </div>
                          </td>

                          <td>
                            <div style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-main)' }}>
                              {new Date(b.created_at).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}
                            </div>
                            <div style={{ fontSize: '0.72rem', color: 'var(--text-dim)' }}>
                              {b.created_by_name || 'Auto-Backup Scheduler'}
                            </div>
                          </td>

                          <td style={{ textAlign: 'right' }}>
                            <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', gap: '6px' }}>
                              <button
                                type="button"
                                className="btn btn-success btn-sm"
                                onClick={() => setConfirmRestoreBackup(b)}
                                disabled={restoringId !== null}
                                title={`Pulihkan VM menggunakan ${b.backup_mode} backup ini`}
                              >
                                Restore {isWarm ? 'Warm' : 'Cold'}
                              </button>

                              {isAdmin && (
                                <button
                                  type="button"
                                  className="btn btn-danger btn-sm"
                                  onClick={() => handleDeleteBackup(b)}
                                  disabled={deletingId === b.id}
                                  style={{ padding: '5px', minWidth: '30px', minHeight: '30px' }}
                                  title="Hapus snapshot backup"
                                  aria-label={`Hapus snapshot ${b.snapshot_name}`}
                                >
                                  <Trash2 size={13} aria-hidden="true" />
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
        </div>

        {/* Footer */}
        <div className="modal-footer" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <div style={{ fontSize: '0.77rem', color: 'var(--text-dim)' }}>
            {isAdmin
              ? 'Hak akses Administrator: pemulihan dan penghapusan arsip backup.'
              : 'Hak akses Operator: pemulihan mandiri dari restore point Warm dan Cold.'}
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose} disabled={restoringId !== null}>
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
}
