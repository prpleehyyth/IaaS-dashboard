import React, { useState, useEffect, useCallback } from 'react';
import {
  ArrowUpRight,
  Play,
  Square,
  RotateCw,
  Search,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  Download,
  Server,
  Cpu,
  HardDrive,
  Activity,
  Monitor,
  Layers
} from 'lucide-react';
import { api } from '../api/client';

export default function DashboardOverview({
  summary,
  vms = [],
  fleetTelemetry = {},
  user,
  onStartVM,
  onStopVM,
  onRestartVM,
  onOpenResourceModal,
  onOpenRebuildModal,
  onOpenBackupModal,
  onOpenConsole,
  onNavigateVM,
  onNavigateCluster,
  onNavigateTab
}) {
  const isAdmin = (user?.role || '').toUpperCase() === 'ADMIN';
  const [actionLoadingId, setActionLoadingId] = useState(null);

  const [auditLogs, setAuditLogs] = useState([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditPage, setAuditPage] = useState(1);
  const [auditLimit, setAuditLimit] = useState(10);
  const [auditSearch, setAuditSearch] = useState('');
  const [auditAction, setAuditAction] = useState('ALL');
  const [auditStatus, setAuditStatus] = useState('ALL');
  const [auditLoading, setAuditLoading] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  const fetchAuditLogs = useCallback(async () => {
    setAuditLoading(true);
    try {
      const resp = await api.getAuditLogs({
        page: auditPage,
        limit: auditLimit,
        search: auditSearch.trim(),
        action: auditAction,
        status: auditStatus,
      });
      setAuditLogs(resp.logs || []);
      setAuditTotal(resp.total || 0);
    } catch (err) {
      console.warn('Failed to fetch audit logs:', err);
    } finally {
      setAuditLoading(false);
    }
  }, [auditPage, auditLimit, auditSearch, auditAction, auditStatus]);

  useEffect(() => {
    fetchAuditLogs();
  }, [fetchAuditLogs]);

  const handleExportCSV = async () => {
    setIsExporting(true);
    try {
      const resp = await api.getAuditLogs({
        export: true,
        search: auditSearch.trim(),
        action: auditAction,
        status: auditStatus,
      });
      const logsToExport = resp.logs || [];
      if (logsToExport.length === 0) {
        alert('Tidak ada data log aktivitas untuk diekspor.');
        return;
      }
      const headers = ['Timestamp', 'Action', 'VM', 'User', 'Status', 'Details'];
      const rows = logsToExport.map((l) => [
        `"${new Date(l.created_at).toLocaleString('id-ID')}"`,
        `"${l.action || ''}"`,
        `"${l.vm_name || '-'}"`,
        `"${l.username || 'System'}"`,
        `"${l.status || ''}"`,
        `"${(l.details || '').replace(/"/g, '""')}"`
      ]);
      const csvContent = '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\r\n');
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.setAttribute('href', url);
      link.setAttribute('download', `audit_logs_${new Date().toISOString().slice(0, 10)}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch (err) {
      alert('Gagal mengekspor CSV: ' + err.message);
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportJSON = async () => {
    setIsExporting(true);
    try {
      const resp = await api.getAuditLogs({
        export: true,
        search: auditSearch.trim(),
        action: auditAction,
        status: auditStatus,
      });
      const logsToExport = resp.logs || [];
      if (logsToExport.length === 0) {
        alert('Tidak ada data log aktivitas untuk diekspor.');
        return;
      }
      const jsonString = `data:text/json;charset=utf-8,${encodeURIComponent(JSON.stringify(logsToExport, null, 2))}`;
      const link = document.createElement('a');
      link.setAttribute('href', jsonString);
      link.setAttribute('download', `audit_logs_${new Date().toISOString().slice(0, 10)}.json`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch (err) {
      alert('Gagal mengekspor JSON: ' + err.message);
    } finally {
      setIsExporting(false);
    }
  };

  const handleAction = async (fn, vm) => {
    if (!fn) return;
    setActionLoadingId(vm.id);
    try {
      await fn(vm);
    } finally {
      setActionLoadingId(null);
      fetchAuditLogs();
    }
  };

  if (!summary) {
    return (
      <div>
        <div className="page-header">
          <div>
            <div className="skeleton-block" style={{ width: '240px', height: '28px', marginBottom: '8px' }} />
            <div className="skeleton-block" style={{ width: '380px', height: '16px' }} />
          </div>
        </div>
        <div className="stat-grid">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="stat-card" style={{ gap: '10px' }}>
              <div className="skeleton-block" style={{ width: '60%', height: '14px' }} />
              <div className="skeleton-block" style={{ width: '45%', height: '28px' }} />
              <div className="skeleton-block" style={{ width: '100%', height: '6px' }} />
            </div>
          ))}
        </div>
      </div>
    );
  }

  const {
    total_clusters = 0,
    total_nodes = 0,
    total_vms = 0,
    running_vms = 0,
    stopped_vms = 0,
    total_cpu_cores = 0,
    allocated_cpu = 0,
    total_ram_gb = 0,
    allocated_ram_gb = 0,
    total_storage_tb = 0,
    allocated_disk_gb = 0,
    clusters = []
  } = summary;

  const vmwareCount = clusters.filter((c) => c.type === 'VMWARE').length;
  const proxmoxCount = clusters.filter((c) => c.type === 'PROXMOX').length;

  const cpuPct = total_cpu_cores > 0 ? Math.round((allocated_cpu / total_cpu_cores) * 100) : 0;
  const ramPct = total_ram_gb > 0 ? Math.round((allocated_ram_gb / total_ram_gb) * 100) : 0;
  const storageTotalGB = total_storage_tb * 1000;
  const diskPct = storageTotalGB > 0 ? Math.round((allocated_disk_gb / storageTotalGB) * 100) : 0;

  const totalPages = Math.ceil(auditTotal / auditLimit) || 1;
  const fromRecord = auditTotal > 0 ? (auditPage - 1) * auditLimit + 1 : 0;
  const toRecord = Math.min(auditPage * auditLimit, auditTotal);

  return (
    <div>
      {/* Clean Page Header */}
      <div className="page-header">
        <div>
          <h1 className="page-title">Ringkasan Infrastruktur</h1>
          <p className="page-subtitle">
            {isAdmin
              ? `Kapasitas teragregasi ${clusters.length} cluster (${vmwareCount} VMware vSphere, ${proxmoxCount} Proxmox VE) dan ${total_nodes} host fisik.`
              : `Status operasional ${vms.length} instance virtual machine yang ditugaskan (${running_vms} berjalan).`}
          </p>
        </div>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => onNavigateTab('vms')}
          >
            <span>Daftar VM</span>
            <ArrowUpRight size={13} />
          </button>
          {isAdmin && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onNavigateTab('clusters')}
            >
              <span>Kelola Cluster</span>
              <ArrowUpRight size={13} />
            </button>
          )}
        </div>
      </div>

      {/* Utilitarian KPI Strip */}
      <div className="stat-grid">
        {isAdmin ? (
          <>
            <div className="stat-card">
              <div className="stat-card-top">
                <div className="stat-lbl">Cluster Terhubung</div>
                <span className="stat-card-icon blue"><Server size={15} /></span>
              </div>
              <div className="stat-val">{total_clusters}</div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
                {vmwareCount} vSphere • {proxmoxCount} Proxmox
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-card-top">
                <div className="stat-lbl">Host Fisik</div>
                <span className="stat-card-icon indigo"><Layers size={15} /></span>
              </div>
              <div className="stat-val">{total_nodes}</div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
                Node aktif dalam pool
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="stat-card">
              <div className="stat-card-top">
                <div className="stat-lbl">VM Ditugaskan</div>
                <span className="stat-card-icon blue"><Server size={15} /></span>
              </div>
              <div className="stat-val">{vms.length}</div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
                Akses operator aktif
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-card-top">
                <div className="stat-lbl">Instance Aktif</div>
                <span className="stat-card-icon emerald"><Activity size={15} /></span>
              </div>
              <div className="stat-val" style={{ color: '#047857' }}>{running_vms}</div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
                {stopped_vms} dalam status mati
              </div>
            </div>
          </>
        )}

        <div className="stat-card">
          <div className="stat-card-top">
            <div className="stat-lbl">Total Instance VM</div>
            <span className="stat-card-icon emerald"><Monitor size={15} /></span>
          </div>
          <div className="stat-val">{isAdmin ? total_vms : vms.length}</div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
            <span style={{ color: '#047857', fontWeight: 700 }}>{running_vms} running</span> / {stopped_vms} stopped
          </div>
        </div>

        <div className="stat-card">
          <div className="stat-card-top">
            <div className="stat-lbl">Alokasi vCPU</div>
            <span className="stat-card-icon blue"><Cpu size={15} /></span>
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '8px' }}>
            <div className="stat-val">
              {allocated_cpu}
              <span style={{ fontSize: '0.8rem', color: 'var(--text-dim)', fontWeight: 500 }}>
                {isAdmin ? ` / ${total_cpu_cores}` : ' core'}
              </span>
            </div>
            {isAdmin && (
              <span style={{ fontSize: '0.72rem', fontWeight: 700, fontFamily: 'var(--font-mono)', color: cpuPct > 80 ? '#dc2626' : '#1e3a8a' }}>
                {cpuPct}%
              </span>
            )}
          </div>
          {isAdmin && (
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${Math.min(cpuPct, 100)}%`, background: cpuPct > 80 ? '#dc2626' : '#1e3a8a' }} />
            </div>
          )}
        </div>

        <div className="stat-card">
          <div className="stat-card-top">
            <div className="stat-lbl">Alokasi Memori</div>
            <span className="stat-card-icon cyan"><Activity size={15} /></span>
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '8px' }}>
            <div className="stat-val">
              {allocated_ram_gb}
              <span style={{ fontSize: '0.8rem', color: 'var(--text-dim)', fontWeight: 500 }}>
                {isAdmin ? ` / ${total_ram_gb} GB` : ' GB'}
              </span>
            </div>
            {isAdmin && (
              <span style={{ fontSize: '0.72rem', fontWeight: 700, fontFamily: 'var(--font-mono)', color: ramPct > 85 ? '#dc2626' : '#0369a1' }}>
                {ramPct}%
              </span>
            )}
          </div>
          {isAdmin && (
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${Math.min(ramPct, 100)}%`, background: ramPct > 85 ? '#dc2626' : '#0284c7' }} />
            </div>
          )}
        </div>

        <div className="stat-card">
          <div className="stat-card-top">
            <div className="stat-lbl">Alokasi Disk</div>
            <span className="stat-card-icon slate"><HardDrive size={15} /></span>
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '8px' }}>
            <div className="stat-val">
              {allocated_disk_gb}
              <span style={{ fontSize: '0.8rem', color: 'var(--text-dim)', fontWeight: 500 }}>
                {isAdmin ? ` / ${Math.round(storageTotalGB)} GB` : ' GB'}
              </span>
            </div>
            {isAdmin && (
              <span style={{ fontSize: '0.72rem', fontWeight: 700, fontFamily: 'var(--font-mono)', color: diskPct > 85 ? '#dc2626' : '#334155' }}>
                {diskPct}%
              </span>
            )}
          </div>
          {isAdmin && (
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${Math.min(diskPct, 100)}%`, background: diskPct > 85 ? '#dc2626' : '#475569' }} />
            </div>
          )}
        </div>
      </div>

      {/* Admin Cluster Summary Table/Grid */}
      {isAdmin && clusters.length > 0 && (
        <div style={{ marginBottom: '24px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
            <h2 style={{ fontSize: '0.95rem', fontWeight: 600 }}>Daftar Cluster Hypervisor</h2>
          </div>

          <div className="table-container">
            <table>
              <thead>
                <tr>
                  <th>Nama Cluster</th>
                  <th>Platform</th>
                  <th>Datacenter</th>
                  <th>Endpoint API</th>
                  <th>Node</th>
                  <th>Kapasitas Host</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {clusters.map((cluster) => {
                  const isVMware = cluster.type === 'VMWARE';
                  return (
                    <tr key={cluster.id}>
                      <td>
                        <span
                          className="vm-link-title"
                          onClick={() => (onNavigateCluster ? onNavigateCluster(cluster.id) : onNavigateTab('clusters'))}
                        >
                          {cluster.name}
                          <ArrowUpRight size={12} color="#64748b" />
                        </span>
                      </td>
                      <td>
                        <span className={isVMware ? 'badge-vmware' : 'badge-proxmox'}>
                          {cluster.type}
                        </span>
                      </td>
                      <td>{cluster.datacenter}</td>
                      <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                        {cluster.endpoint}
                      </td>
                      <td style={{ fontFamily: 'var(--font-mono)' }}>{cluster.nodes?.length || 0}</td>
                      <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.78rem' }}>
                        {cluster.total_cpu_cores} Core / {cluster.total_ram_gb} GB RAM
                      </td>
                      <td>
                        <span className="status-pill online">
                          <span className="status-dot online" />
                          {cluster.status}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* VM Telemetry & Quick Power Table */}
      <div style={{ marginBottom: '26px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
          <h2 style={{ fontSize: '0.95rem', fontWeight: 600 }}>
            {isAdmin ? 'Telemetri & Kontrol Cepat VM' : 'Instance Virtual Machine Anda'}
          </h2>
          <span style={{ fontSize: '0.75rem', color: 'var(--text-dim)', fontFamily: 'var(--font-mono)' }}>
            Pembaruan otomatis 15d
          </span>
        </div>

        <div className="table-container">
          <table>
            <thead>
              <tr>
                <th>Instance</th>
                <th>Platform</th>
                <th>IP Address</th>
                <th>Status</th>
                <th>Utilisasi CPU</th>
                <th>Utilisasi Memori</th>
                <th>Uptime / Disk</th>
                <th style={{ textAlign: 'right' }}>Tindakan</th>
              </tr>
            </thead>
            <tbody>
              {vms.length === 0 ? (
                <tr>
                  <td colSpan="8" style={{ textAlign: 'center', color: 'var(--text-dim)', padding: '28px' }}>
                    {isAdmin ? 'Belum ada virtual machine terdaftar.' : 'Belum ada virtual machine yang ditugaskan ke akun ini.'}
                  </td>
                </tr>
              ) : (
                vms.map((vm) => {
                  const telem = fleetTelemetry[vm.id];
                  const isRunning = vm.status === 'RUNNING';
                  const cpuVal = isRunning ? (telem?.cpu_usage_pct ?? 0) : 0;
                  const ramVal = isRunning ? (telem?.ram_usage_pct ?? 0) : 0;
                  const ramMB = isRunning ? (telem?.ram_usage_mb ?? 0) : 0;
                  const isLoading = actionLoadingId === vm.id;

                  const formatUptimeShort = (secs) => {
                    if (!secs || secs <= 0) return '-';
                    const hrs = Math.floor(secs / 3600);
                    const mins = Math.floor((secs % 3600) / 60);
                    return hrs > 0 ? `${hrs}j ${mins}m` : `${mins}m`;
                  };

                  return (
                    <tr key={vm.id}>
                      <td>
                        <div
                          onClick={() => onNavigateVM && onNavigateVM(vm.id)}
                          className="vm-link-title"
                        >
                          {vm.name}
                        </div>
                        <div style={{ fontSize: '0.73rem', color: 'var(--text-dim)' }}>
                          {vm.os_type || 'Linux'} {vm.vmid > 0 ? `• #${vm.vmid}` : ''}
                        </div>
                      </td>
                      <td>
                        <span className={vm.hypervisor_type === 'VMWARE' ? 'badge-vmware' : 'badge-proxmox'}>
                          {vm.hypervisor_type}
                        </span>
                      </td>
                      <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.78rem', color: vm.ip_address ? 'var(--text-main)' : 'var(--text-dim)' }}>
                        {vm.ip_address || 'Belum diatur'}
                      </td>
                      <td>
                        <span className={`status-pill ${isRunning ? 'running' : 'stopped'}`}>
                          <span className={`status-dot ${isRunning ? 'running' : 'stopped'}`} />
                          {vm.status}
                        </span>
                      </td>
                      <td style={{ minWidth: '130px' }}>
                        {isRunning ? (
                          <div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.74rem', fontFamily: 'var(--font-mono)', marginBottom: '3px' }}>
                              <span>{vm.cpu_cores}c</span>
                              <span style={{ color: cpuVal > 80 ? '#b91c1c' : 'var(--text-main)', fontWeight: 600 }}>{cpuVal}%</span>
                            </div>
                            <div style={{ width: '100%', height: '4px', background: '#e5e7eb', borderRadius: '2px' }}>
                              <div style={{
                                width: `${Math.min(cpuVal, 100)}%`,
                                height: '100%',
                                background: cpuVal > 80 ? '#dc2626' : '#1e3a8a',
                                borderRadius: '2px'
                              }} />
                            </div>
                          </div>
                        ) : (
                          <span style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>-</span>
                        )}
                      </td>
                      <td style={{ minWidth: '140px' }}>
                        {isRunning ? (
                          <div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.74rem', fontFamily: 'var(--font-mono)', marginBottom: '3px' }}>
                              <span>{ramMB > 0 ? `${ramMB}M` : `${Math.round(vm.ram_mb / 1024)}G`}</span>
                              <span style={{ color: ramVal > 85 ? '#b91c1c' : 'var(--text-main)', fontWeight: 600 }}>{ramVal}%</span>
                            </div>
                            <div style={{ width: '100%', height: '4px', background: '#e5e7eb', borderRadius: '2px' }}>
                              <div style={{
                                width: `${Math.min(ramVal, 100)}%`,
                                height: '100%',
                                background: ramVal > 85 ? '#dc2626' : '#0f766e',
                                borderRadius: '2px'
                              }} />
                            </div>
                          </div>
                        ) : (
                          <span style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>-</span>
                        )}
                      </td>
                      <td style={{ fontSize: '0.76rem', fontFamily: 'var(--font-mono)', color: 'var(--text-muted)' }}>
                        <div>{isRunning ? formatUptimeShort(telem?.uptime_seconds) : 'Off'}</div>
                        <div style={{ color: 'var(--text-dim)', fontSize: '0.72rem' }}>{vm.disk_gb} GB</div>
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <div className="action-btn-group">
                          {isRunning ? (
                            <>
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                title="Matikan VM"
                                onClick={() => handleAction(onStopVM, vm)}
                                disabled={isLoading}
                              >
                                <Square size={11} color="#b91c1c" />
                                <span>Stop</span>
                              </button>
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                title="Reboot VM"
                                onClick={() => handleAction(onRestartVM, vm)}
                                disabled={isLoading}
                              >
                                <RotateCw size={11} className={isLoading ? 'spin' : ''} />
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              title="Nyalakan VM"
                              onClick={() => handleAction(onStartVM, vm)}
                              disabled={isLoading}
                            >
                              <Play size={11} color="#15803d" />
                              <span>Start</span>
                            </button>
                          )}
                          {isRunning && onOpenConsole && (
                            <button
                              type="button"
                              className="btn btn-console btn-sm"
                              title="Buka Layar Konsol VM (NoVNC)"
                              onClick={() => onOpenConsole(vm)}
                            >
                              <Monitor size={12} />
                              <span>Konsol</span>
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => onOpenBackupModal && onOpenBackupModal(vm)}
                          >
                            <span>Backup ({vm.backup_count || 0})</span>
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => onNavigateVM && onNavigateVM(vm.id)}
                          >
                            <span>Detail</span>
                          </button>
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

      {/* Audit Log Section */}
      <div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px', flexWrap: 'wrap', gap: '10px' }}>
          <h2 style={{ fontSize: '0.95rem', fontWeight: 600 }}>Log Audit Operasional</h2>

          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleExportCSV}
              disabled={isExporting || auditTotal === 0}
            >
              <Download size={12} />
              <span>CSV</span>
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleExportJSON}
              disabled={isExporting || auditTotal === 0}
            >
              <Download size={12} />
              <span>JSON</span>
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={fetchAuditLogs}
              disabled={auditLoading}
              title="Muat ulang"
            >
              <RefreshCw size={12} className={auditLoading ? 'spin' : ''} />
            </button>
          </div>
        </div>

        {/* Compact Filter Bar */}
        <div className="glass-panel" style={{ padding: '10px 12px', marginBottom: '10px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' }}>
          <div style={{ position: 'relative', flex: 1, minWidth: '220px', maxWidth: '340px' }}>
            <Search size={14} color="#6b7280" style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }} />
            <input
              type="text"
              placeholder="Filter VM, pengguna, atau keterangan..."
              className="form-input"
              style={{ paddingLeft: '30px', height: '30px', fontSize: '0.8rem' }}
              value={auditSearch}
              onChange={(e) => {
                setAuditSearch(e.target.value);
                setAuditPage(1);
              }}
            />
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <select
              className="form-select"
              style={{ width: 'auto', height: '30px', padding: '0 10px', fontSize: '0.78rem' }}
              value={auditAction}
              onChange={(e) => {
                setAuditAction(e.target.value);
                setAuditPage(1);
              }}
            >
              <option value="ALL">Semua Aksi</option>
              <option value="START_VM">START_VM</option>
              <option value="STOP_VM">STOP_VM</option>
              <option value="RESTART_VM">RESTART_VM</option>
              <option value="BACKUP_VM">BACKUP_VM</option>
              <option value="AUTO_BACKUP_VM">AUTO_BACKUP_VM</option>
              <option value="RESTORE_VM">RESTORE_VM</option>
              <option value="REBUILD_VM">REBUILD_VM</option>
              <option value="CREATE_VM">CREATE_VM</option>
              <option value="EDIT_VM">EDIT_VM</option>
              <option value="DELETE_VM">DELETE_VM</option>
            </select>

            <select
              className="form-select"
              style={{ width: 'auto', height: '30px', padding: '0 10px', fontSize: '0.78rem' }}
              value={auditStatus}
              onChange={(e) => {
                setAuditStatus(e.target.value);
                setAuditPage(1);
              }}
            >
              <option value="ALL">Semua Status</option>
              <option value="SUCCESS">SUCCESS</option>
              <option value="FAILED">FAILED</option>
            </select>

            <select
              className="form-select"
              style={{ width: 'auto', height: '30px', padding: '0 8px', fontSize: '0.78rem' }}
              value={auditLimit}
              onChange={(e) => {
                setAuditLimit(parseInt(e.target.value, 10));
                setAuditPage(1);
              }}
            >
              <option value={10}>10 baris</option>
              <option value={20}>20 baris</option>
              <option value={50}>50 baris</option>
            </select>
          </div>
        </div>

        <div className="table-container">
          <table>
            <thead>
              <tr>
                <th>Waktu</th>
                <th>Aksi</th>
                <th>Target VM</th>
                <th>Pengguna</th>
                <th>Status</th>
                <th>Keterangan</th>
              </tr>
            </thead>
            <tbody>
              {auditLoading ? (
                <tr>
                  <td colSpan="6" style={{ textAlign: 'center', padding: '24px', color: 'var(--text-muted)' }}>
                    Memuat log...
                  </td>
                </tr>
              ) : auditLogs.length === 0 ? (
                <tr>
                  <td colSpan="6" style={{ textAlign: 'center', color: 'var(--text-dim)', padding: '24px' }}>
                    Tidak ada catatan audit.
                  </td>
                </tr>
              ) : (
                auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td style={{ color: 'var(--text-dim)', fontSize: '0.75rem', fontFamily: 'var(--font-mono)', whiteSpace: 'nowrap' }}>
                      {new Date(log.created_at).toLocaleString('id-ID', {
                        day: '2-digit',
                        month: '2-digit',
                        year: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit'
                      })}
                    </td>
                    <td>
                      <span className="tag-neutral">{log.action}</span>
                    </td>
                    <td style={{ fontWeight: 600 }}>{log.vm_name || '-'}</td>
                    <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                      {log.username || 'system'}
                    </td>
                    <td>
                      <span style={{
                        fontFamily: 'var(--font-mono)',
                        fontSize: '0.73rem',
                        fontWeight: 600,
                        color: log.status === 'SUCCESS' ? '#15803d' : '#b91c1c'
                      }}>
                        {log.status}
                      </span>
                    </td>
                    <td style={{ color: 'var(--text-muted)', fontSize: '0.79rem' }}>{log.details}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginTop: '10px',
          fontSize: '0.78rem',
          color: 'var(--text-muted)'
        }}>
          <div>
            Baris <strong>{fromRecord}–{toRecord}</strong> dari <strong>{auditTotal}</strong>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setAuditPage((p) => Math.max(p - 1, 1))}
              disabled={auditPage <= 1 || auditLoading}
            >
              <ChevronLeft size={13} />
              <span>Prev</span>
            </button>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.76rem', padding: '0 6px' }}>
              {auditPage} / {totalPages}
            </span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setAuditPage((p) => Math.min(p + 1, totalPages))}
              disabled={auditPage >= totalPages || auditLoading}
            >
              <span>Next</span>
              <ChevronRight size={13} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
