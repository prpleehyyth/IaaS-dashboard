import React, { useState, useEffect } from 'react';
import { X } from 'lucide-react';
import { calculateBackupAddonCost, formatCurrencyIDR } from '../constants/pricingCatalog';

export default function EditVMModal({ vm, onClose, onUpdate }) {
  const [name, setName] = useState(vm.name);
  const [cpuCores, setCpuCores] = useState(vm.cpu_cores);
  const [ramGB, setRamGB] = useState(Math.round(vm.ram_mb / 1024));
  const [diskGB, setDiskGB] = useState(vm.disk_gb);
  const [backupMode, setBackupMode] = useState(vm.backup_mode || 'NONE');
  const [backupProvider, setBackupProvider] = useState(
    vm.backup_provider && vm.backup_provider !== 'NONE'
      ? vm.backup_provider
      : (vm.hypervisor_type === 'VMWARE' ? 'NETAPP' : 'PBS')
  );
  const [backupQuotaGB, setBackupQuotaGB] = useState(vm.backup_quota_gb > 0 ? vm.backup_quota_gb : vm.disk_gb);
  const [backupSchedule, setBackupSchedule] = useState(vm.backup_schedule && vm.backup_schedule !== 'NONE' ? vm.backup_schedule : 'DAILY');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && !isSubmitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, isSubmitting]);

  const isVMware = vm.hypervisor_type === 'VMWARE';
  const engineName = !isVMware
    ? 'Proxmox Backup Server (PBS)'
    : (backupProvider === 'VEEAM' ? 'Veeam Backup & Replication (VUL)' : 'NetApp ONTAP / SnapCenter');
  const backupCalc = calculateBackupAddonCost(
    'MASTER_RATE',
    vm.hypervisor_type,
    backupMode,
    parseInt(backupQuotaGB, 10) || diskGB,
    parseInt(diskGB, 10),
    backupProvider
  );

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    setIsSubmitting(true);
    try {
      await onUpdate(vm.id, {
        name: name.trim(),
        cpu_cores: parseInt(cpuCores, 10),
        ram_mb: parseInt(ramGB, 10) * 1024,
        disk_gb: parseInt(diskGB, 10),
        backup_mode: backupMode,
        backup_provider: backupMode === 'NONE' ? 'NONE' : (isVMware ? backupProvider : 'PBS'),
        backup_quota_gb: backupMode === 'NONE' ? 0 : parseInt(backupQuotaGB, 10) || parseInt(diskGB, 10),
        backup_schedule: backupMode === 'NONE' ? 'NONE' : backupSchedule,
      });
      onClose();
    } catch (err) {
      setError(err.message || 'Gagal memperbarui spesifikasi virtual machine');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="modal-overlay">
      <div
        className="modal-content"
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-vm-title"
        style={{ maxWidth: '580px' }}
      >
        <div className="modal-header">
          <div>
            <h2 id="edit-vm-title" style={{ fontSize: '1.08rem', fontWeight: 700, color: 'var(--text-main)' }}>
              Ubah Spesifikasi &amp; Backup VM
            </h2>
            <p style={{ fontSize: '0.8rem', color: 'var(--text-dim)', marginTop: '2px' }}>
              {vm.name} ({engineName})
            </p>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onClose}
            disabled={isSubmitting}
            style={{ padding: '6px', minWidth: '34px', minHeight: '34px' }}
            title="Tutup"
            aria-label="Tutup dialog ubah spesifikasi VM"
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
          <div className="modal-body">
            {error && (
              <div className="error-banner" role="alert" style={{ marginBottom: '16px' }}>
                <span>{error}</span>
              </div>
            )}

            <div className="form-group">
              <label htmlFor="edit-vm-name" className="form-label">Nama Virtual Machine</label>
              <input
                id="edit-vm-name"
                type="text"
                className="form-input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </div>

            {/* Compute & Storage Specs (Hairline-separated, flat) */}
            <div style={{ paddingTop: '14px', borderTop: '1px solid var(--border-subtle)', marginBottom: '16px' }}>
              <div style={{ fontSize: '0.84rem', fontWeight: 600, color: 'var(--text-main)', marginBottom: '12px' }}>
                Alokasi Komputasi &amp; Penyimpanan
              </div>

              <div className="form-group">
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.82rem', marginBottom: '6px' }}>
                  <label htmlFor="edit-vm-cpu" style={{ color: 'var(--text-muted)', fontWeight: 500 }}>vCPU Compute Cores</label>
                  <span style={{ color: 'var(--text-main)', fontWeight: 600 }}>{cpuCores} vCPU</span>
                </div>
                <input
                  id="edit-vm-cpu"
                  type="range"
                  min="1"
                  max="32"
                  value={cpuCores}
                  onChange={(e) => setCpuCores(e.target.value)}
                  style={{ width: '100%' }}
                />
              </div>

              <div className="form-group">
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.82rem', marginBottom: '6px' }}>
                  <label htmlFor="edit-vm-ram" style={{ color: 'var(--text-muted)', fontWeight: 500 }}>Alokasi RAM</label>
                  <span style={{ color: 'var(--text-main)', fontWeight: 600 }}>{ramGB} GB ({ramGB * 1024} MB)</span>
                </div>
                <input
                  id="edit-vm-ram"
                  type="range"
                  min="1"
                  max="64"
                  value={ramGB}
                  onChange={(e) => setRamGB(e.target.value)}
                  style={{ width: '100%' }}
                />
              </div>

              <div className="form-group" style={{ marginBottom: 0 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.82rem', marginBottom: '6px' }}>
                  <label htmlFor="edit-vm-disk" style={{ color: 'var(--text-muted)', fontWeight: 500 }}>Kapasitas Disk</label>
                  <span style={{ color: 'var(--text-main)', fontWeight: 600 }}>{diskGB} GB</span>
                </div>
                <input
                  id="edit-vm-disk"
                  type="range"
                  min={vm.disk_gb}
                  max="500"
                  step="10"
                  value={diskGB}
                  onChange={(e) => {
                    setDiskGB(e.target.value);
                    if (backupQuotaGB < parseInt(e.target.value, 10)) {
                      setBackupQuotaGB(parseInt(e.target.value, 10));
                    }
                  }}
                  style={{ width: '100%' }}
                />
                <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)', marginTop: '4px' }}>
                  Kapasitas disk hanya dapat diperbesar (minimal {vm.disk_gb} GB saat ini).
                </div>
              </div>
            </div>

            {/* Backup Add-On Section */}
            <div style={{ paddingTop: '14px', borderTop: '1px solid var(--border-subtle)' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
                <span style={{ fontSize: '0.84rem', fontWeight: 600, color: 'var(--text-main)' }}>
                  Add-On Backup &amp; Restore
                </span>
                <span className={isVMware ? 'badge-vmware' : 'badge-proxmox'}>
                  {isVMware ? (backupProvider === 'VEEAM' ? 'VMware, Veeam B&R' : 'VMware, NetApp ONTAP') : 'Proxmox, PBS'}
                </span>
              </div>

              {isVMware && (
                <div style={{ display: 'flex', gap: '6px', marginBottom: '10px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className={`btn btn-sm ${backupProvider === 'NETAPP' ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => setBackupProvider('NETAPP')}
                    aria-pressed={backupProvider === 'NETAPP'}
                  >
                    NetApp ONTAP
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${backupProvider === 'VEEAM' ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => setBackupProvider('VEEAM')}
                    aria-pressed={backupProvider === 'VEEAM'}
                  >
                    Veeam B&amp;R
                  </button>
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 150px), 1fr))', gap: '8px', marginBottom: backupMode !== 'NONE' ? '12px' : 0 }}>
                {[
                  { id: 'NONE', label: 'Tanpa Backup', sub: 'Manual' },
                  { id: 'WARM', label: 'Warm Backup', sub: isVMware ? (backupProvider === 'VEEAM' ? 'Veeam Live' : 'NetApp Live') : 'PBS Live' },
                  { id: 'COLD', label: 'Cold Backup', sub: isVMware ? (backupProvider === 'VEEAM' ? 'Veeam Archive' : 'NetApp Vault') : 'PBS Archive' }
                ].map(opt => {
                  const active = backupMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setBackupMode(opt.id);
                        if (opt.id === 'WARM') setBackupSchedule('DAILY');
                        if (opt.id === 'COLD') setBackupSchedule('WEEKLY');
                      }}
                      aria-pressed={active}
                      style={{
                        padding: '9px 10px',
                        borderRadius: '4px',
                        border: active ? '1px solid var(--navy-primary)' : '1px solid var(--border-subtle)',
                        background: active ? 'var(--navy-light)' : '#ffffff',
                        boxShadow: active ? 'inset 0 2px 0 var(--navy-primary)' : 'none',
                        textAlign: 'left'
                      }}
                    >
                      <div style={{ fontSize: '0.8rem', fontWeight: 600, color: active ? 'var(--navy-primary)' : 'var(--text-main)' }}>
                        {opt.label}
                      </div>
                      <div style={{ fontSize: '0.73rem', color: 'var(--text-dim)', marginTop: '2px' }}>
                        {opt.sub}
                      </div>
                    </button>
                  );
                })}
              </div>

              {backupMode !== 'NONE' && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))', gap: '12px', paddingTop: '12px', borderTop: '1px solid var(--border-subtle)' }}>
                  <div>
                    <label htmlFor="edit-backup-quota" className="form-label" style={{ fontSize: '0.76rem' }}>
                      Kuota Repository Backup (GB)
                    </label>
                    <input
                      id="edit-backup-quota"
                      type="number"
                      min={diskGB}
                      max="2000"
                      step="10"
                      className="form-input"
                      value={backupQuotaGB}
                      onChange={(e) => setBackupQuotaGB(e.target.value)}
                      style={{ padding: '7px 10px', fontSize: '0.82rem' }}
                    />
                  </div>
                  <div>
                    <label htmlFor="edit-backup-schedule" className="form-label" style={{ fontSize: '0.76rem' }}>
                      Jadwal Otomatis
                    </label>
                    <select
                      id="edit-backup-schedule"
                      className="form-select"
                      value={backupSchedule}
                      onChange={(e) => setBackupSchedule(e.target.value)}
                      style={{ padding: '7px 10px', fontSize: '0.82rem' }}
                    >
                      <option value="DAILY">Harian (Daily Snapshot)</option>
                      <option value="WEEKLY">Mingguan (Weekly Archive)</option>
                    </select>
                  </div>
                  <div style={{ gridColumn: '1 / -1', fontSize: '0.78rem', color: 'var(--text-muted)', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
                    <span>Engine: <strong style={{ color: 'var(--text-main)' }}>{engineName}</strong> ({backupMode})</span>
                    <strong style={{ color: 'var(--navy-primary)' }}>+{formatCurrencyIDR(backupCalc.totalMonthly)} / bln</strong>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="modal-footer">
            <button type="button" className="btn btn-secondary" onClick={onClose} disabled={isSubmitting}>
              Batal
            </button>
            <button type="submit" className="btn btn-primary" disabled={isSubmitting}>
              {isSubmitting ? 'Menyimpan...' : 'Simpan Perubahan'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
