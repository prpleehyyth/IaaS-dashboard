import React, { useEffect, useRef, useState } from 'react';
import {
  Terminal,
  Maximize2,
  Minimize2,
  X,
  RefreshCw,
  Copy,
  Check,
  ExternalLink,
  Monitor,
  ShieldCheck,
  Keyboard,
  AlertCircle,
} from 'lucide-react';
import RFB from '@novnc/novnc/lib/rfb.js';
import { api } from '../api/client';

// Remove last character from terminal buffer while preserving prompt and ANSI structure
const removeLastTerminalChar = (str) => {
  if (!str || str.length === 0) return '';
  if (str.endsWith('~# ') || str.endsWith('~$ ') || str.endsWith('\n') || str.endsWith('\r')) {
    return str;
  }
  const ansiRegex = /\x1b\[[0-9;]*[a-zA-Z]$/;
  let trailingAnsi = '';
  let temp = str;
  while (ansiRegex.test(temp)) {
    const match = temp.match(ansiRegex);
    trailingAnsi = match[0] + trailingAnsi;
    temp = temp.slice(0, -match[0].length);
  }
  if (temp.length > 0 && !temp.endsWith('~# ') && !temp.endsWith('~$ ') && !temp.endsWith('\n') && !temp.endsWith('\r')) {
    temp = temp.slice(0, -1);
  }
  return temp + trailingAnsi;
};

// Process terminal stream including backspace erasure sequences, ANSI clear, and control codes
const processTerminalStream = (prev, data) => {
  if (!data) return prev;
  let current = prev;
  let i = 0;
  while (i < data.length) {
    if (data.startsWith('\x1b[2J\x1b[H', i)) {
      current = '';
      i += 8;
      continue;
    }
    if (data.startsWith('\x1b[2J', i)) {
      current = '';
      i += 4;
      continue;
    }
    if (data.startsWith('\b \b', i) || data.startsWith('\x08 \x08', i)) {
      current = removeLastTerminalChar(current);
      i += 3;
      continue;
    }
    if (data[i] === '\b' || data[i] === '\x08' || data[i] === '\x7f') {
      current = removeLastTerminalChar(current);
      i += 1;
      continue;
    }
    current += data[i];
    i += 1;
  }
  return current;
};

function VMConsoleModal({ vm, onClose }) {
  const isProxmox = vm?.hypervisor_type === 'PROXMOX';

  const [activeTab, setActiveTab] = useState(isProxmox ? 'novnc' : 'terminal');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [scaleViewport, setScaleViewport] = useState(true);
  const [fastMode, setFastMode] = useState(false); // false = Standar Proxmox (Q6/C2), true = Ultra Cepat (Q3/C6)

  // Web Shell state
  const [session, setSession] = useState(null);
  const [terminalOutput, setTerminalOutput] = useState('');
  const [connectionStatus, setConnectionStatus] = useState('IDLE'); // 'IDLE' | 'CONNECTING' | 'CONNECTED' | 'DISCONNECTED' | 'ERROR'
  const [connectionStep, setConnectionStep] = useState('Meminta tiket akses konsol...');
  const wsRef = useRef(null);
  const terminalRef = useRef(null);

  // Embedded NoVNC state
  const [vncStatus, setVncStatus] = useState(isProxmox ? 'CONNECTING' : 'IDLE'); // 'IDLE' | 'CONNECTING' | 'CONNECTED' | 'DISCONNECTED' | 'ERROR'
  const [vncStep, setVncStep] = useState('Meminta tiket VNC terenkripsi dari backend...');
  const [vncError, setVncError] = useState('');
  const [vncReconnectKey, setVncReconnectKey] = useState(0);
  const vncContainerRef = useRef(null);
  const rfbRef = useRef(null);

  // 1. Embedded NoVNC lifecycle (Active whenever Proxmox VM is on 'novnc' tab)
  useEffect(() => {
    if (!isProxmox || activeTab !== 'novnc') return undefined;

    let isMounted = true;
    let activeRfb = null;

    async function initEmbeddedVNC() {
      try {
        setVncStatus('CONNECTING');
        setVncError('');
        setVncStep('Mengautentikasi tiket VNC Proxmox melalui backend proxy...');

        const resp = await api.createVncProxyTicket(vm.id);
        if (!isMounted) return;

        setVncStep('Membuka WebSocket VNC binary tunnel...');
        const fullWsUrl = api.getConsoleWsUrl(resp.ws_url, vm.id);

        if (!vncContainerRef.current) return;
        vncContainerRef.current.innerHTML = '';

        const RFBClass = RFB?.default || RFB;
        const rfb = new RFBClass(vncContainerRef.current, fullWsUrl, {
          credentials: { password: resp.vnc_password || '' },
        });

        rfb.scaleViewport = scaleViewport;
        rfb.resizeSession = false;
        rfb.clipViewport = false;
        rfb.showDotCursor = false;
        rfb.background = '#020617';
        // Match Proxmox native Tight+JPEG balance by default (Q6/C2), or Ultra Cepat (Q3/C6) for heavy desktop animation
        rfb.qualityLevel = fastMode ? 3 : 6;
        rfb.compressionLevel = fastMode ? 6 : 2;

        activeRfb = rfb;
        rfbRef.current = rfb;

        rfb.addEventListener('connect', () => {
          if (!isMounted) return;
          setVncStatus('CONNECTED');
          setVncStep('Display Grafis Terhubung');
          setVncError('');
          try {
            rfb.focus();
          } catch (_) {
            // ignore focus errors
          }
        });

        rfb.addEventListener('disconnect', (e) => {
          if (!isMounted) return;
          setVncStatus('DISCONNECTED');
          if (!e?.detail?.clean) {
            setVncError('Koneksi layar VNC terputus. Klik "Hubungkan Ulang" untuk membuka sesi baru.');
          }
        });

        rfb.addEventListener('credentialsrequired', () => {
          if (!isMounted) return;
          rfb.sendCredentials({ password: resp.vnc_password || '' });
        });

        rfb.addEventListener('securityfailure', (e) => {
          if (!isMounted) return;
          setVncStatus('ERROR');
          setVncError(e?.detail?.reason || 'Autentikasi VNC ditolak oleh Proxmox VE.');
        });
      } catch (err) {
        if (!isMounted) return;
        console.error('Failed to initialize embedded NoVNC:', err);
        setVncStatus('ERROR');
        setVncError(err?.message || 'Gagal membuka koneksi layar grafis VNC ke Proxmox.');
      }
    }

    initEmbeddedVNC();

    return () => {
      isMounted = false;
      if (activeRfb) {
        try {
          activeRfb.disconnect();
        } catch (_) {
          // ignore disconnect cleanup error
        }
      }
      if (rfbRef.current === activeRfb) {
        rfbRef.current = null;
      }
    };
  }, [vm.id, isProxmox, activeTab, vncReconnectKey]);

  // 2. Web Shell lifecycle (Active when user opens 'terminal' tab)
  useEffect(() => {
    if (activeTab !== 'terminal') return undefined;

    let isMounted = true;

    async function initConsole() {
      try {
        setConnectionStatus('CONNECTING');
        setConnectionStep('Membuat sesi Web Shell aman...');

        const sess = await api.createConsoleSession(vm.id);
        if (!isMounted) return;
        setSession(sess);

        setConnectionStep('Membuka WebSocket tunnel ke VM...');

        const wsUrl = sess.websocket_url
          ? api.getConsoleWsUrl(sess.websocket_url)
          : api.getConsoleWsUrl(sess.ticket || sess.token, vm.id);
        const ws = new WebSocket(wsUrl);
        wsRef.current = ws;

        ws.onopen = () => {
          if (!isMounted) return;
          setConnectionStatus('CONNECTED');
          setConnectionStep('Konsol Terhubung');
          setTerminalOutput(
            `\x1b[1;32m[OK]\x1b[0m Direct tunnel provisioned via hypervisor ${vm.hypervisor_type}.\r\n` +
              `\x1b[1;32m*** VIRTUAL MACHINE CONSOLE CONNECTED (${vm.os_type || 'Linux'}) ***\x1b[0m\r\n` +
              `Type commands or use quick action buttons below.\r\n\r\n`
          );
          if (terminalRef.current) {
            terminalRef.current.focus();
          }
        };

        ws.onmessage = (event) => {
          if (!isMounted) return;
          setTerminalOutput((prev) => processTerminalStream(prev, event.data));
          if (terminalRef.current) {
            terminalRef.current.scrollTop = terminalRef.current.scrollHeight;
          }
        };

        ws.onclose = () => {
          if (!isMounted) return;
          setConnectionStatus('DISCONNECTED');
          setTerminalOutput((prev) => prev + '\r\n\x1b[1;31m[Koneksi Terputus]\x1b[0m Sesi remote console telah ditutup.\r\n');
        };

        ws.onerror = (err) => {
          if (!isMounted) return;
          console.error('Terminal WebSocket error:', err);
          setConnectionStatus('ERROR');
          setTerminalOutput((prev) => prev + '\r\n\x1b[1;31m[Error]\x1b[0m Kegagalan komunikasi WebSocket remote console.\r\n');
        };
      } catch (err) {
        if (!isMounted) return;
        console.error('Failed to initialize console session:', err);
        setConnectionStatus('ERROR');
        setTerminalOutput(`\r\n\x1b[1;31m[Gagal Terhubung]\x1b[0m ${err.message || 'Tidak dapat membuat tunnel konsol ke virtual machine'}\r\n`);
      }
    }

    initConsole();

    return () => {
      isMounted = false;
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [vm, activeTab]);

  // Force NoVNC to recalculate viewport scale cleanly whenever Fullscreen toggles
  useEffect(() => {
    if (activeTab !== 'novnc') return undefined;
    const raf = requestAnimationFrame(() => {
      window.dispatchEvent(new Event('resize'));
    });
    const timer = setTimeout(() => {
      window.dispatchEvent(new Event('resize'));
    }, 120);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
    };
  }, [isFullscreen, scaleViewport, activeTab]);

  // Focus terminal whenever connected
  useEffect(() => {
    if (activeTab === 'terminal' && connectionStatus === 'CONNECTED' && terminalRef.current) {
      terminalRef.current.focus();
    }
  }, [activeTab, connectionStatus]);

  // Handle keystrokes sent to terminal
  const handleKeyDown = (e) => {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;

    if (e.key === 'Enter') {
      e.preventDefault();
      wsRef.current.send('\r');
    } else if (e.key === 'Backspace') {
      e.preventDefault();
      wsRef.current.send('\x7f');
    } else if (e.key === 'Tab') {
      e.preventDefault();
      wsRef.current.send('\t');
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      wsRef.current.send(e.key);
    } else if (e.ctrlKey && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      wsRef.current.send('\x03');
    } else if (e.ctrlKey && e.key.toLowerCase() === 'd') {
      e.preventDefault();
      wsRef.current.send('\x04');
    } else if (e.ctrlKey && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      wsRef.current.send('\x0c');
    }
  };

  const handlePaste = (e) => {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    e.preventDefault();
    const text = e.clipboardData.getData('text');
    if (text) {
      wsRef.current.send(text);
    }
  };

  const sendQuickCommand = (cmd) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(cmd + '\r');
      if (terminalRef.current) {
        terminalRef.current.focus();
      }
    }
  };

  const handleSendCtrlAltDel = () => {
    if (rfbRef.current && vncStatus === 'CONNECTED') {
      rfbRef.current.sendCtrlAltDel();
      rfbRef.current.focus();
    }
  };

  const handleReconnectVNC = () => {
    setVncReconnectKey((k) => k + 1);
  };

  const toggleScaleViewport = () => {
    setScaleViewport((prev) => {
      const next = !prev;
      if (rfbRef.current) {
        rfbRef.current.scaleViewport = next;
      }
      return next;
    });
  };

  const toggleFastMode = () => {
    setFastMode((prev) => {
      const next = !prev;
      if (rfbRef.current) {
        rfbRef.current.qualityLevel = next ? 3 : 6;
        rfbRef.current.compressionLevel = next ? 6 : 2;
      }
      return next;
    });
  };

  const copyIP = () => {
    if (vm.ip_address) {
      navigator.clipboard.writeText(vm.ip_address);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  // Convert ANSI escape sequences to HTML spans and strip non-printable control characters
  const renderAnsi = (text) => {
    const escaped = (text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

    const colored = escaped
      .replace(/\x1b\[1;32m/g, '<span style="color:#34d399;font-weight:bold;">')
      .replace(/\x1b\[1;34m/g, '<span style="color:#38bdf8;font-weight:bold;">')
      .replace(/\x1b\[1;36m/g, '<span style="color:#22d3ee;font-weight:bold;">')
      .replace(/\x1b\[1;33m/g, '<span style="color:#fbbf24;font-weight:bold;">')
      .replace(/\x1b\[1;31m/g, '<span style="color:#fb7185;font-weight:bold;">')
      .replace(/\x1b\[0m/g, '</span>')
      .replace(/\x1b\[2J\x1b\[H/g, '')
      .replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '');

    return colored.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
  };

  const activeStatus = activeTab === 'novnc' ? vncStatus : connectionStatus;

  return (
    <div className={`modal-overlay console-modal-overlay ${isFullscreen ? 'is-fullscreen' : ''}`}>
      <div
        className={`modal-content console-modal-content ${isFullscreen ? 'fullscreen' : ''}`}
      >
        {/* Terminal / Console Header */}
        <div className="terminal-header" style={{ padding: '10px 16px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap' }}>
            <div className="traffic-lights">
              <button
                type="button"
                className="traffic-dot red"
                onClick={onClose}
                title="Tutup"
                aria-label="Tutup jendela konsol"
              />
              <button
                type="button"
                className="traffic-dot yellow"
                onClick={() => (activeTab === 'terminal' ? sendQuickCommand('clear') : handleReconnectVNC())}
                title={activeTab === 'terminal' ? 'Bersihkan Layar' : 'Hubungkan Ulang VNC'}
                aria-label={activeTab === 'terminal' ? 'Bersihkan layar terminal' : 'Hubungkan ulang VNC'}
              />
              <button
                type="button"
                className="traffic-dot green"
                onClick={() => setIsFullscreen(!isFullscreen)}
                title="Toggle Layar Penuh"
                aria-label="Alihkan layar penuh konsol"
              />
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              {activeTab === 'novnc' ? <Monitor size={15} color="#38bdf8" /> : <Terminal size={15} color="#38bdf8" />}
              <span style={{ fontWeight: 700, fontSize: '0.9rem', color: '#ffffff' }}>
                {vm.name}
              </span>
              <span style={{ fontSize: '0.74rem', color: '#94a3b8' }}>
                ({vm.hypervisor_type} • {activeTab === 'novnc' ? 'NoVNC Proxy' : 'Web Shell'})
              </span>
            </div>

            {/* Mode Switcher Tabs */}
            <div style={{ display: 'flex', gap: '4px', marginLeft: '6px' }}>
              {isProxmox && (
                <button
                  type="button"
                  onClick={() => setActiveTab('novnc')}
                  className="btn btn-secondary btn-sm"
                  style={{
                    fontSize: '0.74rem',
                    padding: '4px 10px',
                    background: activeTab === 'novnc' ? 'rgba(56, 189, 248, 0.22)' : 'rgba(255, 255, 255, 0.05)',
                    borderColor: activeTab === 'novnc' ? '#38bdf8' : 'rgba(148, 163, 184, 0.25)',
                    color: activeTab === 'novnc' ? '#38bdf8' : '#cbd5e1',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                  }}
                >
                  <Monitor size={12} />
                  <span>Display Grafis (NoVNC)</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setActiveTab('terminal')}
                className="btn btn-secondary btn-sm"
                style={{
                  fontSize: '0.74rem',
                  padding: '4px 10px',
                  background: activeTab === 'terminal' ? 'rgba(56, 189, 248, 0.22)' : 'rgba(255, 255, 255, 0.05)',
                  borderColor: activeTab === 'terminal' ? '#38bdf8' : 'rgba(148, 163, 184, 0.25)',
                  color: activeTab === 'terminal' ? '#38bdf8' : '#cbd5e1',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                }}
              >
                <Terminal size={12} />
                <span>Web Shell</span>
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            {/* Status Dot */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <span
                className={`status-dot ${
                  activeStatus === 'CONNECTED'
                    ? 'online'
                    : activeStatus === 'CONNECTING'
                    ? 'stopping'
                    : 'error'
                }`}
              ></span>
              <span
                style={{
                  fontSize: '0.75rem',
                  fontWeight: 700,
                  color:
                    activeStatus === 'CONNECTED'
                      ? '#34d399'
                      : activeStatus === 'CONNECTING'
                      ? '#38bdf8'
                      : '#fb7185',
                }}
              >
                {activeStatus}
              </span>
            </div>

            {/* Quick Copy IP */}
            {vm.ip_address && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={copyIP}
                style={{
                  fontSize: '0.75rem',
                  padding: '4px 10px',
                  background: 'rgba(148, 163, 184, 0.14)',
                  borderColor: 'rgba(148, 163, 184, 0.3)',
                  color: '#e2e8f0',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                }}
                title="Salin IP Virtual Machine"
              >
                {copied ? <Check size={12} color="#34d399" /> : <Copy size={12} color="#94a3b8" />}
                <span style={{ fontFamily: 'var(--font-mono)' }}>{vm.ip_address}</span>
              </button>
            )}

            {/* Fullscreen Toggle */}
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setIsFullscreen(!isFullscreen)}
              style={{
                padding: '5px 8px',
                background: 'rgba(148, 163, 184, 0.12)',
                borderColor: 'rgba(148, 163, 184, 0.25)',
                color: '#e2e8f0',
              }}
              title={isFullscreen ? 'Keluar Layar Penuh' : 'Layar Penuh'}
            >
              {isFullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
            </button>

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onClose}
              style={{
                padding: '5px 8px',
                background: 'rgba(244, 63, 94, 0.14)',
                borderColor: 'rgba(244, 63, 94, 0.32)',
                color: '#fda4af',
              }}
              title="Tutup Konsol"
            >
              <X size={14} />
            </button>
          </div>
        </div>

        {/* Ribbon for NoVNC Mode */}
        {activeTab === 'novnc' && isProxmox && (
          <div
            style={{
              background: '#051122',
              padding: '7px 16px',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              borderBottom: '1px solid rgba(255,255,255,0.08)',
              flexWrap: 'wrap',
            }}
          >
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                fontSize: '0.72rem',
                fontWeight: 700,
                color: '#34d399',
                background: 'rgba(16, 185, 129, 0.12)',
                border: '1px solid rgba(16, 185, 129, 0.3)',
                padding: '3px 9px',
                borderRadius: '999px',
              }}
            >
              <ShieldCheck size={12} />
              Direct Secure VNC Proxy (Tanpa Login Proxmox)
            </span>

            <button
              type="button"
              onClick={handleSendCtrlAltDel}
              disabled={vncStatus !== 'CONNECTED'}
              className="btn btn-secondary btn-sm"
              style={{
                fontSize: '0.72rem',
                padding: '3px 9px',
                background: 'rgba(2, 132, 199, 0.18)',
                borderColor: 'rgba(56, 189, 248, 0.3)',
                color: '#e0f2fe',
                opacity: vncStatus === 'CONNECTED' ? 1 : 0.45,
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
              }}
              title="Kirim kombinasi tombol Ctrl+Alt+Del ke VM"
            >
              <Keyboard size={12} />
              <span>Ctrl + Alt + Del</span>
            </button>

            <button
              type="button"
              onClick={toggleScaleViewport}
              className="btn btn-secondary btn-sm"
              style={{
                fontSize: '0.72rem',
                padding: '3px 9px',
                background: scaleViewport ? 'rgba(56, 189, 248, 0.16)' : 'rgba(148, 163, 184, 0.14)',
                borderColor: scaleViewport ? 'rgba(56, 189, 248, 0.35)' : 'rgba(148, 163, 184, 0.3)',
                color: '#e2e8f0',
              }}
              title="Ubah skala layar antara Fit-to-Window dan 1:1 Native"
            >
              Skala: {scaleViewport ? 'Fit' : '1:1 Native'}
            </button>

            <button
              type="button"
              onClick={toggleFastMode}
              className="btn btn-secondary btn-sm"
              style={{
                fontSize: '0.72rem',
                padding: '3px 9px',
                background: fastMode ? 'rgba(16, 185, 129, 0.18)' : 'rgba(148, 163, 184, 0.14)',
                borderColor: fastMode ? 'rgba(16, 185, 129, 0.4)' : 'rgba(148, 163, 184, 0.3)',
                color: fastMode ? '#6ee7b7' : '#e2e8f0',
              }}
              title="Beralih antara kualitas Standar Proxmox (Q6/C2) dan Ultra Cepat (Q3/C6) untuk desktop grafis"
            >
              {fastMode ? 'Mode: Ultra Cepat' : 'Mode: Standar Proxmox'}
            </button>

            <button
              type="button"
              onClick={handleReconnectVNC}
              className="btn btn-secondary btn-sm"
              style={{
                fontSize: '0.72rem',
                padding: '3px 9px',
                background: 'rgba(148, 163, 184, 0.14)',
                borderColor: 'rgba(148, 163, 184, 0.3)',
                color: '#e2e8f0',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
              }}
            >
              <RefreshCw size={12} className={vncStatus === 'CONNECTING' ? 'spin' : ''} />
              <span>Hubungkan Ulang</span>
            </button>

            <span style={{ fontSize: '0.72rem', color: '#94a3b8', marginLeft: 'auto' }}>
              Klik area layar monitor di bawah untuk mengetik / menggerakkan mouse VM
            </span>
          </div>
        )}

        {/* Quick Commands Ribbon for Web Shell Mode */}
        {activeTab === 'terminal' && (
          <div style={{ background: '#051122', padding: '7px 16px', display: 'flex', alignItems: 'center', gap: '8px', borderBottom: '1px solid rgba(255,255,255,0.08)', overflowX: 'auto' }}>
            <span style={{ fontSize: '0.72rem', color: '#94a3b8', fontWeight: 600, letterSpacing: '0.04em' }}>QUICK COMMANDS:</span>
            {['uname -a', 'uptime', 'free -h', 'ip a', 'df -h', 'top', 'clear'].map((cmd) => (
              <button
                key={cmd}
                type="button"
                onClick={() => sendQuickCommand(cmd)}
                className="btn btn-secondary btn-sm"
                style={{ fontSize: '0.72rem', padding: '3px 9px', background: 'rgba(2, 132, 199, 0.18)', borderColor: 'rgba(56, 189, 248, 0.3)', color: '#e0f2fe' }}
              >
                {cmd}
              </button>
            ))}
            <button
              type="button"
              onClick={() => sendQuickCommand('reboot')}
              className="btn btn-secondary btn-sm"
              style={{ fontSize: '0.72rem', padding: '3px 9px', background: 'rgba(244, 63, 94, 0.16)', color: '#fda4af', borderColor: 'rgba(244, 63, 94, 0.38)', marginLeft: 'auto' }}
              title="Kirim sinyal reboot ke sistem operasi"
            >
              Reboot VM
            </button>
          </div>
        )}

        {/* Content Container (NoVNC or Terminal) */}
        <div
          style={{
            position: 'relative',
            flex: '1 1 0%',
            minHeight: 0,
            minWidth: 0,
            display: 'flex',
            flexDirection: 'column',
            background: '#020617',
            overflow: 'hidden',
          }}
        >
          {/* Connecting Overlay */}
          {activeStatus === 'CONNECTING' && (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                background: 'rgba(11, 17, 32, 0.96)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                zIndex: 30,
                padding: '24px',
                color: '#ffffff',
              }}
            >
              <div
                style={{
                  position: 'relative',
                  width: '56px',
                  height: '56px',
                  marginBottom: '16px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <div
                  style={{
                    position: 'absolute',
                    inset: 0,
                    borderRadius: '50%',
                    border: '2px solid rgba(148, 163, 184, 0.25)',
                    borderTopColor: '#93c5fd',
                    animation: 'spin 0.9s linear infinite',
                  }}
                />
                <div
                  style={{
                    width: '40px',
                    height: '40px',
                    borderRadius: '50%',
                    background: '#1e293b',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {activeTab === 'novnc' ? <Monitor size={20} color="#93c5fd" aria-hidden="true" /> : <Terminal size={20} color="#93c5fd" aria-hidden="true" />}
                </div>
              </div>

              <h3 style={{ fontSize: '1.2rem', fontWeight: 700, color: '#f8fafc', marginBottom: '6px', letterSpacing: '-0.01em' }}>
                {activeTab === 'novnc' ? 'Menghubungkan ke Layar Grafis VM' : 'Menghubungkan ke Konsol VM'}
              </h3>
              <p style={{ color: '#94a3b8', fontSize: '0.84rem', marginBottom: '22px', textAlign: 'center', maxWidth: '440px', lineHeight: 1.5 }}>
                Membangun koneksi tunnel terenkripsi ke instance <strong style={{ color: '#ffffff' }}>{vm.name}</strong> melalui Backend VNC Proxy
              </p>

              {/* VM Profile Mini Grid */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(3, 1fr)',
                  gap: '12px',
                  background: 'rgba(30, 41, 59, 0.65)',
                  border: '1px solid rgba(56, 189, 248, 0.25)',
                  borderRadius: '12px',
                  padding: '12px 20px',
                  marginBottom: '20px',
                  width: '100%',
                  maxWidth: '440px',
                  textAlign: 'center',
                }}
              >
                <div>
                  <div style={{ fontSize: '0.68rem', color: '#94a3b8', fontWeight: 600, textTransform: 'uppercase' }}>Hypervisor</div>
                  <div style={{ fontSize: '0.86rem', fontWeight: 700, color: '#38bdf8', marginTop: '2px' }}>{vm.hypervisor_type}</div>
                </div>
                <div>
                  <div style={{ fontSize: '0.68rem', color: '#94a3b8', fontWeight: 600, textTransform: 'uppercase' }}>IP Address</div>
                  <div style={{ fontSize: '0.86rem', fontWeight: 700, color: '#ffffff', marginTop: '2px', fontFamily: 'var(--font-mono)' }}>
                    {vm.ip_address || 'Belum diatur'}
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: '0.68rem', color: '#94a3b8', fontWeight: 600, textTransform: 'uppercase' }}>Sistem Operasi</div>
                  <div style={{ fontSize: '0.86rem', fontWeight: 700, color: '#34d399', marginTop: '2px' }}>
                    {vm.os_type || 'Linux OS'}
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.82rem', color: '#38bdf8', fontWeight: 600 }}>
                <RefreshCw size={14} className="spin" />
                <span>{activeTab === 'novnc' ? vncStep : connectionStep}</span>
              </div>
            </div>
          )}

          {/* Mode 1: Embedded NoVNC Graphical Canvas */}
          {activeTab === 'novnc' && isProxmox && (
            <div style={{ position: 'relative', flex: '1 1 0%', minHeight: 0, minWidth: 0, width: '100%', height: '100%', display: 'flex', flexDirection: 'column', background: '#020617', overflow: 'hidden' }}>
              <div
                ref={vncContainerRef}
                className="vnc-canvas-host"
                style={{
                  overflow: scaleViewport ? 'hidden' : 'auto',
                }}
              />

              {/* Error / Disconnected Overlay for NoVNC */}
              {(vncStatus === 'ERROR' || vncStatus === 'DISCONNECTED') && (
                <div
                  style={{
                    position: 'absolute',
                    inset: 0,
                    background: 'rgba(2, 6, 23, 0.9)',
                    backdropFilter: 'blur(4px)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    padding: '24px',
                    zIndex: 25,
                  }}
                >
                  <div
                    style={{
                      maxWidth: '460px',
                      width: '100%',
                      background: 'rgba(15, 23, 42, 0.95)',
                      border: '1px solid rgba(244, 63, 94, 0.35)',
                      borderRadius: '14px',
                      padding: '24px',
                      textAlign: 'center',
                    }}
                  >
                    <div
                      style={{
                        width: '48px',
                        height: '48px',
                        borderRadius: '12px',
                        background: 'rgba(244, 63, 94, 0.14)',
                        border: '1px solid rgba(244, 63, 94, 0.3)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        marginBottom: '12px',
                      }}
                    >
                      <AlertCircle size={24} color="#fb7185" />
                    </div>
                    <h4 style={{ color: '#f8fafc', fontSize: '1.05rem', fontWeight: 700, marginBottom: '6px' }}>
                      {vncStatus === 'ERROR' ? 'Gagal Terhubung ke Layar VNC' : 'Sesi Layar VNC Terputus'}
                    </h4>
                    <p style={{ color: '#94a3b8', fontSize: '0.84rem', lineHeight: 1.5, marginBottom: '18px' }}>
                      {vncError || 'Sesi VNC telah berakhir. Pastikan VM dalam kondisi RUNNING lalu coba hubungkan ulang.'}
                    </p>
                    <div style={{ display: 'flex', justifyContent: 'center', gap: '10px', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        onClick={handleReconnectVNC}
                        className="btn btn-primary btn-sm"
                        style={{ padding: '8px 16px', fontSize: '0.82rem', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                      >
                        <RefreshCw size={14} />
                        <span>Hubungkan Ulang VNC</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveTab('terminal')}
                        className="btn btn-secondary btn-sm"
                        style={{
                          padding: '8px 14px',
                          fontSize: '0.82rem',
                          background: 'rgba(30, 41, 59, 0.92)',
                          borderColor: 'rgba(148, 163, 184, 0.35)',
                          color: '#f1f5f9',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                        }}
                      >
                        <Terminal size={14} color="#38bdf8" />
                        <span>Buka Web Shell</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Mode 2: Interactive Terminal Window */}
          {activeTab === 'terminal' && (
            <div
              ref={terminalRef}
              className="terminal-window"
              tabIndex={0}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              title="Klik di sini untuk mulai mengetik ke konsol VM"
              style={{ flex: '1 1 0%', minHeight: 0 }}
            >
              <span dangerouslySetInnerHTML={{ __html: renderAnsi(terminalOutput) }} />
              {connectionStatus === 'CONNECTED' && <span className="terminal-cursor" />}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default React.memo(
  VMConsoleModal,
  (prev, next) =>
    prev.vm?.id === next.vm?.id &&
    prev.vm?.name === next.vm?.name &&
    prev.vm?.ip_address === next.vm?.ip_address &&
    prev.vm?.status === next.vm?.status &&
    prev.vm?.hypervisor_type === next.vm?.hypervisor_type &&
    prev.onClose === next.onClose
);
