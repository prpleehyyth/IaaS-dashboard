import React, { useState } from 'react';
import {
  Sliders,
  LayoutDashboard,
  Server,
  HardDrive,
  Database,
  Receipt,
  Users,
  LogOut,
  RefreshCw,
  Menu,
  X
} from 'lucide-react';

export default function Navbar({ activeTab, setActiveTab, user, onSwitchRole, onLogout }) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const isAdmin = (user?.role || '').toUpperCase() === 'ADMIN';

  const sections = [
    {
      label: 'Operasional',
      items: [
        { id: 'overview', label: 'Ringkasan', icon: LayoutDashboard },
        { id: 'vms', label: 'Virtual Machines', icon: HardDrive },
        { id: 'backups', label: 'Backup & Restore', icon: Database },
      ]
    },
    ...(isAdmin
      ? [
          {
            label: 'Infrastruktur & Akses',
            items: [
              { id: 'clusters', label: 'Cluster & Host', icon: Server },
              { id: 'users', label: 'Pengguna & ACL', icon: Users },
            ]
          },
          {
            label: 'Keuangan',
            items: [
              { id: 'billing', label: 'Laporan Billing', icon: Receipt },
              { id: 'billing-rates', label: 'Konfigurasi Tarif', icon: Sliders },
            ]
          }
        ]
      : [])
  ];

  const handleSelectTab = (id) => {
    setActiveTab(id);
    setMobileMenuOpen(false);
  };

  return (
    <>
      {/* Desktop Left Sidebar */}
      <aside className="sidebar">
        <div className="sidebar-brand">
          <div className="sidebar-logo-box">
            <img src="/pt-pal-logo.png" alt="PT PAL Indonesia" />
          </div>
          <div>
            <div className="sidebar-brand-title">IaaS Console</div>
            <div className="sidebar-brand-sub">PT PAL Indonesia</div>
          </div>
        </div>

        <nav className="sidebar-nav">
          {sections.map((sec) => (
            <div key={sec.label}>
              <div className="sidebar-section-label">{sec.label}</div>
              <div className="sidebar-group">
                {sec.items.map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    className={`sidebar-link ${activeTab === id ? 'active' : ''}`}
                    onClick={() => handleSelectTab(id)}
                  >
                    <Icon size={15} />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </nav>

        <div className="sidebar-footer">
          <div className="sidebar-user-row">
            <span className="sidebar-user-name" title={user?.full_name || user?.username}>
              {user?.full_name || user?.username}
            </span>
            <span className="sidebar-user-role">{user?.role}</span>
          </div>
          <div className="sidebar-footer-actions">
            <button
              type="button"
              className="sidebar-util-btn"
              onClick={onSwitchRole}
              title={isAdmin ? 'Beralih ke akun Operator' : 'Beralih ke akun Admin'}
            >
              <RefreshCw size={12} />
              <span>{isAdmin ? 'Operator' : 'Admin'}</span>
            </button>
            <button
              type="button"
              className="sidebar-util-btn danger"
              onClick={onLogout}
              title="Keluar dari sesi"
            >
              <LogOut size={12} />
              <span>Keluar</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Header & Drawer */}
      <div className="mobile-topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: '9px' }}>
          <div className="sidebar-logo-box">
            <img src="/pt-pal-logo.png" alt="PT PAL Indonesia" />
          </div>
          <span style={{ fontWeight: 600, fontSize: '0.88rem' }}>IaaS Console — PT PAL</span>
        </div>
        <button
          type="button"
          className="sidebar-util-btn"
          style={{ flex: 'none', padding: '5px 8px' }}
          onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
        >
          {mobileMenuOpen ? <X size={16} /> : <Menu size={16} />}
        </button>
      </div>

      {mobileMenuOpen && (
        <div className="mobile-drawer">
          {sections.flatMap((s) => s.items).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              className={`sidebar-link ${activeTab === id ? 'active' : ''}`}
              onClick={() => handleSelectTab(id)}
            >
              <Icon size={15} />
              <span>{label}</span>
            </button>
          ))}
          <div style={{ display: 'flex', gap: '8px', paddingTop: '8px', borderTop: '1px solid #1e293b', marginTop: '4px' }}>
            <button
              type="button"
              className="sidebar-util-btn"
              onClick={() => {
                onSwitchRole();
                setMobileMenuOpen(false);
              }}
            >
              <RefreshCw size={12} />
              <span>Ke {isAdmin ? 'Operator' : 'Admin'}</span>
            </button>
            <button
              type="button"
              className="sidebar-util-btn danger"
              onClick={() => {
                onLogout();
                setMobileMenuOpen(false);
              }}
            >
              <LogOut size={12} />
              <span>Keluar</span>
            </button>
          </div>
        </div>
      )}
    </>
  );
}
