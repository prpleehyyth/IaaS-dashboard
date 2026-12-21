import React, { useState, useEffect } from 'react';
import { api } from '../api/client';
import {
  HOURS_PER_MONTH,
  MASTER_RATES,
  getTierDefinition,
  COMPUTE_STORAGE_CATALOG,
  SERVICES_LICENSE_CATALOG,
  RAB_CUSTOM_DEFAULTS,
  HOST_VS_VM_SCENARIO,
  formatCurrencyIDR,
  formatNumber,
} from '../constants/pricingCatalog';

export default function BillingPreview({ user, onNavigateRates }) {
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activeTab, setActiveTab] = useState('vms'); // 'vms' | 'catalog' | 'calculator' | 'host-compare'

  // TAB 3: Kalkulator RAB Custom per VM
  const [rabCpu, setRabCpu] = useState(RAB_CUSTOM_DEFAULTS.cpu);
  const [rabRamGB, setRabRamGB] = useState(RAB_CUSTOM_DEFAULTS.ramGB);
  const [rabPriType, setRabPriType] = useState(RAB_CUSTOM_DEFAULTS.primaryDiskType);
  const [rabPriGB, setRabPriGB] = useState(RAB_CUSTOM_DEFAULTS.primaryDiskGB);
  const [rabSecType, setRabSecType] = useState(RAB_CUSTOM_DEFAULTS.secondaryDiskType);
  const [rabSecGB, setRabSecGB] = useState(RAB_CUSTOM_DEFAULTS.secondaryDiskGB);
  const [rabOS, setRabOS] = useState(RAB_CUSTOM_DEFAULTS.osType); // 'FREE' | 'RHEL'
  const [rabBackupMode, setRabBackupMode] = useState(RAB_CUSTOM_DEFAULTS.backupMode); // 'NONE' | 'WARM' | 'COLD'
  const [rabBackupGB, setRabBackupGB] = useState(RAB_CUSTOM_DEFAULTS.backupGB);
  const [rabNetPkg, setRabNetPkg] = useState(RAB_CUSTOM_DEFAULTS.networkPkg); // 'NET-VLAN' | 'NET-PUB'

  // TAB 4: Kalkulator Penawaran Khusus (Host Fisik vs Alokasi VM)
  const [hostStorageType, setHostStorageType] = useState(HOST_VS_VM_SCENARIO.storageType);
  const [hostOS, setHostOS] = useState(HOST_VS_VM_SCENARIO.osType); // 'RHEL' | 'FREE'
  const [hostBackupMode, setHostBackupMode] = useState(HOST_VS_VM_SCENARIO.backupMode); // 'WARM' | 'COLD' | 'NONE'
  const [hostNetPkg, setHostNetPkg] = useState(HOST_VS_VM_SCENARIO.networkPkg); // 'NET-VLAN' | 'NET-PUB'

  const isAdmin = user?.role === 'ADMIN' || api.isAdmin();

  const loadBilling = async () => {
    setLoading(true);
    setError('');
    try {
      const data = await api.getBillingReport();
      setReport(data);
    } catch (err) {
      console.error('Failed to load billing report:', err);
      setError(err.message || 'Gagal memuat laporan billing');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadBilling();
  }, [user]);

  const activeTierKey = report?.rates?.active_tier || report?.active_tier || 'MASTER_RATE';
  const activeTierDef = getTierDefinition(activeTierKey);
  const hoursBaseline = report?.rates?.hours_per_month || HOURS_PER_MONTH;

  const resetRABDefaults = () => {
    setRabCpu(RAB_CUSTOM_DEFAULTS.cpu);
    setRabRamGB(RAB_CUSTOM_DEFAULTS.ramGB);
    setRabPriType(RAB_CUSTOM_DEFAULTS.primaryDiskType);
    setRabPriGB(RAB_CUSTOM_DEFAULTS.primaryDiskGB);
    setRabSecType(RAB_CUSTOM_DEFAULTS.secondaryDiskType);
    setRabSecGB(RAB_CUSTOM_DEFAULTS.secondaryDiskGB);
    setRabOS(RAB_CUSTOM_DEFAULTS.osType);
    setRabBackupMode(RAB_CUSTOM_DEFAULTS.backupMode);
    setRabBackupGB(RAB_CUSTOM_DEFAULTS.backupGB);
    setRabNetPkg(RAB_CUSTOM_DEFAULTS.networkPkg);
  };

  const resetHostCompareDefaults = () => {
    setHostStorageType(HOST_VS_VM_SCENARIO.storageType);
    setHostOS(HOST_VS_VM_SCENARIO.osType);
    setHostBackupMode(HOST_VS_VM_SCENARIO.backupMode);
    setHostNetPkg(HOST_VS_VM_SCENARIO.networkPkg);
  };

  // Export live VM billing table to CSV
  const exportToCSV = () => {
    if (!report?.vms || report.vms.length === 0) return;
    const headers = [
      'Nama VM',
      'Status',
      'Cluster / Node',
      'Operator',
      'vCPU (Cores)',
      'Biaya vCPU/Bln',
      'RAM (GB)',
      'Biaya RAM/Bln',
      'Storage (GB)',
      'Biaya Storage/Bln',
      'Virtualisasi/Bln',
      'Biaya Operasional/Bln',
      'Paket Jaringan/Bln',
      'Backup/Bln',
      'Total Biaya/Jam',
      'Total Biaya/Bulan',
      'Setup Fee (OTC)',
    ];

    const rows = report.vms.map((vm) => [
      `"${vm.vm_name}"`,
      vm.status,
      `"${vm.cluster_name} / ${vm.node_name}"`,
      `"${vm.assigned_user_name || '-'}"`,
      vm.cpu_cores,
      Math.round(vm.cpu_cost_hourly * hoursBaseline),
      Math.round(vm.ram_mb / 1024),
      Math.round(vm.ram_cost_hourly * hoursBaseline),
      vm.disk_gb,
      Math.round(vm.storage_cost_hourly * hoursBaseline),
      Math.round(vm.virt_cost_hourly * hoursBaseline),
      Math.round(vm.man_cost_hourly * hoursBaseline),
      Math.round(vm.bandwidth_cost_hourly * hoursBaseline),
      Math.round(vm.backup_cost_monthly || 0),
      vm.total_hourly,
      vm.total_monthly,
      vm.setup_fee_otc || MASTER_RATES.setupFeeOTC,
    ]);

    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `billing_private_cloud_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // =====================================================================
  // PERHITUNGAN TAB 3: KALKULATOR RAB CUSTOM PER VM (MASTER RATE CARD)
  // =====================================================================
  const rabPriRate = MASTER_RATES.storageRates[rabPriType]?.monthly || 1100;
  const rabSecRate = rabSecType === 'NONE' ? 0 : (MASTER_RATES.storageRates[rabSecType]?.monthly || 500);
  const rabCpuSub = rabCpu * MASTER_RATES.cpuMonthly;
  const rabRamSub = rabRamGB * MASTER_RATES.ramMonthly;
  const rabPriSub = rabPriGB * rabPriRate;
  const rabSecSub = rabSecType === 'NONE' ? 0 : rabSecGB * rabSecRate;
  const rabVirtSub = rabCpu * MASTER_RATES.virtMonthly;
  const rabOsPacks = rabOS === 'RHEL' ? Math.ceil(rabCpu / 2) : 1;
  const rabOsUnit = rabOS === 'RHEL' ? MASTER_RATES.rhelPer2CoreMonthly : 0;
  const rabOsSub = rabOS === 'RHEL' ? rabOsPacks * MASTER_RATES.rhelPer2CoreMonthly : 0;
  const rabManSub = MASTER_RATES.manCostMonthly;
  const rabBackupRate = rabBackupMode === 'WARM' ? MASTER_RATES.backupWarmPerGB : rabBackupMode === 'COLD' ? MASTER_RATES.backupColdPerGB : 0;
  const rabBackupSub = rabBackupMode === 'NONE' ? 0 : rabBackupGB * rabBackupRate;
  const rabNetUnit = rabNetPkg === 'NET-PUB' ? MASTER_RATES.netPubMonthly : MASTER_RATES.netVlanMonthly;
  const rabNetSub = rabNetUnit;

  const rabTotalMonthly =
    rabCpuSub + rabRamSub + rabPriSub + rabSecSub + rabVirtSub + rabOsSub + rabManSub + rabBackupSub + rabNetSub;
  const rabSetupOTC = MASTER_RATES.setupFeeOTC;
  const rabFirstMonth = rabTotalMonthly + rabSetupOTC;
  const rabOneYear = rabTotalMonthly * 12 + rabSetupOTC;
  const rabHourly = rabTotalMonthly / HOURS_PER_MONTH;

  // =====================================================================
  // PERHITUNGAN TAB 4: HOST FISIK vs ALOKASI 8 VM (TIER BESAR & KECIL)
  // =====================================================================
  const hostSpec = HOST_VS_VM_SCENARIO.host;
  const hostStorageInfo = MASTER_RATES.storageRates[hostStorageType] || MASTER_RATES.storageRates['STR-SSATA'];
  const hostBackupRate = hostBackupMode === 'WARM' ? MASTER_RATES.backupWarmPerGB : hostBackupMode === 'COLD' ? MASTER_RATES.backupColdPerGB : 0;
  const hostNetRate = hostNetPkg === 'NET-PUB' ? MASTER_RATES.netPubMonthly : MASTER_RATES.netVlanMonthly;

  // A. Kapasitas Fisik Host & 8 VM
  const hostCpuSub = hostSpec.cpu * MASTER_RATES.cpuMonthly;
  const hostRamSub = hostSpec.ramGB * MASTER_RATES.ramMonthly;
  const hostStorageSub = hostSpec.storageGB * hostStorageInfo.monthly;
  const hostVirtSub = hostSpec.cpu * MASTER_RATES.virtMonthly;
  const hostOsPacks = hostOS === 'RHEL' ? Math.ceil(hostSpec.cpu / 2) : hostSpec.totalVMs;
  const hostOsUnit = hostOS === 'RHEL' ? MASTER_RATES.rhelPer2CoreMonthly : 0;
  const hostOsSub = hostOS === 'RHEL' ? hostOsPacks * MASTER_RATES.rhelPer2CoreMonthly : 0;
  const hostManSub = hostSpec.totalVMs * MASTER_RATES.manCostMonthly;
  const hostBackupSub = hostBackupMode === 'NONE' ? 0 : hostSpec.storageGB * hostBackupRate;
  const hostNetSub = hostSpec.totalVMs * hostNetRate;

  const hostTotalMonthly =
    hostCpuSub + hostRamSub + hostStorageSub + hostVirtSub + hostOsSub + hostManSub + hostBackupSub + hostNetSub;
  const hostSetupOTC = hostSpec.totalVMs * MASTER_RATES.setupFeeOTC;
  const host1YrRoutine = hostTotalMonthly * 12;
  const host1YrWithSetup = host1YrRoutine + hostSetupOTC;
  const host5YrRoutine = hostTotalMonthly * 60;
  const host5YrWithSetup = host5YrRoutine + hostSetupOTC;

  // B. Rincian Biaya Sewa per Unit VM (6 Tier Besar + 2 Tier Kecil)
  const hostVMRows = HOST_VS_VM_SCENARIO.vmTypes.map((vt) => {
    const resPerVM =
      vt.cpu * MASTER_RATES.cpuMonthly +
      vt.ramGB * MASTER_RATES.ramMonthly +
      vt.storageGB * hostStorageInfo.monthly;
    const osPerVM = hostOS === 'RHEL' ? Math.ceil(vt.cpu / 2) * MASTER_RATES.rhelPer2CoreMonthly : 0;
    const virtPerVM = vt.cpu * MASTER_RATES.virtMonthly;
    const manPerVM = MASTER_RATES.manCostMonthly;
    const backupPerVM = hostBackupMode === 'NONE' ? 0 : vt.storageGB * hostBackupRate;
    const netPerVM = hostNetRate;
    const svcPerVM = osPerVM + virtPerVM + manPerVM + backupPerVM + netPerVM;
    const totalPerVM = resPerVM + svcPerVM;
    const subtotalAllUnits = totalPerVM * vt.units;
    return {
      ...vt,
      resPerVM,
      svcPerVM,
      totalPerVM,
      subtotalAllUnits,
    };
  });

  const vmAllocTotalMonthly = hostVMRows.reduce((acc, r) => acc + r.subtotalAllUnits, 0);
  const vmAllocSetupOTC = hostSetupOTC;
  const vmAlloc1YrRoutine = vmAllocTotalMonthly * 12;
  const vmAlloc1YrWithSetup = vmAlloc1YrRoutine + vmAllocSetupOTC;
  const vmAlloc5YrRoutine = vmAllocTotalMonthly * 60;
  const vmAlloc5YrWithSetup = vmAlloc5YrRoutine + vmAllocSetupOTC;
  const monthlySavings = vmAllocTotalMonthly - hostTotalMonthly;
  const fiveYearSavings = vmAlloc5YrWithSetup - host5YrWithSetup;

  return (
    <div>
      {/* Header */}
      <div className="page-header">
        <div>
          <h1 className="page-title">Laporan Billing &amp; Master Rate Card</h1>
          <p className="page-subtitle">
            Skema aktif: <strong style={{ color: 'var(--text-main)' }}>{activeTierDef.name}</strong> ({hoursBaseline} jam/bulan, harga netto bebas pajak).
          </p>
        </div>

        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={exportToCSV}
            disabled={!report?.vms || report.vms.length === 0}
          >
            Ekspor CSV
          </button>

          {isAdmin && onNavigateRates && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={onNavigateRates}
            >
              Kelola Tarif
            </button>
          )}

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={loadBilling}
            disabled={loading}
          >
            {loading ? 'Memuat...' : 'Segarkan'}
          </button>
        </div>
      </div>

      {error && (
        <div className="error-banner" role="alert" style={{ marginBottom: '18px', justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <span>{error}</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={loadBilling}>
            Coba Lagi
          </button>
        </div>
      )}

      {/* Navigation Tabs */}
      <div
        role="tablist"
        aria-label="Bagian laporan billing"
        style={{
          display: 'flex',
          gap: '4px',
          borderBottom: '1px solid var(--border-subtle)',
          marginBottom: '20px',
          overflowX: 'auto',
        }}
      >
        {[
          { id: 'vms', label: `Tagihan VM (${report?.total_vms || 0})` },
          { id: 'catalog', label: 'Master Rate Card' },
          { id: 'calculator', label: 'Kalkulator RAB Custom' },
          { id: 'host-compare', label: 'Host Fisik vs Alokasi VM' },
        ].map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id)}
              style={{
                padding: '10px 14px',
                minHeight: '44px',
                border: 'none',
                background: 'transparent',
                fontSize: '0.84rem',
                fontWeight: active ? 600 : 500,
                color: active ? 'var(--navy-primary)' : 'var(--text-dim)',
                borderBottom: active ? '2px solid var(--navy-primary)' : '2px solid transparent',
                whiteSpace: 'nowrap',
              }}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* ================================================================= */}
      {/* TAB 1: TAGIHAN PER VIRTUAL MACHINE                                */}
      {/* ================================================================= */}
      {activeTab === 'vms' && (
        loading && !report ? (
          <div className="glass-panel" style={{ padding: '36px 24px', textAlign: 'center', color: 'var(--text-muted)' }}>
            <div style={{ fontWeight: 600, color: 'var(--text-main)' }}>Memuat laporan tagihan VM...</div>
            <p style={{ fontSize: '0.82rem', color: 'var(--text-dim)', marginTop: '4px' }}>
              Menghitung biaya berdasarkan alokasi resource dan tarif aktif.
            </p>
          </div>
        ) : (
          <>
            <div className="stat-grid">
              <div className="stat-card">
                <div className="stat-lbl">Total Biaya Bulanan ({hoursBaseline} jam)</div>
                <div className="stat-val" style={{ color: 'var(--navy-primary)' }}>
                  {formatCurrencyIDR(report?.total_monthly || 0)}
                </div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
                  Sekitar {formatCurrencyIDR(report?.total_hourly || 0, 2)} / jam
                </div>
              </div>

              <div className="stat-card">
                <div className="stat-lbl">Total Alokasi Compute</div>
                <div className="stat-val">
                  {report?.total_cpu_cores || 0} vCPU
                </div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
                  RAM: <strong style={{ color: 'var(--text-main)' }}>{report?.total_ram_gb || 0} GB</strong>
                </div>
              </div>

              <div className="stat-card">
                <div className="stat-lbl">Total Storage Volume</div>
                <div className="stat-val">
                  {report?.total_disk_gb || 0} GB
                </div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
                  Tipe: <strong style={{ color: 'var(--text-main)' }}>{report?.rates?.storage_type || 'STR-SSATA'}</strong>
                </div>
              </div>

              <div className="stat-card">
                <div className="stat-lbl">Setup &amp; Hardening (OTC-STP)</div>
                <div className="stat-val">
                  {formatCurrencyIDR(report?.total_setup_otc || 0)}
                </div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
                  Rp 250.000 / VM (1x di awal)
                </div>
              </div>
            </div>

            {/* VM Table */}
            <div className="table-container">
              <table>
                <thead>
                  <tr>
                    <th>Virtual Machine</th>
                    <th>Spesifikasi</th>
                    <th>Biaya Compute</th>
                    <th>Biaya Storage</th>
                    <th>Virtualisasi, Ops, Jaringan &amp; Backup</th>
                    <th style={{ textAlign: 'right' }}>Total / Jam</th>
                    <th style={{ textAlign: 'right' }}>Total / Bulan</th>
                  </tr>
                </thead>
                <tbody>
                  {!report?.vms || report.vms.length === 0 ? (
                    <tr>
                      <td colSpan="7" style={{ textAlign: 'center', padding: '36px', color: 'var(--text-dim)' }}>
                        Belum ada virtual machine terdaftar untuk skema billing saat ini.
                      </td>
                    </tr>
                  ) : (
                    report.vms.map((vm) => (
                      <tr key={vm.vm_id}>
                        <td>
                          <div style={{ fontWeight: 700, color: 'var(--text-main)', fontSize: '0.86rem' }}>{vm.vm_name}</div>
                          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                            {vm.cluster_name} / {vm.node_name}
                          </div>
                          <div style={{ fontSize: '0.73rem', color: 'var(--text-dim)', marginTop: '2px' }}>
                            Operator: {vm.assigned_user_name || 'Sistem'}
                          </div>
                        </td>
                        <td>
                          <div style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-main)' }}>
                            {vm.cpu_cores} vCPU, {Math.round(vm.ram_mb / 1024)} GB RAM
                          </div>
                          <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
                            Disk: {vm.disk_gb} GB ({report?.rates?.storage_type || 'STR-SSATA'})
                          </div>
                        </td>
                        <td>
                          <div style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-main)' }}>
                            {formatCurrencyIDR(Math.round((vm.cpu_cost_hourly + vm.ram_cost_hourly) * hoursBaseline))} / bln
                          </div>
                          <div style={{ fontSize: '0.73rem', color: 'var(--text-dim)' }}>
                            vCPU: {formatCurrencyIDR(Math.round(vm.cpu_cost_hourly * hoursBaseline))}, RAM: {formatCurrencyIDR(Math.round(vm.ram_cost_hourly * hoursBaseline))}
                          </div>
                        </td>
                        <td>
                          <div style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-main)' }}>
                            {formatCurrencyIDR(Math.round(vm.storage_cost_hourly * hoursBaseline))} / bln
                          </div>
                          <div style={{ fontSize: '0.73rem', color: 'var(--text-dim)' }}>
                            Rp {formatNumber(vm.storage_cost_hourly, 2)} / jam
                          </div>
                        </td>
                        <td>
                          <div style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-main)' }}>
                            {formatCurrencyIDR(Math.round(((vm.virt_cost_hourly || 0) + (vm.man_cost_hourly || 0) + (vm.bandwidth_cost_hourly || 0)) * hoursBaseline))} / bln
                          </div>
                          <div style={{ fontSize: '0.73rem', color: 'var(--text-dim)' }}>
                            VRT: {formatCurrencyIDR(Math.round((vm.virt_cost_hourly || 0) * hoursBaseline))}, Ops &amp; Jaringan: {formatCurrencyIDR(Math.round(((vm.man_cost_hourly || 0) + (vm.bandwidth_cost_hourly || 0)) * hoursBaseline))}
                            {vm.backup_mode && vm.backup_mode !== 'NONE' && (
                              <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)', fontWeight: 600, marginTop: '3px' }}>
                                Backup {vm.backup_mode === 'COLD' ? 'BCK-CLD (Rp 250/GB)' : 'BCK-WRM (Rp 500/GB)'}, {vm.backup_quota_gb || vm.disk_gb} GB: {formatCurrencyIDR(vm.backup_cost_monthly || 0)}/bln
                              </div>
                            )}
                          </div>
                        </td>
                        <td style={{ textAlign: 'right', fontWeight: 500, color: 'var(--text-muted)' }}>
                          Rp {formatNumber(vm.total_hourly, 2)}
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <div style={{ fontSize: '0.9rem', fontWeight: 700, color: 'var(--navy-primary)' }}>
                            {formatCurrencyIDR(vm.total_monthly)}
                          </div>
                          <div style={{ fontSize: '0.72rem', color: 'var(--text-dim)' }}>
                            Setup (OTC): {formatCurrencyIDR(vm.setup_fee_otc || MASTER_RATES.setupFeeOTC)} (1x)
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </>
        )
      )}

      {/* ================================================================= */}
      {/* TAB 2: DAFTAR HARGA SATUAN SEWA SERVER (MASTER RATE CARD)         */}
      {/* ================================================================= */}
      {activeTab === 'catalog' && (
        <div>
          <div style={{ marginBottom: '16px' }}>
            <h2 style={{ fontSize: '1.04rem', fontWeight: 700, color: 'var(--text-main)' }}>
              Daftar Harga Satuan Sewa Server (Master Rate Card)
            </h2>
            <p style={{ fontSize: '0.82rem', color: 'var(--text-dim)', marginTop: '2px' }}>
              Acuan tarif bulanan dan per jam (730 jam/bulan), harga netto bebas pajak.
            </p>
          </div>

          {/* 1. Komponen Utama */}
          <div className="glass-panel" style={{ padding: 0, overflow: 'hidden', marginBottom: '20px' }}>
            <div className="section-header-bar">
              <span>1. Komponen Utama (Compute &amp; Storage)</span>
              <span style={{ fontSize: '0.76rem', fontWeight: 500, color: 'var(--text-dim)' }}>Acuan 730 jam/bulan</span>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table>
                <thead>
                  <tr>
                    <th style={{ width: '115px' }}>Kode Item</th>
                    <th>Komponen Resource</th>
                    <th>Satuan</th>
                    <th>Spesifikasi Teknis &amp; Peruntukan</th>
                    <th style={{ textAlign: 'right' }}>Harga / Jam</th>
                    <th style={{ textAlign: 'right' }}>Harga / Bulan</th>
                    <th style={{ textAlign: 'right' }}>Ekuivalen / TB / Bulan</th>
                  </tr>
                </thead>
                <tbody>
                  {COMPUTE_STORAGE_CATALOG.map((item) => (
                    <tr key={item.code}>
                      <td>
                        <code style={{ fontWeight: 600, fontSize: '0.78rem', color: 'var(--text-main)' }}>
                          {item.code}
                        </code>
                      </td>
                      <td style={{ fontWeight: 600, color: 'var(--text-main)', fontSize: '0.84rem' }}>{item.name}</td>
                      <td style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>{item.unit}</td>
                      <td style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>{item.spec}</td>
                      <td style={{ textAlign: 'right', fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                        Rp {formatNumber(item.hourly, 2)}
                      </td>
                      <td style={{ textAlign: 'right', fontWeight: 600, color: 'var(--navy-primary)' }}>
                        {formatCurrencyIDR(item.monthly)}
                      </td>
                      <td style={{ textAlign: 'right', fontWeight: 500, color: 'var(--text-muted)' }}>
                        {item.perTBMonthly ? formatCurrencyIDR(item.perTBMonthly) : '-'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* 2. Komponen Layanan */}
          <div className="glass-panel" style={{ padding: 0, overflow: 'hidden' }}>
            <div className="section-header-bar">
              <span>2. Komponen Layanan, Virtualisasi, Operasional, Lisensi OS, Backup &amp; Jaringan</span>
              <span style={{ fontSize: '0.76rem', fontWeight: 500, color: 'var(--text-dim)' }}>Harga Netto</span>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table>
                <thead>
                  <tr>
                    <th style={{ width: '115px' }}>Kode Item</th>
                    <th>Komponen Layanan / Lisensi</th>
                    <th>Satuan</th>
                    <th>Cakupan Layanan &amp; Ketentuan</th>
                    <th>Skema Tagihan</th>
                    <th style={{ textAlign: 'right' }}>Harga / Bulan</th>
                    <th>Keterangan</th>
                  </tr>
                </thead>
                <tbody>
                  {SERVICES_LICENSE_CATALOG.map((item) => (
                    <tr key={item.code}>
                      <td>
                        <code style={{ fontWeight: 600, fontSize: '0.78rem', color: 'var(--text-main)' }}>
                          {item.code}
                        </code>
                      </td>
                      <td style={{ fontWeight: 600, color: 'var(--text-main)', fontSize: '0.84rem' }}>{item.name}</td>
                      <td style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>{item.unit}</td>
                      <td style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>{item.coverage}</td>
                      <td style={{ fontSize: '0.8rem', fontWeight: 600, color: item.isOTC ? 'var(--accent-gold)' : 'var(--text-muted)' }}>
                        {item.scheme}
                      </td>
                      <td style={{ textAlign: 'right', fontWeight: 600, color: item.monthly === 0 ? 'var(--accent-emerald)' : 'var(--navy-primary)' }}>
                        {item.monthly === 0 ? 'Rp 0' : formatCurrencyIDR(item.monthly)}
                      </td>
                      <td style={{ fontSize: '0.8rem', color: 'var(--text-dim)' }}>{item.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 3: KALKULATOR PENAWARAN SEWA SERVER (RAB CUSTOM PER VM)       */}
      {/* ================================================================= */}
      {activeTab === 'calculator' && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '10px' }}>
            <div>
              <h2 style={{ fontSize: '1.04rem', fontWeight: 700, color: 'var(--text-main)' }}>
                Kalkulator Penawaran Sewa Server (RAB Custom per VM)
              </h2>
              <p style={{ fontSize: '0.82rem', color: 'var(--text-dim)', marginTop: '2px' }}>
                Pilih klasifikasi layanan dan atur kuantitas sesuai kebutuhan spesifikasi VM.
              </p>
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={resetRABDefaults}>
              Reset Default
            </button>
          </div>

          <div className="table-container" style={{ marginBottom: '20px' }}>
            <table>
              <thead>
                <tr>
                  <th style={{ width: '48px' }}>No</th>
                  <th style={{ width: '105px' }}>Kode Item</th>
                  <th>Komponen / Layanan Sewa</th>
                  <th style={{ minWidth: '220px' }}>Pilihan Tipe / Klasifikasi</th>
                  <th style={{ width: '110px', textAlign: 'right' }}>Kuantitas</th>
                  <th style={{ width: '90px' }}>Satuan</th>
                  <th style={{ textAlign: 'right' }}>Harga Satuan / Bln</th>
                  <th style={{ textAlign: 'right' }}>Subtotal / Bln</th>
                </tr>
              </thead>
              <tbody>
                {/* 1. CPU */}
                <tr>
                  <td>1</td>
                  <td><code style={{ fontWeight: 600 }}>CMP-CPU</code></td>
                  <td style={{ fontWeight: 600 }}>Compute vCPU (Core Prosesor)</td>
                  <td style={{ color: 'var(--text-muted)', fontSize: '0.82rem' }}>Dedicated Thread Xeon / EPYC</td>
                  <td style={{ textAlign: 'right' }}>
                    <input
                      type="number"
                      aria-label="Kuantitas vCPU (Core)"
                      min="1"
                      max="128"
                      className="form-input"
                      style={{ width: '88px', textAlign: 'right', padding: '5px 8px' }}
                      value={rabCpu}
                      onChange={(e) => setRabCpu(Math.max(1, parseInt(e.target.value, 10) || 1))}
                    />
                  </td>
                  <td>Core</td>
                  <td style={{ textAlign: 'right' }}>{formatCurrencyIDR(MASTER_RATES.cpuMonthly)}</td>
                  <td style={{ textAlign: 'right', fontWeight: 600, color: 'var(--navy-primary)' }}>{formatCurrencyIDR(rabCpuSub)}</td>
                </tr>

                {/* 2. RAM */}
                <tr>
                  <td>2</td>
                  <td><code style={{ fontWeight: 600 }}>CMP-RAM</code></td>
                  <td style={{ fontWeight: 600 }}>Memori vRAM (ECC Server)</td>
                  <td style={{ color: 'var(--text-muted)', fontSize: '0.82rem' }}>DDR4 / DDR5 ECC Registered</td>
                  <td style={{ textAlign: 'right' }}>
                    <input
                      type="number"
                      aria-label="Kuantitas Memori RAM (GB)"
                      min="1"
                      max="1024"
                      className="form-input"
                      style={{ width: '88px', textAlign: 'right', padding: '5px 8px' }}
                      value={rabRamGB}
                      onChange={(e) => setRabRamGB(Math.max(1, parseInt(e.target.value, 10) || 1))}
                    />
                  </td>
                  <td>GB</td>
                  <td style={{ textAlign: 'right' }}>{formatCurrencyIDR(MASTER_RATES.ramMonthly)}</td>
                  <td style={{ textAlign: 'right', fontWeight: 600, color: 'var(--navy-primary)' }}>{formatCurrencyIDR(rabRamSub)}</td>
                </tr>

                {/* 3. Primary Storage */}
                <tr>
                  <td>3</td>
                  <td><code style={{ fontWeight: 600 }}>STR-PRI</code></td>
                  <td style={{ fontWeight: 600 }}>Storage Utama</td>
                  <td>
                    <select
                      aria-label="Tipe Storage Utama"
                      className="form-select"
                      style={{ padding: '5px 8px', fontSize: '0.82rem' }}
                      value={rabPriType}
                      onChange={(e) => setRabPriType(e.target.value)}
                    >
                      <option value="STR-HSATA">HDD SATA (7.2K): Rp 500/GB</option>
                      <option value="STR-HSAS">HDD SAS (10K/15K): Rp 800/GB</option>
                      <option value="STR-SSATA">SSD SATA (6Gbps): Rp 1.100/GB</option>
                      <option value="STR-SSAS">SSD SAS (12Gbps): Rp 1.400/GB</option>
                    </select>
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    <input
                      type="number"
                      aria-label="Kapasitas Storage Utama (GB)"
                      min="10"
                      max="20000"
                      step="10"
                      className="form-input"
                      style={{ width: '88px', textAlign: 'right', padding: '5px 8px' }}
                      value={rabPriGB}
                      onChange={(e) => setRabPriGB(Math.max(0, parseInt(e.target.value, 10) || 0))}
                    />
                  </td>
                  <td>GB</td>
                  <td style={{ textAlign: 'right' }}>{formatCurrencyIDR(rabPriRate)}</td>
                  <td style={{ textAlign: 'right', fontWeight: 600, color: 'var(--text-main)' }}>{formatCurrencyIDR(rabPriSub)}</td>
                </tr>

                {/* 4. Secondary Storage */}
                <tr>
                  <td>4</td>
                  <td><code style={{ fontWeight: 600 }}>STR-SEC</code></td>
                  <td style={{ fontWeight: 600 }}>Storage Tambahan</td>
                  <td>
                    <select
                      aria-label="Tipe Storage Tambahan"
                      className="form-select"
                      style={{ padding: '5px 8px', fontSize: '0.82rem' }}
                      value={rabSecType}
                      onChange={(e) => setRabSecType(e.target.value)}
                    >
                      <option value="NONE">Tanpa Storage Tambahan (Rp 0)</option>
                      <option value="STR-HSATA">HDD SATA (7.2K): Rp 500/GB</option>
                      <option value="STR-HSAS">HDD SAS (10K/15K): Rp 800/GB</option>
                      <option value="STR-SSATA">SSD SATA (6Gbps): Rp 1.100/GB</option>
                      <option value="STR-SSAS">SSD SAS (12Gbps): Rp 1.400/GB</option>
                    </select>
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    <input
                      type="number"
                      aria-label="Kapasitas Storage Tambahan (GB)"
                      min="0"
                      max="50000"
                      step="10"
                      disabled={rabSecType === 'NONE'}
                      className="form-input"
                      style={{ width: '88px', textAlign: 'right', padding: '5px 8px' }}
                      value={rabSecType === 'NONE' ? 0 : rabSecGB}
                      onChange={(e) => setRabSecGB(Math.max(0, parseInt(e.target.value, 10) || 0))}
                    />
                  </td>
                  <td>GB</td>
                  <td style={{ textAlign: 'right' }}>{formatCurrencyIDR(rabSecRate)}</td>
                  <td style={{ textAlign: 'right', fontWeight: 600, color: 'var(--text-main)' }}>{formatCurrencyIDR(rabSecSub)}</td>
                </tr>

                {/* 5. Biaya Virtualisasi */}
                <tr>
                  <td>5</td>
                  <td><code style={{ fontWeight: 600 }}>VRT-CST</code></td>
                  <td style={{ fontWeight: 600 }}>Biaya Virtualisasi (Hypervisor)</td>
                  <td style={{ color: 'var(--text-muted)', fontSize: '0.82rem' }}>Mengikuti jumlah Core vCPU</td>
                  <td style={{ textAlign: 'right', fontWeight: 600 }}>{rabCpu}</td>
                  <td>Core</td>
                  <td style={{ textAlign: 'right' }}>{formatCurrencyIDR(MASTER_RATES.virtMonthly)}</td>
                  <td style={{ textAlign: 'right', fontWeight: 600, color: 'var(--text-main)' }}>{formatCurrencyIDR(rabVirtSub)}</td>
                </tr>

                {/* 6. Lisensi OS */}
                <tr>
                  <td>6</td>
                  <td><code style={{ fontWeight: 600 }}>{rabOS === 'RHEL' ? 'LIC-RHEL' : 'LIC-FREE'}</code></td>
                  <td style={{ fontWeight: 600 }}>Lisensi OS</td>
                  <td>
                    <select
                      aria-label="Pilihan Lisensi OS"
                      className="form-select"
                      style={{ padding: '5px 8px', fontSize: '0.82rem' }}
                      value={rabOS}
                      onChange={(e) => setRabOS(e.target.value)}
                    >
                      <option value="FREE">Linux Komunitas / Non-RHEL (Gratis)</option>
                      <option value="RHEL">RedHat Enterprise Linux (Rp 185.000 / 2 Core)</option>
                    </select>
                  </td>
                  <td style={{ textAlign: 'right', fontWeight: 600 }}>{rabOsPacks}</td>
                  <td>Paket/VM</td>
                  <td style={{ textAlign: 'right' }}>{formatCurrencyIDR(rabOsUnit)}</td>
                  <td style={{ textAlign: 'right', fontWeight: 600, color: rabOsSub > 0 ? 'var(--accent-rose)' : 'var(--accent-emerald)' }}>{formatCurrencyIDR(rabOsSub)}</td>
                </tr>

                {/* 7. Biaya Operasional */}
                <tr>
                  <td>7</td>
                  <td><code style={{ fontWeight: 600 }}>MAN-CST</code></td>
                  <td style={{ fontWeight: 600 }}>Biaya Operasional (Engineer &amp; Ops)</td>
                  <td style={{ color: 'var(--text-muted)', fontSize: '0.82rem' }}>Dukungan operasional 24/7 (wajib per VM)</td>
                  <td style={{ textAlign: 'right', fontWeight: 600 }}>1</td>
                  <td>VM</td>
                  <td style={{ textAlign: 'right' }}>{formatCurrencyIDR(MASTER_RATES.manCostMonthly)}</td>
                  <td style={{ textAlign: 'right', fontWeight: 600, color: 'var(--text-main)' }}>{formatCurrencyIDR(rabManSub)}</td>
                </tr>

                {/* 8. Storage Backup */}
                <tr>
                  <td>8</td>
                  <td><code style={{ fontWeight: 600 }}>{rabBackupMode === 'COLD' ? 'BCK-CLD' : 'BCK-WRM'}</code></td>
                  <td style={{ fontWeight: 600 }}>Storage Backup</td>
                  <td>
                    <select
                      aria-label="Klasifikasi Storage Backup"
                      className="form-select"
                      style={{ padding: '5px 8px', fontSize: '0.82rem' }}
                      value={rabBackupMode}
                      onChange={(e) => setRabBackupMode(e.target.value)}
                    >
                      <option value="WARM">Backup Warm Storage (Rp 500/GB)</option>
                      <option value="COLD">Backup Cold Storage (Rp 250/GB)</option>
                      <option value="NONE">Tanpa Backup Storage (Rp 0)</option>
                    </select>
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    <input
                      type="number"
                      aria-label="Kuota Backup Storage (GB)"
                      min="0"
                      max="50000"
                      step="10"
                      disabled={rabBackupMode === 'NONE'}
                      className="form-input"
                      style={{ width: '88px', textAlign: 'right', padding: '5px 8px' }}
                      value={rabBackupMode === 'NONE' ? 0 : rabBackupGB}
                      onChange={(e) => setRabBackupGB(Math.max(0, parseInt(e.target.value, 10) || 0))}
                    />
                  </td>
                  <td>GB</td>
                  <td style={{ textAlign: 'right' }}>{formatCurrencyIDR(rabBackupRate)}</td>
                  <td style={{ textAlign: 'right', fontWeight: 600, color: 'var(--text-main)' }}>{formatCurrencyIDR(rabBackupSub)}</td>
                </tr>

                {/* 9. Paket Jaringan */}
                <tr>
                  <td>9</td>
                  <td><code style={{ fontWeight: 600 }}>{rabNetPkg}</code></td>
                  <td style={{ fontWeight: 600 }}>Paket Jaringan</td>
                  <td>
                    <select
                      aria-label="Pilihan Paket Jaringan"
                      className="form-select"
                      style={{ padding: '5px 8px', fontSize: '0.82rem' }}
                      value={rabNetPkg}
                      onChange={(e) => setRabNetPkg(e.target.value)}
                    >
                      <option value="NET-VLAN">Paket Internal / VLAN Saja (Rp 100.000/bln)</option>
                      <option value="NET-PUB">Paket IP Publik Tunggal (Rp 150.000/bln)</option>
                    </select>
                  </td>
                  <td style={{ textAlign: 'right', fontWeight: 600 }}>1</td>
                  <td>Paket</td>
                  <td style={{ textAlign: 'right' }}>{formatCurrencyIDR(rabNetUnit)}</td>
                  <td style={{ textAlign: 'right', fontWeight: 600, color: 'var(--text-main)' }}>{formatCurrencyIDR(rabNetSub)}</td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Unified Summary Strip */}
          <div className="stat-grid" style={{ marginBottom: 0 }}>
            <div className="stat-card">
              <div className="stat-lbl">Total Biaya Sewa Bulanan</div>
              <div className="stat-val" style={{ color: 'var(--navy-primary)' }}>{formatCurrencyIDR(rabTotalMonthly)}</div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
                Sekitar Rp {formatNumber(rabHourly, 2)} / jam (730 jam)
              </div>
            </div>

            <div className="stat-card">
              <div className="stat-lbl">Setup &amp; Hardening (OTC)</div>
              <div className="stat-val">{formatCurrencyIDR(rabSetupOTC)}</div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
                Sekali bayar di bulan ke-1 (OTC-STP)
              </div>
            </div>

            <div className="stat-card">
              <div className="stat-lbl">Total Bulan Pertama</div>
              <div className="stat-val">{formatCurrencyIDR(rabFirstMonth)}</div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
                Sewa bulan ke-1 + biaya setup
              </div>
            </div>

            <div className="stat-card">
              <div className="stat-lbl">Estimasi Biaya 1 Tahun</div>
              <div className="stat-val">{formatCurrencyIDR(rabOneYear)}</div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
                12 bulan sewa rutin + biaya setup
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 4: KALKULATOR PENAWARAN KHUSUS (HOST FISIK vs ALOKASI VM)     */}
      {/* ================================================================= */}
      {activeTab === 'host-compare' && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '16px', flexWrap: 'wrap', gap: '12px' }}>
            <div>
              <h2 style={{ fontSize: '1.04rem', fontWeight: 700, color: 'var(--text-main)' }}>
                Perbandingan Sewa Host Fisik vs Alokasi per Unit VM
              </h2>
              <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                Skenario: <strong style={{ color: 'var(--text-main)' }}>1 Host (52 Core, 392 GB RAM, 2.290 GB Storage)</strong> menampung <strong style={{ color: 'var(--text-main)' }}>8 VM</strong> (6 Tier Besar 8C/64G/700G dan 2 Tier Kecil 2C/4G/260G).
              </p>
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={resetHostCompareDefaults}>
              Reset Default
            </button>
          </div>

          {/* Interactive Parameter Controls */}
          <div className="glass-panel" style={{ padding: '16px 18px', marginBottom: '18px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))', gap: '14px' }}>
              <div>
                <label htmlFor="host-storage-type" className="form-label">Tipe Storage (STR-PRI)</label>
                <select id="host-storage-type" className="form-select" style={{ padding: '6px 10px', fontSize: '0.82rem' }} value={hostStorageType} onChange={(e) => setHostStorageType(e.target.value)}>
                  <option value="STR-HSATA">HDD SATA (7.2K): Rp 500/GB</option>
                  <option value="STR-HSAS">HDD SAS (10K/15K): Rp 800/GB</option>
                  <option value="STR-SSATA">SSD SATA (6Gbps): Rp 1.100/GB</option>
                  <option value="STR-SSAS">SSD SAS (12Gbps): Rp 1.400/GB</option>
                </select>
              </div>
              <div>
                <label htmlFor="host-os" className="form-label">Lisensi OS (LIC-RHEL / FREE)</label>
                <select id="host-os" className="form-select" style={{ padding: '6px 10px', fontSize: '0.82rem' }} value={hostOS} onChange={(e) => setHostOS(e.target.value)}>
                  <option value="RHEL">RedHat Enterprise Linux (Rp 185.000/2 Core)</option>
                  <option value="FREE">Linux Komunitas / Non-RHEL (Gratis)</option>
                </select>
              </div>
              <div>
                <label htmlFor="host-backup-mode" className="form-label">Klasifikasi Backup (BCK-STR)</label>
                <select id="host-backup-mode" className="form-select" style={{ padding: '6px 10px', fontSize: '0.82rem' }} value={hostBackupMode} onChange={(e) => setHostBackupMode(e.target.value)}>
                  <option value="WARM">Backup Warm Storage (Rp 500/GB)</option>
                  <option value="COLD">Backup Cold Storage (Rp 250/GB)</option>
                  <option value="NONE">Tanpa Backup (Rp 0)</option>
                </select>
              </div>
              <div>
                <label htmlFor="host-net-pkg" className="form-label">Paket Jaringan per VM (NET-PKG)</label>
                <select id="host-net-pkg" className="form-select" style={{ padding: '6px 10px', fontSize: '0.82rem' }} value={hostNetPkg} onChange={(e) => setHostNetPkg(e.target.value)}>
                  <option value="NET-VLAN">Paket Internal / VLAN Saja (Rp 100.000)</option>
                  <option value="NET-PUB">Paket IP Publik Tunggal (Rp 150.000)</option>
                </select>
              </div>
            </div>
          </div>

          {/* Unified Comparison Strip */}
          <div className="stat-grid" style={{ marginBottom: '20px' }}>
            <div className="stat-card">
              <div className="stat-lbl">Sewa Host Fisik / Bulan</div>
              <div className="stat-val" style={{ fontSize: '1.18rem', color: 'var(--navy-primary)' }}>
                {formatCurrencyIDR(hostTotalMonthly)}
              </div>
              <div style={{ fontSize: '0.74rem', color: 'var(--text-dim)' }}>1 host fisik (8 VM)</div>
            </div>
            <div className="stat-card">
              <div className="stat-lbl">Alokasi 8 VM / Bulan</div>
              <div className="stat-val" style={{ fontSize: '1.18rem' }}>
                {formatCurrencyIDR(vmAllocTotalMonthly)}
              </div>
              <div style={{ fontSize: '0.74rem', color: 'var(--text-dim)' }}>Penagihan terpisah per VM</div>
            </div>
            <div className="stat-card">
              <div className="stat-lbl">Selisih Hemat / Bulan</div>
              <div className="stat-val" style={{ fontSize: '1.18rem', color: 'var(--accent-emerald)' }}>
                {formatCurrencyIDR(monthlySavings)}
              </div>
              <div style={{ fontSize: '0.74rem', color: 'var(--text-dim)' }}>Skema host fisik</div>
            </div>
            <div className="stat-card">
              <div className="stat-lbl">Penghematan Kontrak 5 Tahun</div>
              <div className="stat-val" style={{ fontSize: '1.18rem', color: 'var(--accent-emerald)' }}>
                {formatCurrencyIDR(fiveYearSavings)}
              </div>
              <div style={{ fontSize: '0.74rem', color: 'var(--text-dim)' }}>60 bulan + setup awal</div>
            </div>
          </div>

          {/* BAGIAN A: BIAYA SEWA BERDASARKAN KAPASITAS FISIK HOST & 8 VM */}
          <div className="glass-panel" style={{ padding: 0, overflow: 'hidden', marginBottom: '20px' }}>
            <div className="section-header-bar">
              <span>A. Biaya Sewa Berdasarkan Kapasitas Fisik Host &amp; 8 VM</span>
              <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--navy-primary)' }}>
                {formatCurrencyIDR(hostTotalMonthly)} / bulan
              </span>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table>
                <thead>
                  <tr>
                    <th style={{ width: '48px' }}>No</th>
                    <th style={{ width: '105px' }}>Kode Item</th>
                    <th>Komponen Host / Layanan</th>
                    <th>Pilihan / Keterangan</th>
                    <th style={{ textAlign: 'right' }}>Kuantitas</th>
                    <th>Satuan</th>
                    <th style={{ textAlign: 'right' }}>Harga Satuan / Bln</th>
                    <th style={{ textAlign: 'right' }}>Subtotal / Bln</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    { no: 1, code: 'CMP-CPU', name: 'Kapasitas Fisik Host vCPU', note: 'Tetap 52 Core', qty: hostSpec.cpu, unit: 'Core', rate: MASTER_RATES.cpuMonthly, sub: hostCpuSub },
                    { no: 2, code: 'CMP-RAM', name: 'Kapasitas Fisik Host RAM', note: 'Tetap 392 GB RAM', qty: hostSpec.ramGB, unit: 'GB', rate: MASTER_RATES.ramMonthly, sub: hostRamSub },
                    { no: 3, code: 'STR-PRI', name: 'Kapasitas Fisik Host Storage', note: hostStorageInfo.shortName, qty: hostSpec.storageGB, unit: 'GB', rate: hostStorageInfo.monthly, sub: hostStorageSub },
                    { no: 4, code: 'VRT-CST', name: 'Biaya Virtualisasi (Host)', note: 'Mengikuti kapasitas Core host', qty: hostSpec.cpu, unit: 'Core', rate: MASTER_RATES.virtMonthly, sub: hostVirtSub },
                    { no: 5, code: hostOS === 'RHEL' ? 'LIC-RHEL' : 'LIC-FREE', name: 'Lisensi OS', note: hostOS === 'RHEL' ? 'RedHat Enterprise Linux (RHEL)' : 'Linux Komunitas (Gratis)', qty: hostOsPacks, unit: 'Paket/VM', rate: hostOsUnit, sub: hostOsSub },
                    { no: 6, code: 'MAN-CST', name: 'Biaya Operasional (Engineer & Ops)', note: 'Tetap untuk 8 VM', qty: hostSpec.totalVMs, unit: 'VM', rate: MASTER_RATES.manCostMonthly, sub: hostManSub },
                    { no: 7, code: hostBackupMode === 'COLD' ? 'BCK-CLD' : 'BCK-WRM', name: 'Storage Backup', note: hostBackupMode === 'WARM' ? 'Backup Warm Storage' : hostBackupMode === 'COLD' ? 'Backup Cold Storage' : 'Tanpa Backup', qty: hostBackupMode === 'NONE' ? 0 : hostSpec.storageGB, unit: 'GB', rate: hostBackupRate, sub: hostBackupSub },
                    { no: 8, code: hostNetPkg, name: 'Paket Jaringan (Tiap VM)', note: hostNetPkg === 'NET-PUB' ? 'Paket IP Publik Tunggal' : 'Paket Internal / VLAN Saja', qty: hostSpec.totalVMs, unit: 'Paket', rate: hostNetRate, sub: hostNetSub },
                  ].map((r) => (
                    <tr key={r.no}>
                      <td>{r.no}</td>
                      <td><code style={{ fontWeight: 600 }}>{r.code}</code></td>
                      <td style={{ fontWeight: 600 }}>{r.name}</td>
                      <td style={{ color: 'var(--text-muted)', fontSize: '0.82rem' }}>{r.note}</td>
                      <td style={{ textAlign: 'right', fontWeight: 600 }}>{formatNumber(r.qty, 0)}</td>
                      <td>{r.unit}</td>
                      <td style={{ textAlign: 'right' }}>{formatCurrencyIDR(r.rate)}</td>
                      <td style={{ textAlign: 'right', fontWeight: 600, color: 'var(--navy-primary)' }}>{formatCurrencyIDR(r.sub)}</td>
                    </tr>
                  ))}
                  <tr style={{ background: 'var(--bg-surface)', fontWeight: 600 }}>
                    <td colSpan="7">Total Biaya Sewa Host / Bulan</td>
                    <td style={{ textAlign: 'right', color: 'var(--navy-primary)', fontSize: '0.92rem' }}>{formatCurrencyIDR(hostTotalMonthly)}</td>
                  </tr>
                  <tr>
                    <td colSpan="7" style={{ color: 'var(--text-muted)', fontWeight: 500 }}>Biaya Instalasi &amp; Setup Awal (8 VM), Sekali Bayar di Bulan ke-1</td>
                    <td style={{ textAlign: 'right', color: 'var(--text-main)', fontWeight: 600 }}>{formatCurrencyIDR(hostSetupOTC)}</td>
                  </tr>
                  <tr>
                    <td colSpan="7">Total Biaya Sewa Host 1 Tahun (12 Bulan Sewa Rutin)</td>
                    <td style={{ textAlign: 'right', fontWeight: 600 }}>{formatCurrencyIDR(host1YrRoutine)}</td>
                  </tr>
                  <tr style={{ background: 'var(--bg-dark)' }}>
                    <td colSpan="7" style={{ fontWeight: 600 }}>Total Biaya Host Tahun Pertama (12 Bulan Sewa + Biaya Setup 8 VM)</td>
                    <td style={{ textAlign: 'right', fontWeight: 700, color: 'var(--text-main)' }}>{formatCurrencyIDR(host1YrWithSetup)}</td>
                  </tr>
                  <tr>
                    <td colSpan="7">Total Biaya Sewa Host 5 Tahun (60 Bulan Sewa Rutin)</td>
                    <td style={{ textAlign: 'right', fontWeight: 600 }}>{formatCurrencyIDR(host5YrRoutine)}</td>
                  </tr>
                  <tr style={{ background: 'var(--bg-surface)' }}>
                    <td colSpan="7" style={{ fontWeight: 700, color: 'var(--text-main)' }}>Total Kontrak Host 5 Tahun (60 Bulan Sewa + Biaya Setup 8 VM)</td>
                    <td style={{ textAlign: 'right', fontWeight: 700, color: 'var(--navy-primary)', fontSize: '0.94rem' }}>{formatCurrencyIDR(host5YrWithSetup)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* BAGIAN B: RINCIAN BIAYA SEWA PER UNIT VM */}
          <div className="glass-panel" style={{ padding: 0, overflow: 'hidden' }}>
            <div className="section-header-bar">
              <span>B. Rincian Biaya Sewa per Unit VM (Berdasarkan Spesifikasi Alokasi)</span>
              <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-main)' }}>
                {formatCurrencyIDR(vmAllocTotalMonthly)} / bulan
              </span>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table>
                <thead>
                  <tr>
                    <th style={{ width: '48px' }}>No</th>
                    <th>Tipe VM</th>
                    <th style={{ textAlign: 'center' }}>Jumlah Unit</th>
                    <th>Spesifikasi per VM</th>
                    <th style={{ textAlign: 'right' }}>Biaya Resource / VM</th>
                    <th style={{ textAlign: 'right' }}>Biaya Layanan / VM</th>
                    <th style={{ textAlign: 'right' }}>Total / 1 VM / Bln</th>
                    <th style={{ textAlign: 'right' }}>Subtotal / Bln (Semua Unit)</th>
                  </tr>
                </thead>
                <tbody>
                  {hostVMRows.map((row, idx) => (
                    <tr key={row.id}>
                      <td>{idx + 1}</td>
                      <td style={{ fontWeight: 700 }}>{row.label}</td>
                      <td style={{ textAlign: 'center', fontWeight: 600 }}>{row.units}</td>
                      <td style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                        {row.cpu} Core, {row.ramGB} GB RAM, {row.storageGB} GB Storage
                      </td>
                      <td style={{ textAlign: 'right' }}>{formatCurrencyIDR(row.resPerVM)}</td>
                      <td style={{ textAlign: 'right' }}>{formatCurrencyIDR(row.svcPerVM)}</td>
                      <td style={{ textAlign: 'right', fontWeight: 600, color: 'var(--navy-primary)' }}>{formatCurrencyIDR(row.totalPerVM)}</td>
                      <td style={{ textAlign: 'right', fontWeight: 700, color: 'var(--text-main)' }}>{formatCurrencyIDR(row.subtotalAllUnits)}</td>
                    </tr>
                  ))}
                  <tr style={{ background: 'var(--bg-surface)', fontWeight: 600 }}>
                    <td colSpan="7">Total Estimasi Biaya per Alokasi VM / Bulan (8 VM)</td>
                    <td style={{ textAlign: 'right', color: 'var(--navy-primary)', fontSize: '0.92rem' }}>{formatCurrencyIDR(vmAllocTotalMonthly)}</td>
                  </tr>
                  <tr>
                    <td colSpan="7" style={{ color: 'var(--text-muted)', fontWeight: 500 }}>Biaya Instalasi &amp; Setup Awal (8 VM), Sekali Bayar di Bulan ke-1</td>
                    <td style={{ textAlign: 'right', color: 'var(--text-main)', fontWeight: 600 }}>{formatCurrencyIDR(vmAllocSetupOTC)}</td>
                  </tr>
                  <tr>
                    <td colSpan="7">Total Biaya per Alokasi VM 1 Tahun (12 Bulan Sewa Rutin)</td>
                    <td style={{ textAlign: 'right', fontWeight: 600 }}>{formatCurrencyIDR(vmAlloc1YrRoutine)}</td>
                  </tr>
                  <tr style={{ background: 'var(--bg-dark)' }}>
                    <td colSpan="7" style={{ fontWeight: 600 }}>Total Biaya per Alokasi VM Tahun Pertama (12 Bulan Sewa + Setup 8 VM)</td>
                    <td style={{ textAlign: 'right', fontWeight: 700, color: 'var(--text-main)' }}>{formatCurrencyIDR(vmAlloc1YrWithSetup)}</td>
                  </tr>
                  <tr>
                    <td colSpan="7">Total Biaya per Alokasi VM 5 Tahun (60 Bulan Sewa Rutin)</td>
                    <td style={{ textAlign: 'right', fontWeight: 600 }}>{formatCurrencyIDR(vmAlloc5YrRoutine)}</td>
                  </tr>
                  <tr style={{ background: '#fef2f2' }}>
                    <td colSpan="7" style={{ fontWeight: 700, color: 'var(--accent-rose)' }}>Total Kontrak per Alokasi VM 5 Tahun (60 Bulan Sewa + Setup 8 VM)</td>
                    <td style={{ textAlign: 'right', fontWeight: 700, color: 'var(--accent-rose)', fontSize: '0.94rem' }}>{formatCurrencyIDR(vmAlloc5YrWithSetup)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
