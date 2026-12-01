import React, { useState, useEffect, useCallback, useRef } from 'react';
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

  const showToast = (message, type = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3500);
  };

  // Fetch all initial data
  const loadData = useCallback(async () => {
    if (!api.isAuthenticated()) {
      setLoading(false);
      return;
    }

    try {
      const isAdmin = api.isAdmin();
      const [sumData, clusterData, vmData] = await Promise.all([
        api.getDashboardSummary(),
        isAdmin ? api.getClusters() : Promise.resolve([]),
        api.getVMs(),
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
    } catch (err) {
      console.error("Failed to load cloud state:", err);
      showToast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }, []);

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
          <div style={{
            position: 'fixed',
            top: '24px',
            right: '24px',
            zIndex: 1000,
            background: toast.type === 'error' 
              ? '#b91c1c' 
              : '#0f172a',
            border: toast.type === 'error' ? '1px solid #991b1b' : '1px solid #1e3a8a',
            color: '#ffffff',
            padding: '12px 22px',
            borderRadius: '10px',
            boxShadow: '0 10px 30px rgba(15, 23, 42, 0.25)',
            fontSize: '0.88rem',
            fontWeight: 700,
            animation: 'fadeIn 0.2s ease-out'
          }}>
            {toast.message}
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
        <div style={{
          position: 'fixed',
          bottom: '20px',
          right: '20px',
          zIndex: 1000,
          background: toast.type === 'error' ? '#991b1b' : '#0f172a',
          border: toast.type === 'error' ? '1px solid #7f1d1d' : '1px solid #1e293b',
          color: '#f8fafc',
          padding: '10px 16px',
          borderRadius: '4px',
          boxShadow: '0 6px 18px rgba(15, 23, 42, 0.25)',
          fontSize: '0.82rem',
          fontWeight: 500,
          display: 'flex',
          alignItems: 'center',
          gap: '8px'
        }}>
          <span>{toast.message}</span>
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
        onSwitchRole={handleSwitchRole}
        onLogout={handleLogout}
      />

      {/* Right Workspace Column */}
      <div className="workspace-column">
        <header className="topbar">
          <div className="topbar-breadcrumb">
            <span>PT PAL Private Cloud</span>
            <span>/</span>
            <strong>
              {selectedVMId
                ? 'Detail Instance VM'
                : selectedClusterId
                ? 'Detail Cluster'
                : (tabLabels[activeTab] || 'Konsol')}
            </strong>
          </div>
          <div className="topbar-right">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
              <span className={`status-dot ${(vms.length > 0 || clusters.length > 0) ? 'online' : 'stopped'}`} />
              <span>
                {user?.role === 'ADMIN'
                  ? `${clusters.length} Cluster • ${vms.length} VM`
                  : `${vms.length} VM Ditugaskan`}
              </span>
            </span>
            <span style={{ color: '#d1d5db' }}>|</span>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.75rem', color: '#374151' }}>
              {user?.username} ({user?.role})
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
                vms={vms}
                fleetTelemetry={fleetTelemetry}
                user={user}
                onStartVM={handleStartVM}
                onStopVM={handleStopVM}
                onRestartVM={handleRestartVM}
                onOpenResourceModal={(vm) => setResourceVM(vm)}
                onOpenRebuildModal={(vm) => setRebuildVM(vm)}
                onOpenBackupModal={(vm) => setBackupModalVM(vm)}
                onNavigateVM={(vid) => setSelectedVMId(vid)}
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
