import React, { useState } from 'react';
import {
  AlertCircle,
  User,
  Lock,
  Eye,
  EyeOff,
  ShieldCheck,
  Server,
  Monitor,
  Database,
  Loader2,
  ArrowRight
} from 'lucide-react';
import { api } from '../api/client';

export default function LoginModal({ onLoginSuccess }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    if (e) e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const resp = await api.login(username, password);
      onLoginSuccess(resp.user);
    } catch (err) {
      setError(err.message || 'Autentikasi gagal. Periksa kembali akun dan kata sandi Anda.');
    } finally {
      setLoading(false);
    }
  };

  const handleQuickLogin = async (userType) => {
    setError('');
    setLoading(true);
    const u = userType === 'ADMIN' ? 'admin' : 'operator';
    const p = userType === 'ADMIN' ? 'admin123' : 'operator123';
    setUsername(u);
    setPassword(p);
    try {
      const resp = await api.login(u, p);
      onLoginSuccess(resp.user);
    } catch (err) {
      setError(err.message || 'Gagal masuk.');
    } finally {
      setLoading(false);
    }
  };

  const highlights = [
    { icon: Server, title: 'Multi-Hypervisor Terpadu', desc: 'Proxmox VE & VMware vSphere dalam satu kontroler.' },
    { icon: Monitor, title: 'Embedded NoVNC Proxy', desc: 'Akses layar BIOS/OS langsung tanpa login hypervisor.' },
    { icon: Database, title: 'Backup & Restore PBS', desc: 'Proteksi snapshot Warm/Cold dengan retensi terkelola.' },
    { icon: ShieldCheck, title: 'RBAC & Audit Trail', desc: 'Isolasi akses Admin/Operator dengan jejak audit lengkap.' },
  ];

  return (
    <div style={{ minHeight: '100vh', display: 'flex', background: '#f5f7fb' }}>
      {/* Left Enterprise Identity Hero */}
      <div
        className="login-hero-bg desktop-only"
        style={{
          width: '440px',
          color: '#e2e8f0',
          padding: '44px 40px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          borderRight: '1px solid rgba(148, 163, 184, 0.14)',
        }}
      >
        <div style={{ position: 'relative', zIndex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '32px' }}>
            <div
              style={{
                display: 'inline-flex',
                background: '#ffffff',
                padding: '7px 13px',
                borderRadius: '8px',
                boxShadow: '0 4px 16px rgba(0, 0, 0, 0.28)',
              }}
            >
              <img src="/pt-pal-logo.png" alt="PT PAL Indonesia" style={{ height: '28px', width: 'auto' }} />
            </div>
            <div>
              <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#93c5fd', letterSpacing: '0.08em', textTransform: 'uppercase' }}>
                IaaS Platform
              </div>
              <div style={{ fontSize: '0.74rem', color: '#94a3b8' }}>PT PAL Indonesia (Persero)</div>
            </div>
          </div>

          <h1 style={{ color: '#f8fafc', fontSize: '1.6rem', fontWeight: 800, lineHeight: 1.25, letterSpacing: '-0.025em' }}>
            Private Cloud Infrastructure Controller
          </h1>
          <p style={{ color: '#94a3b8', fontSize: '0.86rem', marginTop: '12px', lineHeight: 1.6 }}>
            Orkestrasi komputasi virtual, manajemen klaster, pemantauan telemetri, dan billing internal dalam satu konsol terpadu.
          </p>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', marginTop: '30px' }}>
            {highlights.map(({ icon: Icon, title, desc }) => (
              <div
                key={title}
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '12px',
                  padding: '10px 12px',
                  borderRadius: '10px',
                  background: 'rgba(15, 23, 42, 0.55)',
                  border: '1px solid rgba(148, 163, 184, 0.14)',
                }}
              >
                <span
                  style={{
                    width: '30px',
                    height: '30px',
                    borderRadius: '8px',
                    background: 'rgba(37, 99, 235, 0.2)',
                    border: '1px solid rgba(96, 165, 250, 0.3)',
                    color: '#93c5fd',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                    marginTop: '1px',
                  }}
                >
                  <Icon size={15} />
                </span>
                <div>
                  <div style={{ fontSize: '0.82rem', fontWeight: 700, color: '#f1f5f9' }}>{title}</div>
                  <div style={{ fontSize: '0.75rem', color: '#94a3b8', marginTop: '2px', lineHeight: 1.45 }}>{desc}</div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div
          style={{
            position: 'relative',
            zIndex: 1,
            borderTop: '1px solid rgba(148, 163, 184, 0.16)',
            paddingTop: '16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: '0.72rem',
            color: '#64748b',
            fontFamily: 'var(--font-mono)',
          }}
        >
          <span>DIVISI TEKNOLOGI INFORMASI</span>
          <span style={{ color: '#34d399', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
            <span className="status-dot online" style={{ width: '6px', height: '6px' }} />
            TLS / JWT 15m
          </span>
        </div>
      </div>

      {/* Right Sign-In Form */}
      <div
        style={{
          flex: 1,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '28px 20px',
        }}
      >
        <div
          style={{
            width: '100%',
            maxWidth: '410px',
            background: '#ffffff',
            border: '1px solid var(--border-subtle)',
            borderRadius: '14px',
            padding: '32px 30px 26px 30px',
            boxShadow: '0 12px 34px rgba(15, 23, 42, 0.06), 0 2px 6px rgba(15, 23, 42, 0.03)',
          }}
        >
          <div style={{ marginBottom: '22px' }}>
            <div style={{ fontSize: '1.22rem', fontWeight: 800, color: '#0f172a', letterSpacing: '-0.02em' }}>
              Masuk ke Konsol IaaS
            </div>
            <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', marginTop: '4px' }}>
              Autentikasi dengan akun direktori internal PT PAL Indonesia
            </div>
          </div>

          {error && (
            <div className="error-banner" style={{ marginBottom: '16px' }}>
              <AlertCircle size={15} style={{ flexShrink: 0 }} />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit}>
            <div className="form-group">
              <label className="form-label" htmlFor="login-username">Username</label>
              <div style={{ position: 'relative' }}>
                <User
                  size={15}
                  color="#94a3b8"
                  style={{ position: 'absolute', left: '11px', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }}
                />
                <input
                  id="login-username"
                  type="text"
                  className="form-input"
                  style={{ paddingLeft: '34px', height: '40px' }}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Masukkan username"
                  autoComplete="username"
                  autoFocus
                  required
                />
              </div>
            </div>

            <div className="form-group" style={{ marginBottom: '20px' }}>
              <label className="form-label" htmlFor="login-password">Password</label>
              <div style={{ position: 'relative' }}>
                <Lock
                  size={15}
                  color="#94a3b8"
                  style={{ position: 'absolute', left: '11px', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }}
                />
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  className="form-input"
                  style={{ paddingLeft: '34px', paddingRight: '38px', height: '40px' }}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Masukkan password"
                  autoComplete="current-password"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Sembunyikan password' : 'Lihat password'}
                  style={{
                    position: 'absolute',
                    right: '8px',
                    top: '50%',
                    transform: 'translateY(-50%)',
                    border: 'none',
                    background: 'transparent',
                    color: '#64748b',
                    cursor: 'pointer',
                    padding: '4px',
                    display: 'inline-flex',
                  }}
                >
                  {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              className="btn btn-primary"
              disabled={loading}
              style={{ width: '100%', height: '40px', fontSize: '0.88rem', fontWeight: 700 }}
            >
              {loading ? (
                <>
                  <Loader2 size={15} className="spin" />
                  <span>Memverifikasi...</span>
                </>
              ) : (
                <>
                  <span>Masuk ke Dashboard</span>
                  <ArrowRight size={15} />
                </>
              )}
            </button>
          </form>

          {/* Lab Quick-Access */}
          <div
            style={{
              marginTop: '22px',
              paddingTop: '16px',
              borderTop: '1px solid #f1f5f9',
            }}
          >
            <div style={{ fontSize: '0.73rem', fontWeight: 600, color: '#64748b', marginBottom: '8px' }}>
              Akses Cepat Pengujian (Lab Internal)
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={loading}
                onClick={() => handleQuickLogin('ADMIN')}
                style={{ height: '34px', fontSize: '0.77rem' }}
              >
                Masuk Admin
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={loading}
                onClick={() => handleQuickLogin('OPERATOR')}
                style={{ height: '34px', fontSize: '0.77rem' }}
              >
                Masuk Operator
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
