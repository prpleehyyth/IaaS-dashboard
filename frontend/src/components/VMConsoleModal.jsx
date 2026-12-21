import React, { useEffect, useRef, useState } from 'react';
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

const TOOLBAR_BTN_STYLE = {
  fontSize: '0.75rem',
  padding: '5px 10px',
  background: '#1e293b',
  border: '1px solid #334155',
  color: '#f1f5f9',
};

const TOOLBAR_BTN_ACTIVE_STYLE = {
  fontSize: '0.75rem',
  padding: '5px 10px',
  background: '#0b3d91',
  border: '1px solid #3b82f6',
  color: '#ffffff',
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
  const [terminalReconnectKey, setTerminalReconnectKey] = useState(0);
  const wsRef = useRef(null);
  const terminalRef = useRef(null);

  // Embedded NoVNC state
  const [vncStatus, setVncStatus] = useState(isProxmox ? 'CONNECTING' : 'IDLE'); // 'IDLE' | 'CONNECTING' | 'CONNECTED' | 'DISCONNECTED' | 'ERROR'
  const [vncStep, setVncStep] = useState('Meminta tiket VNC terenkripsi dari backend...');
  const [vncError, setVncError] = useState('');
  const [vncReconnectKey, setVncReconnectKey] = useState(0);
  const vncContainerRef = useRef(null);
  const rfbRef = useRef(null);

  // Allow Escape to close when focus is on toolbar/dialog chrome (without intercepting Escape inside active terminal/VNC)
  useEffect(() => {
    const onGlobalKeyDown = (e) => {
      if (e.key !== 'Escape') return;
      const activeEl = document.activeElement;
      const inTerminal = terminalRef.current && terminalRef.current.contains(activeEl);
      const inVnc = vncContainerRef.current && vncContainerRef.current.contains(activeEl);
      if (!inTerminal && !inVnc) {
        onClose();
      }
    };
    window.addEventListener('keydown', onGlobalKeyDown);
    return () => window.removeEventListener('keydown', onGlobalKeyDown);
  }, [onClose]);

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
        rfb.background = '#0b1120';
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
        setConnectionStep('Membuat sesi Web Shell...');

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
              `Type commands or use quick action buttons above.\r\n\r\n`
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
  }, [vm, activeTab, terminalReconnectKey]);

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

  const handleReconnectActive = () => {
    if (activeTab === 'novnc' && isProxmox) {
      handleReconnectVNC();
    } else {
      setTerminalReconnectKey((k) => k + 1);
    }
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
      .replace(/\x1b\[1;32m/g, '<span style="color:#6ee7b7;font-weight:bold;">')
      .replace(/\x1b\[1;34m/g, '<span style="color:#93c5fd;font-weight:bold;">')
      .replace(/\x1b\[1;36m/g, '<span style="color:#67e8f9;font-weight:bold;">')
      .replace(/\x1b\[1;33m/g, '<span style="color:#fde047;font-weight:bold;">')
      .replace(/\x1b\[1;31m/g, '<span style="color:#fda4af;font-weight:bold;">')
      .replace(/\x1b\[0m/g, '</span>')
      .replace(/\x1b\[2J\x1b\[H/g, '')
      .replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '');

    return colored.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
  };

  const activeStatus = activeTab === 'novnc' ? vncStatus : connectionStatus;
  const statusLabelMap = {
    CONNECTED: 'Terhubung',
    CONNECTING: 'Menghubungkan',
    DISCONNECTED: 'Terputus',
    ERROR: 'Gagal',
    IDLE: 'Siaga',
  };

  return (
    <div className={`modal-overlay console-modal-overlay ${isFullscreen ? 'is-fullscreen' : ''}`}>
      <div
        className={`modal-content console-modal-content ${isFullscreen ? 'fullscreen' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="console-modal-title"
      >
        {/* Utilitarian Console Toolbar */}
        <div className="terminal-header" style={{ padding: '10px 16px', flexWrap: 'wrap', gap: '10px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
            <div>
              <h2 id="console-modal-title" style={{ display: 'inline', margin: 0, fontWeight: 700, fontSize: '0.9rem', color: '#ffffff' }}>
                {vm.name}
              </h2>
              <span style={{ fontSize: '0.75rem', color: '#cbd5e1', marginLeft: '8px' }}>
                {vm.hypervisor_type} ({activeTab === 'novnc' ? 'NoVNC' : 'Web Shell'})
              </span>
            </div>

            {/* Mode Switcher Tabs */}
            <div style={{ display: 'flex', gap: '6px' }} role="tablist" aria-label="Mode konsol VM">
              {isProxmox && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'novnc'}
                  onClick={() => setActiveTab('novnc')}
                  className="btn btn-sm"
                  style={activeTab === 'novnc' ? TOOLBAR_BTN_ACTIVE_STYLE : TOOLBAR_BTN_STYLE}
                >
                  Display Grafis (NoVNC)
                </button>
              )}

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'terminal'}
                onClick={() => setActiveTab('terminal')}
                className="btn btn-sm"
                style={activeTab === 'terminal' ? TOOLBAR_BTN_ACTIVE_STYLE : TOOLBAR_BTN_STYLE}
              >
                Web Shell
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            {/* Connection Status */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginRight: '4px' }}>
              <span
                className={`status-dot ${
                  activeStatus === 'CONNECTED'
                    ? 'online'
                    : activeStatus === 'CONNECTING'
                    ? 'stopping'
                    : 'error'
                }`}
                aria-hidden="true"
              />
              <span
                style={{
                  fontSize: '0.75rem',
                  fontWeight: 600,
                  color:
                    activeStatus === 'CONNECTED'
                      ? '#6ee7b7'
                      : activeStatus === 'CONNECTING'
                      ? '#93c5fd'
                      : '#fda4af',
                }}
              >
                {statusLabelMap[activeStatus] || activeStatus}
              </span>
            </div>

            {/* Copy IP */}
            {vm.ip_address && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={copyIP}
                style={{ ...TOOLBAR_BTN_STYLE, fontFamily: 'var(--font-mono)' }}
                title="Salin IP Virtual Machine"
              >
                {copied ? 'IP Disalin' : vm.ip_address}
              </button>
            )}

            {/* Utilitarian Action Buttons */}
            <button
              type="button"
              className="btn btn-sm"
              onClick={handleReconnectActive}
              style={TOOLBAR_BTN_STYLE}
              title={activeTab === 'novnc' ? 'Hubungkan ulang sesi VNC' : 'Hubungkan ulang sesi Web Shell'}
            >
              Hubungkan Ulang
            </button>

            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setIsFullscreen(!isFullscreen)}
              aria-pressed={isFullscreen}
              style={isFullscreen ? TOOLBAR_BTN_ACTIVE_STYLE : TOOLBAR_BTN_STYLE}
            >
              {isFullscreen ? 'Keluar Layar Penuh' : 'Layar Penuh'}
            </button>

            <button
              type="button"
              className="btn btn-sm"
              onClick={onClose}
              style={{
                fontSize: '0.75rem',
                padding: '5px 10px',
                background: '#3b111c',
                border: '1px solid #9f1239',
                color: '#fecdd3',
              }}
            >
              Tutup
            </button>
          </div>
        </div>

        {/* Controls Ribbon for NoVNC Mode */}
        {activeTab === 'novnc' && isProxmox && (
          <div
            style={{
              background: '#0b1120',
              padding: '7px 16px',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              borderBottom: '1px solid #1f2937',
              flexWrap: 'wrap',
            }}
          >
            <button
              type="button"
              onClick={handleSendCtrlAltDel}
              disabled={vncStatus !== 'CONNECTED'}
              className="btn btn-sm"
              style={{
                ...TOOLBAR_BTN_STYLE,
                fontSize: '0.73rem',
                padding: '4px 9px',
                opacity: vncStatus === 'CONNECTED' ? 1 : 0.45,
              }}
              title="Kirim kombinasi tombol Ctrl+Alt+Del ke VM"
            >
              Ctrl + Alt + Del
            </button>

            <button
              type="button"
              onClick={toggleScaleViewport}
              className="btn btn-sm"
              style={{
                ...(scaleViewport ? TOOLBAR_BTN_ACTIVE_STYLE : TOOLBAR_BTN_STYLE),
                fontSize: '0.73rem',
                padding: '4px 9px',
              }}
              title="Ubah skala layar antara Fit-to-Window dan 1:1 Native"
            >
              Skala: {scaleViewport ? 'Fit' : '1:1 Native'}
            </button>

            <button
              type="button"
              onClick={toggleFastMode}
              className="btn btn-sm"
              style={{
                ...(fastMode ? TOOLBAR_BTN_ACTIVE_STYLE : TOOLBAR_BTN_STYLE),
                fontSize: '0.73rem',
                padding: '4px 9px',
              }}
              title="Beralih antara kualitas Standar Proxmox (Q6/C2) dan Ultra Cepat (Q3/C6)"
            >
              {fastMode ? 'Mode: Ultra Cepat' : 'Mode: Standar Proxmox'}
            </button>

            <span style={{ fontSize: '0.74rem', color: '#cbd5e1', marginLeft: 'auto' }}>
              Klik area layar di bawah untuk mengarahkan keyboard dan mouse ke VM.
            </span>
          </div>
        )}

        {/* Quick Commands Ribbon for Web Shell Mode */}
        {activeTab === 'terminal' && (
          <div
            style={{
              background: '#0b1120',
              padding: '7px 16px',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              borderBottom: '1px solid #1f2937',
              overflowX: 'auto',
            }}
          >
            <span style={{ fontSize: '0.74rem', color: '#cbd5e1', fontWeight: 600, whiteSpace: 'nowrap', marginRight: '4px' }}>
              Perintah cepat:
            </span>
            {['uname -a', 'uptime', 'free -h', 'ip a', 'df -h', 'top', 'clear'].map((cmd) => (
              <button
                key={cmd}
                type="button"
                onClick={() => sendQuickCommand(cmd)}
                className="btn btn-sm"
                style={{ ...TOOLBAR_BTN_STYLE, fontSize: '0.73rem', padding: '4px 9px', whiteSpace: 'nowrap' }}
              >
                {cmd}
              </button>
            ))}
            <button
              type="button"
              onClick={() => sendQuickCommand('reboot')}
              className="btn btn-sm"
              style={{
                fontSize: '0.73rem',
                padding: '4px 9px',
                background: '#3b111c',
                color: '#fecdd3',
                border: '1px solid #9f1239',
                marginLeft: 'auto',
                whiteSpace: 'nowrap',
              }}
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
            background: '#0b1120',
            overflow: 'hidden',
          }}
        >
          {/* Connecting Overlay */}
          {activeStatus === 'CONNECTING' && (
            <div
              role="status"
              aria-live="polite"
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
                color: '#f8fafc',
              }}
            >
              <h3 style={{ fontSize: '1.1rem', fontWeight: 700, color: '#f8fafc', marginBottom: '6px' }}>
                {activeTab === 'novnc' ? 'Menghubungkan ke Layar Grafis VM' : 'Menghubungkan ke Konsol VM'}
              </h3>
              <p style={{ color: '#cbd5e1', fontSize: '0.84rem', marginBottom: '20px', textAlign: 'center', maxWidth: '420px', lineHeight: 1.5 }}>
                Membangun koneksi terenkripsi ke instance <strong style={{ color: '#ffffff' }}>{vm.name}</strong>
              </p>

              {/* Flat VM Profile Summary Strip */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(3, 1fr)',
                  gap: '12px',
                  borderTop: '1px solid #334155',
                  borderBottom: '1px solid #334155',
                  padding: '12px 8px',
                  marginBottom: '18px',
                  width: '100%',
                  maxWidth: '420px',
                  textAlign: 'center',
                }}
              >
                <div>
                  <div style={{ fontSize: '0.72rem', color: '#cbd5e1', fontWeight: 500 }}>Hypervisor</div>
                  <div style={{ fontSize: '0.85rem', fontWeight: 600, color: '#93c5fd', marginTop: '2px' }}>{vm.hypervisor_type}</div>
                </div>
                <div>
                  <div style={{ fontSize: '0.72rem', color: '#cbd5e1', fontWeight: 500 }}>IP Address</div>
                  <div style={{ fontSize: '0.85rem', fontWeight: 600, color: '#ffffff', marginTop: '2px', fontFamily: 'var(--font-mono)' }}>
                    {vm.ip_address || 'Belum diatur'}
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: '0.72rem', color: '#cbd5e1', fontWeight: 500 }}>Sistem Operasi</div>
                  <div style={{ fontSize: '0.85rem', fontWeight: 600, color: '#6ee7b7', marginTop: '2px' }}>
                    {vm.os_type || 'Linux OS'}
                  </div>
                </div>
              </div>

              <div style={{ fontSize: '0.82rem', color: '#93c5fd', fontWeight: 500 }}>
                {activeTab === 'novnc' ? vncStep : connectionStep}
              </div>
            </div>
          )}

          {/* Mode 1: Embedded NoVNC Graphical Canvas */}
          {activeTab === 'novnc' && isProxmox && (
            <div style={{ position: 'relative', flex: '1 1 0%', minHeight: 0, minWidth: 0, width: '100%', height: '100%', display: 'flex', flexDirection: 'column', background: '#0b1120', overflow: 'hidden' }}>
              <div
                ref={vncContainerRef}
                className="vnc-canvas-host"
                style={{
                  overflow: scaleViewport ? 'hidden' : 'auto',
                }}
              />

              {/* Error / Disconnected Overlay for NoVNC (Solid dark backdrop, no blur) */}
              {(vncStatus === 'ERROR' || vncStatus === 'DISCONNECTED') && (
                <div
                  role="alert"
                  style={{
                    position: 'absolute',
                    inset: 0,
                    background: 'rgba(11, 17, 32, 0.94)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    padding: '24px',
                    zIndex: 25,
                  }}
                >
                  <div
                    style={{
                      maxWidth: '440px',
                      width: '100%',
                      background: '#111827',
                      border: '1px solid #334155',
                      borderTop: '3px solid #be123c',
                      borderRadius: '6px',
                      padding: '22px',
                      textAlign: 'center',
                    }}
                  >
                    <h3 style={{ color: '#f8fafc', fontSize: '1.02rem', fontWeight: 700, marginBottom: '6px' }}>
                      {vncStatus === 'ERROR' ? 'Gagal Terhubung ke Layar VNC' : 'Sesi Layar VNC Terputus'}
                    </h3>
                    <p style={{ color: '#cbd5e1', fontSize: '0.84rem', lineHeight: 1.5, marginBottom: '18px' }}>
                      {vncError || 'Sesi VNC telah berakhir. Pastikan VM dalam kondisi RUNNING lalu coba hubungkan ulang.'}
                    </p>
                    <div style={{ display: 'flex', justifyContent: 'center', gap: '10px', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        onClick={handleReconnectVNC}
                        className="btn btn-primary btn-sm"
                        style={{ padding: '7px 14px', fontSize: '0.82rem' }}
                      >
                        Hubungkan Ulang VNC
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveTab('terminal')}
                        className="btn btn-sm"
                        style={{ ...TOOLBAR_BTN_STYLE, padding: '7px 14px', fontSize: '0.82rem' }}
                      >
                        Buka Web Shell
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
              aria-label={`Terminal konsol ${vm.name}`}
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
