import React, { useState, useEffect } from 'react';
import {
  Receipt,
  Sliders,
  RefreshCw,
  FileText,
  CheckCircle2,
  Server,
  Calculator,
  Download,
  Layers,
  RotateCcw,
  TrendingDown,
} from 'lucide-react';
import { api } from '../api/client';
import {
  HOURS_PER_MONTH,
  MASTER_RATES,
  TIER_DEFINITIONS,
  getTierDefinition,
  COMPUTE_STORAGE_CATALOG,
  SERVICES_LICENSE_CATALOG,
  RAB_CUSTOM_DEFAULTS,
  TDPIS_DEFAULT_SCENARIO,
  formatCurrencyIDR,
  formatNumber,
} from '../constants/pricingCatalog';

export default function BillingPreview({ user, onNavigateRates }) {
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activeTab, setActiveTab] = useState('vms'); // 'vms' | 'catalog' | 'calculator' | 'tdpis'

  // TAB 3: Kalkulator RAB Custom per VM (default persis Spreadsheet)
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

  // TAB 4: Kalkulator Penawaran Khusus — Tier TDPIS (default persis Spreadsheet)
  const [tdpisStorageType, setTdpisStorageType] = useState(TDPIS_DEFAULT_SCENARIO.storageType);
  const [tdpisOS, setTdpisOS] = useState(TDPIS_DEFAULT_SCENARIO.osType); // 'RHEL' | 'FREE'
  const [tdpisBackupMode, setTdpisBackupMode] = useState(TDPIS_DEFAULT_SCENARIO.backupMode); // 'WARM' | 'COLD' | 'NONE'
  const [tdpisNetPkg, setTdpisNetPkg] = useState(TDPIS_DEFAULT_SCENARIO.networkPkg); // 'NET-VLAN' | 'NET-PUB'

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

  const resetTDPISDefaults = () => {
    setTdpisStorageType(TDPIS_DEFAULT_SCENARIO.storageType);
    setTdpisOS(TDPIS_DEFAULT_SCENARIO.osType);
    setTdpisBackupMode(TDPIS_DEFAULT_SCENARIO.backupMode);
    setTdpisNetPkg(TDPIS_DEFAULT_SCENARIO.networkPkg);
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
      'Man Cost/Bln',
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
  // PERHITUNGAN TAB 4: TIER TDPIS (HOST FISIK vs ALOKASI 8 VM)
  // =====================================================================
  const hostSpec = TDPIS_DEFAULT_SCENARIO.host;
  const tdpisStorageInfo = MASTER_RATES.storageRates[tdpisStorageType] || MASTER_RATES.storageRates['STR-SSATA'];
  const tdpisBackupRate = tdpisBackupMode === 'WARM' ? MASTER_RATES.backupWarmPerGB : tdpisBackupMode === 'COLD' ? MASTER_RATES.backupColdPerGB : 0;
  const tdpisNetRate = tdpisNetPkg === 'NET-PUB' ? MASTER_RATES.netPubMonthly : MASTER_RATES.netVlanMonthly;

  // A. Kapasitas Fisik Host & 8 VM
  const hostCpuSub = hostSpec.cpu * MASTER_RATES.cpuMonthly;
  const hostRamSub = hostSpec.ramGB * MASTER_RATES.ramMonthly;
  const hostStorageSub = hostSpec.storageGB * tdpisStorageInfo.monthly;
  const hostVirtSub = hostSpec.cpu * MASTER_RATES.virtMonthly;
  const hostOsPacks = tdpisOS === 'RHEL' ? Math.ceil(hostSpec.cpu / 2) : hostSpec.totalVMs;
  const hostOsUnit = tdpisOS === 'RHEL' ? MASTER_RATES.rhelPer2CoreMonthly : 0;
  const hostOsSub = tdpisOS === 'RHEL' ? hostOsPacks * MASTER_RATES.rhelPer2CoreMonthly : 0;
  const hostManSub = hostSpec.totalVMs * MASTER_RATES.manCostMonthly;
  const hostBackupSub = tdpisBackupMode === 'NONE' ? 0 : hostSpec.storageGB * tdpisBackupRate;
  const hostNetSub = hostSpec.totalVMs * tdpisNetRate;

  const hostTotalMonthly =
    hostCpuSub + hostRamSub + hostStorageSub + hostVirtSub + hostOsSub + hostManSub + hostBackupSub + hostNetSub;
  const hostSetupOTC = hostSpec.totalVMs * MASTER_RATES.setupFeeOTC;
  const host1YrRoutine = hostTotalMonthly * 12;
  const host1YrWithSetup = host1YrRoutine + hostSetupOTC;
  const host5YrRoutine = hostTotalMonthly * 60;
  const host5YrWithSetup = host5YrRoutine + hostSetupOTC;

  // B. Rincian Biaya Sewa per Unit VM (6 VM Besar + 2 VM Kecil)
  const tdpisVMRows = TDPIS_DEFAULT_SCENARIO.vmTypes.map((vt) => {
    const resPerVM =
      vt.cpu * MASTER_RATES.cpuMonthly +
      vt.ramGB * MASTER_RATES.ramMonthly +
      vt.storageGB * tdpisStorageInfo.monthly;
    const osPerVM = tdpisOS === 'RHEL' ? Math.ceil(vt.cpu / 2) * MASTER_RATES.rhelPer2CoreMonthly : 0;
    const virtPerVM = vt.cpu * MASTER_RATES.virtMonthly;
    const manPerVM = MASTER_RATES.manCostMonthly;
    const backupPerVM = tdpisBackupMode === 'NONE' ? 0 : vt.storageGB * tdpisBackupRate;
    const netPerVM = tdpisNetRate;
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

  const vmAllocTotalMonthly = tdpisVMRows.reduce((acc, r) => acc + r.subtotalAllUnits, 0);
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
      <div style={{ marginBottom: '24px', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '14px' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <h1 style={{ fontSize: '1.3rem', fontWeight: 600, color: 'var(--text-main)' }}>
              Laporan Billing &amp; Master Rate Card IaaS
            </h1>
            <span
              style={{
                fontSize: '0.8rem',
                background: activeTierDef.bg,
                color: activeTierDef.color,
                border: `1px solid ${activeTierDef.border}`,
                padding: '3px 10px',
                borderRadius: '6px',
                fontWeight: 700,
                display: 'flex',
                alignItems: 'center',
                gap: '5px',
              }}
            >
              <CheckCircle2 size={13} />
              <span>{activeTierDef.name}</span>
            </span>
            <span style={{ fontSize: '0.75rem', background: '#f1f5f9', color: '#475569', padding: '3px 8px', borderRadius: '4px', fontWeight: 600 }}>
              Acuan {hoursBaseline} Jam/Bulan • Netto (Bebas Pajak)
            </span>
          </div>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.92rem', marginTop: '4px' }}>
            Skema Master Rate Card, Kalkulator RAB Custom per VM, dan Penawaran Khusus Tier TDPIS (Host Fisik vs Alokasi VM).
          </p>
        </div>

        <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={exportToCSV}
            disabled={!report?.vms || report.vms.length === 0}
            style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
          >
            <Download size={13} />
            <span>Ekspor CSV</span>
          </button>

          {isAdmin && onNavigateRates && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={onNavigateRates}
              style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
            >
              <Sliders size={13} />
              <span>Kelola Tarif</span>
            </button>
          )}

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={loadBilling}
            disabled={loading}
            style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
          >
            <RefreshCw size={13} className={loading ? 'spin' : ''} />
            <span>Segarkan</span>
          </button>
        </div>
      </div>

      {error && (
        <div style={{ background: '#fef2f2', border: '1px solid #fecaca', padding: '12px 16px', borderRadius: '10px', color: '#dc2626', fontSize: '0.88rem', marginBottom: '22px' }}>
          {error}
        </div>
      )}

      {/* Navigation Tabs */}
      <div style={{ display: 'flex', gap: '6px', borderBottom: '1px solid var(--border-subtle)', marginBottom: '22px', flexWrap: 'wrap' }}>
        {[
          { id: 'vms', label: `Tagihan Virtual Machine (${report?.total_vms || 0})`, icon: Receipt },
          { id: 'catalog', label: 'Master Rate Card', icon: FileText },
          { id: 'calculator', label: 'Kalkulator RAB Custom per VM', icon: Calculator },
          { id: 'tdpis', label: 'Tier TDPIS (Host vs VM)', icon: Server },
        ].map((tab) => {
          const IconComp = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              style={{
                padding: '10px 16px',
                border: 'none',
                background: 'none',
                fontSize: '0.86rem',
                fontWeight: 700,
                cursor: 'pointer',
                color: active ? 'var(--ocean-blue)' : 'var(--text-muted)',
                borderBottom: active ? '2px solid var(--ocean-blue)' : '2px solid transparent',
                display: 'flex',
                alignItems: 'center',
                gap: '7px',
              }}
            >
              <IconComp size={15} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* ================================================================= */}
      {/* TAB 1: TAGIHAN PER VIRTUAL MACHINE                                */}
      {/* ================================================================= */}
      {activeTab === 'vms' && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: '16px', marginBottom: '24px' }}>
            <div className="glass-panel" style={{ padding: '18px' }}>
              <div style={{ color: 'var(--text-muted)', fontSize: '0.8rem', fontWeight: 600, marginBottom: '6px' }}>
                TOTAL BIAYA BULANAN ({hoursBaseline} JAM)
              </div>
              <div style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--ocean-blue)' }}>
                {formatCurrencyIDR(report?.total_monthly || 0)}
              </div>
              <div style={{ fontSize: '0.75rem', color: '#059669', marginTop: '4px', fontWeight: 600 }}>
                ≈ {formatCurrencyIDR(report?.total_hourly || 0, 2)} / jam
              </div>
            </div>

            <div className="glass-panel" style={{ padding: '18px' }}>
              <div style={{ color: 'var(--text-muted)', fontSize: '0.8rem', fontWeight: 600, marginBottom: '6px' }}>
                TOTAL ALOKASI COMPUTE
              </div>
              <div style={{ fontSize: '1.25rem', fontWeight: 700, color: '#1e3a8a' }}>
                {report?.total_cpu_cores || 0} vCPU
              </div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '4px' }}>
                RAM: <strong>{report?.total_ram_gb || 0} GB</strong> ECC Memory
              </div>
            </div>

            <div className="glass-panel" style={{ padding: '18px' }}>
              <div style={{ color: 'var(--text-muted)', fontSize: '0.8rem', fontWeight: 600, marginBottom: '6px' }}>
                TOTAL STORAGE VOLUME
              </div>
              <div style={{ fontSize: '1.25rem', fontWeight: 700, color: '#b45309' }}>
                {report?.total_disk_gb || 0} GB
              </div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '4px' }}>
                Tipe: <strong>{report?.rates?.storage_type || 'STR-SSATA'}</strong>
              </div>
            </div>

            <div className="glass-panel" style={{ padding: '18px' }}>
              <div style={{ color: 'var(--text-muted)', fontSize: '0.8rem', fontWeight: 600, marginBottom: '6px' }}>
                SETUP &amp; HARDENING (OTC-STP)
              </div>
              <div style={{ fontSize: '1.25rem', fontWeight: 700, color: '#475569' }}>
                {formatCurrencyIDR(report?.total_setup_otc || 0)}
              </div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '4px' }}>
                Rp 250.000 / VM (1x di awal)
              </div>
            </div>
          </div>

          {/* Active Rate Banner */}
          {report?.rates && (
            <div className="glass-panel" style={{ padding: '14px 20px', marginBottom: '22px', background: '#f8fafc', borderLeft: '4px solid var(--ocean-blue)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Receipt size={16} style={{ color: 'var(--ocean-blue)' }} />
                  <span style={{ fontSize: '0.84rem', fontWeight: 700, color: 'var(--text-main)' }}>
                    Tarif Aktif ({activeTierDef.name}):
                  </span>
                </div>
                <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap', fontSize: '0.8rem' }}>
                  <span style={{ color: '#1e3a8a', fontWeight: 600 }}>
                    vCPU: <strong>{formatCurrencyIDR(Math.round(report.rates.cpu_rate_hourly * hoursBaseline))}</strong>/bln
                  </span>
                  <span style={{ color: '#059669', fontWeight: 600 }}>
                    RAM: <strong>{formatCurrencyIDR(Math.round(report.rates.ram_rate_hourly * hoursBaseline))}</strong>/GB/bln
                  </span>
                  <span style={{ color: '#b45309', fontWeight: 600 }}>
                    Storage ({report.rates.storage_type}): <strong>{formatCurrencyIDR(Math.round(report.rates.storage_rate_hourly * hoursBaseline))}</strong>/GB/bln
                  </span>
                  <span style={{ color: '#7c3aed', fontWeight: 600 }}>
                    VRT: <strong>{formatCurrencyIDR(report.rates.virt_rate_monthly)}</strong>/core
                  </span>
                  <span style={{ color: '#0284c7', fontWeight: 600 }}>
                    Man Cost: <strong>{formatCurrencyIDR(report.rates.man_cost_monthly)}</strong>/VM
                  </span>
                  <span style={{ color: '#0f766e', fontWeight: 600 }}>
                    Jaringan: <strong>{formatCurrencyIDR(report.rates.bandwidth_monthly)}</strong>/VM
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* VM Table */}
          <div className="glass-panel" style={{ padding: '0', overflow: 'hidden' }}>
            <div style={{ overflowX: 'auto' }}>
              <table className="table" style={{ width: '100%', marginBottom: 0 }}>
                <thead>
                  <tr>
                    <th>Virtual Machine</th>
                    <th>Spesifikasi</th>
                    <th>Biaya Compute</th>
                    <th>Biaya Storage</th>
                    <th>VRT, Man Cost, Jaringan &amp; Backup</th>
                    <th style={{ textAlign: 'right' }}>Total / Jam</th>
                    <th style={{ textAlign: 'right' }}>Total / Bulan</th>
                  </tr>
                </thead>
                <tbody>
                  {!report?.vms || report.vms.length === 0 ? (
                    <tr>
                      <td colSpan="7" style={{ textAlign: 'center', padding: '36px', color: 'var(--text-muted)' }}>
                        Belum ada virtual machine terdaftar untuk skema billing saat ini.
                      </td>
                    </tr>
                  ) : (
                    report.vms.map((vm) => (
                      <tr key={vm.vm_id}>
                        <td>
                          <div style={{ fontWeight: 700, color: 'var(--text-main)', fontSize: '0.88rem' }}>{vm.vm_name}</div>
                          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                            {vm.cluster_name} • {vm.node_name}
                          </div>
                          <div style={{ fontSize: '0.72rem', color: '#1e3a8a', fontWeight: 600, marginTop: '2px' }}>
                            User: {vm.assigned_user_name || 'Fleet'}
                          </div>
                        </td>
                        <td>
                          <div style={{ fontSize: '0.82rem', fontWeight: 600 }}>
                            {vm.cpu_cores} vCPU • {Math.round(vm.ram_mb / 1024)} GB RAM
                          </div>
                          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                            Disk: {vm.disk_gb} GB ({report?.rates?.storage_type || 'STR-SSATA'})
                          </div>
                        </td>
                        <td>
                          <div style={{ fontSize: '0.82rem', fontWeight: 600, color: '#1e3a8a' }}>
                            {formatCurrencyIDR(Math.round((vm.cpu_cost_hourly + vm.ram_cost_hourly) * hoursBaseline))} / bln
                          </div>
                          <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                            vCPU: {formatCurrencyIDR(Math.round(vm.cpu_cost_hourly * hoursBaseline))} • RAM: {formatCurrencyIDR(Math.round(vm.ram_cost_hourly * hoursBaseline))}
                          </div>
                        </td>
                        <td>
                          <div style={{ fontSize: '0.82rem', fontWeight: 600, color: '#b45309' }}>
                            {formatCurrencyIDR(Math.round(vm.storage_cost_hourly * hoursBaseline))} / bln
                          </div>
                          <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                            Rp {formatNumber(vm.storage_cost_hourly, 2)} / jam
                          </div>
                        </td>
                        <td>
                          <div style={{ fontSize: '0.82rem', fontWeight: 600, color: '#7c3aed' }}>
                            {formatCurrencyIDR(Math.round(((vm.virt_cost_hourly || 0) + (vm.man_cost_hourly || 0) + (vm.bandwidth_cost_hourly || 0)) * hoursBaseline))} / bln
                          </div>
                          <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                            VRT: {formatCurrencyIDR(Math.round((vm.virt_cost_hourly || 0) * hoursBaseline))} • Man &amp; Net: {formatCurrencyIDR(Math.round(((vm.man_cost_hourly || 0) + (vm.bandwidth_cost_hourly || 0)) * hoursBaseline))}
                            {vm.backup_mode && vm.backup_mode !== 'NONE' && (
                              <div style={{ fontSize: '0.72rem', color: vm.backup_mode === 'WARM' ? '#d97706' : '#0284c7', fontWeight: 700, marginTop: '3px' }}>
                                + Backup {vm.backup_mode === 'COLD' ? 'BCK-CLD (Rp 250/GB)' : 'BCK-WRM (Rp 500/GB)'} • {vm.backup_quota_gb || vm.disk_gb} GB: {formatCurrencyIDR(vm.backup_cost_monthly || 0)}/bln
                              </div>
                            )}
                          </div>
                        </td>
                        <td style={{ textAlign: 'right', fontWeight: 600, color: 'var(--text-muted)' }}>
                          Rp {formatNumber(vm.total_hourly, 2)}
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <div style={{ fontSize: '0.95rem', fontWeight: 800, color: 'var(--ocean-blue)' }}>
                            {formatCurrencyIDR(vm.total_monthly)}
                          </div>
                          <div style={{ fontSize: '0.7rem', color: '#64748b' }}>
                            Setup (OTC): {formatCurrencyIDR(vm.setup_fee_otc || MASTER_RATES.setupFeeOTC)} (1x)
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* ================================================================= */}
      {/* TAB 2: DAFTAR HARGA SATUAN SEWA SERVER (MASTER RATE CARD)         */}
      {/* ================================================================= */}
      {activeTab === 'catalog' && (
        <div>
          <div style={{ marginBottom: '20px' }}>
            <h2 style={{ fontSize: '1.15rem', fontWeight: 800, color: 'var(--text-main)' }}>
              DAFTAR HARGA SATUAN SEWA SERVER (MASTER RATE CARD)
            </h2>
            <p style={{ fontSize: '0.84rem', color: 'var(--text-muted)', marginTop: '2px' }}>
              Acuan Tarif Bulanan &amp; Per Jam (730 Jam/Bulan) — Harga Netto (Bebas Pajak)
            </p>
          </div>

          {/* 1. Komponen Utama (Compute & Storage) */}
          <div className="glass-panel" style={{ padding: '0', overflow: 'hidden', marginBottom: '24px' }}>
            <div style={{ background: '#1e3a8a', color: '#ffffff', padding: '13px 20px', fontWeight: 800, fontSize: '0.9rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>1. Komponen Utama (Compute &amp; Storage)</span>
              <span style={{ fontSize: '0.74rem', background: 'rgba(255,255,255,0.2)', padding: '2px 8px', borderRadius: '4px' }}>
                730 Jam / Bulan
              </span>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table className="table" style={{ width: '100%', marginBottom: 0 }}>
                <thead>
                  <tr style={{ background: '#f8fafc' }}>
                    <th style={{ width: '115px' }}>Kode Item</th>
                    <th>Komponen Resource</th>
                    <th>Satuan</th>
                    <th>Spesifikasi Teknis &amp; Peruntukan</th>
                    <th style={{ textAlign: 'right' }}>Harga Sewa / Jam</th>
                    <th style={{ textAlign: 'right' }}>Harga Sewa / Bulan</th>
                    <th style={{ textAlign: 'right' }}>Ekuivalen / TB / Bulan</th>
                  </tr>
                </thead>
                <tbody>
                  {COMPUTE_STORAGE_CATALOG.map((item) => (
                    <tr key={item.code}>
                      <td>
                        <span style={{ fontFamily: 'monospace', fontWeight: 700, fontSize: '0.8rem', background: '#f1f5f9', padding: '3px 7px', borderRadius: '4px', color: '#1e3a8a' }}>
                          {item.code}
                        </span>
                      </td>
                      <td style={{ fontWeight: 700, color: 'var(--text-main)', fontSize: '0.85rem' }}>{item.name}</td>
                      <td style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>{item.unit}</td>
                      <td style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>{item.spec}</td>
                      <td style={{ textAlign: 'right', fontFamily: 'monospace', fontSize: '0.82rem', color: '#334155' }}>
                        Rp {formatNumber(item.hourly, 2)}
                      </td>
                      <td style={{ textAlign: 'right', fontWeight: 700, color: '#1e3a8a' }}>
                        {formatCurrencyIDR(item.monthly)}
                      </td>
                      <td style={{ textAlign: 'right', fontWeight: 600, color: item.perTBMonthly ? '#b45309' : '#94a3b8' }}>
                        {item.perTBMonthly ? formatCurrencyIDR(item.perTBMonthly) : '-'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* 2. Komponen Layanan, Virtualisasi, Man Cost, Lisensi OS, Backup & Jaringan */}
          <div className="glass-panel" style={{ padding: '0', overflow: 'hidden' }}>
            <div style={{ background: '#0f172a', color: '#ffffff', padding: '13px 20px', fontWeight: 800, fontSize: '0.9rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>2. Komponen Layanan, Virtualisasi, Man Cost, Lisensi OS, Backup &amp; Jaringan</span>
              <span style={{ fontSize: '0.74rem', background: 'rgba(255,255,255,0.2)', padding: '2px 8px', borderRadius: '4px' }}>
                Harga Netto
              </span>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table className="table" style={{ width: '100%', marginBottom: 0 }}>
                <thead>
                  <tr style={{ background: '#f8fafc' }}>
                    <th style={{ width: '115px' }}>Kode Item</th>
                    <th>Komponen Layanan / Lisensi</th>
                    <th>Satuan</th>
                    <th>Detail Cakupan Layanan &amp; Ketentuan</th>
                    <th>Skema Tagihan</th>
                    <th style={{ textAlign: 'right' }}>Harga Sewa / Bulan</th>
                    <th>Keterangan</th>
                  </tr>
                </thead>
                <tbody>
                  {SERVICES_LICENSE_CATALOG.map((item) => (
                    <tr key={item.code}>
                      <td>
                        <span style={{ fontFamily: 'monospace', fontWeight: 700, fontSize: '0.8rem', background: '#f1f5f9', padding: '3px 7px', borderRadius: '4px', color: '#0f172a' }}>
                          {item.code}
                        </span>
                      </td>
                      <td style={{ fontWeight: 700, color: 'var(--text-main)', fontSize: '0.85rem' }}>{item.name}</td>
                      <td style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>{item.unit}</td>
                      <td style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>{item.coverage}</td>
                      <td>
                        <span
                          style={{
                            fontSize: '0.73rem',
                            fontWeight: 700,
                            padding: '2px 8px',
                            borderRadius: '999px',
                            background: item.isOTC ? '#fef3c7' : '#eff6ff',
                            color: item.isOTC ? '#92400e' : '#1e3a8a',
                          }}
                        >
                          {item.scheme}
                        </span>
                      </td>
                      <td style={{ textAlign: 'right', fontWeight: 700, color: item.monthly === 0 ? '#059669' : '#1e3a8a' }}>
                        {item.monthly === 0 ? 'Rp 0' : formatCurrencyIDR(item.monthly)}
                      </td>
                      <td style={{ fontSize: '0.8rem', color: '#475569' }}>{item.note}</td>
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
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '18px', flexWrap: 'wrap', gap: '10px' }}>
            <div>
              <h2 style={{ fontSize: '1.12rem', fontWeight: 800, color: 'var(--text-main)' }}>
                KALKULATOR PENAWARAN SEWA SERVER (RAB CUSTOM PER VM)
              </h2>
              <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                Pilih tipe/klasifikasi layanan pada dropdown dan atur kuantitas pesanan sesuai kebutuhan VM.
              </p>
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={resetRABDefaults} style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <RotateCcw size={13} />
              <span>Reset Default Spreadsheet</span>
            </button>
          </div>

          <div className="glass-panel" style={{ padding: '0', overflow: 'hidden', marginBottom: '20px' }}>
            <div style={{ overflowX: 'auto' }}>
              <table className="table" style={{ width: '100%', marginBottom: 0 }}>
                <thead>
                  <tr style={{ background: '#1e3a8a', color: '#ffffff' }}>
                    <th style={{ color: '#fff', width: '48px' }}>No</th>
                    <th style={{ color: '#fff', width: '105px' }}>Kode Item</th>
                    <th style={{ color: '#fff' }}>Komponen / Layanan Sewa</th>
                    <th style={{ color: '#fff', minWidth: '220px' }}>Pilihan Tipe / Klasifikasi</th>
                    <th style={{ color: '#fff', width: '110px', textAlign: 'right' }}>Kuantitas</th>
                    <th style={{ color: '#fff', width: '90px' }}>Satuan</th>
                    <th style={{ color: '#fff', textAlign: 'right' }}>Harga Satuan / Bln</th>
                    <th style={{ color: '#fff', textAlign: 'right' }}>Subtotal / Bln</th>
                  </tr>
                </thead>
                <tbody>
                  {/* 1. CPU */}
                  <tr>
                    <td>1</td>
                    <td><code style={{ fontWeight: 700 }}>CMP-CPU</code></td>
                    <td style={{ fontWeight: 600 }}>Compute vCPU (Processor Core)</td>
                    <td style={{ color: 'var(--text-muted)', fontSize: '0.82rem' }}>Dedicated Thread Xeon/EPYC</td>
                    <td style={{ textAlign: 'right' }}>
                      <input type="number" min="1" max="128" className="form-input" style={{ width: '88px', textAlign: 'right', padding: '5px 8px', background: '#fefce8' }} value={rabCpu} onChange={(e) => setRabCpu(Math.max(1, parseInt(e.target.value, 10) || 1))} />
                    </td>
                    <td>Core</td>
                    <td style={{ textAlign: 'right' }}>{formatCurrencyIDR(MASTER_RATES.cpuMonthly)}</td>
                    <td style={{ textAlign: 'right', fontWeight: 700, color: '#1e3a8a' }}>{formatCurrencyIDR(rabCpuSub)}</td>
                  </tr>

                  {/* 2. RAM */}
                  <tr>
                    <td>2</td>
                    <td><code style={{ fontWeight: 700 }}>CMP-RAM</code></td>
                    <td style={{ fontWeight: 600 }}>Memory vRAM (ECC Server RAM)</td>
                    <td style={{ color: 'var(--text-muted)', fontSize: '0.82rem' }}>DDR4/DDR5 ECC Registered</td>
                    <td style={{ textAlign: 'right' }}>
                      <input type="number" min="1" max="1024" className="form-input" style={{ width: '88px', textAlign: 'right', padding: '5px 8px', background: '#fefce8' }} value={rabRamGB} onChange={(e) => setRabRamGB(Math.max(1, parseInt(e.target.value, 10) || 1))} />
                    </td>
                    <td>GB</td>
                    <td style={{ textAlign: 'right' }}>{formatCurrencyIDR(MASTER_RATES.ramMonthly)}</td>
                    <td style={{ textAlign: 'right', fontWeight: 700, color: '#1e3a8a' }}>{formatCurrencyIDR(rabRamSub)}</td>
                  </tr>

                  {/* 3. Primary Storage */}
                  <tr>
                    <td>3</td>
                    <td><code style={{ fontWeight: 700 }}>STR-PRI</code></td>
                    <td style={{ fontWeight: 600 }}>Primary Storage</td>
                    <td>
                      <select className="form-select" style={{ padding: '5px 8px', fontSize: '0.82rem', background: '#eff6ff' }} value={rabPriType} onChange={(e) => setRabPriType(e.target.value)}>
                        <option value="STR-HSATA">HDD SATA (7.2K) — Rp 500/GB</option>
                        <option value="STR-HSAS">HDD SAS (10K/15K) — Rp 800/GB</option>
                        <option value="STR-SSATA">SSD SATA (6Gbps) — Rp 1.100/GB</option>
                        <option value="STR-SSAS">SSD SAS (12Gbps) — Rp 1.400/GB</option>
                      </select>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <input type="number" min="10" max="20000" step="10" className="form-input" style={{ width: '88px', textAlign: 'right', padding: '5px 8px', background: '#fefce8' }} value={rabPriGB} onChange={(e) => setRabPriGB(Math.max(0, parseInt(e.target.value, 10) || 0))} />
                    </td>
                    <td>GB</td>
                    <td style={{ textAlign: 'right' }}>{formatCurrencyIDR(rabPriRate)}</td>
                    <td style={{ textAlign: 'right', fontWeight: 700, color: '#b45309' }}>{formatCurrencyIDR(rabPriSub)}</td>
                  </tr>

                  {/* 4. Secondary Storage */}
                  <tr>
                    <td>4</td>
                    <td><code style={{ fontWeight: 700 }}>STR-SEC</code></td>
                    <td style={{ fontWeight: 600 }}>Secondary Storage</td>
                    <td>
                      <select className="form-select" style={{ padding: '5px 8px', fontSize: '0.82rem', background: '#eff6ff' }} value={rabSecType} onChange={(e) => setRabSecType(e.target.value)}>
                        <option value="NONE">Tanpa Secondary Storage (Rp 0)</option>
                        <option value="STR-HSATA">HDD SATA (7.2K) — Rp 500/GB</option>
                        <option value="STR-HSAS">HDD SAS (10K/15K) — Rp 800/GB</option>
                        <option value="STR-SSATA">SSD SATA (6Gbps) — Rp 1.100/GB</option>
                        <option value="STR-SSAS">SSD SAS (12Gbps) — Rp 1.400/GB</option>
                      </select>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <input type="number" min="0" max="50000" step="10" disabled={rabSecType === 'NONE'} className="form-input" style={{ width: '88px', textAlign: 'right', padding: '5px 8px', background: rabSecType === 'NONE' ? '#f1f5f9' : '#fefce8' }} value={rabSecType === 'NONE' ? 0 : rabSecGB} onChange={(e) => setRabSecGB(Math.max(0, parseInt(e.target.value, 10) || 0))} />
                    </td>
                    <td>GB</td>
                    <td style={{ textAlign: 'right' }}>{formatCurrencyIDR(rabSecRate)}</td>
                    <td style={{ textAlign: 'right', fontWeight: 700, color: '#b45309' }}>{formatCurrencyIDR(rabSecSub)}</td>
                  </tr>

                  {/* 5. Cost Virtualization */}
                  <tr>
                    <td>5</td>
                    <td><code style={{ fontWeight: 700 }}>VRT-CST</code></td>
                    <td style={{ fontWeight: 600 }}>Cost Virtualization (Hypervisor)</td>
                    <td style={{ color: 'var(--text-muted)', fontSize: '0.82rem' }}>Mengikuti Jumlah Core vCPU</td>
                    <td style={{ textAlign: 'right', fontWeight: 700 }}>{rabCpu}</td>
                    <td>Core</td>
                    <td style={{ textAlign: 'right' }}>{formatCurrencyIDR(MASTER_RATES.virtMonthly)}</td>
                    <td style={{ textAlign: 'right', fontWeight: 700, color: '#7c3aed' }}>{formatCurrencyIDR(rabVirtSub)}</td>
                  </tr>

                  {/* 6. Lisensi OS */}
                  <tr>
                    <td>6</td>
                    <td><code style={{ fontWeight: 700 }}>{rabOS === 'RHEL' ? 'LIC-RHEL' : 'LIC-FREE'}</code></td>
                    <td style={{ fontWeight: 600 }}>Lisensi OS</td>
                    <td>
                      <select className="form-select" style={{ padding: '5px 8px', fontSize: '0.82rem', background: '#eff6ff' }} value={rabOS} onChange={(e) => setRabOS(e.target.value)}>
                        <option value="FREE">Non-RedHat / Community Linux (Gratis)</option>
                        <option value="RHEL">RedHat Enterprise Linux — Rp 185.000 / 2 Core</option>
                      </select>
                    </td>
                    <td style={{ textAlign: 'right', fontWeight: 700 }}>{rabOsPacks}</td>
                    <td>Pack/VM</td>
                    <td style={{ textAlign: 'right' }}>{formatCurrencyIDR(rabOsUnit)}</td>
                    <td style={{ textAlign: 'right', fontWeight: 700, color: rabOsSub > 0 ? '#dc2626' : '#059669' }}>{formatCurrencyIDR(rabOsSub)}</td>
                  </tr>

                  {/* 7. Man Cost */}
                  <tr>
                    <td>7</td>
                    <td><code style={{ fontWeight: 700 }}>MAN-CST</code></td>
                    <td style={{ fontWeight: 600 }}>Man Cost (Engineer &amp; Operations)</td>
                    <td style={{ color: 'var(--text-muted)', fontSize: '0.82rem' }}>Managed Service Support (Wajib per VM)</td>
                    <td style={{ textAlign: 'right', fontWeight: 700 }}>1</td>
                    <td>VM</td>
                    <td style={{ textAlign: 'right' }}>{formatCurrencyIDR(MASTER_RATES.manCostMonthly)}</td>
                    <td style={{ textAlign: 'right', fontWeight: 700, color: '#7c3aed' }}>{formatCurrencyIDR(rabManSub)}</td>
                  </tr>

                  {/* 8. Storage Backup */}
                  <tr>
                    <td>8</td>
                    <td><code style={{ fontWeight: 700 }}>{rabBackupMode === 'COLD' ? 'BCK-CLD' : 'BCK-WRM'}</code></td>
                    <td style={{ fontWeight: 600 }}>Storage Backup</td>
                    <td>
                      <select className="form-select" style={{ padding: '5px 8px', fontSize: '0.82rem', background: '#eff6ff' }} value={rabBackupMode} onChange={(e) => setRabBackupMode(e.target.value)}>
                        <option value="WARM">Backup Warm Storage — Rp 500/GB</option>
                        <option value="COLD">Backup Cold Storage — Rp 250/GB</option>
                        <option value="NONE">Tanpa Backup Storage (Rp 0)</option>
                      </select>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <input type="number" min="0" max="50000" step="10" disabled={rabBackupMode === 'NONE'} className="form-input" style={{ width: '88px', textAlign: 'right', padding: '5px 8px', background: rabBackupMode === 'NONE' ? '#f1f5f9' : '#fefce8' }} value={rabBackupMode === 'NONE' ? 0 : rabBackupGB} onChange={(e) => setRabBackupGB(Math.max(0, parseInt(e.target.value, 10) || 0))} />
                    </td>
                    <td>GB</td>
                    <td style={{ textAlign: 'right' }}>{formatCurrencyIDR(rabBackupRate)}</td>
                    <td style={{ textAlign: 'right', fontWeight: 700, color: '#0284c7' }}>{formatCurrencyIDR(rabBackupSub)}</td>
                  </tr>

                  {/* 9. Paket Jaringan */}
                  <tr>
                    <td>9</td>
                    <td><code style={{ fontWeight: 700 }}>{rabNetPkg}</code></td>
                    <td style={{ fontWeight: 600 }}>Paket Jaringan</td>
                    <td>
                      <select className="form-select" style={{ padding: '5px 8px', fontSize: '0.82rem', background: '#eff6ff' }} value={rabNetPkg} onChange={(e) => setRabNetPkg(e.target.value)}>
                        <option value="NET-VLAN">Paket Internal / VLAN Only — Rp 100.000/bln</option>
                        <option value="NET-PUB">Paket Public Single IP — Rp 150.000/bln</option>
                      </select>
                    </td>
                    <td style={{ textAlign: 'right', fontWeight: 700 }}>1</td>
                    <td>Paket</td>
                    <td style={{ textAlign: 'right' }}>{formatCurrencyIDR(rabNetUnit)}</td>
                    <td style={{ textAlign: 'right', fontWeight: 700, color: '#0f766e' }}>{formatCurrencyIDR(rabNetSub)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* Summary Cards matching spreadsheet footer */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 230px), 1fr))', gap: '16px' }}>
            <div className="glass-panel" style={{ padding: '18px', borderTop: '3px solid #1e3a8a' }}>
              <div style={{ fontSize: '0.76rem', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '6px' }}>
                TOTAL BIAYA SEWA BULANAN
              </div>
              <div style={{ fontSize: '1.3rem', fontWeight: 800, color: '#1e3a8a' }}>{formatCurrencyIDR(rabTotalMonthly)}</div>
              <div style={{ fontSize: '0.74rem', color: '#059669', marginTop: '4px', fontWeight: 600 }}>
                ≈ Rp {formatNumber(rabHourly, 2)} / jam (730 jam)
              </div>
            </div>

            <div className="glass-panel" style={{ padding: '18px', borderTop: '3px solid #d97706' }}>
              <div style={{ fontSize: '0.76rem', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '6px' }}>
                BIAYA INSTALASI, SETUP &amp; HARDENING (OTC)
              </div>
              <div style={{ fontSize: '1.3rem', fontWeight: 800, color: '#b45309' }}>{formatCurrencyIDR(rabSetupOTC)}</div>
              <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', marginTop: '4px' }}>
                Sekali bayar di Bulan ke-1 (OTC-STP)
              </div>
            </div>

            <div className="glass-panel" style={{ padding: '18px', borderTop: '3px solid #0284c7' }}>
              <div style={{ fontSize: '0.76rem', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '6px' }}>
                TOTAL PEMBAYARAN BULAN PERTAMA
              </div>
              <div style={{ fontSize: '1.3rem', fontWeight: 800, color: '#0284c7' }}>{formatCurrencyIDR(rabFirstMonth)}</div>
              <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', marginTop: '4px' }}>
                Sewa Bulan ke-1 + Biaya Setup
              </div>
            </div>

            <div className="glass-panel" style={{ padding: '18px', borderTop: '3px solid #059669', background: '#f0fdf4' }}>
              <div style={{ fontSize: '0.76rem', fontWeight: 700, color: '#065f46', marginBottom: '6px' }}>
                TOTAL ESTIMASI BIAYA 1 TAHUN
              </div>
              <div style={{ fontSize: '1.3rem', fontWeight: 800, color: '#059669' }}>{formatCurrencyIDR(rabOneYear)}</div>
              <div style={{ fontSize: '0.74rem', color: '#047857', marginTop: '4px' }}>
                12 Bulan Sewa Rutin + Biaya Setup
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 4: KALKULATOR PENAWARAN KHUSUS — TIER TDPIS (HOST vs VM)      */}
      {/* ================================================================= */}
      {activeTab === 'tdpis' && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '18px', flexWrap: 'wrap', gap: '12px' }}>
            <div>
              <h2 style={{ fontSize: '1.12rem', fontWeight: 800, color: 'var(--text-main)' }}>
                KALKULATOR PENAWARAN KHUSUS — TIER TDPIS (HOST FISIK vs ALOKASI VM)
              </h2>
              <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                Skenario: <strong>1 Host (52 Core, 392 GB RAM, 2.290 GB Storage)</strong> menampung <strong>8 VM</strong> (6 VM @ 8C/64G/700G &amp; 2 VM @ 2C/4G/260G)
              </p>
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={resetTDPISDefaults} style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <RotateCcw size={13} />
              <span>Reset Default TDPIS</span>
            </button>
          </div>

          {/* Interactive Parameter Controls */}
          <div className="glass-panel" style={{ padding: '16px 20px', marginBottom: '20px', background: '#f8fafc' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))', gap: '14px' }}>
              <div>
                <label className="form-label" style={{ fontSize: '0.78rem' }}>Tipe Storage (STR-PRI)</label>
                <select className="form-select" style={{ padding: '6px 10px', fontSize: '0.82rem', background: '#eff6ff' }} value={tdpisStorageType} onChange={(e) => setTdpisStorageType(e.target.value)}>
                  <option value="STR-HSATA">HDD SATA (7.2K) — Rp 500/GB</option>
                  <option value="STR-HSAS">HDD SAS (10K/15K) — Rp 800/GB</option>
                  <option value="STR-SSATA">SSD SATA (6Gbps) — Rp 1.100/GB</option>
                  <option value="STR-SSAS">SSD SAS (12Gbps) — Rp 1.400/GB</option>
                </select>
              </div>
              <div>
                <label className="form-label" style={{ fontSize: '0.78rem' }}>Lisensi OS (LIC-RHEL / FREE)</label>
                <select className="form-select" style={{ padding: '6px 10px', fontSize: '0.82rem', background: '#eff6ff' }} value={tdpisOS} onChange={(e) => setTdpisOS(e.target.value)}>
                  <option value="RHEL">RedHat Enterprise Linux (Rp 185.000/2 Core)</option>
                  <option value="FREE">Non-RedHat / Community Linux (Gratis)</option>
                </select>
              </div>
              <div>
                <label className="form-label" style={{ fontSize: '0.78rem' }}>Klasifikasi Backup (BCK-STR)</label>
                <select className="form-select" style={{ padding: '6px 10px', fontSize: '0.82rem', background: '#eff6ff' }} value={tdpisBackupMode} onChange={(e) => setTdpisBackupMode(e.target.value)}>
                  <option value="WARM">Backup Warm Storage (Rp 500/GB)</option>
                  <option value="COLD">Backup Cold Storage (Rp 250/GB)</option>
                  <option value="NONE">Tanpa Backup (Rp 0)</option>
                </select>
              </div>
              <div>
                <label className="form-label" style={{ fontSize: '0.78rem' }}>Paket Jaringan per VM (NET-PKG)</label>
                <select className="form-select" style={{ padding: '6px 10px', fontSize: '0.82rem', background: '#eff6ff' }} value={tdpisNetPkg} onChange={(e) => setTdpisNetPkg(e.target.value)}>
                  <option value="NET-VLAN">Paket Internal / VLAN Only (Rp 100.000)</option>
                  <option value="NET-PUB">Paket Public Single IP (Rp 150.000)</option>
                </select>
              </div>
            </div>
          </div>

          {/* Savings Comparison Banner */}
          <div
            className="glass-panel"
            style={{
              padding: '16px 20px',
              marginBottom: '22px',
              background: 'linear-gradient(135deg, #eff6ff 0%, #f0fdf4 100%)',
              borderLeft: '4px solid #059669',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '14px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <TrendingDown size={22} style={{ color: '#059669' }} />
              <div>
                <div style={{ fontSize: '0.88rem', fontWeight: 800, color: '#065f46' }}>
                  Efisiensi Skema Host Fisik vs Alokasi per Unit VM (8 VM)
                </div>
                <div style={{ fontSize: '0.78rem', color: '#047857' }}>
                  Skema Host Fisik lebih hemat <strong>{formatCurrencyIDR(monthlySavings)} / bulan</strong> dibandingkan penagihan terpisah per alokasi VM.
                </div>
              </div>
            </div>
            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#065f46', textTransform: 'uppercase' }}>
                Penghematan Kontrak 5 Tahun
              </div>
              <div style={{ fontSize: '1.15rem', fontWeight: 800, color: '#059669' }}>
                {formatCurrencyIDR(fiveYearSavings)}
              </div>
            </div>
          </div>

          {/* BAGIAN A: BIAYA SEWA BERDASARKAN KAPASITAS FISIK HOST & 8 VM */}
          <div className="glass-panel" style={{ padding: '0', overflow: 'hidden', marginBottom: '24px' }}>
            <div style={{ background: '#1e3a8a', color: '#ffffff', padding: '13px 20px', fontWeight: 800, fontSize: '0.9rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>A. Biaya Sewa Berdasarkan Kapasitas Fisik Host &amp; 8 VM</span>
              <span style={{ fontSize: '0.75rem', background: 'rgba(255,255,255,0.2)', padding: '2px 8px', borderRadius: '4px' }}>
                Total / Bulan: {formatCurrencyIDR(hostTotalMonthly)}
              </span>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table className="table" style={{ width: '100%', marginBottom: 0 }}>
                <thead>
                  <tr style={{ background: '#f8fafc' }}>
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
                    { no: 1, code: 'CMP-CPU', name: 'Kapasitas Fisik Host vCPU', note: 'Locked to 52 Core', qty: hostSpec.cpu, unit: 'Core', rate: MASTER_RATES.cpuMonthly, sub: hostCpuSub },
                    { no: 2, code: 'CMP-RAM', name: 'Kapasitas Fisik Host RAM', note: 'Locked to 392 GB RAM', qty: hostSpec.ramGB, unit: 'GB', rate: MASTER_RATES.ramMonthly, sub: hostRamSub },
                    { no: 3, code: 'STR-PRI', name: 'Kapasitas Fisik Host Storage', note: tdpisStorageInfo.shortName, qty: hostSpec.storageGB, unit: 'GB', rate: tdpisStorageInfo.monthly, sub: hostStorageSub },
                    { no: 4, code: 'VRT-CST', name: 'Cost Virtualization (Host)', note: 'Mengikuti Kapasitas Core Host', qty: hostSpec.cpu, unit: 'Core', rate: MASTER_RATES.virtMonthly, sub: hostVirtSub },
                    { no: 5, code: tdpisOS === 'RHEL' ? 'LIC-RHEL' : 'LIC-FREE', name: 'Lisensi OS', note: tdpisOS === 'RHEL' ? 'RedHat Enterprise Linux (RHEL)' : 'Community Linux (Gratis)', qty: hostOsPacks, unit: 'Pack/VM', rate: hostOsUnit, sub: hostOsSub },
                    { no: 6, code: 'MAN-CST', name: 'Man Cost (Engineer & Ops)', note: 'Locked untuk 8 VM Total', qty: hostSpec.totalVMs, unit: 'VM', rate: MASTER_RATES.manCostMonthly, sub: hostManSub },
                    { no: 7, code: tdpisBackupMode === 'COLD' ? 'BCK-CLD' : 'BCK-WRM', name: 'Storage Backup', note: tdpisBackupMode === 'WARM' ? 'Backup Warm Storage' : tdpisBackupMode === 'COLD' ? 'Backup Cold Storage' : 'Tanpa Backup', qty: tdpisBackupMode === 'NONE' ? 0 : hostSpec.storageGB, unit: 'GB', rate: tdpisBackupRate, sub: hostBackupSub },
                    { no: 8, code: tdpisNetPkg, name: 'Paket Jaringan (Tiap VM)', note: tdpisNetPkg === 'NET-PUB' ? 'Paket Public Single IP' : 'Paket Internal / VLAN Only', qty: hostSpec.totalVMs, unit: 'Paket', rate: tdpisNetRate, sub: hostNetSub },
                  ].map((r) => (
                    <tr key={r.no}>
                      <td>{r.no}</td>
                      <td><code style={{ fontWeight: 700 }}>{r.code}</code></td>
                      <td style={{ fontWeight: 600 }}>{r.name}</td>
                      <td style={{ color: 'var(--text-muted)', fontSize: '0.82rem' }}>{r.note}</td>
                      <td style={{ textAlign: 'right', fontWeight: 700 }}>{formatNumber(r.qty, 0)}</td>
                      <td>{r.unit}</td>
                      <td style={{ textAlign: 'right' }}>{formatCurrencyIDR(r.rate)}</td>
                      <td style={{ textAlign: 'right', fontWeight: 700, color: '#1e3a8a' }}>{formatCurrencyIDR(r.sub)}</td>
                    </tr>
                  ))}
                  <tr style={{ background: '#eff6ff', fontWeight: 800 }}>
                    <td colSpan="7">Total Biaya Sewa Host / Bulan</td>
                    <td style={{ textAlign: 'right', color: '#1e3a8a', fontSize: '0.95rem' }}>{formatCurrencyIDR(hostTotalMonthly)}</td>
                  </tr>
                  <tr>
                    <td colSpan="7" style={{ color: '#92400e', fontWeight: 600 }}>Biaya Instalasi &amp; Setup Awal (8 VM) — Sekali Bayar di Bulan ke-1</td>
                    <td style={{ textAlign: 'right', color: '#92400e', fontWeight: 700 }}>{formatCurrencyIDR(hostSetupOTC)}</td>
                  </tr>
                  <tr>
                    <td colSpan="7">Total Biaya Sewa Host 1 Tahun (12 Bulan Sewa Rutin)</td>
                    <td style={{ textAlign: 'right', fontWeight: 700 }}>{formatCurrencyIDR(host1YrRoutine)}</td>
                  </tr>
                  <tr style={{ background: '#f8fafc' }}>
                    <td colSpan="7" style={{ fontWeight: 700 }}>Total Biaya Host Tahun Pertama (12 Bulan Sewa + Biaya Setup 8 VM)</td>
                    <td style={{ textAlign: 'right', fontWeight: 800, color: '#0284c7' }}>{formatCurrencyIDR(host1YrWithSetup)}</td>
                  </tr>
                  <tr>
                    <td colSpan="7">Total Biaya Sewa Host 5 Tahun (60 Bulan Sewa Rutin)</td>
                    <td style={{ textAlign: 'right', fontWeight: 700 }}>{formatCurrencyIDR(host5YrRoutine)}</td>
                  </tr>
                  <tr style={{ background: '#ecfdf5' }}>
                    <td colSpan="7" style={{ fontWeight: 800, color: '#065f46' }}>Total Kontrak Host 5 Tahun (60 Bulan Sewa + Biaya Setup 8 VM)</td>
                    <td style={{ textAlign: 'right', fontWeight: 800, color: '#059669', fontSize: '0.98rem' }}>{formatCurrencyIDR(host5YrWithSetup)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* BAGIAN B: RINCIAN BIAYA SEWA PER UNIT VM */}
          <div className="glass-panel" style={{ padding: '0', overflow: 'hidden' }}>
            <div style={{ background: '#0f172a', color: '#ffffff', padding: '13px 20px', fontWeight: 800, fontSize: '0.9rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>B. Rincian Biaya Sewa per Unit VM (Berdasarkan Spesifikasi Alokasi)</span>
              <span style={{ fontSize: '0.75rem', background: 'rgba(255,255,255,0.2)', padding: '2px 8px', borderRadius: '4px' }}>
                Total / Bulan: {formatCurrencyIDR(vmAllocTotalMonthly)}
              </span>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table className="table" style={{ width: '100%', marginBottom: 0 }}>
                <thead>
                  <tr style={{ background: '#f8fafc' }}>
                    <th style={{ width: '48px' }}>No</th>
                    <th>Tipe VM</th>
                    <th style={{ textAlign: 'center' }}>Jumlah Unit</th>
                    <th>Spesifikasi per VM</th>
                    <th style={{ textAlign: 'right' }}>Biaya Resource / VM<br /><span style={{ fontSize: '0.7rem', fontWeight: 500 }}>(CPU, RAM, Storage)</span></th>
                    <th style={{ textAlign: 'right' }}>Biaya Layanan / VM<br /><span style={{ fontSize: '0.7rem', fontWeight: 500 }}>(OS, VRT, Man, Backup, Net)</span></th>
                    <th style={{ textAlign: 'right' }}>Total / 1 VM / Bln</th>
                    <th style={{ textAlign: 'right' }}>Subtotal / Bln (Semua Unit)</th>
                  </tr>
                </thead>
                <tbody>
                  {tdpisVMRows.map((row, idx) => (
                    <tr key={row.id}>
                      <td>{idx + 1}</td>
                      <td style={{ fontWeight: 700 }}>{row.label}</td>
                      <td style={{ textAlign: 'center', fontWeight: 700 }}>{row.units}</td>
                      <td style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                        {row.cpu} Core, {row.ramGB} GB RAM, {row.storageGB} GB Storage
                      </td>
                      <td style={{ textAlign: 'right' }}>{formatCurrencyIDR(row.resPerVM)}</td>
                      <td style={{ textAlign: 'right' }}>{formatCurrencyIDR(row.svcPerVM)}</td>
                      <td style={{ textAlign: 'right', fontWeight: 700, color: '#1e3a8a' }}>{formatCurrencyIDR(row.totalPerVM)}</td>
                      <td style={{ textAlign: 'right', fontWeight: 800, color: '#0f172a' }}>{formatCurrencyIDR(row.subtotalAllUnits)}</td>
                    </tr>
                  ))}
                  <tr style={{ background: '#fffbeb', fontWeight: 800 }}>
                    <td colSpan="7">Total Estimasi Biaya per Alokasi VM / Bulan (8 VM)</td>
                    <td style={{ textAlign: 'right', color: '#b45309', fontSize: '0.95rem' }}>{formatCurrencyIDR(vmAllocTotalMonthly)}</td>
                  </tr>
                  <tr>
                    <td colSpan="7" style={{ color: '#92400e', fontWeight: 600 }}>Biaya Instalasi &amp; Setup Awal (8 VM) — Sekali Bayar di Bulan ke-1</td>
                    <td style={{ textAlign: 'right', color: '#92400e', fontWeight: 700 }}>{formatCurrencyIDR(vmAllocSetupOTC)}</td>
                  </tr>
                  <tr>
                    <td colSpan="7">Total Biaya per Alokasi VM 1 Tahun (12 Bulan Sewa Rutin)</td>
                    <td style={{ textAlign: 'right', fontWeight: 700 }}>{formatCurrencyIDR(vmAlloc1YrRoutine)}</td>
                  </tr>
                  <tr style={{ background: '#f8fafc' }}>
                    <td colSpan="7" style={{ fontWeight: 700 }}>Total Biaya per Alokasi VM Tahun Pertama (12 Bulan Sewa + Setup 8 VM)</td>
                    <td style={{ textAlign: 'right', fontWeight: 800, color: '#0284c7' }}>{formatCurrencyIDR(vmAlloc1YrWithSetup)}</td>
                  </tr>
                  <tr>
                    <td colSpan="7">Total Biaya per Alokasi VM 5 Tahun (60 Bulan Sewa Rutin)</td>
                    <td style={{ textAlign: 'right', fontWeight: 700 }}>{formatCurrencyIDR(vmAlloc5YrRoutine)}</td>
                  </tr>
                  <tr style={{ background: '#fef2f2' }}>
                    <td colSpan="7" style={{ fontWeight: 800, color: '#991b1b' }}>Total Kontrak per Alokasi VM 5 Tahun (60 Bulan Sewa + Setup 8 VM)</td>
                    <td style={{ textAlign: 'right', fontWeight: 800, color: '#dc2626', fontSize: '0.98rem' }}>{formatCurrencyIDR(vmAlloc5YrWithSetup)}</td>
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
