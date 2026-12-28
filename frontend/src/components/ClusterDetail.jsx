import React, { useState, useEffect } from 'react';
import { Trash2, X } from 'lucide-react';
import { api } from '../api/client';

export default function ClusterDetail({
  clusterId,
  user,
  onBack,
  onNavigateVM,
  onRefresh,
  showToast,
}) {
  const [cluster, setCluster] = useState(null);
  const [vms, setVms] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [isSyncing, setIsSyncing] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [activeTab, setActiveTab] = useState('nodes'); // 'nodes' | 'vms' | 'capacity' | 'settings'

  // Add Node Modal State
  const [isAddNodeOpen, setIsAddNodeOpen] = useState(false);
  const [nodeId, setNodeId] = useState('');
  const [nodeName, setNodeName] = useState('');
  const [nodeIP, setNodeIP] = useState('');
  const [cpuModel, setCpuModel] = useState('Intel Xeon Gold / AMD EPYC');
  const [cpuCores, setCpuCores] = useState(32);
  const [ramGB, setRamGB] = useState(256);
  const [storageGB, setStorageGB] = useState(4000);
  const [isSubmittingNode, setIsSubmittingNode] = useState(false);
  const [nodeError, setNodeError] = useState('');

  const isAdmin = user?.role === 'ADMIN' || api.isAdmin();

  useEffect(() => {
    if (!isAddNodeOpen) return undefined;
    const handleEsc = (e) => {
      if (e.key === 'Escape') setIsAddNodeOpen(false);
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [isAddNodeOpen]);

  const loadClusterData = async () => {
    setLoadError('');
    try {
      const [clusterData, allVMs] = await Promise.all([
        api.getCluster(clusterId),
        api.getVMs().catch(() => []),
      ]);

      setCluster(clusterData);
      const clusterVMs = (allVMs || []).filter(v => v.cluster_id === clusterId);
      setVms(clusterVMs);
    } catch (err) {
      console.error('Failed to load cluster detail:', err);
      setLoadError(err.message || 'Gagal memuat detail cluster');
      if (showToast) showToast('Gagal memuat detail cluster: ' + err.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (clusterId) {
      setLoading(true);
      loadClusterData();
    }
  }, [clusterId]);

  const handleSync = async () => {
    setIsSyncing(true);
    try {
      await api.syncCluster(cluster.id);
      if (showToast) showToast(`Cluster '${cluster.name}' berhasil disinkronkan dengan hypervisor`);
      await loadClusterData();
      if (onRefresh) onRefresh();
    } catch (err) {
      if (showToast) showToast('Sinkronisasi gagal: ' + err.message, 'error');
    } finally {
      setIsSyncing(false);
    }
  };

  const handleTestConnection = async () => {
    setIsTesting(true);
    setTestResult(null);
    try {
      const res = await api.testClusterConnection({
        cluster_id: cluster.id,
        type: cluster.type,
        endpoint: cluster.endpoint,
        auth_user: cluster.auth_user,
        auth_secret: cluster.auth_secret || '',
        insecure_ssl: cluster.insecure_ssl,
      });
      setTestResult(res);
      if (showToast) showToast(res.message || 'Koneksi ke hypervisor berhasil diverifikasi', 'success');
    } catch (err) {
      setTestResult({ success: false, message: err.message });
      if (showToast) showToast('Verifikasi koneksi gagal: ' + err.message, 'error');
    } finally {
      setIsTesting(false);
    }
  };

  const handleCreateNode = async (e) => {
    e.preventDefault();
    setNodeError('');
    setIsSubmittingNode(true);

    try {
      await api.addNode(cluster.id, {
        id: nodeId.trim() || undefined,
        name: nodeName.trim(),
        ip_address: nodeIP.trim(),
        cpu_model: cpuModel.trim(),
        cpu_cores: parseInt(cpuCores, 10),
        ram_total_gb: parseInt(ramGB, 10),
        storage_total_gb: parseInt(storageGB, 10),
      });

      if (showToast) showToast(`Host '${nodeName}' berhasil ditambahkan ke cluster`);
      setIsAddNodeOpen(false);
      setNodeId('');
      setNodeName('');
      setNodeIP('');
      await loadClusterData();
      if (onRefresh) onRefresh();
    } catch (err) {
      setNodeError(err.message || 'Gagal menambahkan host');
    } finally {
      setIsSubmittingNode(false);
    }
  };

  const handleDeleteNode = async (node) => {
    if (!window.confirm(`Yakin ingin menghapus host '${node.name}' (${node.ip_address}) dari cluster?`)) {
      return;
    }

    try {
      await api.deleteNode(cluster.id, node.id);
      if (showToast) showToast(`Host '${node.name}' berhasil dihapus`);
      await loadClusterData();
      if (onRefresh) onRefresh();
    } catch (err) {
      if (showToast) showToast('Gagal menghapus host: ' + err.message, 'error');
    }
  };

  if (loading) {
    return (
      <div className="glass-panel" style={{ padding: '40px 24px', textAlign: 'center', color: 'var(--text-muted)' }}>
        <div style={{ fontWeight: 600, color: 'var(--text-main)' }}>Memuat detail cluster dan host...</div>
        <p style={{ fontSize: '0.82rem', color: 'var(--text-dim)', marginTop: '4px' }}>
          Mengambil status hypervisor dan daftar virtual machine.
        </p>
      </div>
    );
  }

  if (loadError && !cluster) {
    return (
      <div className="glass-panel empty-state" style={{ padding: '36px 24px' }}>
        <h2 style={{ fontSize: '1.1rem', fontWeight: 700, color: 'var(--text-main)' }}>
          Gagal Memuat Detail Cluster
        </h2>
        <p style={{ color: 'var(--accent-rose)', fontSize: '0.86rem', maxWidth: '460px' }}>
          {loadError}
        </p>
        <div style={{ display: 'flex', gap: '8px', marginTop: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => {
              setLoading(true);
              loadClusterData();
            }}
          >
            Coba Lagi
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onBack}>
            Kembali ke Daftar Cluster
          </button>
        </div>
      </div>
    );
  }

  if (!cluster) {
    return (
      <div className="glass-panel empty-state" style={{ padding: '36px 24px' }}>
        <h2 style={{ fontSize: '1.1rem', fontWeight: 700, color: 'var(--text-main)' }}>
          Cluster Tidak Ditemukan
        </h2>
        <p style={{ color: 'var(--text-muted)', fontSize: '0.86rem', maxWidth: '440px' }}>
          Cluster mungkin telah dihapus atau tidak dapat diakses.
        </p>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onBack} style={{ marginTop: '8px' }}>
          Kembali ke Daftar Cluster
        </button>
      </div>
    );
  }

  const isVMware = cluster.type === 'VMWARE';
  const nodes = cluster.nodes || [];

  // Aggregated capacity calculations
  const totalCores = nodes.reduce((sum, n) => sum + (n.cpu_cores || 0), 0) || cluster.total_cpu_cores || 0;
  const totalRAM = nodes.reduce((sum, n) => sum + (n.ram_total_gb || 0), 0) || cluster.total_ram_gb || 0;
  const totalStorageGB = nodes.reduce((sum, n) => sum + (n.storage_total_gb || 0), 0) || Math.round((cluster.total_storage_tb || 0) * 1024);

  const usedCores = vms.reduce((sum, v) => sum + (v.cpu_cores || 0), 0);
  const usedRAMGB = Math.round(vms.reduce((sum, v) => sum + (v.ram_mb || 0), 0) / 1024);
  const usedStorageGB = vms.reduce((sum, v) => sum + (v.disk_gb || 0), 0);

  const cpuPct = totalCores > 0 ? Math.round((usedCores / totalCores) * 100) : 0;
  const ramPct = totalRAM > 0 ? Math.round((usedRAMGB / totalRAM) * 100) : 0;
  const storagePct = totalStorageGB > 0 ? Math.round((usedStorageGB / totalStorageGB) * 100) : 0;

  return (
    <div>
      {/* Top Breadcrumb & Action Bar */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px', flexWrap: 'wrap', gap: '12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onBack}
          >
            Kembali ke Daftar Cluster
          </button>
          <span style={{ fontSize: '0.84rem', color: 'var(--text-dim)' }}>/</span>
          <span style={{ fontSize: '0.86rem', fontWeight: 700, color: 'var(--text-main)' }}>{cluster.name}</span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={handleTestConnection}
            disabled={isTesting}
          >
            {isTesting ? 'Menguji Koneksi...' : 'Uji Koneksi API'}
          </button>

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={handleSync}
            disabled={isSyncing}
          >
            {isSyncing ? 'Menyinkronkan...' : 'Sinkronkan Cluster'}
          </button>

          {isAdmin && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                setNodeError('');
                setIsAddNodeOpen(true);
              }}
            >
              Tambah Host Fisik
            </button>
          )}
        </div>
      </div>

      {/* Header Summary */}
      <div className="glass-panel" style={{ padding: '18px 20px', marginBottom: '20px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '16px' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <h1 style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
                {cluster.name}
              </h1>
              <span className={isVMware ? 'badge-vmware' : 'badge-proxmox'}>
                {cluster.type}
              </span>
              <span className="status-pill online">
                <span className="status-dot online" aria-hidden="true" />
                {cluster.status || 'ONLINE'}
              </span>
            </div>
            <p style={{ color: 'var(--text-dim)', fontSize: '0.84rem', marginTop: '6px', marginBottom: 0 }}>
              Datacenter: <strong style={{ color: 'var(--text-main)' }}>{cluster.datacenter || 'DC-MAIN'}</strong>, Endpoint:{' '}
              <code style={{ fontFamily: 'var(--font-mono)', fontSize: '0.8rem', color: 'var(--text-main)' }}>{cluster.endpoint}</code>
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '20px', flexWrap: 'wrap' }}>
            <div>
              <div style={{ fontSize: '0.74rem', color: 'var(--text-dim)', fontWeight: 500 }}>Host Fisik</div>
              <div style={{ fontSize: '1.12rem', fontWeight: 700, color: 'var(--text-main)' }}>{nodes.length} Host</div>
            </div>
            <div style={{ borderLeft: '1px solid var(--border-subtle)', paddingLeft: '20px' }}>
              <div style={{ fontSize: '0.74rem', color: 'var(--text-dim)', fontWeight: 500 }}>Virtual Machine</div>
              <div style={{ fontSize: '1.12rem', fontWeight: 700, color: 'var(--text-main)' }}>{vms.length} VM</div>
            </div>
            <div style={{ borderLeft: '1px solid var(--border-subtle)', paddingLeft: '20px' }}>
              <div style={{ fontSize: '0.74rem', color: 'var(--text-dim)', fontWeight: 500 }}>Total Storage</div>
              <div style={{ fontSize: '1.12rem', fontWeight: 700, color: 'var(--text-main)' }}>{(totalStorageGB / 1024).toFixed(1)} TB</div>
            </div>
          </div>
        </div>

        {/* Test Connection Alert Result */}
        {testResult && (
          <div
            role="status"
            style={{
              marginTop: '14px',
              padding: '10px 14px',
              borderRadius: 'var(--radius-sm)',
              background: testResult.success ? '#ecfdf5' : '#fef2f2',
              border: `1px solid ${testResult.success ? '#bbf7d0' : '#fecaca'}`,
              color: testResult.success ? 'var(--accent-emerald)' : 'var(--accent-rose)',
              fontSize: '0.84rem',
              fontWeight: 500,
            }}
          >
            {testResult.message}
          </div>
        )}
      </div>

      {/* Detail Navigation Tabs */}
      <div
        role="tablist"
        aria-label="Bagian detail cluster"
        style={{
          display: 'flex',
          gap: '4px',
          borderBottom: '1px solid var(--border-subtle)',
          marginBottom: '20px',
          overflowX: 'auto',
        }}
      >
        {[
          { id: 'nodes', label: `Host Fisik (${nodes.length})` },
          { id: 'vms', label: `Virtual Machine (${vms.length})` },
          { id: 'capacity', label: 'Kapasitas Resource' },
          { id: 'settings', label: 'Konfigurasi Endpoint' },
        ].map(({ id, label }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(id)}
              style={{
                padding: '10px 16px',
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
              {label}
            </button>
          );
        })}
      </div>

      {/* Tab 1: Host Fisik */}
      {activeTab === 'nodes' && (
        <div className="glass-panel" style={{ padding: 0, overflow: 'hidden' }}>
          <div className="section-header-bar">
            <div>
              <span>Server Fisik (Host / Bare-Metal)</span>
              <span style={{ fontSize: '0.76rem', fontWeight: 500, color: 'var(--text-dim)', marginLeft: '10px' }}>
                {nodes.length} host terdaftar
              </span>
            </div>
            {isAdmin && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => {
                  setNodeError('');
                  setIsAddNodeOpen(true);
                }}
              >
                Daftarkan Host Baru
              </button>
            )}
          </div>

          {nodes.length === 0 ? (
            <div className="empty-state" style={{ padding: '36px 24px' }}>
              <h3 style={{ fontSize: '1.02rem', fontWeight: 600, color: 'var(--text-main)' }}>
                Belum ada host fisik terdaftar
              </h3>
              <p style={{ color: 'var(--text-dim)', fontSize: '0.84rem', maxWidth: '440px' }}>
                Klik <strong>Sinkronkan Cluster</strong> di atas untuk memindai otomatis dari hypervisor, atau daftarkan host secara manual.
              </p>
              {isAdmin && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => setIsAddNodeOpen(true)}
                  style={{ marginTop: '6px' }}
                >
                  Tambah Host Manual
                </button>
              )}
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table>
                <thead>
                  <tr>
                    <th>Host Fisik &amp; IP</th>
                    <th>Prosesor &amp; Beban VM</th>
                    <th style={{ minWidth: '180px' }}>Memori RAM</th>
                    <th style={{ minWidth: '180px' }}>Penyimpanan Lokal / Pool</th>
                    <th>Status</th>
                    {isAdmin && <th style={{ textAlign: 'right' }}>Aksi</th>}
                  </tr>
                </thead>
                <tbody>
                  {nodes.map((node) => {
                    const nodeRamPct = node.ram_total_gb > 0 ? Math.round(((node.ram_usage_gb || 0) / node.ram_total_gb) * 100) : 0;
                    const nodeStoragePct = node.storage_total_gb > 0 ? Math.round(((node.storage_usage_gb || 0) / node.storage_total_gb) * 100) : 0;
                    const nodeVMCount = vms.filter(v => v.node_id === node.id || v.node_name === node.name).length;
                    const isOnline = !node.status || node.status === 'READY' || node.status === 'ONLINE';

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
                            {node.cpu_cores} Core fisik, menjalankan {nodeVMCount} VM
                          </div>
                        </td>
                        <td>
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', marginBottom: '4px' }}>
                            <span style={{ color: 'var(--text-dim)' }}>{Number(node.ram_usage_gb || 0).toFixed(1)} / {node.ram_total_gb} GB</span>
                            <strong style={{ color: 'var(--text-main)' }}>{nodeRamPct}%</strong>
                          </div>
                          <div className="progress-track">
                            <div
                              className="progress-fill"
                              style={{
                                width: `${Math.min(nodeRamPct, 100)}%`,
                                background: nodeRamPct > 85 ? 'var(--accent-rose)' : 'var(--navy-primary)',
                              }}
                            />
                          </div>
                        </td>
                        <td>
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', marginBottom: '4px' }}>
                            <span style={{ color: 'var(--text-dim)' }}>{Number(node.storage_usage_gb || 0).toFixed(1)} / {node.storage_total_gb} GB</span>
                            <strong style={{ color: 'var(--text-main)' }}>{nodeStoragePct}%</strong>
                          </div>
                          <div className="progress-track">
                            <div
                              className="progress-fill"
                              style={{
                                width: `${Math.min(nodeStoragePct, 100)}%`,
                                background: nodeStoragePct > 85 ? 'var(--accent-rose)' : 'var(--text-dim)',
                              }}
                            />
                          </div>
                        </td>
                        <td>
                          <span className={`status-pill ${isOnline ? 'online' : 'error'}`}>
                            <span className={`status-dot ${isOnline ? 'online' : 'error'}`} aria-hidden="true" />
                            {node.status || 'ONLINE'}
                          </span>
                        </td>
                        {isAdmin && (
                          <td style={{ textAlign: 'right' }}>
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              onClick={() => handleDeleteNode(node)}
                              title="Hapus host dari cluster"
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
      )}

      {/* Tab 2: Virtual Machines di Cluster ini */}
      {activeTab === 'vms' && (
        <div className="glass-panel" style={{ padding: 0, overflow: 'hidden' }}>
          <div className="section-header-bar">
            <span>Virtual Machine di Cluster {cluster.name}</span>
            <span style={{ fontSize: '0.76rem', fontWeight: 500, color: 'var(--text-dim)' }}>
              Total {vms.length} instance
            </span>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table>
              <thead>
                <tr>
                  <th>Virtual Machine</th>
                  <th>Host Fisik</th>
                  <th>Alamat IP</th>
                  <th>Alokasi Resource</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {vms.length === 0 ? (
                  <tr>
                    <td colSpan="6" style={{ textAlign: 'center', color: 'var(--text-dim)', padding: '36px' }}>
                      Belum ada virtual machine yang dideploy pada cluster ini.
                    </td>
                  </tr>
                ) : (
                  vms.map((vm) => {
                    const isRunning = vm.status === 'RUNNING';
                    return (
                      <tr key={vm.id}>
                        <td>
                          <div style={{ fontWeight: 700, color: 'var(--text-main)' }}>{vm.name}</div>
                          <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>{vm.os_type}</div>
                        </td>
                        <td style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
                          {vm.node_name || vm.node_id}
                        </td>
                        <td>
                          <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.84rem', fontWeight: 500 }}>
                            {vm.ip_address || 'Belum ditetapkan'}
                          </span>
                        </td>
                        <td style={{ fontSize: '0.82rem' }}>
                          <span style={{ fontWeight: 600, color: 'var(--navy-primary)' }}>{vm.cpu_cores} vCPU</span>,{' '}
                          <span style={{ fontWeight: 600, color: 'var(--text-main)' }}>{Math.round(vm.ram_mb / 1024)} GB RAM</span>,{' '}
                          <span style={{ color: 'var(--text-muted)' }}>{vm.disk_gb} GB Disk</span>
                        </td>
                        <td>
                          <span className={`status-pill ${isRunning ? 'running' : 'stopped'}`}>
                            <span className={`status-dot ${isRunning ? 'running' : 'stopped'}`} aria-hidden="true" />
                            {vm.status}
                          </span>
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => onNavigateVM && onNavigateVM(vm.id)}
                          >
                            Detail VM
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

      {/* Tab 3: Alokasi & Kapasitas Resource (Flat Hairline Rows, Zero Nested Boxes) */}
      {activeTab === 'capacity' && (
        <div className="glass-panel" style={{ padding: 0, overflow: 'hidden' }}>
          <div className="section-header-bar">
            <span>Kapasitas Agregat Seluruh Host Fisik</span>
            <span style={{ fontSize: '0.76rem', fontWeight: 500, color: 'var(--text-dim)' }}>
              {nodes.length} host, {vms.length} VM
            </span>
          </div>

          <div>
            {[
              {
                label: 'Alokasi vCPU',
                ratio: `${usedCores} / ${totalCores} Core (${cpuPct}%)`,
                pct: cpuPct,
                note: `Tersedia ${Math.max(totalCores - usedCores, 0)} Core fisik untuk alokasi baru.`,
                barColor: 'var(--navy-primary)',
                valueColor: 'var(--navy-primary)',
              },
              {
                label: 'Alokasi Memori RAM',
                ratio: `${usedRAMGB} / ${totalRAM} GB (${ramPct}%)`,
                pct: ramPct,
                note: `Tersedia ${Math.max(totalRAM - usedRAMGB, 0)} GB RAM untuk alokasi baru.`,
                barColor: 'var(--navy-primary)',
                valueColor: 'var(--text-main)',
              },
              {
                label: 'Alokasi Storage Disk',
                ratio: `${usedStorageGB} / ${totalStorageGB} GB (${storagePct}%)`,
                pct: storagePct,
                note: `Tersedia sekitar ${Math.max(Math.round((totalStorageGB - usedStorageGB) / 1024), 0)} TB untuk virtual disk.`,
                barColor: 'var(--text-dim)',
                valueColor: 'var(--text-main)',
              },
            ].map((item, idx, arr) => (
              <div
                key={item.label}
                style={{
                  padding: '16px 20px',
                  borderBottom: idx === arr.length - 1 ? 'none' : '1px solid var(--border-subtle)',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '12px', flexWrap: 'wrap', marginBottom: '8px' }}>
                  <span style={{ fontSize: '0.88rem', fontWeight: 600, color: 'var(--text-main)' }}>{item.label}</span>
                  <span style={{ fontSize: '0.94rem', fontWeight: 700, color: item.pct > 85 ? 'var(--accent-rose)' : item.valueColor }}>
                    {item.ratio}
                  </span>
                </div>
                <div className="progress-track" style={{ height: '6px' }}>
                  <div
                    className="progress-fill"
                    style={{
                      width: `${Math.min(item.pct, 100)}%`,
                      background: item.pct > 85 ? 'var(--accent-rose)' : item.barColor,
                    }}
                  />
                </div>
                <div style={{ fontSize: '0.78rem', color: 'var(--text-dim)', marginTop: '6px' }}>
                  {item.note}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Tab 4: Konfigurasi Endpoint Hypervisor (Flat Key-Value List, Zero Nested Boxes) */}
      {activeTab === 'settings' && (
        <div className="glass-panel" style={{ padding: 0, overflow: 'hidden' }}>
          <div className="section-header-bar">
            <span>Kredensial &amp; Pengaturan API Hypervisor</span>
            <span style={{ fontSize: '0.76rem', fontWeight: 500, color: 'var(--text-dim)' }}>
              {isVMware ? 'VMware vSphere REST' : 'Proxmox VE API'}
            </span>
          </div>

          <dl style={{ margin: 0 }}>
            {[
              {
                term: 'URL Endpoint API',
                value: cluster.endpoint,
                mono: true,
                note: `Port ${isVMware ? '443 (HTTPS REST)' : '8006 (Proxmox PVE API)'}`,
                color: 'var(--text-main)',
              },
              {
                term: 'Username / Token ID',
                value: cluster.auth_user || 'root@pam!iaas-token',
                mono: true,
                note: 'Hak akses API hypervisor terdaftar',
                color: 'var(--navy-primary)',
              },
              {
                term: 'Verifikasi Sertifikat SSL',
                value: cluster.insecure_ssl ? 'Self-Signed Diizinkan (Intranet)' : 'TLS Ketat Terverifikasi',
                mono: false,
                note: 'Pengaturan validasi sertifikat saat komunikasi API',
                color: cluster.insecure_ssl ? 'var(--accent-gold)' : 'var(--accent-emerald)',
              },
            ].map((row, idx, arr) => (
              <div
                key={row.term}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'baseline',
                  gap: '16px',
                  flexWrap: 'wrap',
                  padding: '15px 20px',
                  borderBottom: idx === arr.length - 1 ? 'none' : '1px solid var(--border-subtle)',
                }}
              >
                <dt style={{ fontSize: '0.84rem', fontWeight: 600, color: 'var(--text-muted)', minWidth: '180px' }}>
                  {row.term}
                </dt>
                <dd style={{ margin: 0, flex: '1 1 260px', textAlign: 'right' }}>
                  <div
                    style={{
                      fontSize: '0.9rem',
                      fontWeight: 600,
                      color: row.color,
                      fontFamily: row.mono ? 'var(--font-mono)' : 'var(--font-sans)',
                      wordBreak: 'break-all',
                    }}
                  >
                    {row.value}
                  </div>
                  <div style={{ fontSize: '0.76rem', color: 'var(--text-dim)', marginTop: '2px' }}>
                    {row.note}
                  </div>
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )}

      {/* Modal: Tambah Host Fisik Baru */}
      {isAddNodeOpen && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="cluster-add-node-title">
          <div className="modal-content" style={{ maxWidth: '580px' }}>
            <div className="modal-header">
              <div>
                <h2 id="cluster-add-node-title" style={{ fontSize: '1.08rem', fontWeight: 700, color: 'var(--text-main)' }}>
                  Daftarkan Host Fisik Baru
                </h2>
                <p style={{ fontSize: '0.8rem', color: 'var(--text-dim)', marginTop: '2px' }}>
                  Tambahkan server fisik ke dalam cluster {cluster.name}
                </p>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setIsAddNodeOpen(false)}
                aria-label="Tutup dialog tambah host fisik"
                style={{ padding: '6px' }}
              >
                <X size={15} aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleCreateNode}>
              <div className="modal-body">
                {nodeError && (
                  <div className="error-banner" role="alert" style={{ marginBottom: '14px' }}>
                    {nodeError}
                  </div>
                )}

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: '14px' }}>
                  <div className="form-group">
                    <label htmlFor="detail-node-name" className="form-label">Hostname / FQDN</label>
                    <input
                      id="detail-node-name"
                      type="text"
                      className="form-input"
                      placeholder="mis. pve-srv-02.pal.local"
                      value={nodeName}
                      onChange={(e) => setNodeName(e.target.value)}
                      required
                    />
                  </div>

                  <div className="form-group">
                    <label htmlFor="detail-node-id" className="form-label">Node ID (Opsional)</label>
                    <input
                      id="detail-node-id"
                      type="text"
                      className="form-input"
                      placeholder="mis. pve-srv-02"
                      value={nodeId}
                      onChange={(e) => setNodeId(e.target.value)}
                    />
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: '14px' }}>
                  <div className="form-group">
                    <label htmlFor="detail-node-ip" className="form-label">Alamat IP Management</label>
                    <input
                      id="detail-node-ip"
                      type="text"
                      className="form-input"
                      placeholder="mis. 192.168.1.102"
                      value={nodeIP}
                      onChange={(e) => setNodeIP(e.target.value)}
                      required
                    />
                  </div>

                  <div className="form-group">
                    <label htmlFor="detail-node-cpu" className="form-label">Model Prosesor (CPU)</label>
                    <input
                      id="detail-node-cpu"
                      type="text"
                      className="form-input"
                      placeholder="mis. Intel Xeon Gold 6248R"
                      value={cpuModel}
                      onChange={(e) => setCpuModel(e.target.value)}
                    />
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 140px), 1fr))', gap: '12px' }}>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label htmlFor="detail-node-cores" className="form-label">Core CPU</label>
                    <input
                      id="detail-node-cores"
                      type="number"
                      min="1"
                      className="form-input"
                      value={cpuCores}
                      onChange={(e) => setCpuCores(e.target.value)}
                      required
                    />
                  </div>

                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label htmlFor="detail-node-ram" className="form-label">RAM (GB)</label>
                    <input
                      id="detail-node-ram"
                      type="number"
                      min="1"
                      className="form-input"
                      value={ramGB}
                      onChange={(e) => setRamGB(e.target.value)}
                      required
                    />
                  </div>

                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label htmlFor="detail-node-storage" className="form-label">Storage (GB)</label>
                    <input
                      id="detail-node-storage"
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
                <button type="button" className="btn btn-secondary" onClick={() => setIsAddNodeOpen(false)}>
                  Batal
                </button>
                <button type="submit" className="btn btn-primary" disabled={isSubmittingNode}>
                  {isSubmittingNode ? 'Menambahkan...' : 'Daftarkan Host ke Cluster'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
