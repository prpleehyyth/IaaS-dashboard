import React, { useState, useEffect, useRef } from 'react';
import { X, RefreshCw } from 'lucide-react';
import { api } from '../api/client';

export default function VMResourceModal({ vm, onClose }) {
  const [telemetry, setTelemetry] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [history, setHistory] = useState([]);
  const [activeMetricTab, setActiveMetricTab] = useState('all'); // 'all' | 'cpu' | 'ram'
  const prevNetRef = useRef({ in: 0, out: 0, time: Date.now() });
  const [netRates, setNetRates] = useState({ rxRate: 0, txRate: 0 });

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  // Reset telemetry history when switching VM (no synthetic baseline data)
  useEffect(() => {
    setTelemetry(null);
    setHistory([]);
    setNetRates({ rxRate: 0, txRate: 0 });
    prevNetRef.current = { in: 0, out: 0, time: Date.now() };
    setLoading(true);
    setError('');
  }, [vm?.id]);

  const fetchTelemetry = async () => {
    if (!vm) return;
    try {
      const data = await api.getVMTelemetry(vm.id);
      setTelemetry(data);
      setError('');

      const now = Date.now();
      const elapsedSec = (now - prevNetRef.current.time) / 1000;
      if (elapsedSec > 0 && prevNetRef.current.in > 0) {
        const rxDiff = Math.max(0, (data.net_in_bytes || 0) - prevNetRef.current.in);
        const txDiff = Math.max(0, (data.net_out_bytes || 0) - prevNetRef.current.out);
        setNetRates({
          rxRate: Math.round(rxDiff / elapsedSec / 1024),
          txRate: Math.round(txDiff / elapsedSec / 1024),
        });
      }
      prevNetRef.current = { in: data.net_in_bytes || 0, out: data.net_out_bytes || 0, time: now };

      const timeLabel = new Date().toTimeString().slice(0, 8);
      const isRunning = vm.status === 'RUNNING';
      const newPoint = {
        time: timeLabel,
        cpu: isRunning ? Math.round(data.cpu_usage_pct || 0) : 0,
        ram: isRunning ? Math.round(data.ram_usage_pct || 0) : 0,
        rx: data.net_in_bytes || 0,
        tx: data.net_out_bytes || 0,
      };

      setHistory(prev => {
        const next = [...prev, newPoint];
        return next.slice(-20);
      });
    } catch (err) {
      console.warn('Telemetry fetch error:', err);
      setError(err.message || 'Gagal memuat telemetri resource VM');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTelemetry();
    if (!autoRefresh) return undefined;
    const interval = setInterval(fetchTelemetry, 3500);
    return () => clearInterval(interval);
  }, [vm, autoRefresh]);

  const isRunning = vm?.status === 'RUNNING';
  const hasTelemetry = telemetry !== null;
  const cpuPct = hasTelemetry ? (telemetry.cpu_usage_pct || 0) : 0;
  const ramPct = hasTelemetry ? (telemetry.ram_usage_pct || 0) : 0;
  const diskPct = hasTelemetry ? (telemetry.disk_usage_pct || 0) : 0;

  const formatUptime = (seconds) => {
    if (!hasTelemetry && loading) return 'Memuat...';
    if (!hasTelemetry) return '-';
    if (!seconds || seconds <= 0) return 'Nonaktif / Stopped';
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;
    if (hrs > 0) return `${hrs} jam ${mins} mnt ${secs} dtk`;
    if (mins > 0) return `${mins} mnt ${secs} dtk`;
    return `${secs} detik`;
  };

  const formatBytes = (bytes) => {
    if (!hasTelemetry) return '-';
    if (!bytes || bytes <= 0) return '0 KB';
    if (bytes >= 1024 * 1024 * 1024) return (bytes / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
    if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
    return (bytes / 1024).toFixed(0) + ' KB';
  };

  const renderRadialGauge = (pct, color, size = 96, strokeWidth = 8, label = '', isAvailable = true) => {
    const radius = (size - strokeWidth) / 2;
    const circumference = 2 * Math.PI * radius;
    const validPct = isAvailable ? Math.max(0, Math.min(100, pct)) : 0;
    const offset = circumference - (validPct / 100) * circumference;

    return (
      <div style={{ position: 'relative', width: size, height: size, margin: '8px auto', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <svg
          width={size}
          height={size}
          role="img"
          aria-label={isAvailable ? `${label}: ${validPct.toFixed(1)}%` : `${label}: belum tersedia`}
          style={{ transform: 'rotate(-90deg)' }}
        >
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="transparent"
            stroke="#dce2ea"
            strokeWidth={strokeWidth}
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="transparent"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeDasharray={circumference}
            strokeDashoffset={offset}
            strokeLinecap="round"
            style={{ transition: 'stroke-dashoffset 0.5s ease' }}
          />
        </svg>
        <div style={{ position: 'absolute', textAlign: 'center', pointerEvents: 'none' }}>
          <div style={{ fontSize: '1.15rem', fontWeight: 700, color: 'var(--text-main)', lineHeight: 1.1 }}>
            {!isAvailable ? '-' : (pct > 100 ? `${pct}%` : `${validPct.toFixed(1)}%`)}
          </div>
          {label && (
            <div style={{ fontSize: '0.68rem', color: 'var(--text-dim)', fontWeight: 600, marginTop: '2px' }}>
              {label}
            </div>
          )}
        </div>
      </div>
    );
  };

  const renderAreaChart = (data, dataKey, strokeColor, gradientId, chartLabel, yMax = 100, unit = '%') => {
    const svgWidth = 620;
    const svgHeight = 148;
    const padTop = 14;
    const padBottom = 26;
    const padLeft = 42;
    const padRight = 14;
    const chartW = svgWidth - padLeft - padRight;
    const chartH = svgHeight - padTop - padBottom;

    if (!data || data.length < 2) {
      return (
        <div style={{ height: 112, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-dim)', fontSize: '0.82rem' }}>
          {loading
            ? 'Memuat data telemetri...'
            : 'Menunggu sampel telemetri berikutnya untuk membentuk grafik tren...'}
        </div>
      );
    }

    let maxVal = yMax;
    data.forEach(d => {
      if (d[dataKey] > maxVal) maxVal = Math.ceil(d[dataKey] * 1.15);
    });

    const coords = data.map((d, idx) => {
      const x = padLeft + (idx / (data.length - 1)) * chartW;
      const normalized = Math.max(0, Math.min(maxVal, d[dataKey]));
      const y = padTop + chartH - (normalized / maxVal) * chartH;
      return { x, y, val: d[dataKey], time: d.time };
    });

    let pathD = `M ${coords[0].x} ${coords[0].y}`;
    for (let i = 1; i < coords.length; i++) {
      const prev = coords[i - 1];
      const curr = coords[i];
      const cx = (prev.x + curr.x) / 2;
      pathD += ` C ${cx} ${prev.y}, ${cx} ${curr.y}, ${curr.x} ${curr.y}`;
    }

    const areaD = `${pathD} L ${coords[coords.length - 1].x} ${padTop + chartH} L ${coords[0].x} ${padTop + chartH} Z`;
    const lastCoord = coords[coords.length - 1];

    return (
      <div style={{ width: '100%', overflowX: 'auto' }}>
        <svg
          viewBox={`0 0 ${svgWidth} ${svgHeight}`}
          role="img"
          aria-label={`Grafik tren ${chartLabel}`}
          style={{ width: '100%', height: 'auto', display: 'block' }}
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={strokeColor} stopOpacity="0.16" />
              <stop offset="100%" stopColor={strokeColor} stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {[0, 25, 50, 75, 100].map(pct => {
            const y = padTop + chartH - (pct / 100) * chartH;
            return (
              <g key={pct}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={svgWidth - padRight}
                  y2={y}
                  stroke="#dce2ea"
                  strokeDasharray="3 3"
                  strokeWidth="1"
                />
                <text
                  x={padLeft - 8}
                  y={y + 3}
                  textAnchor="end"
                  fill="#4b5563"
                  fontSize="9.5"
                  fontWeight="600"
                >
                  {Math.round((pct / 100) * maxVal)}{unit}
                </text>
              </g>
            );
          })}

          <path d={areaD} fill={`url(#${gradientId})`} />

          <path
            d={pathD}
            fill="none"
            stroke={strokeColor}
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          <circle
            cx={lastCoord.x}
            cy={lastCoord.y}
            r="3.5"
            fill="#ffffff"
            stroke={strokeColor}
            strokeWidth="2"
          />

          {coords
            .filter((_, idx) => idx % Math.ceil(coords.length / 5) === 0 || idx === coords.length - 1)
            .map((c, i) => (
              <text
                key={i}
                x={c.x}
                y={svgHeight - 6}
                textAnchor="middle"
                fill="#4b5563"
                fontSize="9.5"
                fontWeight="500"
              >
                {c.time}
              </text>
            ))}
        </svg>
      </div>
    );
  };

  return (
    <div className="modal-overlay">
      <div
        className="modal-content"
        role="dialog"
        aria-modal="true"
        aria-labelledby="resource-modal-title"
        style={{ maxWidth: '780px', width: '95%' }}
      >
        {/* Header */}
        <div className="modal-header">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <h2 id="resource-modal-title" style={{ fontSize: '1.08rem', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
                Monitor Resource VM
              </h2>
              <span className={`status-dot ${isRunning ? 'running' : 'stopped'}`} aria-hidden="true" />
              <span style={{ fontSize: '0.78rem', fontWeight: 600, color: isRunning ? 'var(--accent-emerald)' : 'var(--text-dim)' }}>
                {vm?.status}
              </span>
            </div>
            <p style={{ fontSize: '0.8rem', color: 'var(--text-dim)', marginTop: '2px' }}>
              <strong style={{ color: 'var(--text-main)' }}>{vm?.name}</strong>, Node {vm?.node_name || vm?.node_id} ({vm?.hypervisor_type})
            </p>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onClose}
            style={{ padding: '6px', minWidth: '34px', minHeight: '34px' }}
            title="Tutup Monitor"
            aria-label="Tutup monitor resource"
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        <div className="modal-body">
          {error && (
            <div className="error-banner" role="alert" style={{ marginBottom: '16px' }}>
              <span>{error}</span>
            </div>
          )}

          {/* Top Operational Telemetry Strip (Flat, zero nested cards) */}
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))',
            gap: '20px',
            paddingBottom: '18px',
            borderBottom: '1px solid var(--border-subtle)',
            marginBottom: '18px'
          }}>
            {/* 1. CPU */}
            <div style={{ textAlign: 'center' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
                <span style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-main)' }}>
                  Penggunaan CPU
                </span>
                {cpuPct > 80 && (
                  <span style={{ fontSize: '0.73rem', fontWeight: 600, color: 'var(--accent-rose)' }}>
                    Beban tinggi
                  </span>
                )}
              </div>

              {renderRadialGauge(
                isRunning ? cpuPct : 0,
                cpuPct > 80 ? '#991b1b' : '#0b3d91',
                96,
                8,
                'vCPU',
                hasTelemetry || !isRunning
              )}

              <div style={{ fontSize: '0.76rem', color: 'var(--text-dim)' }}>
                Alokasi: <strong style={{ color: 'var(--text-main)' }}>{vm?.cpu_cores} vCPU</strong>
              </div>
            </div>

            {/* 2. RAM */}
            <div style={{ textAlign: 'center' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
                <span style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-main)' }}>
                  Penggunaan RAM
                </span>
                <span style={{ fontSize: '0.74rem', fontWeight: 600, color: ramPct > 85 ? 'var(--accent-rose)' : 'var(--text-muted)' }}>
                  {!hasTelemetry && isRunning ? '-' : (isRunning ? `${telemetry?.ram_usage_mb || 0} MB` : '0 MB')}
                </span>
              </div>

              {renderRadialGauge(
                isRunning ? ramPct : 0,
                ramPct > 85 ? '#991b1b' : '#334155',
                96,
                8,
                'RAM',
                hasTelemetry || !isRunning
              )}

              <div style={{ fontSize: '0.76rem', color: 'var(--text-dim)' }}>
                Kapasitas: <strong style={{ color: 'var(--text-main)' }}>{vm?.ram_mb} MB ({Math.round((vm?.ram_mb || 0) / 1024)} GB)</strong>
              </div>
            </div>

            {/* 3. Storage & Network */}
            <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                  <span style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-main)' }}>
                    Kapasitas Disk
                  </span>
                  <strong style={{ fontSize: '0.84rem', color: 'var(--text-main)' }}>
                    {hasTelemetry ? `${diskPct}%` : '-'}
                  </strong>
                </div>

                <div style={{ width: '100%', height: '6px', background: '#e5eaf0', borderRadius: '2px', overflow: 'hidden', marginBottom: '6px' }}>
                  <div style={{
                    width: `${Math.min(diskPct, 100)}%`,
                    height: '100%',
                    background: 'var(--navy-primary)',
                    borderRadius: '2px'
                  }} />
                </div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
                  {telemetry?.disk_usage_gb !== undefined
                    ? `${telemetry.disk_usage_gb} GB terpakai dari ${vm?.disk_gb} GB`
                    : `Alokasi disk ${vm?.disk_gb} GB`}
                </div>
              </div>

              <div style={{ paddingTop: '12px', marginTop: '12px', borderTop: '1px solid var(--border-subtle)' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                  <span style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-main)' }}>
                    Lalu Lintas Jaringan
                  </span>
                  <span style={{ fontSize: '0.74rem', color: isRunning ? 'var(--accent-emerald)' : 'var(--text-dim)', fontWeight: 600 }}>
                    {isRunning ? 'Terhubung' : 'Offline'}
                  </span>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                  <div>
                    <div style={{ fontSize: '0.72rem', color: 'var(--text-dim)' }}>Masuk (RX)</div>
                    <div style={{ fontSize: '0.86rem', fontWeight: 600, color: 'var(--text-main)', marginTop: '2px' }}>
                      {formatBytes(telemetry?.net_in_bytes)}
                    </div>
                    {netRates.rxRate > 0 && (
                      <div style={{ fontSize: '0.71rem', color: 'var(--text-dim)' }}>{netRates.rxRate} KB/s</div>
                    )}
                  </div>
                  <div>
                    <div style={{ fontSize: '0.72rem', color: 'var(--text-dim)' }}>Keluar (TX)</div>
                    <div style={{ fontSize: '0.86rem', fontWeight: 600, color: 'var(--text-main)', marginTop: '2px' }}>
                      {formatBytes(telemetry?.net_out_bytes)}
                    </div>
                    {netRates.txRate > 0 && (
                      <div style={{ fontSize: '0.71rem', color: 'var(--text-dim)' }}>{netRates.txRate} KB/s</div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Live Trend Chart Section (Flat, zero nested panel) */}
          <div style={{ paddingBottom: '16px', borderBottom: '1px solid var(--border-subtle)', marginBottom: '14px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px', flexWrap: 'wrap', gap: '10px' }}>
              <h3 style={{ fontSize: '0.94rem', fontWeight: 600, color: 'var(--text-main)', margin: 0 }}>
                Tren Penggunaan Real-Time
              </h3>

              <div className="filter-chip-group" role="tablist" aria-label="Pilih metrik grafik">
                {[
                  { id: 'all', label: 'CPU & RAM' },
                  { id: 'cpu', label: 'CPU' },
                  { id: 'ram', label: 'RAM' },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={activeMetricTab === tab.id}
                    className={`filter-chip ${activeMetricTab === tab.id ? 'active' : ''}`}
                    onClick={() => setActiveMetricTab(tab.id)}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Chart Legend */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '16px', marginBottom: '8px', fontSize: '0.78rem', flexWrap: 'wrap' }}>
              {(activeMetricTab === 'all' || activeMetricTab === 'cpu') && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <span style={{ width: '12px', height: '3px', background: '#0b3d91', borderRadius: '1px', display: 'inline-block' }} aria-hidden="true" />
                  <span style={{ color: 'var(--text-muted)' }}>CPU:</span>
                  <strong style={{ color: 'var(--navy-primary)' }}>
                    {!hasTelemetry && isRunning ? '-' : (isRunning ? `${cpuPct}%` : '0%')}
                  </strong>
                </div>
              )}
              {(activeMetricTab === 'all' || activeMetricTab === 'ram') && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <span style={{ width: '12px', height: '3px', background: '#334155', borderRadius: '1px', display: 'inline-block' }} aria-hidden="true" />
                  <span style={{ color: 'var(--text-muted)' }}>RAM:</span>
                  <strong style={{ color: 'var(--text-main)' }}>
                    {!hasTelemetry && isRunning ? '-' : (isRunning ? `${ramPct}%` : '0%')}
                  </strong>
                </div>
              )}
              <span style={{ marginLeft: 'auto', fontSize: '0.74rem', color: 'var(--text-dim)' }}>
                Interval sampling: 3,5 detik
              </span>
            </div>

            {activeMetricTab === 'cpu' && (
              renderAreaChart(history, 'cpu', '#0b3d91', 'cpuGrad', 'CPU', Math.max(100, Math.ceil(cpuPct * 1.1)), '%')
            )}
            {activeMetricTab === 'ram' && (
              renderAreaChart(history, 'ram', '#334155', 'ramGrad', 'RAM', 100, '%')
            )}
            {activeMetricTab === 'all' && (
              <div>
                {renderAreaChart(history, 'cpu', '#0b3d91', 'cpuCombinedGrad', 'CPU', Math.max(100, Math.ceil(cpuPct * 1.1)), '%')}
                <div style={{ marginTop: '10px', paddingTop: '10px', borderTop: '1px solid var(--border-subtle)' }}>
                  {renderAreaChart(history, 'ram', '#334155', 'ramCombinedGrad', 'RAM', 100, '%')}
                </div>
              </div>
            )}
          </div>

          {/* Uptime & Refresh Control Bar (Flat) */}
          <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '12px'
          }}>
            <div>
              <div style={{ fontSize: '0.73rem', color: 'var(--text-dim)', fontWeight: 500 }}>Uptime Sistem</div>
              <div style={{ fontSize: '0.86rem', fontWeight: 600, color: 'var(--text-main)', marginTop: '2px' }}>
                {formatUptime(telemetry?.uptime_seconds)}
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <label
                htmlFor="resource-auto-refresh"
                style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.8rem', color: 'var(--text-muted)' }}
              >
                <input
                  id="resource-auto-refresh"
                  type="checkbox"
                  checked={autoRefresh}
                  onChange={(e) => setAutoRefresh(e.target.checked)}
                />
                <span>Pembaruan otomatis (3,5 dtk)</span>
              </label>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={fetchTelemetry}
                disabled={loading}
                style={{ padding: '6px', minWidth: '34px', minHeight: '34px' }}
                title="Perbarui telemetri sekarang"
                aria-label="Perbarui telemetri sekarang"
              >
                <RefreshCw size={14} className={loading ? 'spin' : ''} aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="modal-footer">
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>
            Tutup Monitor
          </button>
        </div>
      </div>
    </div>
  );
}
