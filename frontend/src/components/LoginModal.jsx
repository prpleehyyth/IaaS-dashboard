import React, { useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { api } from '../api/client';

export default function LoginModal({ onLoginSuccess }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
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

  return (
    <div style={{
      minHeight: '100vh',
      display: 'flex',
      background: '#f4f6f8'
    }}>
      {/* Left Infrastructure Identity Strip (Desktop) */}
      <div style={{
        width: '380px',
        background: '#0f172a',
        color: '#e2e8f0',
        padding: '40px 36px',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        borderRight: '1px solid #1e293b'
      }} className="desktop-only">
        <div>
          <div style={{
            display: 'inline-flex',
            background: '#ffffff',
            padding: '6px 12px',
            borderRadius: '3px',
            marginBottom: '28px'
          }}>
            <img src="/pt-pal-logo.png" alt="PT PAL Indonesia" style={{ height: '28px', width: 'auto' }} />
          </div>
          <h1 style={{ color: '#f8fafc', fontSize: '1.35rem', fontWeight: 600, lineHeight: 1.3 }}>
            Private Cloud Infrastructure Controller
          </h1>
          <p style={{ color: '#94a3b8', fontSize: '0.84rem', marginTop: '10px', lineHeight: 1.55 }}>
            Konsol manajemen terpusat virtualisasi Proxmox VE, VMware vSphere, serta pencadangan PBS, NetApp ONTAP, dan Veeam.
          </p>
        </div>

        <div style={{ borderTop: '1px solid #1e293b', paddingTop: '16px', fontSize: '0.74rem', color: '#64748b', fontFamily: 'var(--font-mono)' }}>
          <div>DIVISI TEKNOLOGI INFORMASI</div>
          <div style={{ marginTop: '2px' }}>PT PAL INDONESIA (PERSERO)</div>
        </div>
      </div>

      {/* Right Sign-In Form */}
      <div style={{
        flex: 1,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px'
      }}>
        <div style={{
          width: '100%',
          maxWidth: '380px',
          background: '#ffffff',
          border: '1px solid #d8dee4',
          borderRadius: '6px',
          padding: '28px 28px 24px 28px',
          boxShadow: '0 1px 3px rgba(16, 24, 40, 0.05)'
        }}>
          <div style={{ marginBottom: '20px', paddingBottom: '14px', borderBottom: '1px solid #eaeef2' }}>
            <div style={{ fontSize: '1.08rem', fontWeight: 600, color: '#111827' }}>
              Masuk ke Konsol IaaS
            </div>
            <div style={{ fontSize: '0.78rem', color: '#6b7280', marginTop: '2px' }}>
              Gunakan akun direktori internal yang terdaftar
            </div>
          </div>

          {error && (
            <div className="error-banner" style={{ marginBottom: '16px' }}>
              <AlertCircle size={15} />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit}>
            <div className="form-group">
              <label className="form-label">Username</label>
              <input
                type="text"
                className="form-input"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Masukkan username"
                autoComplete="username"
                required
              />
            </div>

            <div className="form-group" style={{ marginBottom: '18px' }}>
              <label className="form-label">Password</label>
              <input
                type="password"
                className="form-input"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Masukkan password"
                autoComplete="current-password"
                required
              />
            </div>

            <button
              type="submit"
              className="btn btn-primary"
              disabled={loading}
              style={{ width: '100%', padding: '9px 14px', fontSize: '0.85rem', fontWeight: 600 }}
            >
              {loading ? 'Memverifikasi...' : 'Masuk'}
            </button>
          </form>

          {/* Subtle Lab Quick-Access Links */}
          <div style={{
            marginTop: '18px',
            paddingTop: '14px',
            borderTop: '1px solid #eaeef2',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: '0.75rem',
            color: '#6b7280'
          }}>
            <span>Akses uji cepat:</span>
            <div style={{ display: 'flex', gap: '6px' }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={loading}
                onClick={() => handleQuickLogin('ADMIN')}
                style={{ height: '24px', padding: '0 8px', fontSize: '0.72rem' }}
              >
                Admin
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={loading}
                onClick={() => handleQuickLogin('OPERATOR')}
                style={{ height: '24px', padding: '0 8px', fontSize: '0.72rem' }}
              >
                Operator
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
