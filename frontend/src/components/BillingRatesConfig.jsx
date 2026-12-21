import React, { useState, useEffect } from 'react';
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
      setSuccessMsg(`Tarif ${getTierDefinition(activeTier).name} berhasil disimpan dan diterapkan.`);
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
  const effectiveHours = parseFloat(hoursPerMonth) || HOURS_PER_MONTH;

  const simCpuMonthly = Math.round(simCores * (parseFloat(cpuRateHourly || 0) * effectiveHours));
  const simRamMonthly = Math.round(simRamGB * (parseFloat(ramRateHourly || 0) * effectiveHours));
  const simStorageMonthly = Math.round(simDiskGB * (parseFloat(storageRateHourly || 0) * effectiveHours));
  const simVirtMonthly = simCores * parseFloat(virtRateMonthly || 0);
  const simManMonthly = parseFloat(manCostMonthly || 0);
  const simNetMonthly = parseFloat(bandwidthMonthly || 0) + Math.round(parseFloat(networkRateHourly || 0) * effectiveHours);

  const simTotalMonthly = simCpuMonthly + simRamMonthly + simStorageMonthly + simVirtMonthly + simManMonthly + simNetMonthly;
  const simTotalHourly = simTotalMonthly / effectiveHours;
  const tierEntries = Object.entries(TIER_DEFINITIONS);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Konfigurasi Master Rate Card</h1>
          <p className="page-subtitle">
            Atur tarif satuan netto ({effectiveHours} jam/bulan) dan paket jaringan aktif untuk perhitungan tagihan VM.
          </p>
        </div>

        {onNavigateBilling && (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onNavigateBilling}
          >
            Lihat Laporan &amp; Kalkulator
          </button>
        )}
      </div>

      {successMsg && (
        <div
          role="status"
          style={{
            background: '#ecfdf5',
            border: '1px solid #bbf7d0',
            padding: '10px 14px',
            borderRadius: 'var(--radius-sm)',
            color: 'var(--accent-emerald)',
            fontSize: '0.84rem',
            fontWeight: 500,
            marginBottom: '16px',
          }}
        >
          {successMsg}
        </div>
      )}

      {errorMsg && (
        <div className="error-banner" role="alert" style={{ marginBottom: '16px', justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <span>{errorMsg}</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={loadRates} disabled={loading}>
            Muat Ulang
          </button>
        </div>
      )}

      {loading ? (
        <div className="glass-panel" style={{ padding: '36px 24px', textAlign: 'center', color: 'var(--text-muted)' }}>
          <div style={{ fontWeight: 600, color: 'var(--text-main)' }}>Memuat konfigurasi tarif billing...</div>
          <p style={{ fontSize: '0.82rem', color: 'var(--text-dim)', marginTop: '4px' }}>
            Mengambil tarif satuan aktif dari server.
          </p>
        </div>
      ) : (
        <>
          {/* Flat Tier Selector List (No 3-Column Pricing Cards, No Nested Boxes) */}
          <div className="glass-panel" style={{ padding: 0, overflow: 'hidden', marginBottom: '22px' }}>
            <div className="section-header-bar">
              <span>Skema Preset Master Rate</span>
              <span style={{ fontSize: '0.76rem', fontWeight: 500, color: 'var(--text-dim)' }}>
                Pilih salah satu untuk mengisi tarif standar secara otomatis
              </span>
            </div>

            <div role="group" aria-label="Pilih skema preset Master Rate">
              {tierEntries.map(([key, tier], idx) => {
                const isSelected = activeTier === key;
                const isLast = idx === tierEntries.length - 1;

                return (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => selectTier(key)}
                    style={{
                      width: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '16px',
                      flexWrap: 'wrap',
                      textAlign: 'left',
                      padding: '14px 18px',
                      minHeight: '44px',
                      border: 'none',
                      borderBottom: isLast ? 'none' : '1px solid var(--border-subtle)',
                      background: isSelected ? 'var(--navy-light)' : '#ffffff',
                      transition: 'background-color 0.12s ease',
                    }}
                  >
                    <div style={{ flex: '1 1 260px', minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'baseline', gap: '10px', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '0.92rem', fontWeight: 700, color: isSelected ? 'var(--navy-primary)' : 'var(--text-main)' }}>
                          {tier.name}
                        </span>
                        <span style={{ fontSize: '0.76rem', fontWeight: 500, color: 'var(--text-dim)' }}>
                          {tier.badge}
                        </span>
                      </div>
                      <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                        {tier.desc}
                      </div>
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '18px',
                        flexWrap: 'wrap',
                        fontSize: '0.78rem',
                        color: 'var(--text-muted)',
                      }}
                    >
                      <span>
                        vCPU: <strong style={{ color: 'var(--text-main)' }}>{formatCurrencyIDR(tier.rates.cpuMonthly)}</strong>/bln
                      </span>
                      <span>
                        RAM: <strong style={{ color: 'var(--text-main)' }}>{formatCurrencyIDR(tier.rates.ramMonthly)}</strong>/GB
                      </span>
                      <span>
                        SSD SATA: <strong style={{ color: 'var(--text-main)' }}>{formatCurrencyIDR(tier.rates.storageRates['STR-SSATA'].monthly)}</strong>/GB
                      </span>
                      <span>
                        Jaringan: <strong style={{ color: 'var(--text-main)' }}>{formatCurrencyIDR(tier.rates.bandwidthMonthly)}</strong>
                      </span>
                      <span>
                        Setup: <strong style={{ color: 'var(--text-main)' }}>{formatCurrencyIDR(tier.rates.setupFeeOTC)}</strong>
                      </span>
                    </div>

                    <span
                      style={{
                        fontSize: '0.78rem',
                        fontWeight: 600,
                        color: isSelected ? 'var(--navy-primary)' : 'var(--text-dim)',
                        whiteSpace: 'nowrap',
                        minWidth: '80px',
                        textAlign: 'right',
                      }}
                    >
                      {isSelected ? 'Skema Aktif' : 'Terapkan'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Main Settings Form */}
          <form onSubmit={handleSave}>
            <div
              className="rates-config-grid"
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 420px), 1fr))',
                gap: '20px',
                marginBottom: '22px',
              }}
            >
              {/* Section 1: Komponen Utama */}
              <div className="glass-panel" style={{ padding: 0, overflow: 'hidden' }}>
                <div className="section-header-bar">
                  <span>1. Komponen Utama (Compute &amp; Storage)</span>
                  <span style={{ fontSize: '0.75rem', fontWeight: 500, color: 'var(--text-dim)' }}>
                    Bulanan / {effectiveHours} jam
                  </span>
                </div>

                <div style={{ padding: '18px 20px' }}>
                  <div className="form-group" style={{ marginBottom: '16px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap', marginBottom: '5px' }}>
                      <label htmlFor="rate-cpu" className="form-label" style={{ marginBottom: 0 }}>
                        vCPU (CMP-CPU) per Core / Jam
                      </label>
                      <span style={{ fontSize: '0.78rem', color: 'var(--navy-primary)', fontWeight: 600 }}>
                        = {formatCurrencyIDR(Math.round(parseFloat(cpuRateHourly || 0) * effectiveHours))} / bln
                      </span>
                    </div>
                    <input
                      id="rate-cpu"
                      type="number"
                      step="0.01"
                      className="form-input"
                      value={cpuRateHourly}
                      onChange={(e) => setCpuRateHourly(e.target.value)}
                      required
                    />
                  </div>

                  <div className="form-group" style={{ marginBottom: '16px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap', marginBottom: '5px' }}>
                      <label htmlFor="rate-ram" className="form-label" style={{ marginBottom: 0 }}>
                        Memori (CMP-RAM) per GB / Jam
                      </label>
                      <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                        = {formatCurrencyIDR(Math.round(parseFloat(ramRateHourly || 0) * effectiveHours))} / GB / bln
                      </span>
                    </div>
                    <input
                      id="rate-ram"
                      type="number"
                      step="0.01"
                      className="form-input"
                      value={ramRateHourly}
                      onChange={(e) => setRamRateHourly(e.target.value)}
                      required
                    />
                  </div>

                  <div className="form-group" style={{ marginBottom: '16px' }}>
                    <label htmlFor="rate-storage-type" className="form-label">
                      Tipe Storage Bawaan (Disk Utama)
                    </label>
                    <select
                      id="rate-storage-type"
                      className="form-select"
                      value={storageType}
                      onChange={(e) => handleStorageTypeChange(e.target.value)}
                    >
                      <option value="STR-HSATA">STR-HSATA: HDD SATA 7.2K RPM (Rp 500/GB/bln)</option>
                      <option value="STR-HSAS">STR-HSAS: HDD SAS 10K/15K RPM (Rp 800/GB/bln)</option>
                      <option value="STR-SSATA">STR-SSATA: SSD SATA Server 6Gbps (Rp 1.100/GB/bln)</option>
                      <option value="STR-SSAS">STR-SSAS: SSD SAS Server 12Gbps (Rp 1.400/GB/bln)</option>
                    </select>
                  </div>

                  <div className="form-group" style={{ marginBottom: '16px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap', marginBottom: '5px' }}>
                      <label htmlFor="rate-storage-hourly" className="form-label" style={{ marginBottom: 0 }}>
                        Tarif Storage Aktif per GB / Jam
                      </label>
                      <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                        = {formatCurrencyIDR(Math.round(parseFloat(storageRateHourly || 0) * effectiveHours))} / GB / bln
                      </span>
                    </div>
                    <input
                      id="rate-storage-hourly"
                      type="number"
                      step="0.000001"
                      className="form-input"
                      value={storageRateHourly}
                      onChange={(e) => setStorageRateHourly(e.target.value)}
                      required
                    />
                  </div>

                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap', marginBottom: '5px' }}>
                      <label htmlFor="rate-setup-otc" className="form-label" style={{ marginBottom: 0 }}>
                        Setup, Provisioning &amp; Hardening (OTC-STP)
                      </label>
                      <span style={{ fontSize: '0.78rem', color: 'var(--text-dim)', fontWeight: 500 }}>
                        Sekali Bayar (OTC)
                      </span>
                    </div>
                    <input
                      id="rate-setup-otc"
                      type="number"
                      step="1000"
                      className="form-input"
                      value={setupFeeOTC}
                      onChange={(e) => setSetupFeeOTC(e.target.value)}
                      required
                    />
                  </div>
                </div>
              </div>

              {/* Section 2: Layanan, Virtualisasi, Operasional & Jaringan */}
              <div className="glass-panel" style={{ padding: 0, overflow: 'hidden' }}>
                <div className="section-header-bar">
                  <span>2. Layanan, Virtualisasi &amp; Jaringan</span>
                  <span style={{ fontSize: '0.75rem', fontWeight: 500, color: 'var(--text-dim)' }}>
                    Warm Rp 500/GB, Cold Rp 250/GB
                  </span>
                </div>

                <div style={{ padding: '18px 20px' }}>
                  <div className="form-group" style={{ marginBottom: '16px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap', marginBottom: '5px' }}>
                      <label htmlFor="rate-virt" className="form-label" style={{ marginBottom: 0 }}>
                        Biaya Virtualisasi (VRT-CST) per Core / Bulan
                      </label>
                      <span style={{ fontSize: '0.78rem', color: 'var(--navy-primary)', fontWeight: 600 }}>
                        Rp {(parseFloat(virtRateMonthly || 0) / effectiveHours).toFixed(2)} / jam
                      </span>
                    </div>
                    <input
                      id="rate-virt"
                      type="number"
                      step="100"
                      className="form-input"
                      value={virtRateMonthly}
                      onChange={(e) => setVirtRateMonthly(e.target.value)}
                      required
                    />
                  </div>

                  <div className="form-group" style={{ marginBottom: '16px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap', marginBottom: '5px' }}>
                      <label htmlFor="rate-mancost" className="form-label" style={{ marginBottom: 0 }}>
                        Biaya Operasional 24/7 (MAN-CST) per VM / Bulan
                      </label>
                      <span style={{ fontSize: '0.78rem', color: 'var(--navy-primary)', fontWeight: 600 }}>
                        Rp {(parseFloat(manCostMonthly || 0) / effectiveHours).toFixed(2)} / jam
                      </span>
                    </div>
                    <input
                      id="rate-mancost"
                      type="number"
                      step="1000"
                      className="form-input"
                      value={manCostMonthly}
                      onChange={(e) => setManCostMonthly(e.target.value)}
                      required
                    />
                  </div>

                  <div className="form-group" style={{ marginBottom: '16px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap', marginBottom: '5px' }}>
                      <label htmlFor="rate-bandwidth" className="form-label" style={{ marginBottom: 0 }}>
                        Paket Jaringan Aktif per VM / Bulan
                      </label>
                      <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                        {parseFloat(bandwidthMonthly) >= 150000 ? 'NET-PUB (IP Publik)' : 'NET-VLAN (Internal)'}
                      </span>
                    </div>
                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '8px' }}>
                      <button
                        type="button"
                        className={`btn btn-sm ${parseFloat(bandwidthMonthly) === 100000 ? 'btn-primary' : 'btn-secondary'}`}
                        aria-pressed={parseFloat(bandwidthMonthly) === 100000}
                        onClick={() => { setBandwidthMonthly(100000); setNetworkRateHourly(0); }}
                      >
                        NET-VLAN (Rp 100.000)
                      </button>
                      <button
                        type="button"
                        className={`btn btn-sm ${parseFloat(bandwidthMonthly) === 150000 ? 'btn-primary' : 'btn-secondary'}`}
                        aria-pressed={parseFloat(bandwidthMonthly) === 150000}
                        onClick={() => { setBandwidthMonthly(150000); setNetworkRateHourly(0); }}
                      >
                        NET-PUB (Rp 150.000)
                      </button>
                    </div>
                    <input
                      id="rate-bandwidth"
                      type="number"
                      step="1000"
                      className="form-input"
                      value={bandwidthMonthly}
                      onChange={(e) => setBandwidthMonthly(e.target.value)}
                      required
                    />
                  </div>

                  <div className="form-group" style={{ marginBottom: '16px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap', marginBottom: '5px' }}>
                      <label htmlFor="rate-network-extra" className="form-label" style={{ marginBottom: 0 }}>
                        Tambahan IP / Jaringan Ekstra (Opsional) / Jam
                      </label>
                      <span style={{ fontSize: '0.78rem', color: 'var(--text-dim)' }}>
                        = {formatCurrencyIDR(Math.round(parseFloat(networkRateHourly || 0) * effectiveHours))} / bln
                      </span>
                    </div>
                    <input
                      id="rate-network-extra"
                      type="number"
                      step="0.01"
                      className="form-input"
                      value={networkRateHourly}
                      onChange={(e) => setNetworkRateHourly(e.target.value)}
                      required
                    />
                  </div>

                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap', marginBottom: '5px' }}>
                      <label htmlFor="rate-hours" className="form-label" style={{ marginBottom: 0 }}>
                        Standar Jam Operasional per Bulan
                      </label>
                      <span style={{ fontSize: '0.78rem', color: 'var(--text-dim)', fontWeight: 500 }}>
                        Acuan Master Rate Card
                      </span>
                    </div>
                    <input
                      id="rate-hours"
                      type="number"
                      step="1"
                      min="1"
                      className="form-input"
                      value={hoursPerMonth}
                      onChange={(e) => setHoursPerMonth(e.target.value)}
                      required
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Flat Benchmark Simulation Strip */}
            <div className="glass-panel" style={{ padding: 0, overflow: 'hidden', marginBottom: '20px' }}>
              <div className="section-header-bar">
                <span>Simulasi Benchmark VM (4 vCPU, 8 GB RAM, 250 GB {storageType})</span>
                <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--navy-primary)' }}>
                  {getTierDefinition(activeTier).name}
                </span>
              </div>

              <div className="stat-grid" style={{ border: 'none', borderRadius: 0, marginBottom: 0 }}>
                <div className="stat-card">
                  <div className="stat-lbl">Compute (4 vCPU)</div>
                  <div className="stat-val" style={{ fontSize: '1.1rem' }}>{formatCurrencyIDR(simCpuMonthly)}</div>
                  <div style={{ fontSize: '0.74rem', color: 'var(--text-dim)' }}>per bulan</div>
                </div>
                <div className="stat-card">
                  <div className="stat-lbl">Memori (8 GB RAM)</div>
                  <div className="stat-val" style={{ fontSize: '1.1rem' }}>{formatCurrencyIDR(simRamMonthly)}</div>
                  <div style={{ fontSize: '0.74rem', color: 'var(--text-dim)' }}>per bulan</div>
                </div>
                <div className="stat-card">
                  <div className="stat-lbl">Storage Utama (250 GB)</div>
                  <div className="stat-val" style={{ fontSize: '1.1rem' }}>{formatCurrencyIDR(simStorageMonthly)}</div>
                  <div style={{ fontSize: '0.74rem', color: 'var(--text-dim)' }}>per bulan</div>
                </div>
                <div className="stat-card">
                  <div className="stat-lbl">Virtualisasi, Ops &amp; Jaringan</div>
                  <div className="stat-val" style={{ fontSize: '1.1rem' }}>{formatCurrencyIDR(simVirtMonthly + simManMonthly + simNetMonthly)}</div>
                  <div style={{ fontSize: '0.74rem', color: 'var(--text-dim)' }}>per bulan</div>
                </div>
                <div className="stat-card">
                  <div className="stat-lbl">Estimasi Total Bulanan</div>
                  <div className="stat-val" style={{ fontSize: '1.15rem', color: 'var(--navy-primary)' }}>{formatCurrencyIDR(simTotalMonthly)}</div>
                  <div style={{ fontSize: '0.74rem', color: 'var(--text-dim)' }}>Sekitar Rp {formatNumber(simTotalHourly, 2)} / jam</div>
                </div>
              </div>
            </div>

            {/* Action Buttons */}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-secondary" onClick={loadRates} disabled={saving || loading}>
                Reset ke Data Tersimpan
              </button>
              <button type="submit" className="btn btn-primary" disabled={saving || loading}>
                {saving ? 'Menyimpan Tarif...' : 'Simpan & Terapkan Tarif'}
              </button>
            </div>
          </form>
        </>
      )}
    </div>
  );
}
