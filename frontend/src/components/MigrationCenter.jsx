/*
 * Design Read: Cross-Hypervisor VM Migration Center for PT PAL Private Cloud
 * administrators, in maritime-industrial operational-editorial style.
 * Dial: ENERGY 2 / RHYTHM 2 / MOTION 1 (aligned with DESIGN.md & index.css).
 * R-04 / R-31 Notes:
 * - Icons: lucide-react utility glyphs (RefreshCw, Copy, Check, X, ChevronDown,
 *   ChevronUp) match existing console toolbars and always carry aria-hidden="true"
 *   paired with visible text or aria-label.
 * - Typography & Palette: Plus Jakarta Sans + tabular-nums uniformly across KPIs,
 *   tables, logs, and worker tokens; flat #FFFFFF data surfaces with #D9D4CA
 *   hairlines and single PT PAL Maritime Navy (#0B3D91) accent.
 */
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { RefreshCw, Copy, Check, X, ChevronDown, ChevronUp } from 'lucide-react';
import { migrationsAPI, migrationWorkersAPI } from '../api/client';

const ACTIVE_STATES = new Set([
  'PENDING',
  'VALIDATING',
  'PRE_SEEDING',
  'READY_FOR_CUTOVER',
  'QUIESCING_SOURCE',
  'TRANSFERRING',
  'FINAL_DELTA_SYNC',
  'PROVISIONING_TARGET',
  'VERIFYING',
  'ROLLING_BACK',
]);

const CANCELLABLE_STATES = new Set([
  'PENDING',
  'VALIDATING',
  'PRE_SEEDING',
  'READY_FOR_CUTOVER',
  'QUIESCING_SOURCE',
  'TRANSFERRING',
  'FINAL_DELTA_SYNC',
  'PROVISIONING_TARGET',
  'VERIFYING',
]);

function isActiveState(state) {
  return ACTIVE_STATES.has((state || '').toUpperCase());
}

function isCancellableState(state) {
  return CANCELLABLE_STATES.has((state || '').toUpperCase());
}

function formatBytesGB(bytes) {
  const num = Number(bytes || 0);
  if (!num || num <= 0) return '0.00 GB';
  return `${(num / (1024 ** 3)).toFixed(2)} GB`;
}

function formatETA(seconds) {
  const sec = Math.max(0, Math.round(Number(seconds || 0)));
  if (!sec) return '-';
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const rem = sec % 60;
  if (hrs > 0) return `${hrs}j ${mins}m`;
  if (mins > 0) return `${mins}m ${rem}d`;
  return `${rem}d`;
}

function formatTimestamp(ts) {
  if (!ts) return '-';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString('id-ID', {
    dateStyle: 'short',
    timeStyle: 'medium',
  });
}

function getStateBadgeStyle(state) {
  const s = (state || '').toUpperCase();
  if (s === 'COMPLETED') {
    return { background: '#ecfdf5', color: '#14532d', border: '1px solid #bbf7d0', dot: '#15803d' };
  }
  if (s === 'READY_FOR_CUTOVER' || s === 'ROLLING_BACK') {
    return { background: '#fffbeb', color: '#78350f', border: '1px solid #f5d08a', dot: '#b45309' };
  }
  if (s === 'FAILED' || s === 'CANCELLED') {
    return { background: '#fef2f2', color: '#991b1b', border: '1px solid #fecaca', dot: '#b91c1c' };
  }
  return { background: 'var(--navy-light)', color: 'var(--navy-primary)', border: '1px solid var(--navy-border)', dot: '#0b3d91' };
}

function getWorkerStatusStyle(status) {
  const s = (status || '').toUpperCase();
  if (s === 'ONLINE') {
    return { background: '#ecfdf5', color: '#14532d', border: '1px solid #bbf7d0', dot: '#15803d' };
  }
  if (s === 'BUSY') {
    return { background: '#fffbeb', color: '#78350f', border: '1px solid #f5d08a', dot: '#b45309' };
  }
  return { background: '#fef2f2', color: '#991b1b', border: '1px solid #fecaca', dot: '#b91c1c' };
}

function getLogLevelStyle(level) {
  const lvl = (level || 'INFO').toUpperCase();
  if (lvl === 'ERROR') {
    return { background: '#fef2f2', color: '#991b1b', border: '1px solid #fecaca' };
  }
  if (lvl === 'WARN' || lvl === 'WARNING') {
    return { background: '#fffbeb', color: '#78350f', border: '1px solid #f5d08a' };
  }
  return { background: 'var(--bg-surface)', color: 'var(--text-muted)', border: '1px solid var(--border-subtle)' };
}

