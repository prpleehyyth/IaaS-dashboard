import React, { useState, useEffect } from 'react';
import { Menu, X } from 'lucide-react';

export default function Navbar({
  activeTab,
  setActiveTab,
  user,
  counts = {},
  onSwitchRole,
  onLogout,
  onRefresh,
  isRefreshing = false,
}) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const isAdmin = (user?.role || '').toUpperCase() === 'ADMIN';

  const displayName = user?.full_name || user?.username || 'Pengguna';
  const initials =
    displayName
      .split(/[\s._-]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0].toUpperCase())
      .join('') || 'U';

  useEffect(() => {
    if (!mobileMenuOpen) return undefined;
    const handleEsc = (e) => {
      if (e.key === 'Escape') setMobileMenuOpen(false);
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [mobileMenuOpen]);

  const sections = [
    {
      label: 'Operasional',
      items: [
        { id: 'overview', label: 'Ringkasan' },
        {
          id: 'vms',
          label: 'Virtual Machines',
          badge: typeof counts.vms === 'number' ? counts.vms : undefined,
        },
        { id: 'backups', label: 'Backup & Restore' },
      ],
    },
    ...(isAdmin
      ? [
          {
            label: 'Infrastruktur & Akses',
            items: [
              {
                id: 'clusters',
                label: 'Cluster & Host',
                badge: typeof counts.clusters === 'number' ? counts.clusters : undefined,
              },
              {
                id: 'migrations',
                label: 'Migrasi VM',
                badge:
                  typeof counts.activeMigrations === 'number' && counts.activeMigrations > 0
                    ? counts.activeMigrations
                    : undefined,
              },
              { id: 'users', label: 'Pengguna & ACL' },
            ],
          },
          {
            label: 'Keuangan',
            items: [
              { id: 'billing', label: 'Laporan Billing' },
              { id: 'billing-rates', label: 'Konfigurasi Tarif' },
            ],
          },
        ]
      : []),
  ];

  const handleSelectTab = (id) => {
    setActiveTab(id);
    setMobileMenuOpen(false);
  };

  return (
    <>
      {/* Desktop Naval Hull Command Sidebar */}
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
          <span className="sidebar-brand-divider" aria-hidden="true" />
          <div>
            <div className="sidebar-brand-title">IaaS Console</div>
            <div className="sidebar-brand-sub">Private Cloud</div>
          </div>
        </div>

        <nav className="sidebar-nav" aria-label="Navigasi utama">
          {sections.map((sec) => (
            <div key={sec.label}>
              <div className="sidebar-section-label">{sec.label}</div>
              <div className="sidebar-group">
                {sec.items.map(({ id, label, badge }) => (
                  <button
                    key={id}
                    type="button"
                    className={`sidebar-link ${activeTab === id ? 'active' : ''}`}
                    style={
                      activeTab === id
                        ? { boxShadow: 'inset 2px 0 0 var(--navy-primary)' }
                        : undefined
                    }
                    aria-current={activeTab === id ? 'page' : undefined}
                    onClick={() => handleSelectTab(id)}
                  >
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
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
              <span className="sidebar-avatar" aria-hidden="true">
                {initials}
              </span>
              <div style={{ minWidth: 0 }}>
                <div className="sidebar-user-name" title={displayName}>
                  {displayName}
                </div>
                <div className="sidebar-user-handle">@{user?.username}</div>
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
              Ke {isAdmin ? 'Operator' : 'Admin'}
            </button>
            <button
              type="button"
              className="sidebar-util-btn danger"
              onClick={onLogout}
              title="Keluar dari sesi"
            >
              Keluar
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Header & Drawer */}
      <div className="mobile-topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
          <div className="sidebar-logo-box">
            <img
              src="/pt-pal-logo.png"
              alt="PT PAL Indonesia"
              width="91"
              height="20"
              style={{ height: '20px', width: 'auto', objectFit: 'contain' }}
            />
          </div>
          <span className="sidebar-brand-divider" aria-hidden="true" />
          <span
            style={{
              fontWeight: 700,
              fontSize: '0.86rem',
              color: 'var(--text-main)',
              whiteSpace: 'nowrap',
            }}
          >
            IaaS Console
          </span>
        </div>
        <button
          type="button"
          className="sidebar-util-btn mobile-menu-btn"
          aria-label={mobileMenuOpen ? 'Tutup menu navigasi' : 'Buka menu navigasi'}
          aria-expanded={mobileMenuOpen}
          aria-controls="mobile-nav-drawer"
          onClick={() => setMobileMenuOpen((open) => !open)}
        >
          {mobileMenuOpen ? (
            <X size={18} aria-hidden="true" />
          ) : (
            <Menu size={18} aria-hidden="true" />
          )}
        </button>
      </div>

      {mobileMenuOpen && (
        <nav id="mobile-nav-drawer" className="mobile-drawer" aria-label="Navigasi seluler">
          {sections.flatMap((s) => s.items).map(({ id, label, badge }) => (
            <button
              key={id}
              type="button"
              className={`sidebar-link ${activeTab === id ? 'active' : ''}`}
              style={
                activeTab === id
                  ? { boxShadow: 'inset 2px 0 0 var(--navy-primary)' }
                  : undefined
              }
              aria-current={activeTab === id ? 'page' : undefined}
              onClick={() => handleSelectTab(id)}
            >
              <span>{label}</span>
              {badge !== undefined && (
                <span className="sidebar-link-badge">{badge}</span>
              )}
            </button>
          ))}
          <div className="mobile-drawer-footer">
            {onRefresh && (
              <button
                type="button"
                className="sidebar-util-btn"
                disabled={isRefreshing}
                onClick={() => {
                  onRefresh();
                  setMobileMenuOpen(false);
                }}
              >
                {isRefreshing ? 'Menyinkronkan...' : 'Muat Ulang'}
              </button>
            )}
            <button
              type="button"
              className="sidebar-util-btn"
              onClick={() => {
                onSwitchRole();
                setMobileMenuOpen(false);
              }}
            >
              Ke {isAdmin ? 'Operator' : 'Admin'}
            </button>
            <button
              type="button"
              className="sidebar-util-btn danger"
              onClick={() => {
                onLogout();
                setMobileMenuOpen(false);
              }}
            >
              Keluar
            </button>
          </div>
        </nav>
      )}
    </>
  );
}
