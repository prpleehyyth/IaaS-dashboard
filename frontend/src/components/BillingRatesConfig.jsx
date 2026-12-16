import React, { useState, useEffect } from 'react';
import {
  Cpu,
  Save,
  CheckCircle2,
  AlertCircle,
  Layers,
  Receipt,
} from 'lucide-react';
import { api } from '../api/client';
import {
  HOURS_PER_MONTH,
  MASTER_RATES,
  TIER_DEFINITIONS,
  getTierDefinition,
  formatCurrencyIDR,
  formatNumber,
} from '../constants/pricingCatalog';

export default function BillingRatesConfig({ onRatesUpdated, onNavigateBilling }) {
  const [currency, setCurrency] = useState('IDR');
  const [activeTier, setActiveTier] = useState('MASTER_RATE');
  const [storageType, setStorageType] = useState('STR-SSATA');

  // Rate states (default Master Rate Card)
  const [cpuRateHourly, setCpuRateHourly] = useState(MASTER_RATES.cpuHourly);
  const [ramRateHourly, setRamRateHourly] = useState(MASTER_RATES.ramHourly);
  const [storageRateHourly, setStorageRateHourly] = useState(parseFloat(MASTER_RATES.storageRates['STR-SSATA'].hourly.toFixed(6)));
  const [networkRateHourly, setNetworkRateHourly] = useState(0);

  // Monthly service rates
  const [virtRateMonthly, setVirtRateMonthly] = useState(MASTER_RATES.virtMonthly);
  const [manCostMonthly, setManCostMonthly] = useState(MASTER_RATES.manCostMonthly);
  const [bandwidthMonthly, setBandwidthMonthly] = useState(MASTER_RATES.netVlanMonthly);
  const [setupFeeOTC, setSetupFeeOTC] = useState(MASTER_RATES.setupFeeOTC);
  const [hoursPerMonth, setHoursPerMonth] = useState(HOURS_PER_MONTH);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [successMsg, setSuccessMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const loadRates = async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const data = await api.getBillingRates();
      if (data) {
        setCurrency(data.currency || 'IDR');
        const tierKey = TIER_DEFINITIONS[data.active_tier] ? data.active_tier : 'MASTER_RATE';
        setActiveTier(tierKey);
        setStorageType(data.storage_type || 'STR-SSATA');
        setCpuRateHourly(data.cpu_rate_hourly ?? MASTER_RATES.cpuHourly);
        setRamRateHourly(data.ram_rate_hourly ?? MASTER_RATES.ramHourly);
        setStorageRateHourly(data.storage_rate_hourly ?? parseFloat(MASTER_RATES.storageRates['STR-SSATA'].hourly.toFixed(6)));
        setNetworkRateHourly(data.network_rate_hourly ?? 0);
        setVirtRateMonthly(data.virt_rate_monthly ?? MASTER_RATES.virtMonthly);
        setManCostMonthly(data.man_cost_monthly ?? MASTER_RATES.manCostMonthly);
        setBandwidthMonthly(data.bandwidth_monthly ?? MASTER_RATES.netVlanMonthly);
        setSetupFeeOTC(data.setup_fee_otc ?? MASTER_RATES.setupFeeOTC);
        setHoursPerMonth(data.hours_per_month || HOURS_PER_MONTH);
      }
    } catch (err) {
      setErrorMsg(err.message || 'Gagal memuat tarif billing');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadRates();
  }, []);

  const selectTier = (tierKey) => {
    const tierDef = getTierDefinition(tierKey);
    setActiveTier(tierDef.key);
    const r = tierDef.rates;
    setCpuRateHourly(r.cpuHourly);
    setRamRateHourly(r.ramHourly);

    const stRates = r.storageRates[storageType] || r.storageRates['STR-SSATA'];
    setStorageRateHourly(parseFloat(stRates.hourly.toFixed(6)));

    setVirtRateMonthly(r.virtMonthly);
    setManCostMonthly(r.manCostMonthly);
    setBandwidthMonthly(r.bandwidthMonthly);
    setSetupFeeOTC(r.setupFeeOTC);
    setNetworkRateHourly(0);
    setHoursPerMonth(HOURS_PER_MONTH);
  };

  const handleStorageTypeChange = (newType) => {
    setStorageType(newType);
    const st = MASTER_RATES.storageRates[newType];
    if (st) {
      setStorageRateHourly(parseFloat(st.hourly.toFixed(6)));
    }
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg('');
    setSuccessMsg('');

    try {
      await api.updateBillingRates({
        currency,
        active_tier: activeTier,
        storage_type: storageType,
        cpu_rate_hourly: parseFloat(cpuRateHourly),
        ram_rate_hourly: parseFloat(ramRateHourly),
        storage_rate_hourly: parseFloat(storageRateHourly),
        network_rate_hourly: parseFloat(networkRateHourly || 0),
        virt_rate_monthly: parseFloat(virtRateMonthly),
        man_cost_monthly: parseFloat(manCostMonthly),
        bandwidth_monthly: parseFloat(bandwidthMonthly),
        setup_fee_otc: parseFloat(setupFeeOTC),
        hours_per_month: parseFloat(hoursPerMonth || HOURS_PER_MONTH),
      });
      setSuccessMsg(`Tarif ${getTierDefinition(activeTier).name} berhasil disimpan dan diterapkan!`);
      if (onRatesUpdated) onRatesUpdated();
      setTimeout(() => setSuccessMsg(''), 4500);
    } catch (err) {
      setErrorMsg(err.message || 'Gagal menyimpan tarif billing');
    } finally {
      setSaving(false);
    }
  };

  // Benchmark Simulation: RAB Custom Standar (4 vCPU, 8 GB RAM, 250 GB Primary)
  const simCores = 4;
  const simRamGB = 8;
  const simDiskGB = 250;

  const simCpuMonthly = Math.round(simCores * (cpuRateHourly * hoursPerMonth));
  const simRamMonthly = Math.round(simRamGB * (ramRateHourly * hoursPerMonth));
  const simStorageMonthly = Math.round(simDiskGB * (storageRateHourly * hoursPerMonth));
  const simVirtMonthly = simCores * parseFloat(virtRateMonthly || 0);
  const simManMonthly = parseFloat(manCostMonthly || 0);
  const simNetMonthly = parseFloat(bandwidthMonthly || 0) + Math.round(parseFloat(networkRateHourly || 0) * hoursPerMonth);

  const simTotalMonthly = simCpuMonthly + simRamMonthly + simStorageMonthly + simVirtMonthly + simManMonthly + simNetMonthly;
  const simTotalHourly = simTotalMonthly / (hoursPerMonth || HOURS_PER_MONTH);

  return (
    <div>
      {/* Clean Page Header */}
      <div className="page-header">
        <div>
          <h1 className="page-title">Konfigurasi Master Rate Card</h1>
          <p className="page-subtitle">
            Sesuaikan tarif satuan netto (730 jam/bulan) dan paket jaringan aktif untuk perhitungan tagihan VM.
          </p>
        </div>

        {onNavigateBilling && (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onNavigateBilling}
          >
            <Receipt size={13} aria-hidden="true" />
            <span>Lihat Laporan &amp; Kalkulator</span>
          </button>
        )}
      </div>

      {successMsg && (
        <div style={{ background: '#ecfdf5', border: '1px solid #a7f3d0', padding: '12px 18px', borderRadius: '10px', color: '#065f46', fontSize: '0.88rem', marginBottom: '20px', display: 'flex', alignItems: 'center', gap: '10px' }}>
          <CheckCircle2 size={18} />
          <span>{successMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div style={{ background: '#fef2f2', border: '1px solid #fecaca', padding: '12px 18px', borderRadius: '10px', color: '#dc2626', fontSize: '0.88rem', marginBottom: '20px', display: 'flex', alignItems: 'center', gap: '10px' }}>
          <AlertCircle size={18} />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Scheme / Tier Preset Cards */}
      <div style={{ marginBottom: '28px' }}>
        <div style={{ fontSize: '0.95rem', fontWeight: 700, color: 'var(--text-main)', marginBottom: '6px' }}>
          Pilih Skema Master Rate / Tier Aktif:
        </div>
        <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', marginBottom: '14px' }}>
          Klik salah satu skema di bawah untuk memuat nilai tarif resmi Master Rate Card secara otomatis.
        </p>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))', gap: '14px' }}>
          {Object.entries(TIER_DEFINITIONS).map(([key, tier]) => {
            const isSelected = activeTier === key;
            return (
              <div
                key={key}
                className="glass-panel"
                style={{
                  padding: '16px',
                  border: isSelected ? '2px solid var(--navy-primary)' : '1px solid var(--border-subtle)',
                  background: isSelected ? 'var(--navy-light)' : '#ffffff',
                  position: 'relative',
                }}
              >
                {isSelected && (
                  <span
                    className="badge-vmware"
                    style={{ position: 'absolute', top: '12px', right: '12px' }}
                  >
                    Aktif
                  </span>
                )}

                <div style={{ fontSize: '0.96rem', fontWeight: 700, color: 'var(--text-main)', marginBottom: '4px', paddingRight: '56px' }}>
                  {tier.name}
                </div>
                <div style={{ fontSize: '0.78rem', color: 'var(--text-dim)', marginBottom: '12px', minHeight: '36px' }}>
                  {tier.desc}
                </div>

                <div style={{ background: '#ffffff', padding: '10px 12px', borderRadius: '4px', border: '1px solid var(--border-subtle)', fontSize: '0.8rem', display: 'flex', flexDirection: 'column', gap: '5px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--text-dim)' }}>vCPU (CMP-CPU)</span>
                    <strong style={{ color: 'var(--text-main)' }}>{formatCurrencyIDR(tier.rates.cpuMonthly)} / bln</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--text-dim)' }}>RAM (CMP-RAM)</span>
                    <strong style={{ color: 'var(--text-main)' }}>{formatCurrencyIDR(tier.rates.ramMonthly)} / GB / bln</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--text-dim)' }}>SSD SATA (STR-SSATA)</span>
                    <strong style={{ color: 'var(--text-main)' }}>{formatCurrencyIDR(tier.rates.storageRates['STR-SSATA'].monthly)} / GB / bln</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--text-dim)' }}>Jaringan ({tier.networkPackage})</span>
                    <strong style={{ color: 'var(--text-main)' }}>{formatCurrencyIDR(tier.rates.bandwidthMonthly)} / VM</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--text-dim)' }}>Setup (OTC-STP)</span>
                    <strong style={{ color: 'var(--text-main)' }}>{formatCurrencyIDR(tier.rates.setupFeeOTC)} (1x)</strong>
                  </div>
                </div>

                <button
                  type="button"
                  className={`btn btn-sm ${isSelected ? 'btn-primary' : 'btn-secondary'}`}
                  style={{ width: '100%', marginTop: '12px' }}
                  onClick={() => selectTier(key)}
                >
                  {isSelected ? 'Skema Aktif' : 'Terapkan Skema Ini'}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* Main Settings Form */}
      <form onSubmit={handleSave}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 460px), 1fr))', gap: '22px', marginBottom: '28px' }}>
          {/* Card 1: Komponen Utama */}
          <div className="glass-panel" style={{ padding: '22px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '16px', borderBottom: '1px solid var(--border-subtle)', paddingBottom: '12px' }}>
              <Cpu size={18} style={{ color: 'var(--ocean-blue)' }} />
              <div>
                <h3 style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--text-main)' }}>
                  1. Komponen Utama (Compute &amp; Storage)
                </h3>
                <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                  Acuan formula: Harga Bulanan ÷ 730 Jam (Harga Netto)
                </span>
              </div>
            </div>

            <div className="form-group" style={{ marginBottom: '16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                <label className="form-label" style={{ marginBottom: 0 }}>vCPU (CMP-CPU) / Core / Jam</label>
                <span style={{ fontSize: '0.78rem', color: '#1e3a8a', fontWeight: 700 }}>
                  = {formatCurrencyIDR(Math.round(cpuRateHourly * hoursPerMonth))} / bln
                </span>
              </div>
              <input type="number" step="0.01" className="form-input" value={cpuRateHourly} onChange={(e) => setCpuRateHourly(e.target.value)} required />
            </div>

            <div className="form-group" style={{ marginBottom: '16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                <label className="form-label" style={{ marginBottom: 0 }}>Memory (CMP-RAM) / GB / Jam</label>
                <span style={{ fontSize: '0.78rem', color: '#059669', fontWeight: 700 }}>
                  = {formatCurrencyIDR(Math.round(ramRateHourly * hoursPerMonth))} / GB / bln
                </span>
              </div>
              <input type="number" step="0.01" className="form-input" value={ramRateHourly} onChange={(e) => setRamRateHourly(e.target.value)} required />
            </div>

            <div className="form-group" style={{ marginBottom: '16px' }}>
              <label className="form-label">Tipe Storage Bawaan (Default Disk)</label>
              <select className="form-select" value={storageType} onChange={(e) => handleStorageTypeChange(e.target.value)}>
                <option value="STR-HSATA">STR-HSATA: HDD SATA 7.2K RPM (Rp 500/GB/bln, Rp 500rb/TB)</option>
                <option value="STR-HSAS">STR-HSAS: HDD SAS 10K/15K RPM (Rp 800/GB/bln, Rp 800rb/TB)</option>
                <option value="STR-SSATA">STR-SSATA: SSD SATA Enterprise 6Gbps (Rp 1.100/GB/bln, Rp 1,1jt/TB)</option>
                <option value="STR-SSAS">STR-SSAS: SSD SAS Enterprise 12Gbps (Rp 1.400/GB/bln, Rp 1,4jt/TB)</option>
              </select>
            </div>

            <div className="form-group" style={{ marginBottom: '16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                <label className="form-label" style={{ marginBottom: 0 }}>Tarif Storage Aktif / GB / Jam</label>
                <span style={{ fontSize: '0.78rem', color: '#b45309', fontWeight: 700 }}>
                  = {formatCurrencyIDR(Math.round(storageRateHourly * hoursPerMonth))} / GB / bln
                </span>
              </div>
              <input type="number" step="0.000001" className="form-input" value={storageRateHourly} onChange={(e) => setStorageRateHourly(e.target.value)} required />
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                <label className="form-label" style={{ marginBottom: 0 }}>Setup, Provisioning &amp; Hardening (OTC-STP)</label>
                <span style={{ fontSize: '0.78rem', color: '#64748b', fontWeight: 600 }}>Sekali Bayar (OTC)</span>
              </div>
              <input type="number" step="1000" className="form-input" value={setupFeeOTC} onChange={(e) => setSetupFeeOTC(e.target.value)} required />
            </div>
          </div>

          {/* Card 2: Layanan, Virtualisasi, Man Cost & Jaringan */}
          <div className="glass-panel" style={{ padding: '22px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '16px', borderBottom: '1px solid var(--border-subtle)', paddingBottom: '12px' }}>
              <Layers size={18} style={{ color: '#1e3a8a' }} />
              <div>
                <h3 style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--text-main)' }}>
                  2. Layanan, Virtualisasi, Man Cost &amp; Jaringan
                </h3>
                <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                  Backup Warm Rp 500/GB (BCK-WRM) • Backup Cold Rp 250/GB (BCK-CLD) • RHEL Rp 185rb/2 Core
                </span>
              </div>
            </div>

            <div className="form-group" style={{ marginBottom: '16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                <label className="form-label" style={{ marginBottom: 0 }}>Cost Virtualization (VRT-CST) / Core / Bulan</label>
                <span style={{ fontSize: '0.78rem', color: '#1e3a8a' }}>Rp {(virtRateMonthly / hoursPerMonth).toFixed(2)}/jam</span>
              </div>
              <input type="number" step="100" className="form-input" value={virtRateMonthly} onChange={(e) => setVirtRateMonthly(e.target.value)} required />
            </div>

            <div className="form-group" style={{ marginBottom: '16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                <label className="form-label" style={{ marginBottom: 0 }}>Man Cost Engineer 24/7 (MAN-CST) / VM / Bulan</label>
                <span style={{ fontSize: '0.78rem', color: '#1e3a8a' }}>Rp {(manCostMonthly / hoursPerMonth).toFixed(2)}/jam</span>
              </div>
              <input type="number" step="1000" className="form-input" value={manCostMonthly} onChange={(e) => setManCostMonthly(e.target.value)} required />
            </div>

            <div className="form-group" style={{ marginBottom: '16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                <label className="form-label" style={{ marginBottom: 0 }}>Paket Jaringan Aktif (NET-VLAN / NET-PUB) / VM / Bulan</label>
                <span style={{ fontSize: '0.78rem', color: '#0f766e', fontWeight: 600 }}>
                  {parseFloat(bandwidthMonthly) >= 150000 ? 'NET-PUB (Public IP)' : 'NET-VLAN (Internal)'}
                </span>
              </div>
              <div style={{ display: 'flex', gap: '8px', marginBottom: '8px' }}>
                <button type="button" className={`btn btn-sm ${parseFloat(bandwidthMonthly) === 100000 ? 'btn-primary' : 'btn-secondary'}`} onClick={() => { setBandwidthMonthly(100000); setNetworkRateHourly(0); }}>
                  NET-VLAN (Rp 100.000)
                </button>
                <button type="button" className={`btn btn-sm ${parseFloat(bandwidthMonthly) === 150000 ? 'btn-primary' : 'btn-secondary'}`} onClick={() => { setBandwidthMonthly(150000); setNetworkRateHourly(0); }}>
                  NET-PUB (Rp 150.000)
                </button>
              </div>
              <input type="number" step="1000" className="form-input" value={bandwidthMonthly} onChange={(e) => setBandwidthMonthly(e.target.value)} required />
            </div>

            <div className="form-group" style={{ marginBottom: '16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                <label className="form-label" style={{ marginBottom: 0 }}>Tambahan IP / Jaringan Ekstra (Opsional) / Jam</label>
                <span style={{ fontSize: '0.78rem', color: '#64748b' }}>
                  = {formatCurrencyIDR(Math.round(networkRateHourly * hoursPerMonth))} / bln
                </span>
              </div>
              <input type="number" step="0.01" className="form-input" value={networkRateHourly} onChange={(e) => setNetworkRateHourly(e.target.value)} required />
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                <label className="form-label" style={{ marginBottom: 0 }}>Standar Jam Operasional per Bulan</label>
                <span style={{ fontSize: '0.78rem', color: '#059669', fontWeight: 600 }}>Acuan Master Rate Card</span>
              </div>
              <input type="number" step="1" className="form-input" value={hoursPerMonth} onChange={(e) => setHoursPerMonth(e.target.value)} required />
            </div>
          </div>
        </div>

        {/* Benchmark Simulation Panel */}
        <div className="glass-panel" style={{ padding: '16px 20px', marginBottom: '20px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap', gap: '8px' }}>
            <span style={{ fontSize: '0.9rem', fontWeight: 600, color: 'var(--text-main)' }}>
              Simulasi Benchmark VM (4 vCPU, 8 GB RAM, 250 GB {storageType})
            </span>
            <span className="badge-vmware">
              {getTierDefinition(activeTier).name}
            </span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 160px), 1fr))', gap: '14px', fontSize: '0.82rem' }}>
            <div>
              <div style={{ color: 'var(--text-dim)' }}>Compute (4 vCPU)</div>
              <div style={{ fontWeight: 600, color: 'var(--text-main)' }}>{formatCurrencyIDR(simCpuMonthly)}/bln</div>
            </div>
            <div>
              <div style={{ color: 'var(--text-dim)' }}>Memory (8 GB)</div>
              <div style={{ fontWeight: 600, color: 'var(--text-main)' }}>{formatCurrencyIDR(simRamMonthly)}/bln</div>
            </div>
            <div>
              <div style={{ color: 'var(--text-dim)' }}>Primary Storage (250 GB)</div>
              <div style={{ fontWeight: 600, color: 'var(--text-main)' }}>{formatCurrencyIDR(simStorageMonthly)}/bln</div>
            </div>
            <div>
              <div style={{ color: 'var(--text-dim)' }}>VRT + Man Cost + Net</div>
              <div style={{ fontWeight: 600, color: 'var(--text-main)' }}>{formatCurrencyIDR(simVirtMonthly + simManMonthly + simNetMonthly)}/bln</div>
            </div>
            <div style={{ borderLeft: '1px solid var(--border-subtle)', paddingLeft: '14px' }}>
              <div style={{ color: 'var(--text-dim)' }}>Total Bulanan</div>
              <div style={{ fontSize: '1.04rem', fontWeight: 700, color: 'var(--navy-primary)' }}>{formatCurrencyIDR(simTotalMonthly)}</div>
              <div style={{ fontSize: '0.73rem', color: 'var(--text-dim)' }}>Sekitar Rp {formatNumber(simTotalHourly, 2)} / jam</div>
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '12px' }}>
          <button type="button" className="btn btn-secondary" onClick={loadRates} disabled={saving || loading}>
            Reset ke Data Tersimpan
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving || loading} style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Save size={16} />
            <span>{saving ? 'Menyimpan Tarif...' : 'Simpan & Terapkan Tarif'}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
