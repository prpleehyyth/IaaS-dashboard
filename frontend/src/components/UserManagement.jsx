import React, { useState, useEffect } from 'react';
import { Trash2, X } from 'lucide-react';
import { api } from '../api/client';

export default function UserManagement({ users = [], vms = [], tenants = [], onRefresh, showToast }) {
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [assigningUser, setAssigningUser] = useState(null);
  const [selectedVMs, setSelectedVMs] = useState([]);
  const [loadingAssigned, setLoadingAssigned] = useState(false);
  const [isSavingAssign, setIsSavingAssign] = useState(false);
  const [assignError, setAssignError] = useState('');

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

  useEffect(() => {
    if (!isCreateModalOpen && !assigningUser) return undefined;
    const handleEsc = (e) => {
      if (e.key !== 'Escape') return;
      if (assigningUser) setAssigningUser(null);
      else if (isCreateModalOpen) setIsCreateModalOpen(false);
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [isCreateModalOpen, assigningUser]);

  // Open Assign Modal
  const openAssignModal = async (targetUser) => {
    setAssignError('');
    setAssigningUser(targetUser);
    setSelectedVMs(targetUser.assigned_vm_ids || []);
    setLoadingAssigned(true);
    try {
      const assigned = await api.getUserVMs(targetUser.id);
      if (Array.isArray(assigned)) {
        setSelectedVMs(assigned.map(v => v.id));
      }
    } catch (err) {
      console.error("Failed to load user's VMs:", err);
      setAssignError(err.message || 'Gagal memuat daftar VM yang ditugaskan');
    } finally {
      setLoadingAssigned(false);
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
    setAssignError('');
    setIsSavingAssign(true);
    try {
      const res = await api.assignVMsToUser(assigningUser.id, selectedVMs);
      if (showToast) showToast(res.message || `Akses VM untuk @${assigningUser.username} diperbarui`);
      setAssigningUser(null);
      if (onRefresh) await onRefresh();
    } catch (err) {
      const msg = err.message || 'Gagal menyimpan penugasan VM';
      setAssignError(msg);
      if (showToast) showToast('Gagal menugaskan VM: ' + msg, 'error');
    } finally {
      setIsSavingAssign(false);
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

      if (showToast) showToast(`Akun '${newUser.username}' berhasil dibuat`);
      setIsCreateModalOpen(false);
      setUsername('');
      setFullName('');
      setEmail('');
      setPassword('');
      setInitialVMs([]);
      if (onRefresh) await onRefresh();
    } catch (err) {
      setFormError(err.message || 'Gagal membuat akun pengguna');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteUser = async (targetUser) => {
    if (!window.confirm(`Hapus permanen akun '${targetUser.username}' dan cabut seluruh aksesnya?`)) {
      return;
    }

    try {
      await api.deleteUser(targetUser.id);
      if (showToast) showToast(`Akun '${targetUser.username}' dihapus`);
      if (onRefresh) await onRefresh();
    } catch (err) {
      if (showToast) showToast('Gagal menghapus pengguna: ' + err.message, 'error');
    }
  };

  return (
    <div>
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
          onClick={() => {
            setFormError('');
            setIsCreateModalOpen(true);
          }}
        >
          Tambah Pengguna Baru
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
              <th>Akses Virtual Machine</th>
              <th>Status</th>
              <th style={{ textAlign: 'right' }}>Aksi</th>
            </tr>
          </thead>
          <tbody>
            {users.length === 0 ? (
              <tr>
                <td colSpan="6" style={{ textAlign: 'center', padding: '36px', color: 'var(--text-dim)' }}>
                  Belum ada akun pengguna terdaftar.
                </td>
              </tr>
            ) : (
              users.map((u) => {
                const isAdmin = u.role === 'ADMIN';

                return (
                  <tr key={u.id}>
                    <td>
                      <div style={{ fontWeight: 600, color: 'var(--text-main)', fontSize: '0.88rem' }}>
                        {u.full_name || u.username}
                      </div>
                      <div style={{ fontSize: '0.76rem', color: 'var(--text-dim)', marginTop: '1px' }}>
                        <span style={{ fontFamily: 'var(--font-mono)' }}>@{u.username}</span>{u.email ? ` (${u.email})` : ''}
                      </div>
                    </td>

                    <td>
                      <span className={`role-pill ${isAdmin ? 'admin' : 'operator'}`}>
                        {u.role}
                      </span>
                    </td>

                    <td style={{ color: 'var(--text-muted)', fontSize: '0.84rem' }}>
                      {u.tenant_name || 'Organisasi Utama'}
                    </td>

                    <td>
                      {isAdmin ? (
                        <span style={{ fontSize: '0.82rem', color: 'var(--text-main)', fontWeight: 600 }}>
                          Semua VM ({vms.length})
                        </span>
                      ) : (
                        <div style={{ fontSize: '0.82rem', color: 'var(--text-main)' }}>
                          <span style={{ fontWeight: 600 }}>{u.assigned_vm_count || 0} VM Ditugaskan</span>
                          <span style={{ fontSize: '0.75rem', color: 'var(--text-dim)', marginLeft: '8px' }}>
                            (Power, Backup, Konsol)
                          </span>
                        </div>
                      )}
                    </td>

                    <td>
                      <span className="status-pill online">
                        <span className="status-dot online" aria-hidden="true" />
                        Aktif
                      </span>
                    </td>

                    <td style={{ textAlign: 'right' }}>
                      <div className="action-btn-group">
                        {!isAdmin && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => openAssignModal(u)}
                          >
                            Tugaskan VM
                          </button>
                        )}

                        {u.username !== 'admin' && (
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={() => handleDeleteUser(u)}
                            title="Hapus akun"
                            aria-label={`Hapus akun ${u.username}`}
                            style={{ padding: '5px 8px' }}
                          >
                            <Trash2 size={13} aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Modal: Create New User */}
      {isCreateModalOpen && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="create-user-title">
          <div className="modal-content" style={{ maxWidth: '620px' }}>
            <div className="modal-header">
              <div>
                <h2 id="create-user-title" style={{ fontSize: '1.08rem', fontWeight: 700, color: 'var(--text-main)' }}>
                  Tambah Pengguna Baru
                </h2>
                <p style={{ fontSize: '0.8rem', color: 'var(--text-dim)', marginTop: '2px' }}>
                  Daftarkan akun Administrator atau Operator VM baru untuk akses konsol.
                </p>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setIsCreateModalOpen(false)}
                aria-label="Tutup dialog tambah pengguna"
                style={{ padding: '6px' }}
              >
                <X size={15} aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleCreateUser}>
              <div className="modal-body">
                {formError && (
                  <div className="error-banner" role="alert" style={{ marginBottom: '16px' }}>
                    {formError}
                  </div>
                )}

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: '14px' }}>
                  <div className="form-group">
                    <label htmlFor="user-username" className="form-label">Username</label>
                    <input
                      id="user-username"
                      type="text"
                      className="form-input"
                      placeholder="mis. operator-divisi"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      required
                    />
                  </div>

                  <div className="form-group">
                    <label htmlFor="user-fullname" className="form-label">Nama Lengkap</label>
                    <input
                      id="user-fullname"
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
                    <label htmlFor="user-email" className="form-label">Email</label>
                    <input
                      id="user-email"
                      type="email"
                      className="form-input"
                      placeholder="operator@cloud.local"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                    />
                  </div>

                  <div className="form-group">
                    <label htmlFor="user-password" className="form-label">Kata Sandi</label>
                    <input
                      id="user-password"
                      type="password"
                      className="form-input"
                      placeholder="Minimal 6 karakter"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                      minLength={6}
                    />
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: '14px' }}>
                  <div className="form-group">
                    <label htmlFor="user-role" className="form-label">Role Pengguna</label>
                    <select
                      id="user-role"
                      className="form-select"
                      value={role}
                      onChange={(e) => setRole(e.target.value)}
                    >
                      <option value="OPERATOR">Operator VM (Power, Backup, Konsol)</option>
                      <option value="ADMIN">Administrator (Akses Penuh)</option>
                    </select>
                  </div>

                  <div className="form-group">
                    <label htmlFor="user-tenant" className="form-label">Divisi / Tenant</label>
                    <select
                      id="user-tenant"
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

                {/* Flat Hairline VM Assignment List */}
                {role === 'OPERATOR' && (
                  <div style={{ marginTop: '8px', paddingTop: '14px', borderTop: '1px solid var(--border-subtle)' }}>
                    <div style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-main)', marginBottom: '8px' }}>
                      Penugasan Awal Virtual Machine ({initialVMs.length} dipilih)
                    </div>

                    {vms.length === 0 ? (
                      <div style={{ fontSize: '0.8rem', color: 'var(--text-dim)', padding: '12px 0' }}>
                        Belum ada virtual machine tersedia untuk ditugaskan.
                      </div>
                    ) : (
                      <div
                        style={{
                          maxHeight: '180px',
                          overflowY: 'auto',
                          border: '1px solid var(--border-subtle)',
                          borderRadius: 'var(--radius-sm)',
                        }}
                      >
                        {vms.map((vm, idx) => {
                          const isChecked = initialVMs.includes(vm.id);
                          const isLast = idx === vms.length - 1;
                          return (
                            <label
                              key={vm.id}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: '10px',
                                padding: '9px 12px',
                                background: isChecked ? 'var(--navy-light)' : '#ffffff',
                                borderBottom: isLast ? 'none' : '1px solid var(--border-subtle)',
                                cursor: 'pointer',
                              }}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={() => toggleInitialVM(vm.id)}
                                />
                                <div style={{ minWidth: 0 }}>
                                  <span style={{ fontWeight: 600, color: 'var(--text-main)', fontSize: '0.84rem' }}>{vm.name}</span>
                                  {vm.ip_address && (
                                    <span style={{ fontSize: '0.75rem', color: 'var(--text-dim)', marginLeft: '8px' }}>
                                      ({vm.ip_address})
                                    </span>
                                  )}
                                </div>
                              </div>
                              <span className={vm.hypervisor_type === 'VMWARE' ? 'badge-vmware' : 'badge-proxmox'}>
                                {vm.hypervisor_type}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setIsCreateModalOpen(false)}>
                  Batal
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
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="assign-vm-title">
          <div className="modal-content" style={{ maxWidth: '600px' }}>
            <div className="modal-header">
              <div>
                <h2 id="assign-vm-title" style={{ fontSize: '1.08rem', fontWeight: 700, color: 'var(--text-main)' }}>
                  Tugaskan Virtual Machine
                </h2>
                <p style={{ fontSize: '0.8rem', color: 'var(--text-dim)', marginTop: '2px' }}>
                  Operator: <strong style={{ color: 'var(--text-main)' }}>@{assigningUser.username}</strong>
                </p>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setAssigningUser(null)}
                aria-label="Tutup dialog penugasan VM"
                style={{ padding: '6px' }}
              >
                <X size={15} aria-hidden="true" />
              </button>
            </div>

            <div className="modal-body">
              {assignError && (
                <div className="error-banner" role="alert" style={{ marginBottom: '14px' }}>
                  {assignError}
                </div>
              )}

              {/* Quick Select Controls */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', marginBottom: '12px' }}>
                <span style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                  Dipilih: <strong style={{ color: 'var(--navy-primary)' }}>{selectedVMs.length}</strong> dari {vms.length} VM
                </span>

                <div style={{ display: 'flex', gap: '6px' }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setSelectedVMs(vms.map(v => v.id))}
                    disabled={vms.length === 0 || loadingAssigned}
                  >
                    Pilih Semua
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setSelectedVMs([])}
                    disabled={selectedVMs.length === 0 || loadingAssigned}
                  >
                    Hapus Pilihan
                  </button>
                </div>
              </div>

              {/* Flat Hairline VM Checklist */}
              {loadingAssigned ? (
                <div style={{ padding: '24px 12px', textAlign: 'center', color: 'var(--text-dim)', fontSize: '0.84rem' }}>
                  Memuat daftar penugasan VM...
                </div>
              ) : vms.length === 0 ? (
                <div style={{ padding: '24px 12px', textAlign: 'center', color: 'var(--text-dim)', fontSize: '0.84rem' }}>
                  Belum ada virtual machine tersedia untuk ditugaskan.
                </div>
              ) : (
                <div
                  style={{
                    maxHeight: '340px',
                    overflowY: 'auto',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: 'var(--radius-sm)',
                  }}
                >
                  {vms.map((vm, idx) => {
                    const isChecked = selectedVMs.includes(vm.id);
                    const isVMware = vm.hypervisor_type === 'VMWARE';
                    const isLast = idx === vms.length - 1;

                    return (
                      <label
                        key={vm.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '12px',
                          padding: '10px 14px',
                          background: isChecked ? 'var(--navy-light)' : '#ffffff',
                          borderBottom: isLast ? 'none' : '1px solid var(--border-subtle)',
                          cursor: 'pointer',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleVMSelection(vm.id)}
                            style={{ width: '16px', height: '16px', flexShrink: 0 }}
                          />
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 600, color: 'var(--text-main)', fontSize: '0.88rem' }}>
                              {vm.name}
                            </div>
                            <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)', marginTop: '1px' }}>
                              Node: {vm.node_id}, IP: {vm.ip_address || 'Belum ditetapkan'}, {vm.cpu_cores} vCPU, {Math.round(vm.ram_mb / 1024)} GB RAM
                            </div>
                          </div>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                          <span className={`status-dot ${vm.status === 'RUNNING' ? 'running' : 'stopped'}`} aria-hidden="true" />
                          <span className={isVMware ? 'badge-vmware' : 'badge-proxmox'}>
                            {vm.hypervisor_type}
                          </span>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="modal-footer">
              <button type="button" className="btn btn-secondary" onClick={() => setAssigningUser(null)}>
                Batal
              </button>
              <button type="button" className="btn btn-primary" onClick={handleSaveAssignments} disabled={isSavingAssign || loadingAssigned}>
                {isSavingAssign ? 'Menyimpan...' : 'Simpan Penugasan'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
