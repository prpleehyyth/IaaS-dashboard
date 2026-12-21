import React, { useState, useEffect } from 'react';
import { X } from 'lucide-react';
import { api } from '../api/client';

const extractIsoVersion = (filename) => {
  if (!filename) return null;
  const match = filename.match(/\b(\d{1,4}(\.\d+)+|\b20\d{2}\b)/);
  return match ? match[0] : null;
};

const OS_OPTIONS = [
  'Ubuntu',
  'Debian',
  'Rocky Linux',
  'Alpine Linux',
  'Arch Linux',
  'Windows Server',
  'Custom / Other Linux'
];

export default function RebuildVMModal({ vm, onClose, onRebuildSuccess }) {
  const getInitialOsType = (currentOs) => {
    if (!currentOs) return 'Ubuntu';
    const lower = currentOs.toLowerCase();
    if (lower.includes('ubuntu')) return 'Ubuntu';
    if (lower.includes('debian')) return 'Debian';
    if (lower.includes('rocky') || lower.includes('rhel') || lower.includes('centos')) return 'Rocky Linux';
    if (lower.includes('alpine')) return 'Alpine Linux';
    if (lower.includes('arch')) return 'Arch Linux';
    if (lower.includes('win')) return 'Windows Server';
    return OS_OPTIONS.includes(currentOs) ? currentOs : 'Ubuntu';
  };

  const [osType, setOsType] = useState(() => getInitialOsType(vm?.os_type));
  const [isoList, setIsoList] = useState([]);
  const [selectedIso, setSelectedIso] = useState('');
  const [filterByOS, setFilterByOS] = useState(true);
  const [startAfter, setStartAfter] = useState(true);
  const [isLoadingIsos, setIsLoadingIsos] = useState(false);
  const [isoError, setIsoError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && !isSubmitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, isSubmitting]);

  const filteredIsoList = React.useMemo(() => {
    if (!isoList || isoList.length === 0) return [];
    if (!filterByOS) return isoList;

    const osLower = (osType || '').toLowerCase();
    let keyword = '';
    if (osLower.includes('ubuntu')) keyword = 'ubuntu';
    else if (osLower.includes('debian')) keyword = 'debian';
    else if (osLower.includes('alpine')) keyword = 'alpine';
    else if (osLower.includes('rocky') || osLower.includes('rhel') || osLower.includes('centos')) keyword = 'rocky';
    else if (osLower.includes('arch')) keyword = 'arch';
    else if (osLower.includes('win')) keyword = 'win';

    if (!keyword) return isoList;

    return isoList.filter((iso) => {
      const name = (iso.filename || '').toLowerCase();
      const vol = (iso.volid || '').toLowerCase();
      if (keyword === 'rocky') {
        return name.includes('rocky') || name.includes('rhel') || name.includes('centos') ||
               vol.includes('rocky') || vol.includes('rhel') || vol.includes('centos');
      }
      return name.includes(keyword) || vol.includes(keyword);
    });
  }, [isoList, osType, filterByOS]);

  useEffect(() => {
    if (!vm) return;
    const loadISOs = async () => {
      setIsLoadingIsos(true);
      setIsoError('');
      try {
        const isos = await api.getClusterISOs(vm.cluster_id, vm.node_id);
        setIsoList(isos || []);
      } catch (err) {
        console.warn('Failed to load cluster ISOs:', err);
        setIsoError('Daftar ISO cluster gagal dimuat. Anda tetap dapat menggunakan image default.');
      } finally {
        setIsLoadingIsos(false);
      }
    };
    loadISOs();
  }, [vm]);

  useEffect(() => {
    if (filteredIsoList.length > 0) {
      if (!selectedIso || !filteredIsoList.some(i => i.volid === selectedIso)) {
        setSelectedIso(filteredIsoList[0].volid);
      }
    } else if (filterByOS && isoList.length > 0) {
      setSelectedIso('');
    }
  }, [filteredIsoList, filterByOS]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!osType) {
      setError('Pilih sistem operasi target.');
      return;
    }

    setError('');
    setIsSubmitting(true);
    try {
      await api.rebuildVM(vm.id, {
        os_type: osType,
        iso_image: selectedIso || '',
        start_after: startAfter,
      });
      onRebuildSuccess(`Instalasi ulang OS untuk '${vm.name}' berhasil diinisialisasi.`);
      onClose();
    } catch (err) {
      setError(err.message || 'Gagal melakukan instalasi ulang OS');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="modal-overlay">
      <div
        className="modal-content"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rebuild-vm-title"
        style={{ maxWidth: '540px' }}
      >
        <div className="modal-header">
          <div>
            <h2 id="rebuild-vm-title" style={{ fontSize: '1.08rem', fontWeight: 700, color: 'var(--text-main)' }}>
              Instalasi Ulang OS (Rebuild)
            </h2>
            <p style={{ fontSize: '0.8rem', color: 'var(--text-dim)', marginTop: '2px' }}>
              Target VM: <strong style={{ color: 'var(--text-main)' }}>{vm?.name}</strong> (Node: {vm?.node_name || vm?.node_id})
            </p>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onClose}
            disabled={isSubmitting}
            style={{ padding: '6px', minWidth: '34px', minHeight: '34px' }}
            title="Tutup"
            aria-label="Tutup dialog instalasi ulang OS"
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
          <div className="modal-body">
            {/* Warning Notice */}
            <div
              role="note"
              style={{
                background: '#fffbeb',
                border: '1px solid #fde68a',
                borderTop: '2px solid #b45309',
                borderRadius: '4px',
                padding: '10px 12px',
                marginBottom: '16px',
                fontSize: '0.81rem',
                color: '#92400e',
                lineHeight: 1.45
              }}
            >
              <strong>Perhatian:</strong> Rebuild akan mematikan VM yang sedang aktif dan memasang media instalasi baru ke boot drive. Data sistem operasi sebelumnya akan diatur ulang.
            </div>

            {/* Current Specs Summary Strip (Hairline-separated, flat) */}
            <div style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, 1fr)',
              gap: '12px',
              padding: '10px 0',
              borderTop: '1px solid var(--border-subtle)',
              borderBottom: '1px solid var(--border-subtle)',
              marginBottom: '16px'
            }}>
              <div>
                <div style={{ fontSize: '0.73rem', color: 'var(--text-dim)', fontWeight: 500 }}>CPU</div>
                <div style={{ fontSize: '0.88rem', fontWeight: 600, color: 'var(--text-main)', marginTop: '2px' }}>{vm?.cpu_cores} vCPU</div>
              </div>
              <div>
                <div style={{ fontSize: '0.73rem', color: 'var(--text-dim)', fontWeight: 500 }}>RAM</div>
                <div style={{ fontSize: '0.88rem', fontWeight: 600, color: 'var(--text-main)', marginTop: '2px' }}>{Math.round((vm?.ram_mb || 0) / 1024)} GB</div>
              </div>
              <div>
                <div style={{ fontSize: '0.73rem', color: 'var(--text-dim)', fontWeight: 500 }}>Disk</div>
                <div style={{ fontSize: '0.88rem', fontWeight: 600, color: 'var(--text-main)', marginTop: '2px' }}>{vm?.disk_gb} GB</div>
              </div>
            </div>

            {error && (
              <div className="error-banner" role="alert" style={{ marginBottom: '16px' }}>
                <span>{error}</span>
              </div>
            )}

            {/* Target OS Selection */}
            <div className="form-group">
              <label htmlFor="rebuild-os-select" className="form-label">Sistem Operasi Target</label>
              <select
                id="rebuild-os-select"
                className="form-select"
                value={osType}
                onChange={(e) => setOsType(e.target.value)}
                disabled={isSubmitting}
              >
                {OS_OPTIONS.map((os) => (
                  <option key={os} value={os}>{os}</option>
                ))}
              </select>
            </div>

            {/* ISO Image Selection */}
            <div className="form-group">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '5px', gap: '8px' }}>
                <label htmlFor="rebuild-iso-select" className="form-label" style={{ marginBottom: 0 }}>
                  Media Instalasi ISO (Pilih Versi)
                </label>
                {isLoadingIsos && (
                  <span style={{ fontSize: '0.75rem', color: 'var(--navy-primary)', fontWeight: 500 }}>
                    Memuat ISO cluster...
                  </span>
                )}
              </div>

              <select
                id="rebuild-iso-select"
                className="form-select"
                value={selectedIso}
                onChange={(e) => setSelectedIso(e.target.value)}
                disabled={isSubmitting || isLoadingIsos}
              >
                {filteredIsoList.length === 0 ? (
                  <option value="">Gunakan image default cloud / Network installer</option>
                ) : (
                  <>
                    <option value="">Gunakan image default cloud</option>
                    {filteredIsoList.map((iso) => {
                      const version = extractIsoVersion(iso.filename);
                      return (
                        <option key={iso.volid} value={iso.volid}>
                          {iso.filename} {version ? `(Versi ${version}, ${iso.size_gb} GB - ${iso.storage})` : `(${iso.size_gb} GB - ${iso.storage})`}
                        </option>
                      );
                    })}
                  </>
                )}
              </select>

              {isoError && (
                <div style={{ fontSize: '0.75rem', color: 'var(--accent-rose)', marginTop: '6px' }}>
                  {isoError}
                </div>
              )}

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: '6px', gap: '8px', flexWrap: 'wrap' }}>
                <div style={{ fontSize: '0.75rem', color: selectedIso ? 'var(--accent-emerald)' : 'var(--text-dim)' }}>
                  {selectedIso
                    ? `Media installer ISO ${osType} siap di-boot.`
                    : (filteredIsoList.length === 0
                        ? `Tidak ditemukan ISO khusus ${osType} pada cluster.`
                        : 'Pilih file ISO untuk menentukan versi sistem operasi yang akan dipasang.')}
                </div>

                {isoList.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setFilterByOS(!filterByOS)}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: 'var(--navy-primary)',
                      fontSize: '0.75rem',
                      fontWeight: 600,
                      textDecoration: 'underline',
                      padding: 0
                    }}
                  >
                    {filterByOS ? `Tampilkan Semua ISO (${isoList.length})` : `Filter Khusus ${osType} (${filteredIsoList.length})`}
                  </button>
                )}
              </div>
            </div>

            {/* Auto Boot Option (Hairline-separated, flat) */}
            <label
              htmlFor="rebuild-auto-boot"
              style={{
                paddingTop: '14px',
                borderTop: '1px solid var(--border-subtle)',
                display: 'flex',
                alignItems: 'flex-start',
                justifyContent: 'space-between',
                gap: '12px',
                marginTop: '6px'
              }}
            >
              <div>
                <div style={{ fontSize: '0.84rem', fontWeight: 600, color: 'var(--text-main)' }}>
                  Nyalakan VM Otomatis Setelah Rebuild
                </div>
                <div style={{ fontSize: '0.76rem', color: 'var(--text-dim)', marginTop: '2px' }}>
                  Boot VM langsung ke installer OS setelah konfigurasi media selesai.
                </div>
              </div>
              <input
                id="rebuild-auto-boot"
                type="checkbox"
                checked={startAfter}
                onChange={(e) => setStartAfter(e.target.checked)}
                disabled={isSubmitting}
                style={{ width: '17px', height: '17px', marginTop: '2px', flexShrink: 0 }}
              />
            </label>
          </div>

          <div className="modal-footer">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onClose}
              disabled={isSubmitting}
            >
              Batal
            </button>
            <button
              type="submit"
              className="btn btn-primary btn-sm"
              disabled={isSubmitting}
            >
              {isSubmitting ? 'Memproses Rebuild...' : 'Mulai Instalasi Ulang OS'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
