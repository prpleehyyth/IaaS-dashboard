import React, { useState, useEffect, useCallback } from 'react';
import {
  X,
  Database,
  Shield,
  RotateCcw,
  Plus,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Clock,
  HardDrive,
  RefreshCw,
  Flame,
  Snowflake,
  Server
} from 'lucide-react';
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
  const [syncingEnv, setSyncingEnv] = useState(false);
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [restoringId, setRestoringId] = useState(null);
  const [confirmRestoreBackup, setConfirmRestoreBackup] = useState(null);
  const [startAfterRestore, setStartAfterRestore] = useState(true);
  const [deletingId, setDeletingId] = useState(null);

  // Auto-Backup Policy State (Admin Only)
  const [selectedMode, setSelectedMode] = useState(defaultMode);
  const [selectedProvider, setSelectedProvider] = useState(defaultProvider);
  const [selectedSchedule, setSelectedSchedule] = useState(defaultSchedule);
  const [error, setError] = useState('');

  const loadBackups = useCallback(async () => {
    if (!vm?.id) return;
    setLoading(true);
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

  const handleSyncEnvironment = async () => {
    setSyncingEnv(true);
    setError('');
    try {
      const res = await api.syncEnvironmentBackups();
      if (showToast) {
        showToast(res.message || 'Berhasil membaca backup yang sedang berjalan di lingkungan');
      }
      await loadBackups();
      if (onBackupSuccess) onBackupSuccess(res);
    } catch (err) {
      setError(err.message || 'Gagal menyinkronkan backup lingkungan');
    } finally {
      setSyncingEnv(false);
    }
  };

  const applyAutoBackupPolicy = async (nextMode, nextProvider = selectedProvider, nextSched = selectedSchedule, nextRepo = selectedStorageRepo) => {
    if (!isAdmin) return;
    setError('');
    setSelectedMode(nextMode);
    setSelectedProvider(nextProvider);
    setSelectedSchedule(nextSched);
    if (nextRepo !== undefined) setSelectedStorageRepo(nextRepo);
    setCreatingBackup(true);
    try {
      const provider = isVMware ? nextProvider : 'PBS';
      const res = await api.triggerVMBackup(vm.id, {
        backup_mode: nextMode,
        backup_provider: provider,
        backup_schedule: nextSched,
        storage_repo: nextRepo || '',
        notes: nextMode === 'NONE'
          ? ''
          : `Auto-Backup Policy Active (${provider} • ${nextMode} • ${nextSched})`,
      });
      if (showToast) {
        if (nextMode === 'NONE') {
          showToast(`Auto-Backup dinonaktifkan untuk '${vm.name}'`);
        } else {
          showToast(res.message || `Auto-Backup ${nextMode} (${provider} • ${nextSched}) otomatis aktif & berjalan untuk '${vm.name}'`);
        }
      }
      await loadBackups();
      if (onBackupSuccess) onBackupSuccess(res);
    } catch (err) {
      setError(err.message || 'Gagal mengaktifkan Auto-Backup');
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleCreateBackup = async (e) => {
    if (e) e.preventDefault();
    if (!isAdmin) return;
    const targetMode = selectedMode === 'NONE' ? 'WARM' : selectedMode;
    await applyAutoBackupPolicy(targetMode, selectedProvider, selectedSchedule, selectedStorageRepo);
  };

  const handleConfirmRestore = async () => {
    if (!confirmRestoreBackup) return;
    setError('');
    setRestoringId(confirmRestoreBackup.id);
    try {
      const res = await api.restoreVMBackup(vm.id, confirmRestoreBackup.id, {
        start_after: startAfterRestore,
      });
      if (showToast) {
        showToast(res.message || `VM '${vm.name}' berhasil di-restore dari snapshot '${confirmRestoreBackup.snapshot_name}'`);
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

  const getProviderBadgeLabel = (prov) => {
    const p = (prov || '').toUpperCase();
    if (p === 'VEEAM') return 'VMware • Veeam Backup & Replication';
    if (p === 'NETAPP') return 'VMware • NetApp ONTAP SnapCenter';
    return 'Proxmox • Proxmox Backup Server (PBS)';
  };

  const hasAddon = vm?.backup_mode === 'WARM' || vm?.backup_mode === 'COLD';
  const warmCount = backups.filter((b) => b.backup_mode === 'WARM').length;
  const coldCount = backups.filter((b) => b.backup_mode === 'COLD').length;
  const filteredBackups = backups.filter((b) => filterModeTab === 'ALL' || b.backup_mode === filterModeTab);
  const providerStorages = storages.filter((s) => !isVMware || s.provider === selectedProvider);

  return (
    <div className="modal-overlay">
      <div className="modal-content" style={{ maxWidth: '880px', maxHeight: '92vh' }}>
        {/* Header */}
        <div className="modal-header" style={{ padding: '16px 24px', background: 'linear-gradient(180deg, #ffffff 0%, #f8fafc 100%)' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <div style={{
                background: isVMware ? 'linear-gradient(135deg, #0284c7 0%, #059669 100%)' : 'linear-gradient(135deg, #c2410c 0%, #ea580c 100%)',
                color: '#ffffff',
                width: '34px',
                height: '34px',
                borderRadius: '9px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxShadow: '0 2px 8px rgba(15, 23, 42, 0.18)'
              }}>
                <Database size={18} />
              </div>
              <h2 style={{ fontSize: '1.22rem', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}>
                {isAdmin ? `Backup & Restore Center — ${vm.name}` : `Self-Service Restore Center (Warm & Cold) — ${vm.name}`}
              </h2>
              <span className={isVMware ? 'badge-vmware' : 'badge-proxmox'}>
                {vm.hypervisor_type}
              </span>
            </div>
            <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginTop: '4px', marginLeft: '44px' }}>
              {isAdmin
                ? 'Administrator: Tentukan lokasi repository penyimpanan backup (PBS / NetApp / Veeam), baca backup lingkungan, dan kelola kebijakan Warm & Cold.'
                : 'Operator: Lokasi penyimpanan & jadwal backup ditentukan oleh Administrator. Anda dapat melihat dan melakukan Restore (Warm maupun Cold) secara mandiri.'}
            </p>
          </div>
          <button className="btn btn-secondary btn-sm" onClick={onClose} style={{ padding: '6px' }}>
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="modal-body" style={{ padding: '20px 24px', overflowY: 'auto' }}>
          {error && (
            <div style={{
              background: '#fef2f2',
              border: '1px solid #fecaca',
              padding: '10px 14px',
              borderRadius: '8px',
              color: '#dc2626',
              fontSize: '0.84rem',
              marginBottom: '16px',
              display: 'flex',
              alignItems: 'center',
              gap: '8px'
            }}>
              <AlertCircle size={16} />
              <span>{error}</span>
            </div>
          )}

          {/* Add-On Status Summary Banner */}
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
            gap: '12px',
            marginBottom: '18px'
          }}>
            <div style={{ background: '#f8fafc', padding: '12px 14px', borderRadius: '10px', border: '1px solid var(--border-subtle)' }}>
              <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: 700, textTransform: 'uppercase' }}>
                Status Backup Lingkungan
              </div>
              <div style={{ fontSize: '0.95rem', fontWeight: 800, color: selectedMode !== 'NONE' || backups.length > 0 ? '#059669' : '#64748b', marginTop: '4px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Shield size={15} />
                <span>{selectedMode !== 'NONE' || backups.length > 0 ? `Aktif (Warm & Cold)` : 'Auto-Backup Nonaktif'}</span>
              </div>
              <div style={{ fontSize: '0.73rem', color: 'var(--text-dim)', marginTop: '2px' }}>
                Jadwal: {selectedMode !== 'NONE' ? `${selectedSchedule} (Otomatis)` : 'Terjadwal di Lingkungan'}
              </div>
            </div>

            <div style={{ background: '#f8fafc', padding: '12px 14px', borderRadius: '10px', border: '1px solid var(--border-subtle)' }}>
              <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: 700, textTransform: 'uppercase' }}>
                Lokasi Storage &amp; Engine
              </div>
              <div style={{ fontSize: '0.95rem', fontWeight: 800, color: '#1e3a8a', marginTop: '4px' }}>
                {!isVMware
                  ? 'Proxmox PBS'
                  : (selectedProvider === 'VEEAM' ? 'Veeam B&R (VUL)' : 'NetApp ONTAP')}
              </div>
              <div style={{ fontSize: '0.73rem', color: 'var(--text-dim)', marginTop: '2px' }}>
                {backups[0]?.storage_repo || selectedStorageRepo || (!isVMware ? 'pbs-datastore-01' : 'Enterprise Backup Repo')}
              </div>
            </div>

            <div style={{ background: '#f8fafc', padding: '12px 14px', borderRadius: '10px', border: '1px solid var(--border-subtle)' }}>
              <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: 700, textTransform: 'uppercase' }}>
                Arsip Warm &amp; Cold Tersedia
              </div>
              <div style={{ fontSize: '0.95rem', fontWeight: 800, color: '#b45309', marginTop: '4px' }}>
                {backups.length} Restore Point ({warmCount} Warm • {coldCount} Cold)
              </div>
              <div style={{ fontSize: '0.73rem', color: 'var(--text-dim)', marginTop: '2px' }}>
                Kuota: {vm.backup_quota_gb || vm.disk_gb} GB (Disk VM: {vm.disk_gb} GB)
              </div>
            </div>

            <div style={{ background: '#f8fafc', padding: '12px 14px', borderRadius: '10px', border: '1px solid var(--border-subtle)' }}>
              <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: 700, textTransform: 'uppercase' }}>
                Backup Terakhir Terbaca
              </div>
              <div style={{ fontSize: '0.88rem', fontWeight: 800, color: 'var(--text-main)', marginTop: '4px' }}>
                {backups[0]?.created_at
                  ? new Date(backups[0].created_at).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })
                  : (vm.last_backup_at ? new Date(vm.last_backup_at).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' }) : 'Belum ada snapshot')}
              </div>
              <div style={{ fontSize: '0.73rem', color: 'var(--text-dim)', marginTop: '2px' }}>
                Sumber: {backups[0]?.created_by_name || 'Auto-Backup Scheduler'}
              </div>
            </div>
          </div>

          {/* Restore Confirmation Banner */}
          {confirmRestoreBackup && (
            <div style={{
              background: '#fffbeb',
              border: '2px solid #f59e0b',
              borderRadius: '12px',
              padding: '16px 18px',
              marginBottom: '18px',
              animation: 'fadeIn 0.2s ease-out'
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', flexWrap: 'wrap' }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#b45309', fontWeight: 800, fontSize: '0.95rem' }}>
                    <RotateCcw size={18} />
                    <span>Konfirmasi Restore Virtual Machine — {vm.name}</span>
                  </div>
                  <p style={{ fontSize: '0.82rem', color: '#78350f', margin: '6px 0 10px 0' }}>
                    Anda akan mengembalikan state disk &amp; konfigurasi VM <strong>{vm.name}</strong> ke titik backup{' '}
                    <code style={{ background: '#fef3c7', padding: '2px 6px', borderRadius: '4px', fontWeight: 700 }}>
                      {confirmRestoreBackup.snapshot_name}
                    </code>{' '}
                    ({confirmRestoreBackup.backup_provider} • {confirmRestoreBackup.backup_mode} Backup dari{' '}
                    {new Date(confirmRestoreBackup.created_at).toLocaleString('id-ID')}).
                  </p>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '0.82rem', fontWeight: 700, color: '#92400e' }}>
                    <input
                      type="checkbox"
                      checked={startAfterRestore}
                      onChange={(e) => setStartAfterRestore(e.target.checked)}
                      style={{ accentColor: '#d97706', width: '15px', height: '15px' }}
                    />
                    <span>Nyalakan VM otomatis setelah proses Restore selesai (Auto-Start VM)</span>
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
                    style={{ background: '#d97706', borderColor: '#b45309' }}
                  >
                    {restoringId === confirmRestoreBackup.id ? (
                      <>
                        <RefreshCw size={13} className="spin" />
                        <span>Restoring VM...</span>
                      </>
                    ) : (
                      <>
                        <RotateCcw size={13} />
                        <span>Ya, Restore Sekarang</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Backups Table */}
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap', gap: '8px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <h3 style={{ fontSize: '0.96rem', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}>
                  Daftar Restore Point Warm &amp; Cold ({filteredBackups.length})
                </h3>
                <div style={{ display: 'inline-flex', background: '#f1f5f9', padding: '3px', borderRadius: '8px', gap: '4px' }}>
                  {[
                    { id: 'ALL', label: `Semua (${backups.length})` },
                    { id: 'WARM', label: `🔥 Warm (${warmCount})` },
                    { id: 'COLD', label: `❄️ Cold (${coldCount})` }
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setFilterModeTab(tab.id)}
                      style={{
                        border: 'none',
                        padding: '4px 10px',
                        borderRadius: '6px',
                        fontSize: '0.75rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                        background: filterModeTab === tab.id ? '#ffffff' : 'transparent',
                        color: filterModeTab === tab.id ? '#1e3a8a' : '#64748b',
                        boxShadow: filterModeTab === tab.id ? '0 1px 3px rgba(15,23,42,0.1)' : 'none'
                      }}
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
                style={{ padding: '5px 10px', fontSize: '0.76rem' }}
              >
                <RefreshCw size={12} className={loading ? 'spin' : ''} />
                <span>Segarkan</span>
              </button>
            </div>

            <div className="table-container">
              <table>
                <thead>
                  <tr>
                    <th>Snapshot / Archive ID</th>
                    <th>Mode &amp; Engine</th>
                    <th>Lokasi Storage Repository &amp; Ukuran</th>
                    <th>Waktu Dibuat</th>
                    <th style={{ textAlign: 'right' }}>Aksi Restore</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan="5" style={{ textAlign: 'center', padding: '32px', color: 'var(--text-muted)' }}>
                        Memuat daftar backup dari lingkungan...
                      </td>
                    </tr>
                  ) : filteredBackups.length === 0 ? (
                    <tr>
                      <td colSpan="5" style={{ textAlign: 'center', padding: '36px 20px', color: 'var(--text-muted)' }}>
                        <Database size={30} color="var(--text-dim)" style={{ margin: '0 auto 8px auto' }} />
                        <div style={{ fontWeight: 700, color: 'var(--text-main)', marginBottom: '4px' }}>
                          Belum Ada Snapshot Backup untuk Filter Ini
                        </div>
                        <div style={{ fontSize: '0.8rem' }}>
                          {isAdmin
                            ? 'Pilih Warm Backup atau Cold Backup di atas atau klik Baca Backup Lingkungan.'
                            : 'Menunggu jadwal Auto-Backup yang dikonfigurasi oleh Administrator.'}
                        </div>
                      </td>
                    </tr>
                  ) : (
                    filteredBackups.map((b) => {
                      const isWarm = b.backup_mode === 'WARM';
                      return (
                        <tr key={b.id}>
                          <td>
                            <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-main)' }}>
                              {b.snapshot_name}
                            </div>
                            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                              {b.notes || 'Snapshot Backup'}
                            </div>
                            {b.restore_count > 0 && (
                              <div style={{ fontSize: '0.7rem', color: '#059669', fontWeight: 700, marginTop: '2px' }}>
                                ✓ Telah di-restore {b.restore_count}x (terakhir: {b.restored_at ? new Date(b.restored_at).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' }) : '-'})
                              </div>
                            )}
                          </td>

                          <td>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'flex-start' }}>
                              <span style={{
                                fontSize: '0.7rem',
                                fontWeight: 800,
                                padding: '2px 8px',
                                borderRadius: '5px',
                                background: isWarm ? '#fffbeb' : '#f0f9ff',
                                color: isWarm ? '#d97706' : '#0284c7',
                                border: `1px solid ${isWarm ? '#fde68a' : '#bae6fd'}`
                              }}>
                                {isWarm ? 'WARM (Live Snapshot)' : 'COLD (Offline Archive)'}
                              </span>
                              <span style={{
                                fontSize: '0.7rem',
                                fontWeight: 700,
                                color: '#1e3a8a',
                                background: '#eff6ff',
                                padding: '1px 7px',
                                borderRadius: '4px'
                              }}>
                                {b.backup_provider}
                              </span>
                            </div>
                          </td>

                          <td>
                            <div style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-main)' }}>
                              {b.size_gb} GB <span style={{ fontWeight: 500, color: 'var(--text-muted)' }}>• {b.storage_repo}</span>
                            </div>
                            <div style={{ fontSize: '0.71rem', color: 'var(--text-dim)', marginTop: '2px' }}>
                              {b.compression}
                            </div>
                          </td>

                          <td>
                            <div style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-main)' }}>
                              {new Date(b.created_at).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}
                            </div>
                            <div style={{ fontSize: '0.72rem', color: 'var(--text-dim)' }}>
                              Sumber: {b.created_by_name || 'Auto-Backup Scheduler'}
                            </div>
                          </td>

                          <td style={{ textAlign: 'right' }}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '6px' }}>
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                onClick={() => setConfirmRestoreBackup(b)}
                                disabled={restoringId !== null}
                                title={`Restore VM menggunakan ${b.backup_mode} Backup ini`}
                                style={{
                                  background: '#ecfdf5',
                                  color: '#059669',
                                  borderColor: '#a7f3d0',
                                  fontWeight: 700
                                }}
                              >
                                <RotateCcw size={13} />
                                <span>Restore {isWarm ? 'Warm' : 'Cold'}</span>
                              </button>

                              {isAdmin && (
                                <button
                                  type="button"
                                  className="btn btn-danger btn-sm"
                                  onClick={() => handleDeleteBackup(b)}
                                  disabled={deletingId === b.id}
                                  title="Hapus Snapshot Backup (Khusus Admin)"
                                >
                                  <Trash2 size={13} />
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
        <div className="modal-footer" style={{ padding: '12px 24px', background: '#f8fafc', borderTop: '1px solid var(--border-subtle)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
            {isAdmin
              ? 'Administrator memiliki hak penuh untuk menentukan lokasi penyimpanan backup (PBS / NetApp / Veeam) serta melakukan Restore.'
              : 'Operator dapat melakukan Restore mandiri (Warm maupun Cold) dari arsip backup yang telah berjalan di lingkungan.'}
          </div>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
}

