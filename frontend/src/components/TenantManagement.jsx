import React, { useState, useEffect } from 'react';
import { X } from 'lucide-react';
import { api } from '../api/client';

export default function TenantManagement({ tenants = [], onRefresh }) {
  const [editingTenant, setEditingTenant] = useState(null);
  const [maxCPU, setMaxCPU] = useState(64);
  const [maxRAM, setMaxRAM] = useState(256);
  const [maxStorage, setMaxStorage] = useState(2048);
  const [maxVMs, setMaxVMs] = useState(50);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  useEffect(() => {
    if (!editingTenant) return undefined;
    const handleEsc = (e) => {
      if (e.key === 'Escape') setEditingTenant(null);
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [editingTenant]);

  const startEdit = (tenant) => {
    setSaveError('');
    setEditingTenant(tenant);
    setMaxCPU(tenant.max_cpu);
    setMaxRAM(tenant.max_ram_gb);
    setMaxStorage(tenant.max_storage_gb);
    setMaxVMs(tenant.max_vms);
  };

  const handleSaveQuota = async (e) => {
    e.preventDefault();
    setSaveError('');
    setIsSaving(true);
    try {
      await api.updateTenantQuota(editingTenant.id, {
        max_cpu: parseInt(maxCPU, 10),
        max_ram_gb: parseInt(maxRAM, 10),
        max_storage_gb: parseInt(maxStorage, 10),
        max_vms: parseInt(maxVMs, 10),
      });
      setEditingTenant(null);
      if (onRefresh) await onRefresh();
    } catch (err) {
      setSaveError(err.message || 'Gagal memperbarui kuota tenant');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Tenant &amp; Kuota Resource</h1>
          <p className="page-subtitle">
            Kelola batasan resource multi-tenant meliputi kuota vCPU, RAM, storage, dan jumlah maksimal VM.
          </p>
        </div>
      </div>

      {tenants.length === 0 ? (
        <div className="glass-panel empty-state">
          <h2 style={{ fontSize: '1.02rem', fontWeight: 600, color: 'var(--text-main)' }}>
            Belum ada tenant terdaftar
          </h2>
          <p style={{ color: 'var(--text-dim)', fontSize: '0.84rem', maxWidth: '440px' }}>
            Data organisasi dan kuota alokasi resource akan ditampilkan di sini setelah tenant dibuat.
          </p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
          {tenants.map((tenant) => {
            const cpuPct = tenant.max_cpu > 0 ? Math.round(((tenant.used_cpu || 0) / tenant.max_cpu) * 100) : 0;
            const ramPct = tenant.max_ram_gb > 0 ? Math.round(((tenant.used_ram_gb || 0) / tenant.max_ram_gb) * 100) : 0;
            const storagePct = tenant.max_storage_gb > 0 ? Math.round(((tenant.used_storage_gb || 0) / tenant.max_storage_gb) * 100) : 0;
            const vmsPct = tenant.max_vms > 0 ? Math.round(((tenant.used_vms || 0) / tenant.max_vms) * 100) : 0;

            const meters = [
              {
                label: 'Batas Virtual Machine',
                value: `${tenant.used_vms || 0} / ${tenant.max_vms} VM (${vmsPct}%)`,
                pct: vmsPct,
                barColor: 'var(--navy-primary)',
              },
              {
                label: 'Kuota vCPU',
                value: `${tenant.used_cpu || 0} / ${tenant.max_cpu} vCPU (${cpuPct}%)`,
                pct: cpuPct,
                barColor: 'var(--navy-primary)',
              },
              {
                label: 'Alokasi Memori RAM',
                value: `${tenant.used_ram_gb || 0} / ${tenant.max_ram_gb} GB (${ramPct}%)`,
                pct: ramPct,
                barColor: 'var(--navy-primary)',
              },
              {
                label: 'Batas Storage',
                value: `${tenant.used_storage_gb || 0} / ${tenant.max_storage_gb} GB (${storagePct}%)`,
                pct: storagePct,
                barColor: 'var(--text-dim)',
              },
            ];

            return (
              <div key={tenant.id} className="glass-panel" style={{ padding: '20px' }}>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    justifyContent: 'space-between',
                    gap: '12px',
                    flexWrap: 'wrap',
                    paddingBottom: '14px',
                    borderBottom: '1px solid var(--border-subtle)',
                  }}
                >
                  <div>
                    <h2 style={{ fontSize: '1.08rem', fontWeight: 700, color: 'var(--text-main)' }}>
                      {tenant.name}
                    </h2>
                    <div style={{ fontSize: '0.8rem', color: 'var(--text-dim)', marginTop: '3px' }}>
                      Kode: <code style={{ color: 'var(--navy-primary)', fontWeight: 600 }}>{tenant.slug}</code>, Status:{' '}
                      <span style={{ color: 'var(--accent-emerald)', fontWeight: 600 }}>{tenant.status}</span>
                    </div>
                    {tenant.description && (
                      <p style={{ fontSize: '0.84rem', color: 'var(--text-muted)', marginTop: '6px', lineHeight: 1.5 }}>
                        {tenant.description}
                      </p>
                    )}
                  </div>

                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => startEdit(tenant)}
                  >
                    Ubah Kuota
                  </button>
                </div>

                {/* Flat Quota Meters (No Nested Inner Box) */}
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))',
                    gap: '16px 24px',
                    paddingTop: '16px',
                  }}
                >
                  {meters.map((meter) => (
                    <div key={meter.label}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', fontSize: '0.8rem', marginBottom: '6px' }}>
                        <span style={{ color: 'var(--text-muted)', fontWeight: 500 }}>{meter.label}</span>
                        <span style={{ color: 'var(--text-main)', fontWeight: 600 }}>{meter.value}</span>
                      </div>
                      <div className="progress-track">
                        <div
                          className="progress-fill"
                          style={{
                            width: `${Math.min(meter.pct, 100)}%`,
                            background: meter.pct > 85 ? 'var(--accent-rose)' : meter.barColor,
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Edit Quota Dialog */}
      {editingTenant && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="edit-quota-title">
          <div className="modal-content" style={{ maxWidth: '480px' }}>
            <div className="modal-header">
              <div>
                <h2 id="edit-quota-title" style={{ fontSize: '1.08rem', fontWeight: 700, color: 'var(--text-main)' }}>
                  Ubah Kuota Tenant
                </h2>
                <p style={{ fontSize: '0.8rem', color: 'var(--text-dim)', marginTop: '2px' }}>
                  {editingTenant.name}
                </p>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setEditingTenant(null)}
                aria-label="Tutup dialog ubah kuota"
                style={{ padding: '6px' }}
              >
                <X size={15} aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleSaveQuota}>
              <div className="modal-body">
                {saveError && (
                  <div className="error-banner" role="alert" style={{ marginBottom: '14px' }}>
                    {saveError}
                  </div>
                )}

                <div className="form-group">
                  <label htmlFor="quota-cpu" className="form-label">Maksimum vCPU (Core)</label>
                  <input
                    id="quota-cpu"
                    type="number"
                    className="form-input"
                    value={maxCPU}
                    onChange={(e) => setMaxCPU(e.target.value)}
                    min="1"
                    max="1024"
                    required
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="quota-ram" className="form-label">Maksimum RAM (GB)</label>
                  <input
                    id="quota-ram"
                    type="number"
                    className="form-input"
                    value={maxRAM}
                    onChange={(e) => setMaxRAM(e.target.value)}
                    min="1"
                    max="4096"
                    required
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="quota-storage" className="form-label">Maksimum Storage (GB)</label>
                  <input
                    id="quota-storage"
                    type="number"
                    className="form-input"
                    value={maxStorage}
                    onChange={(e) => setMaxStorage(e.target.value)}
                    min="10"
                    max="20000"
                    required
                  />
                </div>

                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label htmlFor="quota-vms" className="form-label">Maksimum Virtual Machine</label>
                  <input
                    id="quota-vms"
                    type="number"
                    className="form-input"
                    value={maxVMs}
                    onChange={(e) => setMaxVMs(e.target.value)}
                    min="1"
                    max="500"
                    required
                  />
                </div>
              </div>

              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setEditingTenant(null)}>
                  Batal
                </button>
                <button type="submit" className="btn btn-primary" disabled={isSaving}>
                  {isSaving ? 'Menyimpan...' : 'Simpan Kuota'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
