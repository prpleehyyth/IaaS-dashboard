import React, { useState, useEffect, useCallback } from 'react';
import { RotateCw, RefreshCw } from 'lucide-react';
import { api } from '../api/client';

export default function DashboardOverview({
  summary,
  loadError = '',
  onRetryLoad,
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
  const [auditError, setAuditError] = useState('');
  const [isExporting, setIsExporting] = useState(false);

  const fetchAuditLogs = useCallback(async () => {
    setAuditLoading(true);
    setAuditError('');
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
      setAuditError(err.message || 'Gagal memuat log audit.');
    } finally {
      setAuditLoading(false);
    }
  }, [auditPage, auditLimit, auditSearch, auditAction, auditStatus]);

  useEffect(() => {
    fetchAuditLogs();
  }, [fetchAuditLogs]);

  const handleExportCSV = async () => {
    setIsExporting(true);
    setAuditError('');
    try {
      const resp = await api.getAuditLogs({
        export: true,
        search: auditSearch.trim(),
        action: auditAction,
        status: auditStatus,
      });
      const logsToExport = resp.logs || [];
      if (logsToExport.length === 0) {
        setAuditError('Tidak ada data log aktivitas untuk diekspor.');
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
      URL.revokeObjectURL(url);
    } catch (err) {
      setAuditError('Gagal mengekspor CSV: ' + err.message);
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportJSON = async () => {
    setIsExporting(true);
    setAuditError('');
    try {
      const resp = await api.getAuditLogs({
        export: true,
        search: auditSearch.trim(),
        action: auditAction,
        status: auditStatus,
      });
      const logsToExport = resp.logs || [];
      if (logsToExport.length === 0) {
        setAuditError('Tidak ada data log aktivitas untuk diekspor.');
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
      setAuditError('Gagal mengekspor JSON: ' + err.message);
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
    if (loadError) {
      return (
        <div
          className="glass-panel"
          style={{ padding: '24px', borderTop: '3px solid var(--accent-rose)' }}
          role="alert"
        >
          <h1 style={{ fontSize: '1.05rem', fontWeight: 700, color: 'var(--text-main)' }}>
            Gagal memuat ringkasan infrastruktur
          </h1>
          <p style={{ fontSize: '0.84rem', color: 'var(--text-muted)', marginTop: '6px' }}>
            {loadError}
          </p>
          {onRetryLoad && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              style={{ marginTop: '14px' }}
              onClick={onRetryLoad}
            >
              Coba Muat Ulang
            </button>
          )}
        </div>
      );
    }

    return (
      <div role="status" aria-label="Memuat ringkasan infrastruktur">
        <span className="sr-only">Memuat data ringkasan infrastruktur...</span>
        <div className="page-header">
          <div>
            <div className="skeleton-block" style={{ width: '220px', height: '24px', marginBottom: '8px' }} />
            <div className="skeleton-block" style={{ width: '340px', maxWidth: '100%', height: '14px' }} />
          </div>
        </div>
        <div className="stat-grid">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="stat-card" style={{ gap: '8px' }}>
              <div className="skeleton-block" style={{ width: '55%', height: '12px' }} />
              <div className="skeleton-block" style={{ width: '40%', height: '24px' }} />
              <div className="skeleton-block" style={{ width: '100%', height: '4px' }} />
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
  const hasAuditFilters = auditSearch.trim() !== '' || auditAction !== 'ALL' || auditStatus !== 'ALL';

  const formatUptimeShort = (secs) => {
    if (!secs || secs <= 0) return '-';
    const hrs = Math.floor(secs / 3600);
    const mins = Math.floor((secs % 3600) / 60);
    return hrs > 0 ? `${hrs}j ${mins}m` : `${mins}m`;
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Ringkasan Infrastruktur</h1>
          <p className="page-subtitle">
            {isAdmin
              ? `Kapasitas ${clusters.length} cluster (${vmwareCount} VMware vSphere, ${proxmoxCount} Proxmox VE) dan ${total_nodes} host fisik.`
              : `Status operasional ${vms.length} virtual machine yang ditugaskan (${running_vms} berjalan).`}
          </p>
        </div>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => onNavigateTab && onNavigateTab('vms')}
          >
            Daftar VM
          </button>
          {isAdmin && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onNavigateTab && onNavigateTab('clusters')}
            >
              Kelola Cluster
            </button>
          )}
        </div>
      </div>

      {/* Unified KPI Strip */}
      <div className="stat-grid">
        {isAdmin ? (
          <>
            <div className="stat-card">
              <div className="stat-lbl">Cluster Terhubung</div>
              <div className="stat-val">{total_clusters}</div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
                {vmwareCount} vSphere, {proxmoxCount} Proxmox
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-lbl">Host Fisik</div>
              <div className="stat-val">{total_nodes}</div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
                Host aktif terhubung
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="stat-card">
              <div className="stat-lbl">VM Ditugaskan</div>
              <div className="stat-val">{vms.length}</div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
                Akses operator aktif
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-lbl">VM Berjalan</div>
              <div className="stat-val" style={{ color: 'var(--accent-emerald)' }}>{running_vms}</div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
                {stopped_vms} dalam status berhenti
              </div>
            </div>
          </>
        )}

        <div className="stat-card">
          <div className="stat-lbl">Total Virtual Machine</div>
          <div className="stat-val">{isAdmin ? total_vms : vms.length}</div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
            <span style={{ color: 'var(--accent-emerald)', fontWeight: 600 }}>{running_vms} berjalan</span> / {stopped_vms} berhenti
          </div>
        </div>

        <div className="stat-card">
          <div className="stat-lbl">Alokasi vCPU</div>
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '8px' }}>
            <div className="stat-val">
              {allocated_cpu}
              <span style={{ fontSize: '0.78rem', color: 'var(--text-dim)', fontWeight: 500 }}>
                {isAdmin ? ` / ${total_cpu_cores}` : ' core'}
              </span>
            </div>
            {isAdmin && (
              <span style={{ fontSize: '0.74rem', fontWeight: 600, color: cpuPct > 80 ? 'var(--accent-rose)' : 'var(--navy-primary)' }}>
                {cpuPct}%
              </span>
            )}
          </div>
          {isAdmin && (
            <div className="progress-track">
              <div
                className="progress-fill"
                style={{
                  width: `${Math.min(cpuPct, 100)}%`,
                  background: cpuPct > 80 ? 'var(--accent-rose)' : 'var(--navy-primary)'
                }}
              />
            </div>
          )}
        </div>

        <div className="stat-card">
          <div className="stat-lbl">Alokasi Memori</div>
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '8px' }}>
            <div className="stat-val">
              {allocated_ram_gb}
              <span style={{ fontSize: '0.78rem', color: 'var(--text-dim)', fontWeight: 500 }}>
                {isAdmin ? ` / ${total_ram_gb} GB` : ' GB'}
              </span>
            </div>
            {isAdmin && (
              <span style={{ fontSize: '0.74rem', fontWeight: 600, color: ramPct > 85 ? 'var(--accent-rose)' : 'var(--text-muted)' }}>
                {ramPct}%
              </span>
            )}
          </div>
          {isAdmin && (
            <div className="progress-track">
              <div
                className="progress-fill"
                style={{
                  width: `${Math.min(ramPct, 100)}%`,
                  background: ramPct > 85 ? 'var(--accent-rose)' : 'var(--navy-primary)'
                }}
              />
            </div>
          )}
        </div>

        <div className="stat-card">
          <div className="stat-lbl">Alokasi Disk</div>
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '8px' }}>
            <div className="stat-val">
              {allocated_disk_gb}
              <span style={{ fontSize: '0.78rem', color: 'var(--text-dim)', fontWeight: 500 }}>
                {isAdmin ? ` / ${Math.round(storageTotalGB)} GB` : ' GB'}
              </span>
            </div>
            {isAdmin && (
              <span style={{ fontSize: '0.74rem', fontWeight: 600, color: diskPct > 85 ? 'var(--accent-rose)' : 'var(--text-muted)' }}>
                {diskPct}%
              </span>
            )}
          </div>
          {isAdmin && (
            <div className="progress-track">
              <div
                className="progress-fill"
                style={{
                  width: `${Math.min(diskPct, 100)}%`,
                  background: diskPct > 85 ? 'var(--accent-rose)' : 'var(--text-dim)'
                }}
              />
            </div>
          )}
        </div>
      </div>

      {/* Admin Cluster Summary Table */}
      {isAdmin && clusters.length > 0 && (
        <section style={{ marginBottom: '28px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px', gap: '8px', flexWrap: 'wrap' }}>
            <h2 style={{ fontSize: '0.96rem', fontWeight: 600 }}>Daftar Cluster Hypervisor</h2>
          </div>

          <div className="table-container">
            <table>
              <thead>
                <tr>
                  <th>Nama Cluster</th>
                  <th>Platform</th>
                  <th>Datacenter</th>
                  <th>Endpoint API</th>
                  <th>Host</th>
                  <th>Kapasitas Host</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {clusters.map((cluster) => {
                  const isVMware = cluster.type === 'VMWARE';
                  const statusUpper = (cluster.status || '').toUpperCase();
                  const isOnline = statusUpper === 'ONLINE' || statusUpper === 'READY' || statusUpper === 'CONNECTED';
                  return (
                    <tr key={cluster.id}>
                      <td>
                        <button
                          type="button"
                          className="vm-link-title"
                          onClick={() => (onNavigateCluster ? onNavigateCluster(cluster.id) : onNavigateTab('clusters'))}
                        >
                          {cluster.name}
                        </button>
                      </td>
                      <td>
                        <span className={isVMware ? 'badge-vmware' : 'badge-proxmox'}>
                          {cluster.type}
                        </span>
                      </td>
                      <td>{cluster.datacenter || '-'}</td>
                      <td style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                        {cluster.endpoint}
                      </td>
                      <td>{cluster.nodes?.length || 0}</td>
                      <td style={{ fontSize: '0.8rem' }}>
                        {cluster.total_cpu_cores} Core / {cluster.total_ram_gb} GB RAM
                      </td>
                      <td>
                        <span className={`status-pill ${isOnline ? 'online' : 'stopped'}`}>
                          <span className={`status-dot ${isOnline ? 'online' : 'stopped'}`} aria-hidden="true" />
                          {cluster.status}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* VM Telemetry & Quick Power Table */}
      <section style={{ marginBottom: '28px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
          <h2 style={{ fontSize: '0.96rem', fontWeight: 600 }}>
            {isAdmin ? 'Telemetri & Kontrol Cepat VM' : 'Virtual Machine Ditugaskan'}
          </h2>
          <span style={{ fontSize: '0.76rem', color: 'var(--text-dim)' }}>
            Sinkronisasi otomatis setiap 15 detik
          </span>
        </div>

        <div className="table-container">
          <table>
            <thead>
              <tr>
                <th>Instance</th>
                <th>Platform</th>
                <th>Alamat IP</th>
                <th>Status</th>
                <th>Utilisasi CPU</th>
                <th>Utilisasi Memori</th>
                <th>Waktu Aktif / Disk</th>
                <th style={{ textAlign: 'right' }}>Tindakan</th>
              </tr>
            </thead>
            <tbody>
              {vms.length === 0 ? (
                <tr>
                  <td colSpan="8" style={{ textAlign: 'center', color: 'var(--text-dim)', padding: '30px' }}>
                    {isAdmin ? 'Belum ada virtual machine terdaftar.' : 'Belum ada virtual machine yang ditugaskan ke akun ini.'}
                  </td>
                </tr>
              ) : (
                vms.map((vm) => {
                  const telem = fleetTelemetry[vm.id];
                  const isRunning = vm.status === 'RUNNING';
                  const hasCpu = isRunning && telem && telem.cpu_usage_pct !== undefined && telem.cpu_usage_pct !== null;
                  const hasRam = isRunning && telem && telem.ram_usage_pct !== undefined && telem.ram_usage_pct !== null;
                  const cpuVal = hasCpu ? telem.cpu_usage_pct : null;
                  const ramVal = hasRam ? telem.ram_usage_pct : null;
                  const ramMB = hasRam && telem.ram_usage_mb ? telem.ram_usage_mb : 0;
                  const isLoading = actionLoadingId === vm.id;

                  return (
                    <tr key={vm.id}>
                      <td>
                        <button
                          type="button"
                          onClick={() => onNavigateVM && onNavigateVM(vm.id)}
                          className="vm-link-title"
                        >
                          {vm.name}
                        </button>
                        <div style={{ fontSize: '0.74rem', color: 'var(--text-dim)', marginTop: '1px' }}>
                          {vm.os_type || 'Tidak diketahui'}{vm.vmid > 0 ? ` #${vm.vmid}` : ''}
                        </div>
                      </td>
                      <td>
                        <span className={vm.hypervisor_type === 'VMWARE' ? 'badge-vmware' : 'badge-proxmox'}>
                          {vm.hypervisor_type}
                        </span>
                      </td>
                      <td style={{ fontSize: '0.8rem', color: vm.ip_address ? 'var(--text-main)' : 'var(--text-dim)' }}>
                        {vm.ip_address || 'Belum diatur'}
                      </td>
                      <td>
                        <span className={`status-pill ${isRunning ? 'running' : 'stopped'}`}>
                          <span className={`status-dot ${isRunning ? 'running' : 'stopped'}`} aria-hidden="true" />
                          {vm.status}
                        </span>
                      </td>
                      <td style={{ minWidth: '130px' }}>
                        {hasCpu ? (
                          <div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.75rem', marginBottom: '3px' }}>
                              <span style={{ color: 'var(--text-muted)' }}>{vm.cpu_cores} core</span>
                              <span style={{ color: cpuVal > 80 ? 'var(--accent-rose)' : 'var(--text-main)', fontWeight: 600 }}>
                                {cpuVal}%
                              </span>
                            </div>
                            <div className="progress-track">
                              <div
                                className="progress-fill"
                                style={{
                                  width: `${Math.min(cpuVal, 100)}%`,
                                  background: cpuVal > 80 ? 'var(--accent-rose)' : 'var(--navy-primary)'
                                }}
                              />
                            </div>
                          </div>
                        ) : (
                          <span style={{ fontSize: '0.78rem', color: 'var(--text-dim)' }}>-</span>
                        )}
                      </td>
                      <td style={{ minWidth: '140px' }}>
                        {hasRam ? (
                          <div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.75rem', marginBottom: '3px' }}>
                              <span style={{ color: 'var(--text-muted)' }}>
                                {ramMB > 0 ? `${ramMB} MB` : `${Math.round(vm.ram_mb / 1024)} GB`}
                              </span>
                              <span style={{ color: ramVal > 85 ? 'var(--accent-rose)' : 'var(--text-main)', fontWeight: 600 }}>
                                {ramVal}%
                              </span>
                            </div>
                            <div className="progress-track">
                              <div
                                className="progress-fill"
                                style={{
                                  width: `${Math.min(ramVal, 100)}%`,
                                  background: ramVal > 85 ? 'var(--accent-rose)' : 'var(--navy-primary)'
                                }}
                              />
                            </div>
                          </div>
                        ) : (
                          <span style={{ fontSize: '0.78rem', color: 'var(--text-dim)' }}>-</span>
                        )}
                      </td>
                      <td style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                        <div>{isRunning ? formatUptimeShort(telem?.uptime_seconds) : 'Mati'}</div>
                        <div style={{ color: 'var(--text-dim)', fontSize: '0.73rem' }}>{vm.disk_gb} GB</div>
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
                                Matikan
                              </button>
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                title="Mulai ulang VM"
                                aria-label={`Mulai ulang VM ${vm.name}`}
                                onClick={() => handleAction(onRestartVM, vm)}
                                disabled={isLoading}
                              >
                                <RotateCw size={12} className={isLoading ? 'spin' : ''} aria-hidden="true" />
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              className="btn btn-success btn-sm"
                              title="Nyalakan VM"
                              onClick={() => handleAction(onStartVM, vm)}
                              disabled={isLoading}
                            >
                              Nyalakan
                            </button>
                          )}
                          {isRunning && onOpenConsole && (
                            <button
                              type="button"
                              className="btn btn-console btn-sm"
                              title="Buka konsol VM"
                              onClick={() => onOpenConsole(vm)}
                            >
                              Konsol
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => onOpenBackupModal && onOpenBackupModal(vm)}
                          >
                            Backup ({vm.backup_count || 0})
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => onNavigateVM && onNavigateVM(vm.id)}
                          >
                            Detail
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
      </section>

      {/* Operational Audit Log Section */}
      <section>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px', flexWrap: 'wrap', gap: '10px' }}>
          <h2 style={{ fontSize: '0.96rem', fontWeight: 600 }}>Log Audit Operasional</h2>

          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleExportCSV}
              disabled={isExporting || auditTotal === 0}
            >
              Ekspor CSV
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleExportJSON}
              disabled={isExporting || auditTotal === 0}
            >
              Ekspor JSON
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={fetchAuditLogs}
              disabled={auditLoading}
              title="Muat ulang log audit"
              aria-label="Muat ulang log audit"
            >
              <RefreshCw size={12} className={auditLoading ? 'spin' : ''} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Flat Filter Toolbar */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px', marginBottom: '12px' }}>
          <div style={{ flex: 1, minWidth: '220px', maxWidth: '340px' }}>
            <label htmlFor="audit-search-input" className="sr-only">Cari log audit</label>
            <input
              id="audit-search-input"
              type="search"
              placeholder="Cari VM, operator, atau detail aktivitas..."
              className="form-input"
              style={{ height: '34px', fontSize: '0.81rem' }}
              value={auditSearch}
              onChange={(e) => {
                setAuditSearch(e.target.value);
                setAuditPage(1);
              }}
            />
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <select
              aria-label="Filter jenis aksi"
              className="form-select"
              style={{ width: 'auto', height: '34px', padding: '0 10px', fontSize: '0.8rem' }}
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
              aria-label="Filter status log"
              className="form-select"
              style={{ width: 'auto', height: '34px', padding: '0 10px', fontSize: '0.8rem' }}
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
              aria-label="Jumlah baris per halaman"
              className="form-select"
              style={{ width: 'auto', height: '34px', padding: '0 8px', fontSize: '0.8rem' }}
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

            {hasAuditFilters && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setAuditSearch('');
                  setAuditAction('ALL');
                  setAuditStatus('ALL');
                  setAuditPage(1);
                }}
              >
                Reset Filter
              </button>
            )}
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
                  <td colSpan="6" style={{ textAlign: 'center', padding: '26px', color: 'var(--text-muted)' }}>
                    Memuat catatan audit...
                  </td>
                </tr>
              ) : auditError ? (
                <tr>
                  <td colSpan="6" style={{ textAlign: 'center', padding: '26px', color: 'var(--accent-rose)' }}>
                    <span>{auditError}</span>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      style={{ marginLeft: '10px' }}
                      onClick={fetchAuditLogs}
                    >
                      Coba Lagi
                    </button>
                  </td>
                </tr>
              ) : auditLogs.length === 0 ? (
                <tr>
                  <td colSpan="6" style={{ textAlign: 'center', color: 'var(--text-dim)', padding: '26px' }}>
                    {hasAuditFilters
                      ? 'Tidak ada catatan audit yang cocok dengan filter saat ini.'
                      : 'Belum ada catatan audit operasional.'}
                  </td>
                </tr>
              ) : (
                auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td style={{ color: 'var(--text-dim)', fontSize: '0.78rem', whiteSpace: 'nowrap' }}>
                      {new Date(log.created_at).toLocaleString('id-ID', {
                        day: '2-digit',
                        month: '2-digit',
                        year: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit'
                      })}
                    </td>
                    <td style={{ fontWeight: 600, fontSize: '0.78rem', color: 'var(--text-main)', whiteSpace: 'nowrap' }}>
                      {log.action}
                    </td>
                    <td style={{ fontWeight: 600 }}>{log.vm_name || '-'}</td>
                    <td style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                      {log.username || 'system'}
                    </td>
                    <td>
                      <span
                        style={{
                          fontSize: '0.75rem',
                          fontWeight: 600,
                          color: log.status === 'SUCCESS' ? 'var(--accent-emerald)' : 'var(--accent-rose)'
                        }}
                      >
                        {log.status}
                      </span>
                    </td>
                    <td style={{ color: 'var(--text-muted)', fontSize: '0.81rem' }}>{log.details || '-'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '10px',
            marginTop: '12px',
            fontSize: '0.79rem',
            color: 'var(--text-muted)'
          }}
        >
          <div>
            Baris <strong>{fromRecord} - {toRecord}</strong> dari <strong>{auditTotal}</strong>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setAuditPage((p) => Math.max(p - 1, 1))}
              disabled={auditPage <= 1 || auditLoading}
            >
              Sebelumnya
            </button>
            <span style={{ fontSize: '0.78rem', padding: '0 6px', color: 'var(--text-main)' }}>
              {auditPage} / {totalPages}
            </span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setAuditPage((p) => Math.min(p + 1, totalPages))}
              disabled={auditPage >= totalPages || auditLoading}
            >
              Berikutnya
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
