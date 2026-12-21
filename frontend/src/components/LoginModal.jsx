import React, { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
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
      setError(
        err.message || 'Autentikasi gagal. Periksa kembali username dan kata sandi Anda.'
      );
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
      setError(err.message || 'Gagal masuk ke konsol.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-page">
      <main className="login-card">
        <header className="login-brand-bar">
          <img
            src="/pt-pal-logo.png"
            alt="PT PAL Indonesia"
            width="109"
            height="24"
            fetchPriority="high"
            className="login-brand-logo"
          />
          <span className="login-brand-divider" aria-hidden="true" />
          <div>
            <div className="login-brand-title">IaaS Console</div>
            <div className="login-brand-sub">Private Cloud</div>
          </div>
        </header>

        <div style={{ marginBottom: '22px' }}>
          <h1 className="login-heading">Masuk ke Konsol</h1>
          <p className="login-sub">
            Gunakan akun direktori internal PT PAL Indonesia.
          </p>
        </div>

        {error && (
          <div className="error-banner" role="alert" style={{ marginBottom: '16px' }}>
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div className="form-group">
            <label className="form-label" htmlFor="login-username">
              Username
            </label>
            <input
              id="login-username"
              type="text"
              className="form-input login-input"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Masukkan username"
              autoComplete="username"
              autoFocus
              required
            />
          </div>

          <div className="form-group" style={{ marginBottom: '20px' }}>
            <label className="form-label" htmlFor="login-password">
              Kata Sandi
            </label>
            <div className="login-pw-wrap">
              <input
                id="login-password"
                type={showPassword ? 'text' : 'password'}
                className="form-input login-input login-input-pw"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Masukkan kata sandi"
                autoComplete="current-password"
                required
              />
              <button
                type="button"
                className="login-pw-toggle"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
                aria-pressed={showPassword}
              >
                {showPassword ? (
                  <EyeOff size={16} aria-hidden="true" />
                ) : (
                  <Eye size={16} aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          <button
            type="submit"
            className="btn btn-primary"
            disabled={loading}
            style={{ width: '100%', minHeight: '44px', fontSize: '0.88rem' }}
          >
            {loading ? 'Memverifikasi...' : 'Masuk ke Konsol'}
          </button>
        </form>

        <div className="login-quick-section">
          <div className="login-quick-label">Akses Cepat Pengujian (Lab Internal)</div>
          <div className="login-quick-grid">
            <button
              type="button"
              className="btn btn-secondary btn-sm login-quick-btn"
              disabled={loading}
              onClick={() => handleQuickLogin('ADMIN')}
            >
              Masuk Admin
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm login-quick-btn"
              disabled={loading}
              onClick={() => handleQuickLogin('OPERATOR')}
            >
              Masuk Operator
            </button>
          </div>
        </div>
      </main>

      <footer className="login-footer-note">
        Divisi Teknologi Informasi, PT PAL Indonesia (Persero)
      </footer>
    </div>
  );
}
