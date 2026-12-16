import React, { useState } from 'react';
import {
  AlertCircle,
  User,
  Lock,
  Eye,
  EyeOff,
  Loader2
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

  return (
    <main className="login-page">
      <div className="login-card">
        <div className="login-brand-bar">
          <img
            src="/pt-pal-logo.png"
            alt="PT PAL Indonesia"
            width="109"
            height="24"
            fetchPriority="high"
            style={{ height: '24px', width: 'auto', display: 'block' }}
          />
          <div style={{ borderLeft: '1px solid var(--border-subtle)', paddingLeft: '12px' }}>
            <div style={{ fontSize: '0.84rem', fontWeight: 700, color: 'var(--text-main)', lineHeight: 1.2 }}>
              IaaS Console
            </div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-dim)' }}>
              Private Cloud Controller
            </div>
          </div>
        </div>

        <div style={{ marginBottom: '20px' }}>
          <h1 style={{ fontSize: '1.18rem', fontWeight: 700, color: 'var(--text-main)' }}>
            Masuk ke Dashboard
          </h1>
          <p style={{ fontSize: '0.82rem', color: 'var(--text-dim)', marginTop: '4px' }}>
            Gunakan akun direktori internal PT PAL Indonesia.
          </p>
        </div>

        {error && (
          <div className="error-banner" role="alert" style={{ marginBottom: '16px' }}>
            <AlertCircle size={15} aria-hidden="true" style={{ flexShrink: 0 }} />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div className="form-group">
            <label className="form-label" htmlFor="login-username">Username</label>
            <div style={{ position: 'relative' }}>
              <User
                size={15}
                color="#4b5563"
                aria-hidden="true"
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

          <div className="form-group" style={{ marginBottom: '18px' }}>
            <label className="form-label" htmlFor="login-password">Password</label>
            <div style={{ position: 'relative' }}>
              <Lock
                size={15}
                color="#4b5563"
                aria-hidden="true"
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
                  right: '6px',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  border: 'none',
                  background: 'transparent',
                  color: '#4b5563',
                  padding: '6px',
                  display: 'inline-flex',
                }}
              >
                {showPassword ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            className="btn btn-primary"
            disabled={loading}
            style={{ width: '100%', height: '40px', fontSize: '0.86rem' }}
          >
            {loading ? (
              <>
                <Loader2 size={15} className="spin" aria-hidden="true" />
                <span>Memverifikasi...</span>
              </>
            ) : (
              <span>Masuk ke Konsol</span>
            )}
          </button>
        </form>

        <div
          style={{
            marginTop: '20px',
            paddingTop: '16px',
            borderTop: '1px solid var(--border-subtle)',
          }}
        >
          <div style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-dim)', marginBottom: '8px' }}>
            Akses Cepat Pengujian (Lab Internal)
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={loading}
              onClick={() => handleQuickLogin('ADMIN')}
              style={{ height: '36px' }}
            >
              Masuk Admin
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={loading}
              onClick={() => handleQuickLogin('OPERATOR')}
              style={{ height: '36px' }}
            >
              Masuk Operator
            </button>
          </div>
        </div>
      </div>

      <p className="login-footer-note">
        Divisi Teknologi Informasi, PT PAL Indonesia (Persero)
      </p>
    </main>
  );
}
