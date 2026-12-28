import React, { useState, useEffect } from 'react';
import { Trash2, X } from 'lucide-react';
import { api } from '../api/client';

export default function ClusterTopology({ clusters = [], onRefresh, onNavigateCluster, showToast }) {
  const [selectedClusterFilter, setSelectedClusterFilter] = useState('ALL');
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Modal states
  const [isAddClusterOpen, setIsAddClusterOpen] = useState(false);
  const [activeClusterForNode, setActiveClusterForNode] = useState(null);

  // New Cluster Form State
  const [clusterId, setClusterId] = useState('');
  const [clusterName, setClusterName] = useState('');
  const [clusterType, setClusterType] = useState('PROXMOX');
  const [datacenter, setDatacenter] = useState('DC-LOCAL-01');
  const [endpoint, setEndpoint] = useState('https://192.168.1.100:8006');
  const [authUser, setAuthUser] = useState('root@pam!iaas-token');
  const [authSecret, setAuthSecret] = useState('');
  const [insecureSSL, setInsecureSSL] = useState(true);
  const [autoDiscover, setAutoDiscover] = useState(true);
  const [description, setDescription] = useState('');
  const [isSubmittingCluster, setIsSubmittingCluster] = useState(false);
  const [clusterError, setClusterError] = useState('');

  // Live Connection Test State
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);

  // Cluster Syncing State
  const [syncingClusterId, setSyncingClusterId] = useState(null);

  // New Node Form State
  const [nodeId, setNodeId] = useState('');
  const [nodeName, setNodeName] = useState('');
  const [nodeIP, setNodeIP] = useState('');
  const [cpuModel, setCpuModel] = useState('Intel Xeon Gold / AMD EPYC');
  const [cpuCores, setCpuCores] = useState(32);
  const [ramGB, setRamGB] = useState(256);
  const [storageGB, setStorageGB] = useState(4000);
  const [isSubmittingNode, setIsSubmittingNode] = useState(false);
  const [nodeError, setNodeError] = useState('');

  const isAdmin = api.isAdmin();

  useEffect(() => {
    if (!isAddClusterOpen && !activeClusterForNode) return undefined;
    const handleEsc = (e) => {
      if (e.key !== 'Escape') return;
      if (activeClusterForNode) setActiveClusterForNode(null);
      else if (isAddClusterOpen) setIsAddClusterOpen(false);
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [isAddClusterOpen, activeClusterForNode]);

  const handleRefresh = async () => {
    setIsRefreshing(true);
    if (onRefresh) await onRefresh();
    setTimeout(() => setIsRefreshing(false), 400);
  };

  const notify = (msg, type = 'success') => {
    if (showToast) showToast(msg, type);
    else alert(msg);
  };

  const handleTypeChange = (newType) => {
    setClusterType(newType);
    setTestResult(null);
    setClusterError('');
    if (newType === 'PROXMOX') {
      if (!endpoint || endpoint.includes('vcenter')) setEndpoint('https://192.168.1.100:8006');
      if (!authUser || authUser.includes('vsphere.local')) setAuthUser('root@pam!iaas-token');
    } else {
      if (!endpoint || endpoint.includes('8006')) setEndpoint('https://vcenter.local');
      if (!authUser || authUser.includes('pam')) setAuthUser('administrator@vsphere.local');
    }
  };

  // Test Connection Handler
  const handleTestConnection = async () => {
    setClusterError('');
    setTestResult(null);

    if (!endpoint.trim()) {
      setClusterError('URL endpoint API wajib diisi untuk menguji koneksi.');
      return;
    }

    setIsTesting(true);
    try {
      const res = await api.testClusterConnection({
        type: clusterType,
        endpoint: endpoint.trim(),
        auth_user: authUser.trim(),
        auth_secret: authSecret.trim(),
        insecure_ssl: insecureSSL,
        datacenter: datacenter.trim() || 'DC-MAIN',
      });
      setTestResult(res);
      if (res.success) {
        notify(`Koneksi berhasil: ${res.version || clusterType} (${res.node_count || 0} host terdeteksi)`);
      } else {
        notify(`Koneksi gagal: ${res.message}`, 'error');
      }
    } catch (err) {
      const errMsg = err.message || 'Koneksi gagal. Periksa jaringan dan kredensial API.';
      setTestResult({
        success: false,
        message: errMsg,
      });
      notify('Uji koneksi gagal: ' + errMsg, 'error');
    } finally {
      setIsTesting(false);
    }
  };

  // Synchronize Cluster Handler
  const handleSyncCluster = async (cluster) => {
    setSyncingClusterId(cluster.id);
    try {
      const updated = await api.syncCluster(cluster.id);
      const nodeCount = updated?.nodes?.length || 0;
      notify(`Cluster '${cluster.name}' berhasil disinkronkan (${nodeCount} host ditemukan).`);
      if (onRefresh) await onRefresh();
    } catch (err) {
      notify(`Gagal menyinkronkan cluster: ${err.message}`, 'error');
    } finally {
      setSyncingClusterId(null);
    }
  };

  // Create Cluster Handler
  const handleCreateCluster = async (e) => {
    e.preventDefault();
    setClusterError('');

    if (!clusterName.trim() || !endpoint.trim()) {
      setClusterError('Nama cluster dan URL endpoint wajib diisi.');
      return;
    }

    const finalId = clusterId.trim() || clusterName.toLowerCase().replace(/[^a-z0-9]/g, '-');

    setIsSubmittingCluster(true);
    try {
      const created = await api.createCluster({
        id: finalId,
        name: clusterName.trim(),
        type: clusterType,
        datacenter: datacenter.trim() || 'DC-MAIN',
        endpoint: endpoint.trim(),
        auth_user: authUser.trim(),
        auth_secret: authSecret.trim(),
        insecure_ssl: insecureSSL,
        version: testResult?.version || '',
        auto_discover: autoDiscover,
        description: description.trim(),
      });
      const nodeCount = created?.nodes?.length || 0;
      notify(`Cluster '${clusterName}' berhasil dihubungkan.${autoDiscover ? ` Pemindaian otomatis mengimpor ${nodeCount} host.` : ''}`);
      setIsAddClusterOpen(false);
      setClusterId('');
      setClusterName('');
      setAuthSecret('');
      setTestResult(null);
      setDescription('');
      if (onRefresh) await onRefresh();
    } catch (err) {
      setClusterError(err.message || 'Gagal mendaftarkan cluster');
    } finally {
      setIsSubmittingCluster(false);
    }
  };

  // Delete Cluster Handler
  const handleDeleteCluster = async (cluster) => {
    if (!window.confirm(`Hapus permanen cluster '${cluster.name}' beserta seluruh host terdaftar?`)) {
      return;
    }
    try {
      await api.deleteCluster(cluster.id);
      notify(`Cluster '${cluster.name}' dihapus`);
      if (onRefresh) await onRefresh();
    } catch (err) {
      notify('Gagal menghapus cluster: ' + err.message, 'error');
    }
  };

  // Add Node Handler
  const handleAddNode = async (e) => {
    e.preventDefault();
    setNodeError('');

    if (!nodeName.trim() || !nodeIP.trim()) {
      setNodeError('Hostname dan alamat IP wajib diisi.');
      return;
    }

    const finalId = nodeId.trim() || nodeName.toLowerCase().replace(/[^a-z0-9]/g, '-');

    setIsSubmittingNode(true);
    try {
      await api.addNode(activeClusterForNode.id, {
        id: finalId,
        name: nodeName.trim(),
        ip_address: nodeIP.trim(),
        cpu_model: cpuModel.trim(),
        cpu_cores: parseInt(cpuCores, 10),
        ram_total_gb: parseInt(ramGB, 10),
        storage_total_gb: parseInt(storageGB, 10),
      });
      notify(`Host fisik '${nodeName}' ditambahkan ke cluster '${activeClusterForNode.name}'`);
      setActiveClusterForNode(null);
      setNodeId('');
      setNodeName('');
      setNodeIP('');
      if (onRefresh) await onRefresh();
    } catch (err) {
      setNodeError(err.message || 'Gagal menambahkan host fisik');
    } finally {
      setIsSubmittingNode(false);
    }
  };

  // Delete Node Handler
  const handleDeleteNode = async (targetClusterId, node) => {
    if (!window.confirm(`Hapus host fisik '${node.name}' (${node.ip_address})?`)) {
      return;
    }
    try {
      await api.deleteNode(targetClusterId, node.id);
      notify(`Host '${node.name}' dihapus`);
      if (onRefresh) await onRefresh();
    } catch (err) {
      notify('Gagal menghapus host: ' + err.message, 'error');
    }
  };

  // Reset to Virgin Database Handler
  const handleResetVirgin = async () => {
    const confirmation = window.prompt("PERINGATAN: Tindakan ini akan menghapus seluruh data cluster, host, VM, dan log aktivitas. Ketik 'VIRGIN' untuk konfirmasi:");
    if (confirmation !== 'VIRGIN') {
      return;
    }
    try {
      await api.resetVirgin();
      notify('Seluruh data lingkungan berhasil direset.');
      if (onRefresh) await onRefresh();
    } catch (err) {
      notify('Gagal mereset data: ' + err.message, 'error');
    }
  };

  const filteredClusters = selectedClusterFilter === 'ALL'
    ? clusters
    : clusters.filter(c => c.id === selectedClusterFilter);

  const totalNodesCount = clusters.reduce((acc, c) => acc + (c.nodes?.length || 0), 0);
  const vmwareCount = clusters.filter(c => c.type === 'VMWARE').length;
  const proxmoxCount = clusters.filter(c => c.type === 'PROXMOX').length;

  const formatUptime = (seconds) => {
    if (!seconds || seconds <= 0) return '0j';
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    return days > 0 ? `${days}h ${hours}j` : `${hours}j`;
  };

  return (
    <div>
      {/* Page Header */}
      <div className="page-header">
        <div>
          <h1 className="page-title">Cluster &amp; Host Fisik</h1>
          <p className="page-subtitle">
            Mengelola {clusters.length} cluster dan {totalNodesCount} host fisik ({vmwareCount} VMware vSphere, {proxmoxCount} Proxmox VE).
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          {clusters.length > 0 && (
            <div className="filter-chip-group" role="group" aria-label="Filter cluster">
              <button
                type="button"
                className={`filter-chip ${selectedClusterFilter === 'ALL' ? 'active' : ''}`}
                aria-pressed={selectedClusterFilter === 'ALL'}
                onClick={() => setSelectedClusterFilter('ALL')}
              >
                <span>Semua</span>
                <span className="filter-chip-count">{clusters.length}</span>
              </button>
              {clusters.map(c => (
                <button
                  key={c.id}
                  type="button"
                  className={`filter-chip ${selectedClusterFilter === c.id ? 'active' : ''}`}
                  aria-pressed={selectedClusterFilter === c.id}
                  onClick={() => setSelectedClusterFilter(c.id)}
                >
                  {c.name.split(' ')[0]} {c.name.split(' ')[1] || ''}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={handleRefresh}
            disabled={isRefreshing}
          >
            {isRefreshing ? 'Menyegarkan...' : 'Segarkan'}
          </button>

          {isAdmin && (
            <>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => {
                  setClusterError('');
                  setTestResult(null);
                  setIsAddClusterOpen(true);
                }}
              >
                Hubungkan Cluster
              </button>

              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={handleResetVirgin}
                title="Bersihkan seluruh data cluster dan VM"
              >
                Reset Data
              </button>
            </>
          )}
        </div>
      </div>

      {/* Empty State */}
      {clusters.length === 0 ? (
        <div className="glass-panel empty-state" style={{ padding: '44px 24px' }}>
          <h2 style={{ fontSize: '1.05rem', fontWeight: 600, color: 'var(--text-main)' }}>
            Belum ada cluster hypervisor terdaftar
          </h2>
          <p style={{ color: 'var(--text-dim)', fontSize: '0.84rem', maxWidth: '480px', lineHeight: 1.55 }}>
            Daftarkan endpoint Proxmox VE atau VMware vSphere untuk memindai host fisik dan mulai mengelola virtual machine.
          </p>
          {isAdmin && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setIsAddClusterOpen(true)}
              style={{ marginTop: '6px' }}
            >
              Hubungkan Cluster Pertama
            </button>
          )}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          {filteredClusters.map((cluster) => {
            const isVMware = cluster.type === 'VMWARE';
            const nodes = cluster.nodes || [];

            return (
              <div key={cluster.id} className="glass-panel" style={{ padding: 0, overflow: 'hidden' }}>
                {/* Cluster Header */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '16px 20px',
                    borderBottom: '1px solid var(--border-subtle)',
                    flexWrap: 'wrap',
                    gap: '12px',
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="vm-link-title"
                        onClick={() => onNavigateCluster && onNavigateCluster(cluster.id)}
                        style={{ fontSize: '1.06rem', fontWeight: 700 }}
                        title="Buka halaman detail cluster"
                      >
                        {cluster.name}
                      </button>
                      <span className={isVMware ? 'badge-vmware' : 'badge-proxmox'}>{cluster.type}</span>
                      <span className={`status-pill ${nodes.length > 0 ? 'online' : 'stopped'}`}>
                        <span className={`status-dot ${nodes.length > 0 ? 'online' : 'stopped'}`} aria-hidden="true" />
                        {nodes.length > 0 ? `${nodes.length} Host Aktif` : 'Menunggu Host'}
                      </span>
                    </div>

                    <div style={{ fontSize: '0.8rem', color: 'var(--text-dim)', marginTop: '5px', display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                      <span>
                        Endpoint: <code style={{ color: 'var(--text-main)', fontFamily: 'var(--font-mono)', fontSize: '0.78rem' }}>{cluster.endpoint}</code>
                      </span>
                      <span>
                        Datacenter: <strong style={{ color: 'var(--text-main)' }}>{cluster.datacenter}</strong>
                      </span>
                      {cluster.version && (
                        <span>Versi: <strong style={{ color: 'var(--text-main)' }}>{cluster.version}</strong></span>
                      )}
                      {cluster.auth_user && (
                        <span>
                          Auth: <code style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>{cluster.auth_user}</code>
                        </span>
                      )}
                      <span style={{ color: cluster.insecure_ssl ? 'var(--accent-gold)' : 'var(--accent-emerald)', fontWeight: 600 }}>
                        {cluster.insecure_ssl ? 'SSL: Self-Signed' : 'SSL: Terverifikasi'}
                      </span>
                    </div>
                  </div>

                  {isAdmin && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => onNavigateCluster && onNavigateCluster(cluster.id)}
                      >
                        Detail Cluster
                      </button>

                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => handleSyncCluster(cluster)}
                        disabled={syncingClusterId === cluster.id}
                      >
                        {syncingClusterId === cluster.id ? 'Menyinkronkan...' : 'Sinkronkan'}
                      </button>

                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => {
                          setNodeError('');
                          setActiveClusterForNode(cluster);
                          setNodeName(`${cluster.id}-node-${(cluster.nodes?.length || 0) + 1}`);
                          setNodeIP('192.168.1.' + (100 + (cluster.nodes?.length || 0) + 1));
                        }}
                      >
                        Tambah Host
                      </button>

                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => handleDeleteCluster(cluster)}
                        title="Hapus cluster"
                        aria-label={`Hapus cluster ${cluster.name}`}
                        style={{ padding: '5px 8px' }}
                      >
                        <Trash2 size={13} aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Flat Host Table (Zero Nested Boxes) */}
                {nodes.length === 0 ? (
                  <div style={{ padding: '28px 20px', textAlign: 'center' }}>
                    <div style={{ fontSize: '0.92rem', fontWeight: 600, color: 'var(--text-main)' }}>
                      Belum ada host fisik terdaftar
                    </div>
                    <p style={{ fontSize: '0.82rem', color: 'var(--text-dim)', maxWidth: '480px', margin: '4px auto 14px auto', lineHeight: 1.5 }}>
                      Klik <strong>Sinkronkan</strong> untuk memindai host dari endpoint (<code>{cluster.endpoint}</code>) atau tambahkan host fisik secara manual.
                    </p>
                    {isAdmin && (
                      <div style={{ display: 'flex', justifyContent: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => handleSyncCluster(cluster)}
                          disabled={syncingClusterId === cluster.id}
                        >
                          {syncingClusterId === cluster.id ? 'Memindai...' : 'Sinkronkan Cluster'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => {
                            setNodeError('');
                            setActiveClusterForNode(cluster);
                            setNodeName(`${cluster.id}-node-01`);
                            setNodeIP('192.168.1.101');
                          }}
                        >
                          Tambah Manual
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div style={{ overflowX: 'auto' }}>
                    <table>
                      <thead>
                        <tr>
                          <th>Host Fisik &amp; IP</th>
                          <th>Prosesor &amp; Uptime</th>
                          <th style={{ minWidth: '140px' }}>Beban CPU</th>
                          <th style={{ minWidth: '170px' }}>Memori RAM</th>
                          <th style={{ minWidth: '170px' }}>Storage Pool</th>
                          <th>Status</th>
                          {isAdmin && <th style={{ textAlign: 'right' }}>Aksi</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {nodes.map((node) => {
                          const ramPct = node.ram_total_gb > 0 ? Math.round(((node.ram_usage_gb || 0) / node.ram_total_gb) * 100) : 0;
                          const storagePct = node.storage_total_gb > 0 ? Math.round(((node.storage_usage_gb || 0) / node.storage_total_gb) * 100) : 0;
                          const cpuPct = node.cpu_usage_pct || 0;
                          const isReady = node.status === 'READY' || node.status === 'ONLINE';

                          return (
                            <tr key={node.id}>
                              <td>
                                <div style={{ fontWeight: 700, color: 'var(--text-main)', fontSize: '0.88rem' }}>{node.name}</div>
                                <div style={{ fontSize: '0.76rem', color: 'var(--text-dim)', fontFamily: 'var(--font-mono)', marginTop: '1px' }}>
                                  {node.ip_address}
                                </div>
                              </td>

                              <td>
                                <div style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-main)' }}>
                                  {node.cpu_model || 'Intel Xeon / AMD EPYC'}
                                </div>
                                <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)', marginTop: '1px' }}>
                                  Uptime: <strong style={{ color: 'var(--text-muted)' }}>{formatUptime(node.uptime_seconds)}</strong>
                                </div>
                              </td>

                              <td>
                                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', marginBottom: '4px' }}>
                                  <span style={{ color: 'var(--text-dim)' }}>{node.cpu_cores} Core</span>
                                  <strong style={{ color: cpuPct > 80 ? 'var(--accent-rose)' : 'var(--text-main)' }}>{cpuPct}%</strong>
                                </div>
                                <div className="progress-track">
                                  <div
                                    className="progress-fill"
                                    style={{
                                      width: `${Math.min(cpuPct, 100)}%`,
                                      background: cpuPct > 80 ? 'var(--accent-rose)' : 'var(--navy-primary)',
                                    }}
                                  />
                                </div>
                              </td>

                              <td>
                                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', marginBottom: '4px' }}>
                                  <span style={{ color: 'var(--text-dim)' }}>{Number(node.ram_usage_gb || 0).toFixed(1)} / {node.ram_total_gb} GB</span>
                                  <strong style={{ color: 'var(--text-main)' }}>{ramPct}%</strong>
                                </div>
                                <div className="progress-track">
                                  <div
                                    className="progress-fill"
                                    style={{
                                      width: `${Math.min(ramPct, 100)}%`,
                                      background: ramPct > 85 ? 'var(--accent-rose)' : 'var(--navy-primary)',
                                    }}
                                  />
                                </div>
                              </td>

                              <td>
                                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', marginBottom: '4px' }}>
                                  <span style={{ color: 'var(--text-dim)' }}>{Number(node.storage_usage_gb || 0).toFixed(1)} / {node.storage_total_gb} GB</span>
                                  <strong style={{ color: 'var(--text-main)' }}>{storagePct}%</strong>
                                </div>
                                <div className="progress-track">
                                  <div
                                    className="progress-fill"
                                    style={{
                                      width: `${Math.min(storagePct, 100)}%`,
                                      background: storagePct > 85 ? 'var(--accent-rose)' : 'var(--text-dim)',
                                    }}
                                  />
                                </div>
                              </td>

                              <td>
                                <span className={`status-pill ${isReady ? 'online' : 'error'}`}>
                                  <span className={`status-dot ${isReady ? 'ready' : 'error'}`} aria-hidden="true" />
                                  {node.status || 'ONLINE'}
                                </span>
                              </td>

                              {isAdmin && (
                                <td style={{ textAlign: 'right' }}>
                                  <button
                                    type="button"
                                    className="btn btn-danger btn-sm"
                                    onClick={() => handleDeleteNode(cluster.id, node)}
                                    title="Hapus host fisik"
                                    aria-label={`Hapus host ${node.name}`}
                                    style={{ padding: '5px 8px' }}
                                  >
                                    <Trash2 size={13} aria-hidden="true" />
                                  </button>
                                </td>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* MODAL: Connect / Register Cluster */}
      {isAddClusterOpen && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="connect-cluster-title">
          <div className="modal-content" style={{ maxWidth: '640px' }}>
            <div className="modal-header">
              <div>
                <h2 id="connect-cluster-title" style={{ fontSize: '1.08rem', fontWeight: 700, color: 'var(--text-main)' }}>
                  Hubungkan Cluster Hypervisor
                </h2>
                <p style={{ fontSize: '0.8rem', color: 'var(--text-dim)', marginTop: '2px' }}>
                  Buat koneksi API ke cluster Proxmox VE atau VMware vSphere.
                </p>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setIsAddClusterOpen(false)}
                aria-label="Tutup dialog hubungkan cluster"
                style={{ padding: '6px' }}
              >
                <X size={15} aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleCreateCluster} style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 }}>
              <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                {clusterError && (
                  <div className="error-banner" role="alert">
                    {clusterError}
                  </div>
                )}

                {/* Native Button Hypervisor Platform Selector */}
                <div>
                  <span className="form-label" style={{ marginBottom: '8px' }}>Platform Hypervisor</span>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: '10px' }} role="group" aria-label="Pilih platform hypervisor">
                    <button
                      type="button"
                      aria-pressed={clusterType === 'PROXMOX'}
                      onClick={() => handleTypeChange('PROXMOX')}
                      style={{
                        padding: '12px 14px',
                        borderRadius: 'var(--radius-sm)',
                        textAlign: 'left',
                        border: clusterType === 'PROXMOX' ? '2px solid var(--proxmox-orange)' : '1px solid var(--border-subtle)',
                        background: clusterType === 'PROXMOX' ? '#fff7ed' : '#ffffff',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
                        <span style={{ fontSize: '0.9rem', fontWeight: 700, color: clusterType === 'PROXMOX' ? 'var(--proxmox-orange)' : 'var(--text-main)' }}>
                          Proxmox VE
                        </span>
                        <span className="badge-proxmox">PVE 7 / 8</span>
                      </div>
                      <p style={{ fontSize: '0.76rem', color: 'var(--text-muted)', margin: 0, lineHeight: 1.4 }}>
                        Koneksi REST API (Port 8006) menggunakan API Token ID atau akun PVE.
                      </p>
                    </button>

                    <button
                      type="button"
                      aria-pressed={clusterType === 'VMWARE'}
                      onClick={() => handleTypeChange('VMWARE')}
                      style={{
                        padding: '12px 14px',
                        borderRadius: 'var(--radius-sm)',
                        textAlign: 'left',
                        border: clusterType === 'VMWARE' ? '2px solid var(--navy-primary)' : '1px solid var(--border-subtle)',
                        background: clusterType === 'VMWARE' ? 'var(--navy-light)' : '#ffffff',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
                        <span style={{ fontSize: '0.9rem', fontWeight: 700, color: clusterType === 'VMWARE' ? 'var(--navy-primary)' : 'var(--text-main)' }}>
                          VMware vSphere
                        </span>
                        <span className="badge-vmware">vCenter 7 / 8</span>
                      </div>
                      <p style={{ fontSize: '0.76rem', color: 'var(--text-muted)', margin: 0, lineHeight: 1.4 }}>
                        Koneksi vCenter REST Session API menggunakan kredensial vsphere.local.
                      </p>
                    </button>
                  </div>
                </div>

                {/* Basic Cluster Metadata */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: '12px' }}>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label htmlFor="cluster-name" className="form-label">Nama Cluster</label>
                    <input
                      id="cluster-name"
                      type="text"
                      className="form-input"
                      placeholder={clusterType === 'PROXMOX' ? 'mis. Proxmox Cluster 01' : 'mis. VMware Produksi'}
                      value={clusterName}
                      onChange={(e) => setClusterName(e.target.value)}
                      required
                    />
                  </div>

                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label htmlFor="cluster-slug" className="form-label">ID / Slug Cluster (Opsional)</label>
                    <input
                      id="cluster-slug"
                      type="text"
                      className="form-input"
                      placeholder={clusterType === 'PROXMOX' ? 'mis. pve-cluster-01' : 'mis. vc-prod-01'}
                      value={clusterId}
                      onChange={(e) => setClusterId(e.target.value)}
                    />
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: '12px' }}>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label htmlFor="cluster-dc" className="form-label">Kode Datacenter</label>
                    <input
                      id="cluster-dc"
                      type="text"
                      className="form-input"
                      placeholder="mis. DC-MAIN"
                      value={datacenter}
                      onChange={(e) => setDatacenter(e.target.value)}
                      required
                    />
                  </div>

                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label htmlFor="cluster-endpoint" className="form-label">URL Endpoint API</label>
                    <input
                      id="cluster-endpoint"
                      type="text"
                      className="form-input"
                      placeholder={clusterType === 'PROXMOX' ? 'https://192.168.1.100:8006' : 'https://vcenter.local'}
                      value={endpoint}
                      onChange={(e) => setEndpoint(e.target.value)}
                      required
                    />
                  </div>
                </div>

                {/* Hairline-Separated Credentials Section (No Nested Box) */}
                <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: '14px' }}>
                  <div style={{ fontSize: '0.84rem', fontWeight: 700, color: 'var(--text-main)', marginBottom: '10px' }}>
                    {clusterType === 'PROXMOX' ? 'Kredensial Token API Proxmox' : 'Kredensial vCenter Server'}
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: '12px' }}>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label htmlFor="cluster-auth-user" className="form-label">
                        {clusterType === 'PROXMOX' ? 'API Token ID (atau Username)' : 'Username vCenter'}
                      </label>
                      <input
                        id="cluster-auth-user"
                        type="text"
                        className="form-input"
                        placeholder={clusterType === 'PROXMOX' ? 'root@pam!iaas-token' : 'administrator@vsphere.local'}
                        value={authUser}
                        onChange={(e) => setAuthUser(e.target.value)}
                      />
                      <span style={{ fontSize: '0.73rem', color: 'var(--text-dim)', marginTop: '3px', display: 'block' }}>
                        {clusterType === 'PROXMOX' ? 'Format: USER@REALM!TOKENID atau root@pam' : 'Akun domain dengan akses vCenter'}
                      </span>
                    </div>

                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label htmlFor="cluster-auth-secret" className="form-label">
                        {clusterType === 'PROXMOX' ? 'Token Secret (UUID) / Kata Sandi' : 'Kata Sandi'}
                      </label>
                      <input
                        id="cluster-auth-secret"
                        type="password"
                        className="form-input"
                        placeholder={clusterType === 'PROXMOX' ? 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx' : 'Masukkan kata sandi'}
                        value={authSecret}
                        onChange={(e) => setAuthSecret(e.target.value)}
                      />
                      <span style={{ fontSize: '0.73rem', color: 'var(--text-dim)', marginTop: '3px', display: 'block' }}>
                        {clusterType === 'PROXMOX' ? 'UUID secret dari PVE Datacenter' : 'Kata sandi akun vCenter'}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Hairline-Separated Options Section (No Nested Box) */}
                <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: '14px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <label style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={insecureSSL}
                      onChange={(e) => setInsecureSSL(e.target.checked)}
                      style={{ marginTop: '3px' }}
                    />
                    <div>
                      <span style={{ fontSize: '0.84rem', fontWeight: 600, color: 'var(--text-main)', display: 'block' }}>
                        Lewati Verifikasi Sertifikat SSL/TLS
                      </span>
                      <span style={{ fontSize: '0.76rem', color: 'var(--text-dim)', display: 'block', marginTop: '1px' }}>
                        Izinkan koneksi ke hypervisor intranet yang menggunakan sertifikat self-signed.
                      </span>
                    </div>
                  </label>

                  <label style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={autoDiscover}
                      onChange={(e) => setAutoDiscover(e.target.checked)}
                      style={{ marginTop: '3px' }}
                    />
                    <div>
                      <span style={{ fontSize: '0.84rem', fontWeight: 600, color: 'var(--text-main)', display: 'block' }}>
                        Pindai Host Fisik &amp; VM Otomatis Saat Terhubung
                      </span>
                      <span style={{ fontSize: '0.76rem', color: 'var(--text-dim)', display: 'block', marginTop: '1px' }}>
                        Memindai hypervisor langsung untuk mengimpor host fisik, kapasitas CPU/RAM, dan status VM.
                      </span>
                    </div>
                  </label>
                </div>

                {/* Live Connectivity Test */}
                <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: '14px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '0.84rem', fontWeight: 700, color: 'var(--text-main)' }}>
                      Uji Koneksi API Hypervisor
                    </span>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={handleTestConnection}
                      disabled={isTesting}
                    >
                      {isTesting ? 'Menguji Koneksi...' : 'Uji Koneksi'}
                    </button>
                  </div>

                  {isTesting && (
                    <div style={{ marginTop: '10px', fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                      Menghubungi endpoint {clusterType} di <strong>{endpoint}</strong>...
                    </div>
                  )}

                  {testResult && !isTesting && (
                    <div
                      role="status"
                      style={{
                        marginTop: '10px',
                        padding: '10px 14px',
                        borderRadius: 'var(--radius-sm)',
                        background: testResult.success ? '#ecfdf5' : '#fef2f2',
                        border: `1px solid ${testResult.success ? '#bbf7d0' : '#fecaca'}`,
                        color: testResult.success ? 'var(--accent-emerald)' : 'var(--accent-rose)',
                      }}
                    >
                      <div style={{ fontWeight: 700, fontSize: '0.84rem' }}>
                        {testResult.success ? 'Koneksi Hypervisor Terverifikasi' : 'Uji Koneksi Gagal'}
                      </div>
                      <div style={{ fontSize: '0.8rem', marginTop: '3px', lineHeight: 1.45 }}>
                        {testResult.message}
                      </div>
                      {testResult.success && (
                        <div style={{ marginTop: '6px', fontSize: '0.78rem', display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                          <span>Versi: <strong>{testResult.version || clusterType}</strong></span>
                          <span>Host Fisik: <strong>{testResult.node_count || 0}</strong></span>
                          <span>VM Terdeteksi: <strong>{testResult.vm_count || 0}</strong></span>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label htmlFor="cluster-desc" className="form-label">Deskripsi (Opsional)</label>
                  <textarea
                    id="cluster-desc"
                    className="form-input"
                    rows={2}
                    placeholder="mis. Cluster komputasi utama untuk VM produksi"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                  />
                </div>
              </div>

              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setIsAddClusterOpen(false)}>
                  Batal
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={isSubmittingCluster || isTesting}
                >
                  {isSubmittingCluster ? 'Menghubungkan...' : 'Hubungkan & Daftarkan Cluster'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: Add Compute Node */}
      {activeClusterForNode && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="add-node-title">
          <div className="modal-content" style={{ maxWidth: '580px' }}>
            <div className="modal-header">
              <div>
                <h2 id="add-node-title" style={{ fontSize: '1.08rem', fontWeight: 700, color: 'var(--text-main)' }}>
                  Tambah Host Fisik
                </h2>
                <p style={{ fontSize: '0.8rem', color: 'var(--text-dim)', marginTop: '2px' }}>
                  Daftarkan server fisik ke cluster <strong style={{ color: 'var(--navy-primary)' }}>{activeClusterForNode.name}</strong>
                </p>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setActiveClusterForNode(null)}
                aria-label="Tutup dialog tambah host fisik"
                style={{ padding: '6px' }}
              >
                <X size={15} aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleAddNode}>
              <div className="modal-body">
                {nodeError && (
                  <div className="error-banner" role="alert" style={{ marginBottom: '14px' }}>
                    {nodeError}
                  </div>
                )}

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: '14px' }}>
                  <div className="form-group">
                    <label htmlFor="node-hostname" className="form-label">Hostname / FQDN</label>
                    <input
                      id="node-hostname"
                      type="text"
                      className="form-input"
                      placeholder="mis. pve-srv-01.pal.local"
                      value={nodeName}
                      onChange={(e) => setNodeName(e.target.value)}
                      required
                    />
                  </div>

                  <div className="form-group">
                    <label htmlFor="node-id" className="form-label">Node ID (Opsional)</label>
                    <input
                      id="node-id"
                      type="text"
                      className="form-input"
                      placeholder="mis. pve-srv-01"
                      value={nodeId}
                      onChange={(e) => setNodeId(e.target.value)}
                    />
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: '14px' }}>
                  <div className="form-group">
                    <label htmlFor="node-ip" className="form-label">Alamat IP Management</label>
                    <input
                      id="node-ip"
                      type="text"
                      className="form-input"
                      placeholder="mis. 192.168.1.101"
                      value={nodeIP}
                      onChange={(e) => setNodeIP(e.target.value)}
                      required
                    />
                  </div>

                  <div className="form-group">
                    <label htmlFor="node-cpu-model" className="form-label">Model Prosesor (CPU)</label>
                    <input
                      id="node-cpu-model"
                      type="text"
                      className="form-input"
                      placeholder="mis. Intel Xeon Gold / AMD EPYC"
                      value={cpuModel}
                      onChange={(e) => setCpuModel(e.target.value)}
                    />
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 140px), 1fr))', gap: '12px' }}>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label htmlFor="node-cores" className="form-label">Core CPU</label>
                    <input
                      id="node-cores"
                      type="number"
                      min="1"
                      className="form-input"
                      value={cpuCores}
                      onChange={(e) => setCpuCores(e.target.value)}
                      required
                    />
                  </div>

                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label htmlFor="node-ram" className="form-label">RAM (GB)</label>
                    <input
                      id="node-ram"
                      type="number"
                      min="1"
                      className="form-input"
                      value={ramGB}
                      onChange={(e) => setRamGB(e.target.value)}
                      required
                    />
                  </div>

                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label htmlFor="node-storage" className="form-label">Storage (GB)</label>
                    <input
                      id="node-storage"
                      type="number"
                      min="10"
                      className="form-input"
                      value={storageGB}
                      onChange={(e) => setStorageGB(e.target.value)}
                      required
                    />
                  </div>
                </div>
              </div>

              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setActiveClusterForNode(null)}>
                  Batal
                </button>
                <button type="submit" className="btn btn-primary" disabled={isSubmittingNode}>
                  {isSubmittingNode ? 'Menambahkan...' : 'Tambahkan Host'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
