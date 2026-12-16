import React, { useState, useEffect, useCallback, useRef } from 'react';
import { RefreshCw, CheckCircle2, AlertCircle, X, ChevronRight } from 'lucide-react';
import Navbar from './components/Navbar';
import DashboardOverview from './components/DashboardOverview';
import ClusterTopology from './components/ClusterTopology';
import VMManagement from './components/VMManagement';
import CreateVMModal from './components/CreateVMModal';
import EditVMModal from './components/EditVMModal';
import VMConsoleModal from './components/VMConsoleModal';
import BillingRatesConfig from './components/BillingRatesConfig';
import UserManagement from './components/UserManagement';
import BillingPreview from './components/BillingPreview';
import LoginModal from './components/LoginModal';
import RebuildVMModal from './components/RebuildVMModal';
import VMResourceModal from './components/VMResourceModal';
import VMBackupModal from './components/VMBackupModal';
import BackupCenter from './components/BackupCenter';
import VMDetail from './components/VMDetail';
import ClusterDetail from './components/ClusterDetail';
import { api } from './api/client';

export default function App() {
  const [user, setUser] = useState(api.getUser());
  const [activeTab, setActiveTab] = useState('overview');
  const [selectedVMId, setSelectedVMId] = useState(null);
  const [selectedClusterId, setSelectedClusterId] = useState(null);
  
  // Data state
  const [summary, setSummary] = useState(null);
  const [clusters, setClusters] = useState([]);
  const [vms, setVMs] = useState([]);
  const [tenants, setTenants] = useState([]);
  const [users, setUsers] = useState([]);
  const [fleetTelemetry, setFleetTelemetry] = useState({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState(null);

  // Modal state
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [editingVM, setEditingVM] = useState(null);
  const [consoleVM, setConsoleVM] = useState(null);
  const consoleOpenRef = useRef(false);
  consoleOpenRef.current = Boolean(consoleVM);
  const handleCloseConsole = useCallback(() => setConsoleVM(null), []);
  const [rebuildVM, setRebuildVM] = useState(null);
  const [resourceVM, setResourceVM] = useState(null);
  const [backupModalVM, setBackupModalVM] = useState(null);

  // Notification Toast
  const [toast, setToast] = useState(null);
  const toastTimerRef = useRef(null);

  const showToast = useCallback((message, type = 'success') => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ message, type });
    toastTimerRef.current = setTimeout(() => setToast(null), 4000);
  }, []);

  // Fetch all initial data
  const loadData = useCallback(async () => {
    if (!api.isAuthenticated()) {
      setLoading(false);
      return;
    }

    try {
      setLoadError('');
      const isAdmin = api.isAdmin();
      // Fetch VMs first so backend reconciles live hypervisor power states before summary counts are read
      const vmData = await api.getVMs();
      const [sumData, clusterData] = await Promise.all([
        api.getDashboardSummary(),
        isAdmin ? api.getClusters() : Promise.resolve([]),
      ]);

      setSummary(sumData);
      setClusters(isAdmin && Array.isArray(clusterData) ? clusterData : []);
      if (!isAdmin && (['clusters', 'users', 'billing-rates', 'billing'].includes(activeTab) || selectedClusterId)) {
        setActiveTab('overview');
        setSelectedClusterId(null);
      }
      
      const seenVMs = new Set();
      const safeVMList = Array.isArray(vmData) ? vmData : [];
      const uniqueVMs = safeVMList.filter((vm) => {
        const key = vm.id || `${vm.cluster_id}-${vm.vmid || vm.name}`;
        if (seenVMs.has(key)) return false;
        seenVMs.add(key);
        return true;
      });
      setVMs(uniqueVMs);
      setBackupModalVM((prev) => prev ? (uniqueVMs.find((v) => v.id === prev.id) || prev) : null);
      setEditingVM((prev) => prev ? (uniqueVMs.find((v) => v.id === prev.id) || prev) : null);
      setResourceVM((prev) => prev ? (uniqueVMs.find((v) => v.id === prev.id) || prev) : null);
      setRebuildVM((prev) => prev ? (uniqueVMs.find((v) => v.id === prev.id) || prev) : null);

      if (api.isAdmin()) {
        const [tenantData, userData] = await Promise.all([
          api.getTenants(),
          api.getUsers(),
        ]);
        setTenants(Array.isArray(tenantData) ? tenantData : []);
        setUsers(Array.isArray(userData) ? userData : []);
      }

      // Fetch live telemetry for VMs
      try {
        const telemList = await api.getFleetTelemetry();
        if (Array.isArray(telemList)) {
          const telemMap = {};
          telemList.forEach((t) => {
            if (t.vm_id) telemMap[t.vm_id] = t;
          });
          setFleetTelemetry(telemMap);
        }
      } catch (telErr) {
        console.warn("Fleet telemetry background fetch error:", telErr);
      }
      setLastSyncedAt(new Date());
    } catch (err) {
      console.error("Failed to load cloud state:", err);
      setLoadError(err.message || 'Gagal memuat status infrastruktur dari server.');
      showToast(err.message, 'error');
    } finally {
      setLoading(false);
      setIsRefreshing(false);
    }
  }, [showToast]);

  const handleManualRefresh = async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    await loadData();
  };

  // Close standard modals on Escape key (skip when NoVNC console is active so Esc goes to VM)
  useEffect(() => {
    const handleEsc = (e) => {
      if (e.key !== 'Escape' || consoleOpenRef.current) return;
      if (isCreateModalOpen) setIsCreateModalOpen(false);
      else if (editingVM) setEditingVM(null);
      else if (rebuildVM) setRebuildVM(null);
      else if (resourceVM) setResourceVM(null);
      else if (backupModalVM) setBackupModalVM(null);
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [isCreateModalOpen, editingVM, rebuildVM, resourceVM, backupModalVM]);

  useEffect(() => {
    if (api.isAuthenticated()) {
      loadData();
    } else {
      setLoading(false);
    }

    // Auto-logout immediately when JWT session expires (15-minute timeout)
    const handleAuthExpired = () => {
      setUser(null);
      setActiveTab('overview');
      setSelectedVMId(null);
      setSelectedClusterId(null);
      setIsCreateModalOpen(false);
      setEditingVM(null);
      setConsoleVM(null);
      setRebuildVM(null);
      setResourceVM(null);
      setBackupModalVM(null);
      showToast('Sesi Anda telah berakhir (timeout 15 menit). Silakan login kembali.', 'error');
    };
    window.addEventListener('auth:expired', handleAuthExpired);

    // Auto-refresh metrics every 15 seconds (pause while live VNC console is open to prevent jitter)
    const interval = setInterval(() => {
      if (api.isAuthenticated() && !consoleOpenRef.current) {
        loadData();
      }
    }, 15000);

    return () => {
      clearInterval(interval);
      window.removeEventListener('auth:expired', handleAuthExpired);
    };
  }, [loadData]);

  // Auth Handlers
  const handleLoginSuccess = (loggedInUser) => {
    setUser(loggedInUser);
    loadData();
    showToast(`Welcome, ${loggedInUser.full_name || loggedInUser.username} (${loggedInUser.role})`);
  };

  const handleLogout = () => {
    api.logout();
    setUser(null);
    setActiveTab('overview');
    showToast("Logged out successfully");
  };

  const handleSwitchRole = async () => {
    const targetRole = user?.role === 'ADMIN' ? 'operator' : 'admin';
    const targetPass = targetRole === 'admin' ? 'admin123' : 'operator123';
    try {
      const resp = await api.login(targetRole, targetPass);
      setUser(resp.user);

      // Redirect balik ke halaman overview & bersihkan sub-view / modal aktif
      setActiveTab('overview');
      setSelectedVMId(null);
      setSelectedClusterId(null);
      setIsCreateModalOpen(false);
      setEditingVM(null);
      setConsoleVM(null);
      setRebuildVM(null);
      setResourceVM(null);
      setBackupModalVM(null);

      await loadData();
      showToast(`Mode dialihkan ke: ${resp.user.role === 'ADMIN' ? 'Administrator' : 'Operator'}`);
    } catch (err) {
      showToast("Gagal berganti mode: " + err.message, 'error');
    }
  };

  // VM Action Handlers
  const handleStartVM = async (vm) => {
    try {
      await api.executeVMAction(vm.id, 'start');
      showToast(`Virtual machine '${vm.name}' powered ON`);
      await loadData();
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const handleStopVM = async (vm) => {
    try {
      await api.executeVMAction(vm.id, 'stop');
      showToast(`Virtual machine '${vm.name}' powered OFF`);
      await loadData();
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const handleRestartVM = async (vm) => {
    try {
      await api.executeVMAction(vm.id, 'restart');
      showToast(`Reboot signal sent to '${vm.name}'`);
      await loadData();
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const handleDeleteVM = async (vm) => {
    if (!window.confirm(`Are you sure you want to permanently delete '${vm.name}'? This action cannot be undone.`)) {
      return;
    }
    try {
      await api.deleteVM(vm.id);
      showToast(`Virtual machine '${vm.name}' deleted successfully`);
      await loadData();
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const handleCreateVM = async (payload) => {
    const newVM = await api.createVM(payload);
    showToast(`Virtual machine '${newVM.name}' deployed on ${newVM.hypervisor_type}`);
    await loadData();
  };

  const handleUpdateVM = async (id, payload) => {
    await api.updateVM(id, payload);
    showToast(`Updated virtual machine specifications`);
    await loadData();
  };

  const handleBackupVM = async (vm, modeOverride) => {
    try {
      const mode = modeOverride || (vm.backup_mode && vm.backup_mode !== 'NONE' ? vm.backup_mode : 'WARM');
      const res = await api.triggerVMBackup(vm.id, mode);
      showToast(res.message || `Backup ${mode} berhasil dijalankan untuk '${vm.name}'`);
      await loadData();
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  // Dedicated Login Page if unauthenticated
  if (!user) {
    return (
      <>
        {toast && (
          <div className={`toast-banner ${toast.type === 'error' ? 'error' : 'success'}`} role="status">
            {toast.type === 'error' ? (
              <AlertCircle size={16} aria-hidden="true" style={{ flexShrink: 0 }} />
            ) : (
              <CheckCircle2 size={16} aria-hidden="true" style={{ flexShrink: 0 }} />
            )}
            <span style={{ flex: 1, lineHeight: 1.4 }}>{toast.message}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              aria-label="Tutup notifikasi"
              style={{
                border: 'none',
                background: 'transparent',
                color: '#f9fafb',
                padding: '2px',
                display: 'inline-flex',
              }}
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        )}
        <LoginModal onLoginSuccess={handleLoginSuccess} />
      </>
    );
  }

  const tabLabels = {
    overview: 'Ringkasan Sistem',
    clusters: 'Cluster & Host',
    vms: 'Virtual Machines',
    backups: 'Backup & Restore',
    users: 'Pengguna & ACL',
    'billing-rates': 'Konfigurasi Tarif',
    billing: 'Laporan Billing',
  };

  return (
    <div className="app-shell">
      {/* Toast Notification */}
      {toast && (
        <div className={`toast-banner ${toast.type === 'error' ? 'error' : 'success'}`} role="status">
          {toast.type === 'error' ? (
            <AlertCircle size={16} color="#fecaca" aria-hidden="true" style={{ flexShrink: 0 }} />
          ) : (
            <CheckCircle2 size={16} color="#86efac" aria-hidden="true" style={{ flexShrink: 0 }} />
          )}
          <span style={{ flex: 1, lineHeight: 1.4 }}>{toast.message}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Tutup notifikasi"
            style={{
              border: 'none',
              background: 'transparent',
              color: '#f9fafb',
              padding: '2px',
              display: 'inline-flex',
            }}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Left Sidebar Navigation */}
      <Navbar 
        activeTab={activeTab} 
        setActiveTab={(tab) => {
          setSelectedVMId(null);
          setSelectedClusterId(null);
          setActiveTab(tab);
        }} 
        user={user}
        counts={{ vms: vms.length, clusters: clusters.length }}
        onSwitchRole={handleSwitchRole}
        onLogout={handleLogout}
      />

      {/* Right Workspace Column */}
      <div className="workspace-column">
        <header className="topbar">
          <div className="topbar-breadcrumb">
            <button
              type="button"
              className="topbar-breadcrumb-btn"
              onClick={() => {
                setSelectedVMId(null);
                setSelectedClusterId(null);
                setActiveTab('overview');
              }}
            >
              PT PAL Private Cloud
            </button>
            <ChevronRight size={14} color="#4b5563" aria-hidden="true" />
            {(selectedVMId || selectedClusterId) ? (
              <>
                <button
                  type="button"
                  className="topbar-breadcrumb-btn"
                  onClick={() => {
                    setSelectedVMId(null);
                    setSelectedClusterId(null);
                  }}
                >
                  {selectedVMId ? 'Virtual Machines' : 'Cluster & Host'}
                </button>
                <ChevronRight size={14} color="#4b5563" aria-hidden="true" />
                <strong>{selectedVMId ? 'Detail Instance VM' : 'Detail Cluster'}</strong>
              </>
            ) : (
              <strong>{tabLabels[activeTab] || 'Konsol'}</strong>
            )}
          </div>
          <div className="topbar-right">
            <button
              type="button"
              className="topbar-refresh-btn"
              onClick={handleManualRefresh}
              disabled={isRefreshing}
              title="Muat ulang data real-time dari hypervisor"
            >
              <RefreshCw size={12} className={isRefreshing ? 'spin' : ''} aria-hidden="true" />
              <span>{isRefreshing ? 'Menyinkronkan...' : 'Refresh'}</span>
            </button>

            {lastSyncedAt && (
              <span
                style={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: '0.74rem',
                  color: 'var(--text-dim)',
                }}
                title="Terakhir diperbarui"
              >
                {lastSyncedAt.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
              </span>
            )}

            <span style={{ color: 'var(--border-subtle)' }} aria-hidden="true">|</span>

            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontWeight: 500, color: 'var(--text-muted)' }}>
              <span className={`status-dot ${(vms.length > 0 || clusters.length > 0) ? 'online' : 'stopped'}`} aria-hidden="true" />
              <span>
                {user?.role === 'ADMIN'
                  ? `${clusters.length} Cluster, ${vms.length} VM`
                  : `${vms.length} VM Ditugaskan`}
              </span>
            </span>

            <span className={`role-pill ${user?.role === 'ADMIN' ? 'admin' : 'operator'}`}>
              {user?.username}
            </span>
          </div>
        </header>

        {/* Main Page Content */}
        <main className="main-content">
        {selectedVMId ? (
          <VMDetail 
            vmId={selectedVMId}
            user={user}
            onBack={() => setSelectedVMId(null)}
            onNavigateCluster={(cid) => {
              setSelectedVMId(null);
              setSelectedClusterId(cid);
              setActiveTab('clusters');
            }}
            onOpenConsole={(vm) => setConsoleVM(vm)}
            onOpenEditModal={(vm) => setEditingVM(vm)}
            onOpenRebuildModal={(vm) => setRebuildVM(vm)}
            onOpenResourceModal={(vm) => setResourceVM(vm)}
            onOpenBackupModal={(vm) => setBackupModalVM(vm)}
            onDeleteVM={(vm) => {
              handleDeleteVM(vm);
              setSelectedVMId(null);
            }}
            onRefresh={loadData}
            showToast={showToast}
          />
        ) : selectedClusterId && user?.role === 'ADMIN' ? (
          <ClusterDetail 
            clusterId={selectedClusterId}
            user={user}
            onBack={() => setSelectedClusterId(null)}
            onNavigateVM={(vid) => {
              setSelectedClusterId(null);
              setSelectedVMId(vid);
              setActiveTab('vms');
            }}
            onRefresh={loadData}
            showToast={showToast}
          />
        ) : (
          <>
            {activeTab === 'overview' && (
              <DashboardOverview 
                summary={summary} 
                loadError={loadError}
                onRetryLoad={handleManualRefresh}
                vms={vms}
                fleetTelemetry={fleetTelemetry}
                user={user}
                onStartVM={handleStartVM}
                onStopVM={handleStopVM}
                onRestartVM={handleRestartVM}
                onOpenResourceModal={(vm) => setResourceVM(vm)}
                onOpenRebuildModal={(vm) => setRebuildVM(vm)}
                onOpenBackupModal={(vm) => setBackupModalVM(vm)}
                onOpenConsole={(vm) => setConsoleVM(vm)}
                onNavigateVM={(vid) => setSelectedVMId(vid)}
                onNavigateCluster={(cid) => {
                  setSelectedClusterId(cid);
                  setActiveTab('clusters');
                }}
                onNavigateTab={(tab) => {
                  setSelectedVMId(null);
                  setSelectedClusterId(null);
                  setActiveTab(tab);
                }} 
              />
            )}

            {activeTab === 'clusters' && user?.role === 'ADMIN' && (
              <ClusterTopology 
                clusters={clusters} 
                onRefresh={loadData} 
                onNavigateCluster={(cid) => setSelectedClusterId(cid)}
                showToast={showToast}
              />
            )}

            {activeTab === 'vms' && (
              <VMManagement 
                vms={vms}
                user={user}
                clusters={clusters}
                fleetTelemetry={fleetTelemetry}
                onStartVM={handleStartVM}
                onStopVM={handleStopVM}
                onRestartVM={handleRestartVM}
                onOpenConsole={(vm) => setConsoleVM(vm)}
                onOpenCreateModal={() => setIsCreateModalOpen(true)}
                onOpenEditModal={(vm) => setEditingVM(vm)}
                onOpenRebuildModal={(vm) => setRebuildVM(vm)}
                onOpenResourceModal={(vm) => setResourceVM(vm)}
                onOpenBackupModal={(vm) => setBackupModalVM(vm)}
                onNavigateVM={(vid) => setSelectedVMId(vid)}
                onBackupVM={handleBackupVM}
                onDeleteVM={handleDeleteVM}
              />
            )}

            {activeTab === 'backups' && (
              <BackupCenter
                vms={vms}
                user={user}
                onOpenBackupModal={(vm) => setBackupModalVM(vm)}
                onNavigateVM={(vid) => setSelectedVMId(vid)}
                onRefresh={loadData}
                showToast={showToast}
              />
            )}

            {activeTab === 'users' && user?.role === 'ADMIN' && (
              <UserManagement 
                users={users}
                vms={vms}
                tenants={tenants}
                onRefresh={loadData}
                showToast={showToast}
              />
            )}

            {activeTab === 'billing-rates' && user?.role === 'ADMIN' && (
              <BillingRatesConfig 
                onRatesUpdated={() => showToast('Tarif billing berhasil disimpan dan disinkronkan')}
                onNavigateBilling={() => {
                  setSelectedVMId(null);
                  setSelectedClusterId(null);
                  setActiveTab('billing');
                }}
              />
            )}

            {activeTab === 'billing' && user?.role === 'ADMIN' && (
              <BillingPreview 
                user={user}
                onNavigateRates={() => {
                  setSelectedVMId(null);
                  setSelectedClusterId(null);
                  setActiveTab('billing-rates');
                }}
              />
            )}
          </>
        )}
        </main>
      </div>

      {/* Modals */}
      {isCreateModalOpen && (
        <CreateVMModal 
          clusters={clusters}
          onClose={() => setIsCreateModalOpen(false)}
          onCreate={handleCreateVM}
        />
      )}

      {editingVM && (
        <EditVMModal 
          vm={editingVM}
          onClose={() => setEditingVM(null)}
          onUpdate={handleUpdateVM}
        />
      )}

      {consoleVM && (
        <VMConsoleModal 
          vm={consoleVM}
          onClose={handleCloseConsole}
        />
      )}

      {rebuildVM && (
        <RebuildVMModal 
          vm={rebuildVM}
          clusters={clusters}
          onClose={() => setRebuildVM(null)}
          onRebuildSuccess={(msg) => {
            showToast(msg || `Instalasi ulang OS untuk '${rebuildVM.name}' berhasil diinisialisasi`);
            setRebuildVM(null);
            loadData();
          }}
        />
      )}

      {resourceVM && (
        <VMResourceModal 
          vm={resourceVM}
          onClose={() => setResourceVM(null)}
        />
      )}

      {backupModalVM && (
        <VMBackupModal
          vm={backupModalVM}
          user={user}
          onClose={() => setBackupModalVM(null)}
          onBackupSuccess={() => loadData()}
          showToast={showToast}
        />
      )}
    </div>
  );
}
