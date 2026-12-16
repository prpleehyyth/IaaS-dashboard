import React, { useState } from 'react';
import { Users, UserPlus, ShieldCheck, UserCheck, Trash2, Key, HardDrive, Check, X, AlertCircle } from 'lucide-react';
import { api } from '../api/client';

export default function UserManagement({ users, vms, tenants, onRefresh, showToast }) {
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [assigningUser, setAssigningUser] = useState(null);
  const [selectedVMs, setSelectedVMs] = useState([]);

  // Form State for User Creation
  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState('OPERATOR');
  const [tenantId, setTenantId] = useState(tenants[0]?.id || 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11');
  const [initialVMs, setInitialVMs] = useState([]);
  const [formError, setFormError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Open Assign Modal
  const openAssignModal = async (targetUser) => {
    setAssigningUser(targetUser);
    setSelectedVMs(targetUser.assigned_vm_ids || []);
    try {
      const assigned = await api.getUserVMs(targetUser.id);
      if (Array.isArray(assigned)) {
        setSelectedVMs(assigned.map(v => v.id));
      }
    } catch (err) {
      console.error("Failed to load user's VMs:", err);
    }
  };

  const toggleVMSelection = (vmId) => {
    setSelectedVMs(prev => 
      prev.includes(vmId) ? prev.filter(id => id !== vmId) : [...prev, vmId]
    );
  };

  const toggleInitialVM = (vmId) => {
    setInitialVMs(prev => 
      prev.includes(vmId) ? prev.filter(id => id !== vmId) : [...prev, vmId]
    );
  };

  const handleSaveAssignments = async () => {
    try {
      const res = await api.assignVMsToUser(assigningUser.id, selectedVMs);
      showToast(res.message || `Updated VM access for @${assigningUser.username}`);
      setAssigningUser(null);
      await onRefresh();
    } catch (err) {
      showToast("Failed to assign VMs: " + err.message, 'error');
    }
  };

  const handleCreateUser = async (e) => {
    e.preventDefault();
    setFormError('');
    setIsSubmitting(true);

    try {
      const validTenantId = tenants.find(t => t.id === tenantId)?.id || tenants[0]?.id || undefined;
      const newUser = await api.createUser({
        username,
        full_name: fullName,
        email,
        password,
        role,
        tenant_id: validTenantId,
        assigned_vms: role === 'OPERATOR' ? initialVMs : [],
      });

      showToast(`User '${newUser.username}' created`);
      setIsCreateModalOpen(false);
      setUsername('');
      setFullName('');
      setEmail('');
      setPassword('');
      setInitialVMs([]);
      await onRefresh();
    } catch (err) {
      setFormError(err.message || "Failed to create user account");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteUser = async (targetUser) => {
    if (!window.confirm(`Permanently revoke and delete account '${targetUser.username}'?`)) {
      return;
    }

    try {
      await api.deleteUser(targetUser.id);
      showToast(`Account '${targetUser.username}' removed from dashboard`);
      await onRefresh();
    } catch (err) {
      showToast("Failed to delete user: " + err.message, 'error');
    }
  };

  return (
    <div>
      {/* Clean Page Header */}
      <div className="page-header">
        <div>
          <h1 className="page-title">Pengguna &amp; Akses VM</h1>
          <p className="page-subtitle">
            Kelola {users.length} akun terdaftar dan delegasikan izin kontrol virtual machine untuk operator.
          </p>
        </div>

        <button 
          type="button"
          className="btn btn-primary"
          onClick={() => setIsCreateModalOpen(true)}
        >
          <UserPlus size={15} aria-hidden="true" />
          <span>Tambah Pengguna Baru</span>
        </button>
      </div>

      {/* Users Table */}
      <div className="table-container">
        <table>
          <thead>
            <tr>
              <th>Nama &amp; Username</th>
              <th>Role</th>
              <th>Organisasi / Tenant</th>
              <th>Akses Virtual Machine (VM)</th>
              <th>Status</th>
              <th style={{ textAlign: 'right' }}>Aksi</th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => {
              const isAdmin = u.role === 'ADMIN';

              return (
                <tr key={u.id}>
                  {/* User info */}
                  <td>
                    <div style={{ fontWeight: 600, color: 'var(--text-main)', fontSize: '0.88rem' }}>
                      {u.full_name || u.username}
                    </div>
                    <div style={{ fontSize: '0.76rem', color: 'var(--text-dim)', marginTop: '1px' }}>
                      <span style={{ fontFamily: 'var(--font-mono)' }}>@{u.username}</span>{u.email ? ` (${u.email})` : ''}
                    </div>
                  </td>

                  {/* Role */}
                  <td>
                    <span className={`role-pill ${isAdmin ? 'admin' : 'operator'}`}>
                      {u.role}
                    </span>
                  </td>

                  {/* Tenant */}
                  <td style={{ color: 'var(--text-muted)', fontSize: '0.84rem' }}>
                    {u.tenant_name || 'Organisasi Utama'}
                  </td>

                  {/* Accessible VMs */}
                  <td>
                    {isAdmin ? (
                      <span style={{ fontSize: '0.82rem', color: 'var(--text-main)', fontWeight: 600 }}>
                        Semua VM ({vms.length})
                      </span>
                    ) : (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <span className="tag-neutral">
                          {u.assigned_vm_count || 0} VM Ditugaskan
                        </span>
                        <span style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
                          Power, Backup, Konsol
                        </span>
                      </div>
                    )}
                  </td>

                  {/* Status */}
                  <td>
                    <span className="status-pill online">
                      <span className="status-dot online" aria-hidden="true" />
                      Aktif
                    </span>
                  </td>

                  {/* Actions */}
                  <td style={{ textAlign: 'right' }}>
                    <div className="action-btn-group">
                      {!isAdmin && (
                        <button 
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => openAssignModal(u)}
                          title="Tugaskan Virtual Machine ke Operator"
                        >
                          <HardDrive size={12} aria-hidden="true" />
                          <span>Tugaskan VM</span>
                        </button>
                      )}

                      {u.username !== 'admin' && (
                        <button 
                          type="button"
                          className="btn btn-danger btn-sm"
                          onClick={() => handleDeleteUser(u)}
                          title="Hapus akun"
                          aria-label={`Hapus akun ${u.username}`}
                        >
                          <Trash2 size={12} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Modal: Create New User */}
      {isCreateModalOpen && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: '640px' }}>
            <div className="modal-header">
              <div>
                <h2 style={{ fontSize: '1.08rem', fontWeight: 700, color: 'var(--text-main)' }}>Tambah Pengguna Baru</h2>
                <p style={{ fontSize: '0.8rem', color: 'var(--text-dim)', marginTop: '2px' }}>
                  Daftarkan akun Administrator atau VM Operator baru untuk akses konsol.
                </p>
              </div>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setIsCreateModalOpen(false)} aria-label="Tutup form tambah pengguna" style={{ padding: '6px' }}>
                <X size={15} aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleCreateUser}>
              <div className="modal-body">
                {formError && (
                  <div style={{ background: '#fef2f2', border: '1px solid #fecaca', padding: '10px 14px', borderRadius: '8px', color: '#dc2626', fontSize: '0.85rem', marginBottom: '16px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <AlertCircle size={16} />
                    <span>{formError}</span>
                  </div>
                )}

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: '14px' }}>
                  <div className="form-group">
                    <label className="form-label">Username</label>
                    <input 
                      type="text" 
                      className="form-input" 
                      placeholder="mis. operator-divisi"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      required
                    />
                  </div>

                  <div className="form-group">
                    <label className="form-label">Full Name</label>
                    <input 
                      type="text" 
                      className="form-input" 
                      placeholder="Masukkan nama lengkap"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      required
                    />
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: '14px' }}>
                  <div className="form-group">
                    <label className="form-label">Email</label>
                    <input 
                      type="email" 
                      className="form-input" 
                      placeholder="operator@cloud.local"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                    />
                  </div>

                  <div className="form-group">
                    <label className="form-label">Security Password</label>
                    <input 
                      type="password" 
                      className="form-input" 
                      placeholder="Minimum 6 characters"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                      minLength={6}
                    />
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: '14px' }}>
                  <div className="form-group">
                    <label className="form-label">Role Pengguna</label>
                    <select 
                      className="form-select"
                      value={role}
                      onChange={(e) => setRole(e.target.value)}
                    >
                      <option value="OPERATOR">VM Operator (Power, Backup &amp; Console)</option>
                      <option value="ADMIN">Administrator (Full Access)</option>
                    </select>
                  </div>

                  <div className="form-group">
                    <label className="form-label">Division / Tenant</label>
                    <select 
                      className="form-select"
                      value={tenantId}
                      onChange={(e) => setTenantId(e.target.value)}
                    >
                      {tenants.map(t => (
                        <option key={t.id} value={t.id}>{t.name}</option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* If role is OPERATOR, allow immediate VM assignment */}
                {role === 'OPERATOR' && (
                  <div style={{ marginTop: '10px', background: '#f8fafc', padding: '16px', borderRadius: '12px', border: '1px solid var(--border-subtle)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
                      <span style={{ fontSize: '0.84rem', fontWeight: 700, color: 'var(--text-main)' }}>
                        Penugasan Awal Virtual Machine ({initialVMs.length} dipilih):
                      </span>
                    </div>

                    <div style={{ maxHeight: '180px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                      {vms.map(vm => (
                        <label 
                          key={vm.id} 
                          style={{ 
                            display: 'flex', 
                            alignItems: 'center', 
                            justifyContent: 'space-between', 
                            padding: '8px 12px', 
                            borderRadius: '8px', 
                            background: initialVMs.includes(vm.id) ? '#eff6ff' : '#ffffff',
                            border: `1px solid ${initialVMs.includes(vm.id) ? 'rgba(56, 189, 248, 0.45)' : 'transparent'}`,
                            cursor: 'pointer' 
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                            <input 
                              type="checkbox" 
                              checked={initialVMs.includes(vm.id)} 
                              onChange={() => toggleInitialVM(vm.id)} 
                              style={{ accentColor: 'var(--ocean-blue)' }}
                            />
                            <div>
                              <span style={{ fontWeight: 700, color: 'var(--text-main)', fontSize: '0.85rem' }}>{vm.name}</span>
                              <span style={{ fontSize: '0.75rem', color: 'var(--text-dim)', marginLeft: '8px' }}>
                                ({vm.ip_address})
                              </span>
                            </div>
                          </div>
                          <span className={vm.hypervisor_type === 'VMWARE' ? 'badge-vmware' : 'badge-proxmox'} style={{ fontSize: '0.7rem' }}>
                            {vm.hypervisor_type}
                          </span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setIsCreateModalOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={isSubmitting}>
                  {isSubmitting ? 'Mendaftarkan...' : 'Buat Akun'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Assign VMs to Existing Operator */}
      {assigningUser && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: '620px' }}>
            <div className="modal-header">
              <div>
                <h2 style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--text-main)' }}>Tugaskan Virtual Machine (VM)</h2>
                <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                  Operator: <strong style={{ color: 'var(--text-main)' }}>@{assigningUser.username}</strong>
                </p>
              </div>
              <button className="btn btn-secondary btn-sm" onClick={() => setAssigningUser(null)} style={{ padding: '6px' }}>
                <X size={16} />
              </button>
            </div>

            <div className="modal-body">
              {/* Quick Select Buttons */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '14px' }}>
                <span style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
                  Dipilih: <strong style={{ color: '#1e3a8a' }}>{selectedVMs.length}</strong> dari {vms.length} Virtual Machine
                </span>

                <div style={{ display: 'flex', gap: '8px' }}>
                  <button 
                    type="button" 
                    className="btn btn-secondary btn-sm" 
                    style={{ fontSize: '0.75rem', padding: '4px 10px' }}
                    onClick={() => setSelectedVMs(vms.map(v => v.id))}
                  >
                    Select All
                  </button>
                  <button 
                    type="button" 
                    className="btn btn-secondary btn-sm" 
                    style={{ fontSize: '0.75rem', padding: '4px 10px' }}
                    onClick={() => setSelectedVMs([])}
                  >
                    Clear All
                  </button>
                </div>
              </div>

              {/* VM Checklist */}
              <div style={{ maxHeight: '340px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {vms.map((vm) => {
                  const isChecked = selectedVMs.includes(vm.id);
                  const isVMware = vm.hypervisor_type === 'VMWARE';

                  return (
                    <label
                      key={vm.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '10px 14px',
                        borderRadius: '9px',
                        background: isChecked ? '#eff6ff' : '#ffffff',
                        border: `1px solid ${isChecked ? 'rgba(56, 189, 248, 0.45)' : 'var(--border-subtle)'}`,
                        cursor: 'pointer',
                        transition: 'all 0.15s'
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleVMSelection(vm.id)}
                          style={{ width: '16px', height: '16px', accentColor: 'var(--ocean-blue)' }}
                        />
                        <div>
                          <div style={{ fontWeight: 700, color: 'var(--text-main)', fontSize: '0.92rem' }}>
                            {vm.name}
                          </div>
                          <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)', marginTop: '2px' }}>
                            Node: {vm.node_id} • IP: {vm.ip_address} • {vm.cpu_cores} vCPU, {Math.round(vm.ram_mb / 1024)}GB
                          </div>
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span className={`status-dot ${vm.status === 'RUNNING' ? 'running' : 'stopped'}`}></span>
                        <span className={isVMware ? 'badge-vmware' : 'badge-proxmox'} style={{ fontSize: '0.72rem' }}>
                          {vm.hypervisor_type}
                        </span>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="modal-footer">
              <button type="button" className="btn btn-secondary" onClick={() => setAssigningUser(null)}>
                Batal
              </button>
              <button type="button" className="btn btn-primary" onClick={handleSaveAssignments}>
                Simpan Penugasan
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