export default function MigrationCenter({
  clusters = [],
  vms = [],
  initialMigrationId = null,
  onClearInitialMigration,
  onNavigateVM,
  onRefresh,
  showToast,
}) {
  const [activeSectionTab, setActiveSectionTab] = useState('jobs'); // 'jobs' | 'workers'

  // Jobs state
  const [migrations, setMigrations] = useState([]);
  const [jobsLoading, setJobsLoading] = useState(true);
  const [jobsError, setJobsError] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL'); // 'ALL' | 'ACTIVE' | 'CUTOVER' | 'COMPLETED' | 'FAILED'

  // Selected job detail panel state
  const [selectedJobId, setSelectedJobId] = useState(initialMigrationId || null);
  const [jobDetail, setJobDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [wsConnectedIds, setWsConnectedIds] = useState({});

  // Action states
  const [actionJobId, setActionJobId] = useState(null);
  const [confirmCleanupJob, setConfirmCleanupJob] = useState(null);
  const [confirmCancelJob, setConfirmCancelJob] = useState(null);

  // Workers state
  const [workers, setWorkers] = useState([]);
  const [workersLoading, setWorkersLoading] = useState(true);
  const [workersError, setWorkersError] = useState('');
  const [showRegisterForm, setShowRegisterForm] = useState(false);
  const [registeringWorker, setRegisteringWorker] = useState(false);
  const [confirmDeleteWorker, setConfirmDeleteWorker] = useState(null);
  const [deletingWorkerId, setDeletingWorkerId] = useState(null);
  const [newWorkerTokenInfo, setNewWorkerTokenInfo] = useState(null);
  const [copiedToken, setCopiedToken] = useState(false);

  // Worker form fields
  const [workerClusterId, setWorkerClusterId] = useState(clusters[0]?.id || '');
  const [workerNodeId, setWorkerNodeId] = useState(clusters[0]?.nodes?.[0]?.id || '');
  const [workerName, setWorkerName] = useState('');
  const [workerType, setWorkerType] = useState('PROXMOX_VM');
  const [workerEndpoint, setWorkerEndpoint] = useState('');
  const [workerVmid, setWorkerVmid] = useState('');
  const [workerMaxJobs, setWorkerMaxJobs] = useState('2');
  const [workerFormError, setWorkerFormError] = useState('');

  // Keep active WS connections map in ref
  const wsMapRef = useRef({});
  const selectedJobIdRef = useRef(selectedJobId);
  selectedJobIdRef.current = selectedJobId;

  const vmMap = useMemo(() => {
    const map = {};
    vms.forEach((v) => {
      if (v.id) map[v.id] = v;
    });
    return map;
  }, [vms]);

  const clusterMap = useMemo(() => {
    const map = {};
    clusters.forEach((c) => {
      if (c.id) map[c.id] = c;
    });
    return map;
  }, [clusters]);

  // Keep default worker cluster synced if clusters arrive asynchronously
  useEffect(() => {
    if (!workerClusterId && clusters.length > 0) {
      setWorkerClusterId(clusters[0].id);
      setWorkerNodeId(clusters[0].nodes?.[0]?.id || '');
    }
  }, [clusters, workerClusterId]);

  // Honor newly created migration passed from App/MigrateVMModal
  useEffect(() => {
    if (initialMigrationId) {
      setActiveSectionTab('jobs');
      setSelectedJobId(initialMigrationId);
      if (onClearInitialMigration) onClearInitialMigration();
    }
  }, [initialMigrationId, onClearInitialMigration]);

  // Escape closes inline confirmation bars or job detail panel
  useEffect(() => {
    const handleEsc = (e) => {
      if (e.key !== 'Escape') return;
      if (confirmCleanupJob) setConfirmCleanupJob(null);
      else if (confirmCancelJob) setConfirmCancelJob(null);
      else if (confirmDeleteWorker) setConfirmDeleteWorker(null);
      else if (selectedJobId) setSelectedJobId(null);
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [confirmCleanupJob, confirmCancelJob, confirmDeleteWorker, selectedJobId]);

  const loadMigrations = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setJobsLoading(true);
    setJobsError('');
    try {
      const resp = await migrationsAPI.list();
      const list = Array.isArray(resp) ? resp : resp?.migrations || [];
      setMigrations(list);
    } catch (err) {
      setJobsError(err.message || 'Gagal memuat daftar job migrasi.');
    } finally {
      if (!silent) setJobsLoading(false);
    }
  }, []);

  const loadWorkers = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setWorkersLoading(true);
    setWorkersError('');
    try {
      const resp = await migrationWorkersAPI.list();
      const list = Array.isArray(resp) ? resp : resp?.workers || [];
      setWorkers(list);
    } catch (err) {
      setWorkersError(err.message || 'Gagal memuat daftar migration worker.');
    } finally {
      if (!silent) setWorkersLoading(false);
    }
  }, []);

  const loadJobDetail = useCallback(async (jobId, { silent = false } = {}) => {
    if (!jobId) {
      setJobDetail(null);
      return;
    }
    if (!silent) setDetailLoading(true);
    setDetailError('');
    try {
      const resp = await migrationsAPI.getDetail(jobId);
      setJobDetail(resp);
      if (resp?.migration?.id) {
        setMigrations((prev) =>
          prev.map((m) => (m.id === resp.migration.id ? { ...m, ...resp.migration } : m))
        );
      }
    } catch (err) {
      setDetailError(err.message || 'Gagal memuat detail job migrasi.');
    } finally {
      if (!silent) setDetailLoading(false);
    }
  }, []);

  const loadAll = useCallback(async () => {
    await Promise.all([loadMigrations(), loadWorkers()]);
    if (selectedJobIdRef.current) {
      await loadJobDetail(selectedJobIdRef.current, { silent: true });
    }
  }, [loadMigrations, loadWorkers, loadJobDetail]);

  useEffect(() => {
    loadMigrations();
    loadWorkers();
  }, [loadMigrations, loadWorkers]);

  useEffect(() => {
    if (selectedJobId) {
      loadJobDetail(selectedJobId);
    } else {
      setJobDetail(null);
      setDetailError('');
    }
  }, [selectedJobId, loadJobDetail]);

  // Real-time WebSocket progress streaming for active jobs
  const activeJobIdsKey = useMemo(() => {
    return migrations
      .filter((m) => isActiveState(m.state))
      .map((m) => m.id)
      .sort()
      .join(',');
  }, [migrations]);

  useEffect(() => {
    const activeIds = activeJobIdsKey ? activeJobIdsKey.split(',').filter(Boolean) : [];
    const activeSet = new Set(activeIds);

    // Close sockets for jobs that are no longer active
    Object.keys(wsMapRef.current).forEach((id) => {
      if (!activeSet.has(id)) {
        try {
          wsMapRef.current[id].close();
        } catch {
          // ignore close errors
        }
        delete wsMapRef.current[id];
        setWsConnectedIds((prev) => {
          if (!prev[id]) return prev;
          const next = { ...prev };
          delete next[id];
          return next;
        });
      }
    });

    // Open sockets for newly active jobs
    activeIds.forEach((jobId) => {
      if (wsMapRef.current[jobId]) return;
      try {
        const wsUrl = migrationsAPI.getWebSocketURL(jobId);
        const ws = new WebSocket(wsUrl);
        wsMapRef.current[jobId] = ws;

        ws.onopen = () => {
          setWsConnectedIds((prev) => ({ ...prev, [jobId]: true }));
        };

        ws.onmessage = (event) => {
          try {
            const payload = JSON.parse(event.data);
            const targetId = payload.migration_id || payload.id || jobId;

            setMigrations((prev) =>
              prev.map((m) => {
                if (m.id !== targetId) return m;
                return {
                  ...m,
                  state: payload.state || m.state,
                  progress_pct:
                    payload.progress_pct !== undefined ? payload.progress_pct : m.progress_pct,
                  bytes_transferred:
                    payload.bytes_transferred !== undefined
                      ? payload.bytes_transferred
                      : m.bytes_transferred,
                  bytes_total:
                    payload.bytes_total !== undefined ? payload.bytes_total : m.bytes_total,
                  transfer_speed_mbps:
                    payload.transfer_speed_mbps !== undefined
                      ? payload.transfer_speed_mbps
                      : m.transfer_speed_mbps,
                  eta_seconds:
                    payload.eta_seconds !== undefined ? payload.eta_seconds : m.eta_seconds,
                  error_message:
                    payload.error_message !== undefined ? payload.error_message : m.error_message,
                  updated_at: payload.updated_at || new Date().toISOString(),
                };
              })
            );

            // Update currently open detail view
            if (selectedJobIdRef.current === targetId) {
              setJobDetail((prev) => {
                if (!prev || prev.migration?.id !== targetId) return prev;
                const updatedMig = {
                  ...prev.migration,
                  state: payload.state || prev.migration.state,
                  progress_pct:
                    payload.progress_pct !== undefined
                      ? payload.progress_pct
                      : prev.migration.progress_pct,
                  bytes_transferred:
                    payload.bytes_transferred !== undefined
                      ? payload.bytes_transferred
                      : prev.migration.bytes_transferred,
                  bytes_total:
                    payload.bytes_total !== undefined
                      ? payload.bytes_total
                      : prev.migration.bytes_total,
                  transfer_speed_mbps:
                    payload.transfer_speed_mbps !== undefined
                      ? payload.transfer_speed_mbps
                      : prev.migration.transfer_speed_mbps,
                  eta_seconds:
                    payload.eta_seconds !== undefined
                      ? payload.eta_seconds
                      : prev.migration.eta_seconds,
                  error_message:
                    payload.error_message !== undefined
                      ? payload.error_message
                      : prev.migration.error_message,
                };

                const nextLogs = Array.isArray(prev.logs) ? [...prev.logs] : [];
                if (payload.message) {
                  const lastLog = nextLogs[nextLogs.length - 1];
                  if (!lastLog || lastLog.message !== payload.message) {
                    nextLogs.push({
                      id: `ws-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                      phase: payload.phase || payload.state || updatedMig.state,
                      level: payload.level || 'INFO',
                      message: payload.message,
                      created_at: payload.timestamp || new Date().toISOString(),
                    });
                  }
                }
                return {
                  ...prev,
                  migration: updatedMig,
                  disks: Array.isArray(payload.disks) ? payload.disks : prev.disks,
                  logs: nextLogs,
                };
              });

              // Refresh full detail when reaching terminal or cutover state
              if (
                payload.state &&
                (!isActiveState(payload.state) || payload.state === 'READY_FOR_CUTOVER')
              ) {
                loadJobDetail(targetId, { silent: true });
                if (onRefresh) onRefresh();
              }
            }
          } catch {
            // ignore non-JSON frames
          }
        };

        ws.onerror = () => {
          setWsConnectedIds((prev) => {
            const next = { ...prev };
            delete next[jobId];
            return next;
          });
        };

        ws.onclose = () => {
          delete wsMapRef.current[jobId];
          setWsConnectedIds((prev) => {
            if (!prev[jobId]) return prev;
            const next = { ...prev };
            delete next[jobId];
            return next;
          });
        };
      } catch {
        // WebSocket unavailable, fallback polling handles updates
      }
    });
  }, [activeJobIdsKey, loadJobDetail, onRefresh]);

  // Cleanup all WebSockets on unmount
  useEffect(() => {
    return () => {
      Object.values(wsMapRef.current).forEach((ws) => {
        try {
          ws.close();
        } catch {
          // ignore
        }
      });
      wsMapRef.current = {};
    };
  }, []);

  // Fallback periodic sync every 5 seconds while active jobs exist
  useEffect(() => {
    if (!activeJobIdsKey) return undefined;
    const timer = setInterval(() => {
      loadMigrations({ silent: true });
      if (selectedJobIdRef.current) {
        loadJobDetail(selectedJobIdRef.current, { silent: true });
      }
    }, 5000);
    return () => clearInterval(timer);
  }, [activeJobIdsKey, loadMigrations, loadJobDetail]);

  // Job actions
  const handleTriggerCutover = async (job) => {
    setActionJobId(job.id);
    try {
      await migrationsAPI.cutover(job.id);
      if (showToast) showToast(`Cutover final dimulai untuk migrasi ${job.vm_name || job.id.slice(0, 8)}.`);
      await loadMigrations({ silent: true });
      if (selectedJobId === job.id) await loadJobDetail(job.id, { silent: true });
      if (onRefresh) onRefresh();
    } catch (err) {
      if (showToast) showToast(err.message || 'Gagal memicu cutover migrasi.', 'error');
    } finally {
      setActionJobId(null);
    }
  };

  const handleConfirmCancel = async () => {
    if (!confirmCancelJob) return;
    const job = confirmCancelJob;
    setActionJobId(job.id);
    try {
      await migrationsAPI.cancel(job.id);
      if (showToast) showToast(`Migrasi ${job.vm_name || job.id.slice(0, 8)} dibatalkan dan proses rollback dijalankan.`);
      setConfirmCancelJob(null);
      await loadMigrations({ silent: true });
      if (selectedJobId === job.id) await loadJobDetail(job.id, { silent: true });
      if (onRefresh) onRefresh();
    } catch (err) {
      if (showToast) showToast(err.message || 'Gagal membatalkan job migrasi.', 'error');
    } finally {
      setActionJobId(null);
    }
  };

  const handleConfirmCleanupSource = async () => {
    if (!confirmCleanupJob) return;
    const job = confirmCleanupJob;
    setActionJobId(job.id);
    try {
      await migrationsAPI.cleanupSource(job.id);
      if (showToast) showToast(`VM sumber standby untuk ${job.vm_name || job.id.slice(0, 8)} berhasil dibersihkan.`);
      setConfirmCleanupJob(null);
      await loadMigrations({ silent: true });
      if (selectedJobId === job.id) await loadJobDetail(job.id, { silent: true });
      if (onRefresh) onRefresh();
    } catch (err) {
      if (showToast) showToast(err.message || 'Gagal membersihkan VM sumber.', 'error');
    } finally {
      setActionJobId(null);
    }
  };

  // Worker actions
  const selectedWorkerCluster = clusters.find((c) => c.id === workerClusterId) || null;
  const workerNodes = selectedWorkerCluster?.nodes || [];

  const handleRegisterWorker = async (e) => {
    e.preventDefault();
    setWorkerFormError('');
    if (!workerClusterId || !workerName.trim() || !workerEndpoint.trim()) {
      setWorkerFormError('Cluster, Nama Worker, dan Endpoint URL wajib diisi.');
      return;
    }

    setRegisteringWorker(true);
    try {
      const payload = {
        cluster_id: workerClusterId,
        node_id: workerNodeId || '',
        name: workerName.trim(),
        worker_type: workerType,
        endpoint_url: workerEndpoint.trim(),
        worker_vmid: parseInt(workerVmid, 10) || 0,
        max_concurrent_jobs: Math.max(1, parseInt(workerMaxJobs, 10) || 2),
      };
      const resp = await migrationWorkersAPI.register(payload);
      const createdWorker = resp?.worker || resp;
      const authToken = resp?.auth_token || '';

      setNewWorkerTokenInfo({
        workerName: createdWorker?.name || workerName.trim(),
        workerId: createdWorker?.id || '',
        authToken,
      });
      setWorkerName('');
      setWorkerEndpoint('');
      setWorkerVmid('');
      setWorkerMaxJobs('2');
      setShowRegisterForm(false);

      if (showToast) showToast(`Migration worker '${createdWorker?.name || payload.name}' berhasil didaftarkan.`);
      await loadWorkers({ silent: true });
    } catch (err) {
      setWorkerFormError(err.message || 'Gagal mendaftarkan migration worker.');
    } finally {
      setRegisteringWorker(false);
    }
  };

  const handleConfirmDeleteWorker = async () => {
    if (!confirmDeleteWorker) return;
    const worker = confirmDeleteWorker;
    setDeletingWorkerId(worker.id);
    try {
      await migrationWorkersAPI.remove(worker.id);
      if (showToast) showToast(`Worker migrasi '${worker.name}' berhasil dihapus.`);
      setConfirmDeleteWorker(null);
      await loadWorkers({ silent: true });
    } catch (err) {
      if (showToast) showToast(err.message || 'Gagal menghapus worker.', 'error');
    } finally {
      setDeletingWorkerId(null);
    }
  };

  const handleCopyToken = (token) => {
    if (!token) return;
    navigator.clipboard?.writeText(token);
    setCopiedToken(true);
    setTimeout(() => setCopiedToken(false), 2000);
  };

  // KPI metrics derived strictly from live API state
  const kpis = useMemo(() => {
    const activeCount = migrations.filter((m) => isActiveState(m.state)).length;
    const cutoverCount = migrations.filter((m) => (m.state || '').toUpperCase() === 'READY_FOR_CUTOVER').length;
    const completedCount = migrations.filter((m) => (m.state || '').toUpperCase() === 'COMPLETED').length;
    const onlineWorkers = workers.filter((w) => (w.status || '').toUpperCase() === 'ONLINE').length;
    return {
      activeCount,
      cutoverCount,
      completedCount,
      totalWorkers: workers.length,
      onlineWorkers,
    };
  }, [migrations, workers]);

  const filteredMigrations = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return migrations.filter((m) => {
      const vmInfo = m.vm_id ? vmMap[m.vm_id] : null;
      const resolvedVmName = m.vm_name || vmInfo?.name || '';
      const srcClusterName = m.source_cluster_name || clusterMap[m.source_cluster_id]?.name || m.source_cluster_id || '';
      const tgtClusterName = m.target_cluster_name || clusterMap[m.target_cluster_id]?.name || m.target_cluster_id || '';
      const matchesSearch =
        !q ||
        resolvedVmName.toLowerCase().includes(q) ||
        (m.id || '').toLowerCase().includes(q) ||
        srcClusterName.toLowerCase().includes(q) ||
        tgtClusterName.toLowerCase().includes(q) ||
        (m.target_storage || '').toLowerCase().includes(q) ||
        (m.state || '').toLowerCase().includes(q);

      const st = (m.state || '').toUpperCase();
      const matchesStatus =
        statusFilter === 'ALL' ||
        (statusFilter === 'ACTIVE' && isActiveState(st)) ||
        (statusFilter === 'CUTOVER' && st === 'READY_FOR_CUTOVER') ||
        (statusFilter === 'COMPLETED' && st === 'COMPLETED') ||
        (statusFilter === 'FAILED' && (st === 'FAILED' || st === 'CANCELLED'));

      return matchesSearch && matchesStatus;
    });
  }, [migrations, searchTerm, statusFilter, vmMap, clusterMap]);

  const activeDetailMigration = jobDetail?.migration || migrations.find((m) => m.id === selectedJobId) || null;
  const detailDisks = Array.isArray(jobDetail?.disks) ? jobDetail.disks : [];
  const detailLogs = Array.isArray(jobDetail?.logs) ? jobDetail.logs : [];

  return (
    <div>
      {/* Page Header */}
      <div className="page-header">
        <div>
          <h1 className="page-title">Pusat Migrasi VM</h1>
          <p className="page-subtitle">
            Orkestrasi migrasi VM lintas hypervisor (Proxmox VE SAN dan VMware vSphere) dengan pemantauan transfer real-time.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={loadAll}
            disabled={jobsLoading && workersLoading}
          >
            <RefreshCw
              size={13}
              className={jobsLoading || workersLoading ? 'spin' : ''}
              aria-hidden="true"
            />
            <span>Muat Ulang</span>
          </button>
        </div>
      </div>

      {/* Unified Compact KPI Strip */}
      <div className="stat-grid">
        <div className="stat-card">
          <div className="stat-lbl">Job Aktif</div>
          <div className="stat-val" style={{ color: kpis.activeCount > 0 ? 'var(--navy-primary)' : 'var(--text-main)' }}>
            {kpis.activeCount}
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
            Total {migrations.length} riwayat migrasi
          </div>
        </div>

        <div className="stat-card">
          <div className="stat-lbl">Siap Cutover</div>
          <div className="stat-val" style={{ color: kpis.cutoverCount > 0 ? '#92400e' : 'var(--text-main)' }}>
            {kpis.cutoverCount}
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
            Menunggu eksekusi final delta sync
          </div>
        </div>

        <div className="stat-card">
          <div className="stat-lbl">Selesai</div>
          <div className="stat-val" style={{ color: kpis.completedCount > 0 ? 'var(--accent-emerald)' : 'var(--text-main)' }}>
            {kpis.completedCount}
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
            Migrasi selesai dan terverifikasi
          </div>
        </div>

        <div className="stat-card">
          <div className="stat-lbl">Worker Terdaftar</div>
          <div className="stat-val">{kpis.totalWorkers}</div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
            {kpis.onlineWorkers} worker aktif
          </div>
        </div>
      </div>

      {/* Section Tabs: Migrations vs Workers */}
      <div
        role="tablist"
        aria-label="Bagian Pusat Migrasi VM"
        style={{
          display: 'flex',
          gap: '4px',
          borderBottom: '1px solid var(--border-subtle)',
          marginBottom: '18px',
          overflowX: 'auto',
        }}
      >
        {[
          { id: 'jobs', label: `Job Migrasi (${migrations.length})` },
          { id: 'workers', label: `Worker Migrasi (${workers.length})` },
        ].map((tab) => {
          const isActive = activeSectionTab === tab.id;
          return (
            <button
              key={tab.id}
              id={`mig-tab-${tab.id}`}
              type="button"
              role="tab"
              className={`mig-section-tab ${isActive ? 'active' : ''}`}
              aria-selected={isActive}
              aria-controls={`mig-panel-${tab.id}`}
              onClick={() => setActiveSectionTab(tab.id)}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: MIGRATION JOBS */}
      {activeSectionTab === 'jobs' && (
        <div id="mig-panel-jobs" role="tabpanel" aria-labelledby="mig-tab-jobs">
          {jobsError && (
            <div
              className="error-banner"
              role="alert"
              style={{ marginBottom: '14px', justifyContent: 'space-between', flexWrap: 'wrap' }}
            >
              <span>{jobsError}</span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => loadMigrations()}>
                Coba Muat Ulang
              </button>
            </div>
          )}

          {/* Inline Confirmation: Cancel & Rollback */}
          {confirmCancelJob && (
            <div
              role="region"
              aria-label="Konfirmasi pembatalan migrasi"
              style={{
                background: '#fef2f2',
                border: '1px solid #fecaca',
                borderTop: '3px solid #991b1b',
                borderRadius: '4px',
                padding: '14px 16px',
                marginBottom: '14px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '14px',
                flexWrap: 'wrap',
              }}
            >
              <div>
                <div style={{ fontWeight: 700, color: '#991b1b', fontSize: '0.88rem' }}>
                  Konfirmasi Batalkan &amp; Rollback: {confirmCancelJob.vm_name || vmMap[confirmCancelJob.vm_id]?.name || confirmCancelJob.id.slice(0, 8)}
                </div>
                <div style={{ fontSize: '0.8rem', color: '#7f1d1d', marginTop: '3px' }}>
                  Stream transfer akan dihentikan, disk sementara dilepas dari worker, shell VM target dihapus, dan status VM sumber dikembalikan.
                </div>
              </div>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setConfirmCancelJob(null)}
                  disabled={actionJobId === confirmCancelJob.id}
                >
                  Tutup
                </button>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={handleConfirmCancel}
                  disabled={actionJobId === confirmCancelJob.id}
                >
                  {actionJobId === confirmCancelJob.id ? 'Membatalkan...' : 'Ya, Batalkan & Rollback'}
                </button>
              </div>
            </div>
          )}

          {/* Inline Confirmation: Cleanup Source VM */}
          {confirmCleanupJob && (
            <div
              role="region"
              aria-label="Konfirmasi penghapusan VM sumber standby"
              style={{
                background: '#fffbeb',
                border: '1px solid #f5d08a',
                borderTop: '3px solid #92400e',
                borderRadius: '4px',
                padding: '14px 16px',
                marginBottom: '14px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '14px',
                flexWrap: 'wrap',
              }}
            >
              <div>
                <div style={{ fontWeight: 700, color: '#78350f', fontSize: '0.88rem' }}>
                  Konfirmasi Hapus VM Sumber: {confirmCleanupJob.vm_name || vmMap[confirmCleanupJob.vm_id]?.name || confirmCleanupJob.id.slice(0, 8)}
                </div>
                <div style={{ fontSize: '0.8rem', color: '#78350f', marginTop: '3px' }}>
                  VM sumber rollback standby (VMID {confirmCleanupJob.source_vmid} pada {confirmCleanupJob.source_cluster_id}) akan dihapus permanen setelah Anda memastikan VM target berjalan normal.
                </div>
              </div>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setConfirmCleanupJob(null)}
                  disabled={actionJobId === confirmCleanupJob.id}
                >
                  Batal
                </button>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={handleConfirmCleanupSource}
                  disabled={actionJobId === confirmCleanupJob.id}
                >
                  {actionJobId === confirmCleanupJob.id ? 'Membersihkan...' : 'Hapus VM Sumber'}
                </button>
              </div>
            </div>
          )}

          {/* Filter Toolbar */}
          <div
            style={{
              marginBottom: '12px',
              display: 'flex',
              alignItems: 'flex-end',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '10px',
            }}
          >
            <div style={{ flex: 1, minWidth: '220px', maxWidth: '360px' }}>
              <label
                htmlFor="mig-search-input"
                className="form-label"
                style={{ marginBottom: '4px', fontSize: '0.76rem' }}
              >
                Cari Migrasi
              </label>
              <input
                id="mig-search-input"
                type="search"
                className="form-input"
                placeholder="Nama VM, cluster, storage, atau status..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                style={{ height: '36px', fontSize: '0.82rem' }}
              />
            </div>

            <div className="filter-chip-group" role="group" aria-label="Filter status migrasi">
              {[
                { id: 'ALL', label: 'Semua', count: migrations.length },
                { id: 'ACTIVE', label: 'Aktif', count: kpis.activeCount },
                { id: 'CUTOVER', label: 'Siap Cutover', count: kpis.cutoverCount },
                { id: 'COMPLETED', label: 'Selesai', count: kpis.completedCount },
                {
                  id: 'FAILED',
                  label: 'Gagal / Batal',
                  count: migrations.filter((m) =>
                    ['FAILED', 'CANCELLED'].includes((m.state || '').toUpperCase())
                  ).length,
                },
              ].map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  className={`filter-chip ${statusFilter === chip.id ? 'active' : ''}`}
                  aria-pressed={statusFilter === chip.id}
                  onClick={() => setStatusFilter(chip.id)}
                >
                  <span>{chip.label}</span>
                  <span className="filter-chip-count">{chip.count}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Active & Historical Migrations Table */}
          <div className="table-container">
            <table>
              <thead>
                <tr>
                  <th>Virtual Machine &amp; Mode</th>
                  <th>Rute Migrasi</th>
                  <th>Status</th>
                  <th>Progres, Kecepatan &amp; ETA</th>
                  <th style={{ textAlign: 'right' }}>Tindakan</th>
                </tr>
              </thead>
              <tbody>
                {jobsLoading ? (
                  <tr>
                    <td
                      colSpan="5"
                      role="status"
                      aria-live="polite"
                      style={{ padding: '28px', textAlign: 'center', color: 'var(--text-muted)' }}
                    >
                      Memuat daftar job migrasi...
                    </td>
                  </tr>
                ) : filteredMigrations.length === 0 ? (
                  <tr>
                    <td colSpan="5" style={{ padding: 0 }}>
                      <div className="empty-state">
                        <div style={{ fontWeight: 700, color: 'var(--text-main)', fontSize: '0.94rem' }}>
                          {migrations.length === 0
                            ? 'Belum ada job migrasi VM'
                            : 'Tidak ada job migrasi yang cocok dengan filter'}
                        </div>
                        <div style={{ color: 'var(--text-dim)', fontSize: '0.82rem', maxWidth: '420px' }}>
                          {migrations.length === 0
                            ? 'Mulai migrasi dari tombol Migrasi pada daftar Virtual Machines atau halaman detail VM.'
                            : 'Ubah kata kunci pencarian atau pilih filter status lain.'}
                        </div>
                        {(searchTerm || statusFilter !== 'ALL') && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            style={{ marginTop: '6px' }}
                            onClick={() => {
                              setSearchTerm('');
                              setStatusFilter('ALL');
                            }}
                          >
                            Reset Filter
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ) : (
                  filteredMigrations.map((job) => {
                    const st = (job.state || 'PENDING').toUpperCase();
                    const pill = getStateBadgeStyle(st);
                    const pct = Math.min(100, Math.max(0, Number(job.progress_pct || 0)));
                    const speed = Number(job.transfer_speed_mbps || 0);
                    const vmInfo = job.vm_id ? vmMap[job.vm_id] : null;
                    const resolvedVmName = job.vm_name || vmInfo?.name || `VM #${job.source_vmid || '-'}`;
                    const srcClusterName =
                      job.source_cluster_name || clusterMap[job.source_cluster_id]?.name || job.source_cluster_id;
                    const tgtClusterName =
                      job.target_cluster_name || clusterMap[job.target_cluster_id]?.name || job.target_cluster_id;
                    const isSelected = selectedJobId === job.id;
                    const isBusy = actionJobId === job.id;
                    const srcHyp = (job.source_hypervisor || '').toUpperCase();
                    const tgtHyp = (job.target_hypervisor || '').toUpperCase();

                    return (
                      <tr
                        key={job.id}
                        style={isSelected ? { background: 'var(--navy-light)' } : undefined}
                      >
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                            {job.vm_id && onNavigateVM ? (
                              <button
                                type="button"
                                className="vm-link-title"
                                onClick={() => onNavigateVM(job.vm_id)}
                              >
                                {resolvedVmName}
                              </button>
                            ) : (
                              <strong style={{ color: 'var(--text-main)' }}>{resolvedVmName}</strong>
                            )}
                            <span className={job.migration_mode === 'WARM' ? 'tag-warm' : 'tag-cold'}>
                              {job.migration_mode || 'COLD'}
                            </span>
                          </div>
                          <div style={{ fontSize: '0.73rem', color: 'var(--text-dim)', marginTop: '3px' }}>
                            ID: {job.id.slice(0, 8)} | {formatTimestamp(job.created_at)}
                          </div>
                        </td>

                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }}>
                            <span className={srcHyp === 'VMWARE' ? 'badge-vmware' : 'badge-proxmox'}>
                              {srcHyp || '-'}
                            </span>
                            <span style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-dim)' }}>
                              -&gt;
                            </span>
                            <span className={tgtHyp === 'VMWARE' ? 'badge-vmware' : 'badge-proxmox'}>
                              {tgtHyp || '-'}
                            </span>
                          </div>
                          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '4px' }}>
                            {srcClusterName} -&gt; {tgtClusterName}
                          </div>
                          <div style={{ fontSize: '0.72rem', color: 'var(--text-dim)' }}>
                            Storage: {job.target_storage || '-'}
                          </div>
                        </td>

                        <td>
                          <span
                            className="status-pill"
                            style={{
                              background: pill.background,
                              color: pill.color,
                              border: pill.border,
                            }}
                          >
                            <span
                              className="status-dot"
                              style={{ background: pill.dot }}
                              aria-hidden="true"
                            />
                            {st}
                          </span>
                          {wsConnectedIds[job.id] && (
                            <div style={{ fontSize: '0.7rem', color: 'var(--navy-primary)', fontWeight: 600, marginTop: '3px' }}>
                              Live WS
                            </div>
                          )}
                        </td>

                        <td style={{ minWidth: '185px' }}>
                          <div
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              fontSize: '0.77rem',
                              fontWeight: 600,
                              color: 'var(--text-main)',
                            }}
                          >
                            <span>{pct.toFixed(1)}%</span>
                            <span>{speed > 0 ? `${speed.toFixed(1)} MB/s` : '-'}</span>
                          </div>
                          <div className="progress-track">
                            <div
                              className="progress-fill"
                              style={{
                                width: `${pct}%`,
                                background:
                                  st === 'FAILED' || st === 'CANCELLED'
                                    ? 'var(--accent-rose)'
                                    : st === 'COMPLETED'
                                      ? 'var(--accent-emerald)'
                                      : 'var(--navy-primary)',
                              }}
                            />
                          </div>
                          <div
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              fontSize: '0.72rem',
                              color: 'var(--text-dim)',
                              marginTop: '3px',
                            }}
                          >
                            <span>
                              {Number(job.bytes_total || 0) > 0
                                ? `${formatBytesGB(job.bytes_transferred)} / ${formatBytesGB(job.bytes_total)}`
                                : 'Menunggu data'}
                            </span>
                            <span>ETA: {isActiveState(st) ? formatETA(job.eta_seconds) : '-'}</span>
                          </div>
                        </td>

                        <td style={{ textAlign: 'right' }}>
                          <div className="action-btn-group" style={{ flexWrap: 'wrap' }}>
                            {st === 'READY_FOR_CUTOVER' && (
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                disabled={isBusy}
                                onClick={() => handleTriggerCutover(job)}
                              >
                                {isBusy ? 'Memproses...' : 'Jalankan Cutover'}
                              </button>
                            )}

                            {isCancellableState(st) && (
                              <button
                                type="button"
                                className="btn btn-danger btn-sm"
                                disabled={isBusy}
                                onClick={() => setConfirmCancelJob(job)}
                              >
                                Batalkan &amp; Rollback
                              </button>
                            )}

                            {st === 'COMPLETED' && job.keep_source_vm && (
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                disabled={isBusy}
                                onClick={() => setConfirmCleanupJob(job)}
                              >
                                Hapus VM Sumber
                              </button>
                            )}

                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              aria-expanded={isSelected}
                              onClick={() => setSelectedJobId(isSelected ? null : job.id)}
                            >
                              <span>{isSelected ? 'Tutup Detail' : 'Detail'}</span>
                              {isSelected ? (
                                <ChevronUp size={13} aria-hidden="true" />
                              ) : (
                                <ChevronDown size={13} aria-hidden="true" />
                              )}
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

          {/* Expandable Job Detail Panel (Per-Disk Progress & Timestamped Logs) */}
          {selectedJobId && activeDetailMigration && (
            <section
              aria-label="Detail job migrasi"
              className="glass-panel"
              style={{ marginTop: '18px', borderTop: '3px solid var(--navy-primary)' }}
            >
              <div className="section-header-bar">
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <span>
                    Detail Job: {activeDetailMigration.vm_name || vmMap[activeDetailMigration.vm_id]?.name || activeDetailMigration.id.slice(0, 8)}
                  </span>
                  <span className="tag-neutral">{activeDetailMigration.state}</span>
                  <span className={activeDetailMigration.migration_mode === 'WARM' ? 'tag-warm' : 'tag-cold'}>
                    {activeDetailMigration.migration_mode}
                  </span>
                  {wsConnectedIds[selectedJobId] && (
                    <span className="status-pill running">Live WebSocket</span>
                  )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                  {(activeDetailMigration.state || '').toUpperCase() === 'READY_FOR_CUTOVER' && (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={actionJobId === activeDetailMigration.id}
                      onClick={() => handleTriggerCutover(activeDetailMigration)}
                    >
                      Jalankan Cutover
                    </button>
                  )}
                  {isCancellableState(activeDetailMigration.state) && (
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      disabled={actionJobId === activeDetailMigration.id}
                      onClick={() => setConfirmCancelJob(activeDetailMigration)}
                    >
                      Batalkan &amp; Rollback
                    </button>
                  )}
                  {(activeDetailMigration.state || '').toUpperCase() === 'COMPLETED' &&
                    activeDetailMigration.keep_source_vm && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={actionJobId === activeDetailMigration.id}
                        onClick={() => setConfirmCleanupJob(activeDetailMigration)}
                      >
                        Hapus VM Sumber
                      </button>
                    )}
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => loadJobDetail(selectedJobId)}
                    disabled={detailLoading}
                    aria-label="Segarkan detail job"
                  >
                    <RefreshCw size={13} className={detailLoading ? 'spin' : ''} aria-hidden="true" />
                    <span>Segarkan</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm mig-icon-close"
                    onClick={() => setSelectedJobId(null)}
                    aria-label="Tutup panel detail job"
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                </div>
              </div>

              <div style={{ padding: '18px' }}>
                {detailError && (
                  <div className="error-banner" role="alert" style={{ marginBottom: '14px' }}>
                    <span>{detailError}</span>
                  </div>
                )}

                {activeDetailMigration.error_message && (
                  <div className="error-banner" role="alert" style={{ marginBottom: '14px' }}>
                    <span>
                      <strong>Pesan Galat:</strong> {activeDetailMigration.error_message}
                    </span>
                  </div>
                )}

                {/* Metadata Summary Row */}
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 190px), 1fr))',
                    gap: '12px',
                    padding: '12px 14px',
                    background: 'var(--bg-deck)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: '4px',
                    marginBottom: '18px',
                    fontSize: '0.8rem',
                  }}
                >
                  <div>
                    <div style={{ color: 'var(--text-dim)', fontSize: '0.73rem', fontWeight: 600 }}>Sumber</div>
                    <div style={{ fontWeight: 600, color: 'var(--text-main)' }}>
                      {activeDetailMigration.source_cluster_id} / {activeDetailMigration.source_node_id}
                    </div>
                  </div>
                  <div>
                    <div style={{ color: 'var(--text-dim)', fontSize: '0.73rem', fontWeight: 600 }}>Tujuan &amp; Storage</div>
                    <div style={{ fontWeight: 600, color: 'var(--text-main)' }}>
                      {activeDetailMigration.target_cluster_id} / {activeDetailMigration.target_node_id} ({activeDetailMigration.target_storage})
                    </div>
                  </div>
                  <div>
                    <div style={{ color: 'var(--text-dim)', fontSize: '0.73rem', fontWeight: 600 }}>Kebijakan</div>
                    <div style={{ fontWeight: 600, color: 'var(--text-main)' }}>
                      {activeDetailMigration.auto_cutover ? 'Cutover Otomatis' : 'Cutover Manual'},{' '}
                      {activeDetailMigration.keep_source_vm ? 'Standby Rollback' : 'VM Sumber Dibersihkan'}
                    </div>
                  </div>
                  <div>
                    <div style={{ color: 'var(--text-dim)', fontSize: '0.73rem', fontWeight: 600 }}>Batas Bandwidth</div>
                    <div style={{ fontWeight: 600, color: 'var(--text-main)' }}>
                      {Number(activeDetailMigration.bandwidth_limit_mbps || 0) > 0
                        ? `${activeDetailMigration.bandwidth_limit_mbps} MB/s`
                        : 'Tanpa batas'}
                    </div>
                  </div>
                </div>

                {/* Per-Disk Transfer Progress */}
                <div style={{ marginBottom: '20px' }}>
                  <h3 style={{ fontSize: '0.9rem', fontWeight: 700, color: 'var(--text-main)', marginBottom: '8px' }}>
                    Progres Transfer Per-Disk ({detailDisks.length})
                  </h3>

                  <div className="table-container">
                    <table>
                      <thead>
                        <tr>
                          <th>Disk</th>
                          <th>Path Sumber -&gt; Target</th>
                          <th>Controller Target</th>
                          <th>Progres Transfer</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detailLoading && detailDisks.length === 0 ? (
                          <tr>
                            <td
                              colSpan="5"
                              role="status"
                              aria-live="polite"
                              style={{ textAlign: 'center', padding: '18px', color: 'var(--text-dim)' }}
                            >
                              Memuat progres disk...
                            </td>
                          </tr>
                        ) : detailDisks.length === 0 ? (
                          <tr>
                            <td colSpan="5" style={{ textAlign: 'center', padding: '18px', color: 'var(--text-dim)' }}>
                              Belum ada data disk yang dilaporkan untuk job ini.
                            </td>
                          </tr>
                        ) : (
                          detailDisks.map((disk) => {
                            const sizeB = Number(disk.size_bytes || 0);
                            const txB = Number(disk.transferred_bytes || 0);
                            const diskPct = sizeB > 0 ? Math.min(100, (txB / sizeB) * 100) : 0;
                            const dPill = getStateBadgeStyle(disk.status);
                            return (
                              <tr key={disk.id || disk.disk_index}>
                                <td style={{ fontWeight: 700 }}>Disk #{disk.disk_index}</td>
                                <td style={{ fontSize: '0.78rem' }}>
                                  <div>{disk.source_disk_path || '-'}</div>
                                  <div style={{ color: 'var(--text-dim)', marginTop: '2px' }}>
                                    -&gt; {disk.target_disk_path || 'Menunggu alokasi target'}
                                  </div>
                                </td>
                                <td>
                                  <span className="tag-neutral">{disk.bus_type_target || 'scsi'}</span>
                                </td>
                                <td style={{ minWidth: '170px' }}>
                                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.76rem', fontWeight: 600 }}>
                                    <span>{diskPct.toFixed(1)}%</span>
                                    <span>
                                      {formatBytesGB(txB)} / {formatBytesGB(sizeB)}
                                    </span>
                                  </div>
                                  <div className="progress-track">
                                    <div
                                      className="progress-fill"
                                      style={{
                                        width: `${diskPct}%`,
                                        background:
                                          (disk.status || '').toUpperCase() === 'COMPLETED'
                                            ? 'var(--accent-emerald)'
                                            : 'var(--navy-primary)',
                                      }}
                                    />
                                  </div>
                                </td>
                                <td>
                                  <span
                                    className="status-pill"
                                    style={{
                                      background: dPill.background,
                                      color: dPill.color,
                                      border: dPill.border,
                                    }}
                                  >
                                    {disk.status || 'PENDING'}
                                  </span>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Timestamped Execution Logs */}
                <div>
                  <h3 style={{ fontSize: '0.9rem', fontWeight: 700, color: 'var(--text-main)', marginBottom: '8px' }}>
                    Log Eksekusi Migrasi ({detailLogs.length})
                  </h3>

                  <div className="table-container" style={{ maxHeight: '320px', overflowY: 'auto' }}>
                    <table>
                      <thead>
                        <tr>
                          <th>Waktu</th>
                          <th>Fase</th>
                          <th>Level</th>
                          <th>Pesan</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detailLoading && detailLogs.length === 0 ? (
                          <tr>
                            <td
                              colSpan="4"
                              role="status"
                              aria-live="polite"
                              style={{ textAlign: 'center', padding: '18px', color: 'var(--text-dim)' }}
                            >
                              Memuat log eksekusi...
                            </td>
                          </tr>
                        ) : detailLogs.length === 0 ? (
                          <tr>
                            <td colSpan="4" style={{ textAlign: 'center', padding: '18px', color: 'var(--text-dim)' }}>
                              Belum ada catatan log eksekusi untuk job ini.
                            </td>
                          </tr>
                        ) : (
                          detailLogs.map((log) => {
                            const lvlStyle = getLogLevelStyle(log.level);
                            return (
                              <tr key={log.id}>
                                <td style={{ fontSize: '0.76rem', color: 'var(--text-dim)', whiteSpace: 'nowrap' }}>
                                  {formatTimestamp(log.created_at)}
                                </td>
                                <td style={{ whiteSpace: 'nowrap' }}>
                                  <span className="tag-neutral">{log.phase || '-'}</span>
                                </td>
                                <td style={{ whiteSpace: 'nowrap' }}>
                                  <span
                                    style={{
                                      fontSize: '0.72rem',
                                      fontWeight: 700,
                                      padding: '2px 6px',
                                      borderRadius: '2px',
                                      background: lvlStyle.background,
                                      color: lvlStyle.color,
                                      border: lvlStyle.border,
                                    }}
                                  >
                                    {(log.level || 'INFO').toUpperCase()}
                                  </span>
                                </td>
                                <td style={{ fontSize: '0.81rem', color: 'var(--text-main)' }}>
                                  {log.message}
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
            </section>
          )}
        </div>
      )}

      {/* TAB 2: MIGRATION WORKERS MANAGEMENT */}
      {activeSectionTab === 'workers' && (
        <div id="mig-panel-workers" role="tabpanel" aria-labelledby="mig-tab-workers">
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginBottom: '14px',
              flexWrap: 'wrap',
              gap: '10px',
            }}
          >
            <div>
              <h2 style={{ fontSize: '0.98rem', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
                Registry Migration Worker (Data Mover)
              </h2>
              <p style={{ fontSize: '0.8rem', color: 'var(--text-dim)', marginTop: '2px' }}>
                Proxmox Worker VM dan VMware Proxy VM yang terhubung langsung ke SAN tanpa SSH ke host hypervisor.
              </p>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                setShowRegisterForm((v) => !v);
                setWorkerFormError('');
              }}
              aria-expanded={showRegisterForm}
            >
              {showRegisterForm ? 'Tutup Form Registrasi' : 'Daftarkan Worker'}
            </button>
          </div>

          {workersError && (
            <div
              className="error-banner"
              role="alert"
              style={{ marginBottom: '14px', justifyContent: 'space-between', flexWrap: 'wrap' }}
            >
              <span>{workersError}</span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => loadWorkers()}>
                Coba Muat Ulang
              </button>
            </div>
          )}

          {/* Inline Confirmation: Delete Worker (C-4, replacing window.confirm) */}
          {confirmDeleteWorker && (
            <div
              role="region"
              aria-label="Konfirmasi penghapusan worker"
              style={{
                background: '#fef2f2',
                border: '1px solid #fecaca',
                borderTop: '3px solid #991b1b',
                borderRadius: '4px',
                padding: '14px 16px',
                marginBottom: '14px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '14px',
                flexWrap: 'wrap',
              }}
            >
              <div>
                <div style={{ fontWeight: 700, color: '#991b1b', fontSize: '0.88rem' }}>
                  Konfirmasi Hapus Worker: {confirmDeleteWorker.name}
                </div>
                <div style={{ fontSize: '0.8rem', color: '#7f1d1d', marginTop: '3px' }}>
                  Worker ({confirmDeleteWorker.worker_type}, {confirmDeleteWorker.endpoint_url}) akan dihapus dari registry dan token autentikasinya tidak lagi berlaku.
                </div>
              </div>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setConfirmDeleteWorker(null)}
                  disabled={deletingWorkerId === confirmDeleteWorker.id}
                >
                  Batal
                </button>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={handleConfirmDeleteWorker}
                  disabled={deletingWorkerId === confirmDeleteWorker.id}
                >
                  {deletingWorkerId === confirmDeleteWorker.id ? 'Menghapus...' : 'Ya, Hapus Worker'}
                </button>
              </div>
            </div>
          )}

          {/* One-Time Auth Token Notice after Registration */}
          {newWorkerTokenInfo && (
            <div
              role="region"
              aria-label="Token autentikasi worker satu kali"
              style={{
                background: 'var(--navy-light)',
                border: '1px solid var(--navy-border)',
                borderTop: '3px solid var(--navy-primary)',
                borderRadius: '4px',
                padding: '14px 16px',
                marginBottom: '16px',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', flexWrap: 'wrap' }}>
                <div style={{ flex: 1, minWidth: '240px' }}>
                  <div style={{ fontWeight: 700, fontSize: '0.88rem', color: 'var(--navy-primary)' }}>
                    Worker Terdaftar: {newWorkerTokenInfo.workerName}
                  </div>
                  <p style={{ fontSize: '0.8rem', color: 'var(--text-main)', margin: '4px 0 8px 0' }}>
                    Salin Auth Token HMAC berikut untuk konfigurasi binary <strong>migration-worker</strong>. Token ini hanya ditampilkan satu kali.
                  </p>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <code
                      style={{
                        padding: '7px 10px',
                        background: '#ffffff',
                        border: '1px solid var(--border-medium)',
                        borderRadius: '4px',
                        fontFamily: 'var(--font-sans)',
                        fontVariantNumeric: 'tabular-nums',
                        fontSize: '0.8rem',
                        fontWeight: 600,
                        color: 'var(--text-main)',
                        wordBreak: 'break-all',
                      }}
                    >
                      {newWorkerTokenInfo.authToken || 'Token tidak tersedia'}
                    </code>
                    {newWorkerTokenInfo.authToken && (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => handleCopyToken(newWorkerTokenInfo.authToken)}
                      >
                        {copiedToken ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                        <span>{copiedToken ? 'Tersalin' : 'Salin Token'}</span>
                      </button>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setNewWorkerTokenInfo(null)}
                  aria-label="Tutup panel token worker"
                >
                  Tutup
                </button>
              </div>
            </div>
          )}

          {/* Register Worker Form Panel */}
          {showRegisterForm && (
            <form
              onSubmit={handleRegisterWorker}
              className="glass-panel"
              style={{ padding: '18px 20px', marginBottom: '18px' }}
            >
              <h3 style={{ fontSize: '0.92rem', fontWeight: 700, color: 'var(--text-main)', marginBottom: '12px' }}>
                Registrasi Migration Worker Baru
              </h3>

              {workerFormError && (
                <div className="error-banner" role="alert" style={{ marginBottom: '12px' }}>
                  <span>{workerFormError}</span>
                </div>
              )}

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))',
                  gap: '12px',
                  marginBottom: '14px',
                }}
              >
                <div>
                  <label htmlFor="worker-name-input" className="form-label">
                    Nama Worker
                  </label>
                  <input
                    id="worker-name-input"
                    type="text"
                    className="form-input"
                    placeholder="pve-san-worker-01"
                    value={workerName}
                    onChange={(e) => setWorkerName(e.target.value)}
                    required
                  />
                </div>

                <div>
                  <label htmlFor="worker-type-select" className="form-label">
                    Tipe Worker
                  </label>
                  <select
                    id="worker-type-select"
                    className="form-select"
                    value={workerType}
                    onChange={(e) => setWorkerType(e.target.value)}
                  >
                    <option value="PROXMOX_VM">Proxmox Worker VM (PROXMOX_VM)</option>
                    <option value="VMWARE_PROXY">VMware HotAdd Proxy (VMWARE_PROXY)</option>
                    <option value="CONTAINER">Container Data Mover (CONTAINER)</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="worker-cluster-select" className="form-label">
                    Cluster
                  </label>
                  <select
                    id="worker-cluster-select"
                    className="form-select"
                    value={workerClusterId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setWorkerClusterId(nextId);
                      const c = clusters.find((item) => item.id === nextId);
                      setWorkerNodeId(c?.nodes?.[0]?.id || '');
                    }}
                    required
                  >
                    <option value="">Pilih cluster...</option>
                    {clusters.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.type})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="worker-node-select" className="form-label">
                    Host Node (Opsional)
                  </label>
                  <select
                    id="worker-node-select"
                    className="form-select"
                    value={workerNodeId}
                    onChange={(e) => setWorkerNodeId(e.target.value)}
                    disabled={workerNodes.length === 0}
                  >
                    <option value="">Semua node / otomatis</option>
                    {workerNodes.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.name} ({n.ip_address})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="worker-endpoint-input" className="form-label">
                    Endpoint URL Worker
                  </label>
                  <input
                    id="worker-endpoint-input"
                    type="url"
                    className="form-input"
                    placeholder="https://10.10.20.51:8443"
                    value={workerEndpoint}
                    onChange={(e) => setWorkerEndpoint(e.target.value)}
                    required
                  />
                </div>

                <div>
                  <label htmlFor="worker-vmid-input" className="form-label">
                    Worker VMID (Opsional)
                  </label>
                  <input
                    id="worker-vmid-input"
                    type="number"
                    min="0"
                    className="form-input"
                    placeholder="9001"
                    value={workerVmid}
                    onChange={(e) => setWorkerVmid(e.target.value)}
                  />
                </div>

                <div>
                  <label htmlFor="worker-max-jobs-input" className="form-label">
                    Maks. Job Paralel
                  </label>
                  <input
                    id="worker-max-jobs-input"
                    type="number"
                    min="1"
                    max="16"
                    className="form-input"
                    value={workerMaxJobs}
                    onChange={(e) => setWorkerMaxJobs(e.target.value)}
                  />
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setShowRegisterForm(false)}
                  disabled={registeringWorker}
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={registeringWorker}
                >
                  {registeringWorker ? 'Mendaftarkan...' : 'Simpan & Buat Token'}
                </button>
              </div>
            </form>
          )}

          {/* Workers Table */}
          <div className="table-container">
            <table>
              <thead>
                <tr>
                  <th>Worker &amp; Tipe</th>
                  <th>Cluster / Node</th>
                  <th>Endpoint &amp; VMID</th>
                  <th>Status &amp; Heartbeat</th>
                  <th>Beban Job</th>
                  <th style={{ textAlign: 'right' }}>Tindakan</th>
                </tr>
              </thead>
              <tbody>
                {workersLoading ? (
                  <tr>
                    <td
                      colSpan="6"
                      role="status"
                      aria-live="polite"
                      style={{ textAlign: 'center', padding: '28px', color: 'var(--text-muted)' }}
                    >
                      Memuat daftar worker migrasi...
                    </td>
                  </tr>
                ) : workers.length === 0 ? (
                  <tr>
                    <td colSpan="6" style={{ padding: 0 }}>
                      <div className="empty-state">
                        <div style={{ fontWeight: 700, color: 'var(--text-main)', fontSize: '0.94rem' }}>
                          Belum ada Migration Worker terdaftar
                        </div>
                        <div style={{ color: 'var(--text-dim)', fontSize: '0.82rem', maxWidth: '420px' }}>
                          Daftarkan Proxmox Worker VM atau VMware HotAdd Proxy untuk mengaktifkan streaming disk SAN berkecepatan tinggi.
                        </div>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          style={{ marginTop: '6px' }}
                          onClick={() => setShowRegisterForm(true)}
                        >
                          Daftarkan Worker Pertama
                        </button>
                      </div>
                    </td>
                  </tr>
                ) : (
                  workers.map((w) => {
                    const stStyle = getWorkerStatusStyle(w.status);
                    const cName = clusterMap[w.cluster_id]?.name || w.cluster_id || '-';
                    return (
                      <tr key={w.id}>
                        <td>
                          <div style={{ fontWeight: 600, color: 'var(--text-main)' }}>{w.name}</div>
                          <div style={{ marginTop: '3px' }}>
                            <span
                              className={
                                w.worker_type === 'VMWARE_PROXY' ? 'badge-vmware' : 'badge-proxmox'
                              }
                            >
                              {w.worker_type}
                            </span>
                          </div>
                        </td>

                        <td>
                          <div style={{ fontWeight: 600, fontSize: '0.82rem', color: 'var(--text-main)' }}>
                            {cName}
                          </div>
                          <div style={{ fontSize: '0.74rem', color: 'var(--text-dim)' }}>
                            Node: {w.node_id || 'Cluster-wide'}
                          </div>
                        </td>

                        <td>
                          <div style={{ fontSize: '0.8rem', color: 'var(--text-main)', wordBreak: 'break-all' }}>
                            {w.endpoint_url}
                          </div>
                          <div style={{ fontSize: '0.73rem', color: 'var(--text-dim)' }}>
                            VMID: {w.worker_vmid > 0 ? `#${w.worker_vmid}` : '-'}
                          </div>
                        </td>

                        <td>
                          <span
                            className="status-pill"
                            style={{
                              background: stStyle.background,
                              color: stStyle.color,
                              border: stStyle.border,
                            }}
                          >
                            <span
                              className="status-dot"
                              style={{ background: stStyle.dot }}
                              aria-hidden="true"
                            />
                            {w.status || 'OFFLINE'}
                          </span>
                          <div style={{ fontSize: '0.72rem', color: 'var(--text-dim)', marginTop: '3px' }}>
                            Heartbeat: {w.last_heartbeat_at ? formatTimestamp(w.last_heartbeat_at) : 'Belum tercatat'}
                          </div>
                        </td>

                        <td style={{ fontWeight: 600, fontSize: '0.82rem' }}>
                          {w.active_jobs || 0} / {w.max_concurrent_jobs || 2} job
                        </td>

                        <td style={{ textAlign: 'right' }}>
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={() => setConfirmDeleteWorker(w)}
                            disabled={deletingWorkerId === w.id}
                            title={`Hapus worker ${w.name}`}
                            aria-label={`Hapus worker ${w.name}`}
                          >
                            Hapus
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
