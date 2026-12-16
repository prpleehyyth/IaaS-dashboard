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

export default function Navbar({ activeTab, setActiveTab, user, counts = {}, onSwitchRole, onLogout }) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const isAdmin = (user?.role || '').toUpperCase() === 'ADMIN';

  const displayName = user?.full_name || user?.username || 'User';
  const initials = displayName
    .split(/[\s._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('') || 'U';

  const sections = [
    {
      label: 'Operasional',
      items: [
        { id: 'overview', label: 'Ringkasan', icon: LayoutDashboard },
        { id: 'vms', label: 'Virtual Machines', icon: HardDrive, badge: typeof counts.vms === 'number' ? counts.vms : undefined },
        { id: 'backups', label: 'Backup & Restore', icon: Database },
      ]
    },
    ...(isAdmin
      ? [
          {
            label: 'Infrastruktur & Akses',
            items: [
              { id: 'clusters', label: 'Cluster & Host', icon: Server, badge: typeof counts.clusters === 'number' ? counts.clusters : undefined },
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
      <aside className="sidebar" aria-label="Menu navigasi konsol">
        <div className="sidebar-brand">
          <div className="sidebar-logo-box">
            <img
              src="/pt-pal-logo.png"
              alt="PT PAL Indonesia"
              width="100"
              height="22"
            />
          </div>
          <div>
            <div className="sidebar-brand-title">IaaS Console</div>
            <div className="sidebar-brand-sub">PT PAL Indonesia</div>
          </div>
        </div>

        <nav className="sidebar-nav" aria-label="Navigasi utama">
          {sections.map((sec) => (
            <div key={sec.label}>
              <div className="sidebar-section-label">{sec.label}</div>
              <div className="sidebar-group">
                {sec.items.map(({ id, label, icon: Icon, badge }) => (
                  <button
                    key={id}
                    type="button"
                    className={`sidebar-link ${activeTab === id ? 'active' : ''}`}
                    aria-current={activeTab === id ? 'page' : undefined}
                    onClick={() => handleSelectTab(id)}
                  >
                    <Icon size={15} aria-hidden="true" />
                    <span>{label}</span>
                    {badge !== undefined && (
                      <span className="sidebar-link-badge">{badge}</span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </nav>

        <div className="sidebar-footer">
          <div className="sidebar-user-row">
            <div style={{ display: 'flex', alignItems: 'center', gap: '9px', minWidth: 0 }}>
              <span className="sidebar-avatar" aria-hidden="true">{initials}</span>
              <div style={{ minWidth: 0 }}>
                <div className="sidebar-user-name" title={displayName}>
                  {displayName}
                </div>
                <div className="sidebar-user-handle">
                  @{user?.username}
                </div>
              </div>
            </div>
            <span className="sidebar-user-role">{user?.role}</span>
          </div>
          <div className="sidebar-footer-actions">
            <button
              type="button"
              className="sidebar-util-btn"
              onClick={onSwitchRole}
              title={isAdmin ? 'Beralih ke akun Operator' : 'Beralih ke akun Admin'}
            >
              <RefreshCw size={12} aria-hidden="true" />
              <span>{isAdmin ? 'Operator' : 'Admin'}</span>
            </button>
            <button
              type="button"
              className="sidebar-util-btn danger"
              onClick={onLogout}
              title="Keluar dari sesi"
            >
              <LogOut size={12} aria-hidden="true" />
              <span>Keluar</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Header & Drawer */}
      <div className="mobile-topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div className="sidebar-logo-box">
            <img
              src="/pt-pal-logo.png"
              alt="PT PAL Indonesia"
              width="91"
              height="20"
              style={{ height: '20px', width: 'auto' }}
            />
          </div>
          <span style={{ fontWeight: 600, fontSize: '0.88rem', color: 'var(--text-main)' }}>
            IaaS Console
          </span>
        </div>
        <button
          type="button"
          className="sidebar-util-btn mobile-menu-btn"
          aria-label={mobileMenuOpen ? 'Tutup menu navigasi' : 'Buka menu navigasi'}
          aria-expanded={mobileMenuOpen}
          onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
        >
          {mobileMenuOpen ? <X size={18} aria-hidden="true" /> : <Menu size={18} aria-hidden="true" />}
        </button>
      </div>

      {mobileMenuOpen && (
        <nav className="mobile-drawer" aria-label="Navigasi seluler">
          {sections.flatMap((s) => s.items).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              className={`sidebar-link ${activeTab === id ? 'active' : ''}`}
              aria-current={activeTab === id ? 'page' : undefined}
              onClick={() => handleSelectTab(id)}
            >
              <Icon size={15} aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
          <div style={{ display: 'flex', gap: '8px', paddingTop: '10px', borderTop: '1px solid var(--border-subtle)', marginTop: '6px' }}>
            <button
              type="button"
              className="sidebar-util-btn"
              onClick={() => {
                onSwitchRole();
                setMobileMenuOpen(false);
              }}
            >
              <RefreshCw size={12} aria-hidden="true" />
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
              <LogOut size={12} aria-hidden="true" />
              <span>Keluar</span>
            </button>
          </div>
        </nav>
      )}
    </>
  );
}
