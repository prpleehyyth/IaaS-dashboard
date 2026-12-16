import React, { useState, useEffect, useMemo } from 'react';
import { 
  X, 
  Server, 
  Cpu, 
  Database, 
  HardDrive, 
  AlertCircle, 
  Disc, 
  RefreshCw, 
  Network, 
  Shield, 
  Layers, 
  Check, 
  ChevronRight, 
  ChevronLeft, 
  CheckCircle2, 
  Sliders, 
  CheckCircle,
  Receipt
} from 'lucide-react';
import { api } from '../api/client';
import { 
  MASTER_RATES,
  TIER_DEFINITIONS,
  getTierDefinition,
  calculateBackupAddonCost,
  formatCurrencyIDR 
} from '../constants/pricingCatalog';

export const extractIsoVersion = (filename) => {
  if (!filename) return null;
  // Match version patterns like 26.04, 24.04.1, 12.5.0, 3.19.1, 9.3, 2022, 2019, etc.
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

// 3 Sizing Options: Kecil, Besar, dan Full Custom (Master Rate Card)
const SIZING_OPTIONS = [
  {
    key: 'TIER_KECIL',
    name: 'Tier Kecil',
    badge: '2 vCPU, 4 GB RAM, 260 GB',
    desc: 'Untuk aplikasi ringan, web service, dan layanan utilitas.',
    color: '#0b3d91',
    bg: '#eef4fc',
    border: '#c5d9f5',
    isCustom: false,
    cpu: 2,
    ram: 4,
    disk: 260,
    rates: MASTER_RATES,
  },
  {
    key: 'TIER_BESAR',
    name: 'Tier Besar',
    badge: '8 vCPU, 64 GB RAM, 700 GB',
    desc: 'Untuk database produksi, ERP, dan beban kerja tinggi.',
    color: '#0b3d91',
    bg: '#eef4fc',
    border: '#c5d9f5',
    isCustom: false,
    cpu: 8,
    ram: 64,
    disk: 700,
    rates: MASTER_RATES,
  },
  {
    key: 'CUSTOM',
    name: 'Full Custom',
    badge: '1-32 vCPU, 1-64 GB RAM, 10-500 GB',
    desc: 'Atur sendiri alokasi vCPU, RAM, dan kapasitas disk sesuai Master Rate Card.',
    color: '#0b3d91',
    bg: '#eef4fc',
    border: '#c5d9f5',
    isCustom: true,
    cpu: 4,
    ram: 8,
    disk: 250,
    rates: MASTER_RATES,
  }
];

const STEPS = [
  { id: 1, title: 'Paket & Spesifikasi', shortTitle: 'Paket Tier', icon: Layers },
  { id: 2, title: 'Identitas & Lokasi', shortTitle: 'Identitas', icon: Server },
  { id: 3, title: 'OS & Boot Media', shortTitle: 'OS & Boot', icon: Disc },
  { id: 4, title: 'Jaringan, VLAN & Backup Add-On', shortTitle: 'Jaringan & Backup', icon: Network },
  { id: 5, title: 'Review & Konfirmasi', shortTitle: 'Review', icon: CheckCircle2 }
];

export default function CreateVMModal({ clusters, onClose, onCreate }) {
  // Stepper state
  const [currentStep, setCurrentStep] = useState(1);

  // Step 1: 3 Sizing Options (Kecil, Besar, Full Custom)
  const [activeTierKey, setActiveTierKey] = useState('TIER_KECIL');
  const [cpuCores, setCpuCores] = useState(2);
  const [ramGB, setRamGB] = useState(4);
  const [diskGB, setDiskGB] = useState(260);
  // Custom specs state for Full Custom
  const [customCpu, setCustomCpu] = useState(4);
  const [customRam, setCustomRam] = useState(8);
  const [customDisk, setCustomDisk] = useState(250);
  const [customRateBasis, setCustomRateBasis] = useState('MASTER_RATE');

  // Step 2: Placement & Identification
  const [name, setName] = useState('');
  const [selectedClusterId, setSelectedClusterId] = useState(clusters[0]?.id || '');
  const [selectedNodeId, setSelectedNodeId] = useState(clusters[0]?.nodes?.[0]?.id || '');

  // Step 3: OS & ISO
  const [osType, setOsType] = useState('Ubuntu');
  const [isoList, setIsoList] = useState([]);
  const [selectedIso, setSelectedIso] = useState('');
  const [isLoadingIsos, setIsLoadingIsos] = useState(false);
  const [filterByOS, setFilterByOS] = useState(true);

  // Step 4: Network & VLAN Configuration (802.1Q)
  const [noNetwork, setNoNetwork] = useState(false);
  const [networkBridge, setNetworkBridge] = useState('vmbr0');
  const [vlanTag, setVlanTag] = useState('');
  const [networkModel, setNetworkModel] = useState('virtio');
  const [firewall, setFirewall] = useState(true);
  const [macAddress, setMacAddress] = useState('');

  // Backup Add-On (Warm / Cold: Proxmox PBS / VMware NetApp or Veeam)
  const [backupMode, setBackupMode] = useState('NONE'); // 'NONE' | 'WARM' | 'COLD'
  const [backupProvider, setBackupProvider] = useState('NETAPP'); // 'NETAPP' | 'VEEAM' (for VMware; Proxmox always PBS)
  const [backupQuotaGB, setBackupQuotaGB] = useState(50);
  const [backupSchedule, setBackupSchedule] = useState('DAILY');
  const [createInitialBackup, setCreateInitialBackup] = useState(true);

  // Status & Validation states
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [stepError, setStepError] = useState('');

  const selectedCluster = clusters.find(c => c.id === selectedClusterId);
  const availableNodes = selectedCluster?.nodes || [];

  // Active Tier / Sizing Definition
  const activeTierDef = useMemo(() => {
    if (activeTierKey === 'CUSTOM') {
      const baseRates = getTierDefinition(customRateBasis).rates;
      return {
        key: 'CUSTOM',
        name: 'Full Customization',
        badge: 'Kustomisasi Penuh',
        desc: 'Konfigurasi spesifikasi hardware (vCPU, RAM, Disk) secara fleksibel sesuai Master Rate Card.',
        color: '#0b3d91',
        bg: '#eef4fc',
        border: '#c5d9f5',
        rates: baseRates,
      };
    }
    const opt = SIZING_OPTIONS.find((o) => o.key === activeTierKey);
    if (opt) return opt;
    return getTierDefinition(activeTierKey);
  }, [activeTierKey, customRateBasis]);

  // Handle Sizing / Tier selection
  const handleSelectTier = (tierKey) => {
    setActiveTierKey(tierKey);
    if (tierKey === 'CUSTOM') {
      setCpuCores(customCpu);
      setRamGB(customRam);
      setDiskGB(customDisk);
    } else {
      const opt = SIZING_OPTIONS.find(o => o.key === tierKey);
      if (opt) {
        setCpuCores(opt.cpu);
        setRamGB(opt.ram);
        setDiskGB(opt.disk);
        setBackupQuotaGB(prev => Math.max(parseInt(prev, 10) || opt.disk, opt.disk));
      }
    }
    setStepError('');
  };

  const handleCustomCpuChange = (val) => {
    const num = Math.max(1, Math.min(32, parseInt(val, 10) || 1));
    setCustomCpu(num);
    setCpuCores(num);
  };

  const handleCustomRamChange = (val) => {
    const num = Math.max(1, Math.min(64, parseInt(val, 10) || 1));
    setCustomRam(num);
    setRamGB(num);
  };

  const handleCustomDiskChange = (val) => {
    const num = Math.max(10, Math.min(500, parseInt(val, 10) || 10));
    setCustomDisk(num);
    setDiskGB(num);
    setBackupQuotaGB(prev => Math.max(parseInt(prev, 10) || num, num));
  };

  // Estimated Monthly Cost for selected resources based on Master Rate Card
  const estimatedCost = useMemo(() => {
    const tier = activeTierDef.rates || MASTER_RATES;
    const cpuCost = cpuCores * (tier.cpuMonthly || MASTER_RATES.cpuMonthly);
    const ramCost = ramGB * (tier.ramMonthly || MASTER_RATES.ramMonthly);
    const diskRate = tier.storageRates?.['STR-SSATA']?.monthly || 1100;
    const diskCost = diskGB * diskRate;
    const virtCost = cpuCores * (tier.virtMonthly || MASTER_RATES.virtMonthly);
    const manCost = tier.manCostMonthly || MASTER_RATES.manCostMonthly;
    const bwCost = tier.bandwidthMonthly || MASTER_RATES.netVlanMonthly;
    const otcSetup = tier.setupFeeOTC || MASTER_RATES.setupFeeOTC;
    const effectiveTierKey = activeTierKey === 'CUSTOM' ? customRateBasis : 'MASTER_RATE';
    const backupCalc = calculateBackupAddonCost(effectiveTierKey, selectedCluster?.type || 'PROXMOX', backupMode, parseInt(backupQuotaGB, 10) || diskGB, diskGB, backupProvider);
    const monthlyRecurring = cpuCost + ramCost + diskCost + virtCost + manCost + bwCost + backupCalc.totalMonthly;
    return {
      monthly: monthlyRecurring,
      firstMonth: monthlyRecurring + otcSetup,
      otc: otcSetup,
      otcExpected: otcSetup,
      hourly: monthlyRecurring / 730,
      backupCost: backupCalc.totalMonthly,
      backupProviderLabel: backupCalc.providerLabel,
      backupProvider: backupCalc.provider,
    };
  }, [activeTierDef, activeTierKey, customRateBasis, selectedCluster, cpuCores, ramGB, diskGB, backupMode, backupProvider, backupQuotaGB]);

  // (legacy estimator removed)
  const _unusedOldEst = useMemo(() => {
    
    const monthlyRecurring = (activeTierDef.rates.cpuMonthly || 50000);
    return {
      monthly: monthlyRecurring,
      firstMonth: monthlyRecurring,
      otc: 0,
      otcExpected: 0,
      hourly: monthlyRecurring / 730
    };
  }, [activeTierDef, cpuCores, ramGB, diskGB]);

  // Filter ISO installer according to selected OS
  const filteredIsoList = useMemo(() => {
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
      const fileName = (iso.filename || '').toLowerCase();
      const vol = (iso.volid || '').toLowerCase();
      if (keyword === 'rocky') {
        return fileName.includes('rocky') || fileName.includes('rhel') || fileName.includes('centos') ||
               vol.includes('rocky') || vol.includes('rhel') || vol.includes('centos');
      }
      return fileName.includes(keyword) || vol.includes(keyword);
    });
  }, [isoList, osType, filterByOS]);

  const selectedIsoObj = useMemo(() => {
    return isoList.find(i => i.volid === selectedIso);
  }, [isoList, selectedIso]);

  const fetchISOs = async (clusterId, nodeId) => {
    if (!clusterId) {
      setIsoList([]);
      setSelectedIso('');
      return;
    }
    setIsLoadingIsos(true);
    try {
      const isos = await api.getClusterISOs(clusterId, nodeId);
      setIsoList(isos || []);
    } catch (err) {
      console.warn('Failed to load ISO images:', err);
      setIsoList([]);
    } finally {
      setIsLoadingIsos(false);
    }
  };

  useEffect(() => {
    fetchISOs(selectedClusterId, selectedNodeId);
  }, [selectedClusterId, selectedNodeId]);

  // Auto-select matching ISO when filtered list updates or OS changes
  useEffect(() => {
    if (filteredIsoList.length > 0) {
      if (!selectedIso || !filteredIsoList.some(i => i.volid === selectedIso)) {
        setSelectedIso(filteredIsoList[0].volid);
      }
    } else if (filterByOS && isoList.length > 0) {
      setSelectedIso('');
    }
  }, [filteredIsoList, filterByOS]);

  const handleClusterChange = (newClusterId) => {
    setSelectedClusterId(newClusterId);
    const cluster = clusters.find(c => c.id === newClusterId);
    if (cluster && cluster.nodes && cluster.nodes.length > 0) {
      setSelectedNodeId(cluster.nodes[0].id);
    } else {
      setSelectedNodeId('');
    }
    if (cluster?.type === 'VMWARE') {
      if (backupProvider !== 'NETAPP' && backupProvider !== 'VEEAM') {
        setBackupProvider('NETAPP');
      }
    } else {
      setBackupProvider('PBS');
    }
  };

  // Step Validation & Navigation
  const validateStep = (step) => {
    setStepError('');
    if (step === 1) {
      if (cpuCores < 1 || ramGB < 1 || diskGB < 10) {
        setStepError('Spesifikasi hardware tidak valid. Minimal 1 vCPU, 1 GB RAM, dan 10 GB Disk.');
        return false;
      }
      return true;
    }
    if (step === 2) {
      if (!name.trim()) {
        setStepError('Nama Virtual Machine wajib diisi sebelum melanjutkan.');
        return false;
      }
      if (!selectedClusterId) {
        setStepError('Target hypervisor cluster wajib dipilih.');
        return false;
      }
      if (!selectedNodeId && availableNodes.length > 0) {
        setStepError('Target compute node wajib dipilih.');
        return false;
      }
      return true;
    }
    if (step === 3) {
      if (!osType) {
        setStepError('Silakan pilih profil sistem operasi.');
        return false;
      }
      return true;
    }
    if (step === 4) {
      if (!noNetwork && !networkBridge.trim()) {
        setStepError('Network Bridge wajib diisi (misal: vmbr0) atau aktifkan opsi "No network device".');
        return false;
      }
      return true;
    }
    return true;
  };

  const handleNext = () => {
    if (validateStep(currentStep)) {
      setCurrentStep(prev => Math.min(prev + 1, STEPS.length));
    }
  };

  const handleBack = () => {
    setStepError('');
    setCurrentStep(prev => Math.max(prev - 1, 1));
  };

  const handleJumpToStep = (targetStep) => {
    if (targetStep < currentStep) {
      setStepError('');
      setCurrentStep(targetStep);
    } else if (targetStep > currentStep) {
      for (let s = currentStep; s < targetStep; s++) {
        if (!validateStep(s)) return;
      }
      setCurrentStep(targetStep);
    }
  };

  const handleSubmit = async (e) => {
    if (e) e.preventDefault();
    setError('');
    setStepError('');

    if (!name.trim()) {
      setCurrentStep(2);
      setStepError('Nama Virtual Machine wajib diisi');
      return;
    }
    if (!selectedClusterId || !selectedNodeId) {
      setCurrentStep(2);
      setStepError('Target cluster dan compute node wajib dipilih');
      return;
    }

    setIsSubmitting(true);
    try {
      await onCreate({
        name: name.trim(),
        cluster_id: selectedClusterId,
        node_id: selectedNodeId,
        hypervisor_type: selectedCluster?.type || 'PROXMOX',
        cpu_cores: parseInt(cpuCores, 10),
        ram_mb: parseInt(ramGB, 10) * 1024,
        disk_gb: parseInt(diskGB, 10),
        os_type: osType,
        iso_image: selectedIso,
        // Network & VLAN configuration
        network_bridge: noNetwork ? 'none' : (networkBridge.trim() || 'vmbr0'),
        vlan_tag: (!noNetwork && vlanTag && parseInt(vlanTag, 10) > 0) ? parseInt(vlanTag, 10) : null,
        network_model: noNetwork ? 'none' : networkModel,
        firewall: !noNetwork ? firewall : false,
        mac_address: (!noNetwork && macAddress.trim() && macAddress.trim().toLowerCase() !== 'auto') ? macAddress.trim() : 'auto',
        // Backup Add-On (Proxmox PBS / VMware NetApp or Veeam)
        backup_mode: backupMode,
        backup_provider: backupMode === 'NONE' ? 'NONE' : (selectedCluster?.type === 'VMWARE' ? backupProvider : 'PBS'),
        backup_quota_gb: backupMode === 'NONE' ? 0 : (parseInt(backupQuotaGB, 10) || parseInt(diskGB, 10)),
        backup_schedule: backupMode === 'NONE' ? 'NONE' : backupSchedule,
        create_initial_backup: backupMode !== 'NONE' ? createInitialBackup : false,
      });
      onClose();
    } catch (err) {
      setError(err.message || 'Gagal memprovisioning virtual machine');
    } finally {
      setIsSubmitting(false);
    }
  };

  const selectedNodeObj = availableNodes.find(n => n.id === selectedNodeId);

  return (
    <div className="modal-overlay">
      <div className="modal-content" style={{ maxWidth: '760px', maxHeight: '92vh' }}>
        
        {/* Modal Header */}
        <div className="modal-header">
          <div>
            <h2 style={{ fontSize: '1.08rem', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
              Buat Virtual Machine
            </h2>
            <p style={{ fontSize: '0.8rem', color: 'var(--text-dim)', marginTop: '2px' }}>
              Provisioning pada cluster Proxmox VE atau VMware vSphere
            </p>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onClose}
            style={{ padding: '6px' }}
            title="Tutup"
            aria-label="Tutup dialog buat virtual machine"
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        {/* Flat Stepper Bar */}
        <div
          style={{
            flexShrink: 0,
            background: '#ffffff',
            borderBottom: '1px solid var(--border-subtle)',
            padding: '0 20px',
            overflowX: 'auto',
            display: 'flex',
            gap: '4px',
          }}
        >
          {STEPS.map((step) => {
            const isActive = currentStep === step.id;
            const isPassed = currentStep > step.id;
            return (
              <button
                key={step.id}
                type="button"
                onClick={() => handleJumpToStep(step.id)}
                style={{
                  padding: '10px 12px',
                  border: 'none',
                  borderBottom: isActive ? '2px solid var(--navy-primary)' : '2px solid transparent',
                  background: 'transparent',
                  fontSize: '0.8rem',
                  fontWeight: isActive ? 600 : 500,
                  color: isActive ? 'var(--navy-primary)' : isPassed ? 'var(--text-main)' : 'var(--text-dim)',
                  whiteSpace: 'nowrap',
                }}
              >
                {step.id}. {step.shortTitle}
              </button>
            );
          })}
        </div>

        {/* Modal Body */}
        <div className="modal-body">
          
          {/* Cluster Status Warning */}
          {clusters.length === 0 && (
            <div style={{ 
              background: '#fffbeb', 
              border: '1px solid #fde68a', 
              padding: '10px 14px', 
              borderRadius: '4px', 
              color: '#92400e', 
              fontSize: '0.82rem', 
              marginBottom: '16px', 
              display: 'flex', 
              alignItems: 'center', 
              gap: '8px' 
            }}>
              <AlertCircle size={16} aria-hidden="true" style={{ flexShrink: 0 }} />
              <span>
                <strong>Belum ada cluster terdaftar.</strong> Daftarkan minimal 1 cluster di menu <strong>Cluster &amp; Host</strong> terlebih dahulu.
              </span>
            </div>
          )}

          {/* Validation / API Error Banner */}
          {(error || stepError) && (
            <div className="error-banner" role="alert" style={{ marginBottom: '16px' }}>
              <AlertCircle size={15} aria-hidden="true" style={{ flexShrink: 0 }} />
              <span>{stepError || error}</span>
            </div>
          )}

          {/* ========================================================================= */}
          {/* BAGAN 1: PILIH PAKET SPESIFIKASI (3 PILIHAN)                              */}
          {/* ========================================================================= */}
          {currentStep === 1 && (
            <div>
              <div style={{ marginBottom: '14px' }}>
                <h3 style={{ fontSize: '0.95rem', fontWeight: 600, color: 'var(--text-main)', margin: 0 }}>
                  Pilih Paket Spesifikasi
                </h3>
                <p style={{ fontSize: '0.8rem', color: 'var(--text-dim)', marginTop: '3px' }}>
                  Pilih paket standar atau atur spesifikasi secara bebas melalui Full Custom.
                </p>
              </div>

              {/* Flat 3-Row Selectable List (Zero Nested Boxes) */}
              <div
                style={{
                  border: '1px solid var(--border-subtle)',
                  borderRadius: '6px',
                  overflow: 'hidden',
                  marginBottom: '16px',
                  background: '#ffffff',
                }}
              >
                {SIZING_OPTIONS.map((option, idx) => {
                  const isSelected = activeTierKey === option.key;
                  const monthlyEst = !option.isCustom
                    ? Math.round(
                        option.cpu * option.rates.cpuMonthly +
                        option.ram * option.rates.ramMonthly +
                        option.disk * (option.rates.storageRates?.['STR-SSATA']?.monthly || 1100) +
                        option.cpu * option.rates.virtMonthly +
                        option.rates.manCostMonthly +
                        option.rates.bandwidthMonthly
                      )
                    : null;

                  return (
                    <button
                      key={option.key}
                      type="button"
                      onClick={() => handleSelectTier(option.key)}
                      style={{
                        width: '100%',
                        textAlign: 'left',
                        padding: '13px 16px',
                        border: 'none',
                        borderTop: idx > 0 ? '1px solid var(--border-subtle)' : 'none',
                        background: isSelected ? 'var(--navy-light)' : '#ffffff',
                        boxShadow: isSelected ? 'inset 3px 0 0 var(--navy-primary)' : 'none',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '16px',
                        flexWrap: 'wrap',
                      }}
                    >
                      <div style={{ minWidth: '220px', flex: 1 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span style={{ fontSize: '0.9rem', fontWeight: 600, color: isSelected ? 'var(--navy-primary)' : 'var(--text-main)' }}>
                            {option.name}
                          </span>
                          <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)', fontWeight: 500 }}>
                            {option.badge}
                          </span>
                        </div>
                        <div style={{ fontSize: '0.78rem', color: 'var(--text-dim)', marginTop: '2px' }}>
                          {option.desc}
                        </div>
                      </div>

                      <div style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <div style={{ fontSize: '0.86rem', fontWeight: 600, color: 'var(--text-main)' }}>
                          {monthlyEst ? `${formatCurrencyIDR(monthlyEst)} / bln` : 'Sesuai alokasi'}
                        </div>
                        <div style={{ fontSize: '0.73rem', color: isSelected ? 'var(--navy-primary)' : 'var(--text-dim)', fontWeight: isSelected ? 600 : 400 }}>
                          {isSelected ? 'Terpilih' : `Setup ${formatCurrencyIDR(option.rates.setupFeeOTC)} (1x)`}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Preset Summary Line OR Custom Controls */}
              {activeTierKey !== 'CUSTOM' ? (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '10px',
                    padding: '10px 14px',
                    background: 'var(--bg-dark)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: '4px',
                    fontSize: '0.82rem',
                  }}
                >
                  <div style={{ color: 'var(--text-muted)' }}>
                    Terpilih: <strong style={{ color: 'var(--text-main)' }}>{activeTierDef.name}</strong> ({cpuCores} vCPU, {ramGB} GB RAM, {diskGB} GB Disk)
                  </div>
                  <div style={{ color: 'var(--text-main)', fontWeight: 600 }}>
                    Estimasi: {formatCurrencyIDR(estimatedCost.monthly)} / bln
                    <span style={{ fontWeight: 400, color: 'var(--text-dim)', marginLeft: '6px', fontSize: '0.76rem' }}>
                      ({formatCurrencyIDR(estimatedCost.hourly, 2)} / jam)
                    </span>
                  </div>
                </div>
              ) : (
                /* Full Customization Specification Panel */
                <div style={{
                  background: '#ffffff',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: '6px',
                  padding: '16px 18px'
                }}>
                  <div style={{ 
                    display: 'flex', 
                    justifyContent: 'space-between', 
                    alignItems: 'center',
                    marginBottom: '16px',
                    paddingBottom: '12px',
                    borderBottom: '1px solid var(--border-subtle)',
                    flexWrap: 'wrap',
                    gap: '8px'
                  }}>
                    <div style={{ fontSize: '0.86rem', fontWeight: 600, color: 'var(--text-main)' }}>
                      Konfigurasi Spesifikasi Custom
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <label htmlFor="custom-rate-basis" style={{ fontSize: '0.76rem', color: 'var(--text-dim)' }}>Acuan Tarif:</label>
                      <select
                        id="custom-rate-basis"
                        className="form-select"
                        value={customRateBasis}
                        onChange={(e) => setCustomRateBasis(e.target.value)}
                        style={{ width: 'auto', height: '30px', padding: '0 8px', fontSize: '0.76rem' }}
                      >
                        <option value="TIER_KECIL">Tier Kecil (NET-VLAN)</option>
                        <option value="TIER_BESAR">Tier Besar (NET-VLAN)</option>
                        <option value="MASTER_RATE">Master Rate Card</option>
                      </select>
                    </div>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                    {/* CPU Cores */}
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.82rem', marginBottom: '6px' }}>
                        <span style={{ color: 'var(--text-muted)', fontWeight: 500 }}>vCPU Processor Cores</span>
                        <span style={{ color: 'var(--text-main)', fontWeight: 600 }}>
                          {cpuCores} vCPU ({formatCurrencyIDR(cpuCores * activeTierDef.rates.cpuMonthly)} / bln)
                        </span>
                      </div>
                      <input 
                        type="range" 
                        min="1" 
                        max="32" 
                        value={cpuCores} 
                        onChange={(e) => handleCustomCpuChange(e.target.value)}
                        style={{ width: '100%' }}
                      />
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '6px', gap: '8px', flexWrap: 'wrap' }}>
                        <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                          {[1, 2, 4, 8, 16, 32].map(cores => (
                            <button
                              key={cores}
                              type="button"
                              onClick={() => handleCustomCpuChange(cores)}
                              style={{
                                padding: '3px 8px',
                                fontSize: '0.73rem',
                                borderRadius: '4px',
                                border: cpuCores === cores ? '1px solid var(--navy-primary)' : '1px solid var(--border-subtle)',
                                background: cpuCores === cores ? 'var(--navy-light)' : '#ffffff',
                                color: cpuCores === cores ? 'var(--navy-primary)' : 'var(--text-muted)',
                                fontWeight: cpuCores === cores ? 600 : 500,
                              }}
                            >
                              {cores} vCPU
                            </button>
                          ))}
                        </div>
                        <span style={{ fontSize: '0.74rem', color: 'var(--text-dim)' }}>Maks 32 vCPU</span>
                      </div>
                    </div>

                    {/* RAM (GB) */}
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.82rem', marginBottom: '6px' }}>
                        <span style={{ color: 'var(--text-muted)', fontWeight: 500 }}>Memori RAM</span>
                        <span style={{ color: 'var(--text-main)', fontWeight: 600 }}>
                          {ramGB} GB ({ramGB * 1024} MB, {formatCurrencyIDR(ramGB * activeTierDef.rates.ramMonthly)} / bln)
                        </span>
                      </div>
                      <input 
                        type="range" 
                        min="1" 
                        max="64" 
                        value={ramGB} 
                        onChange={(e) => handleCustomRamChange(e.target.value)}
                        style={{ width: '100%' }}
                      />
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '6px', gap: '8px', flexWrap: 'wrap' }}>
                        <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                          {[2, 4, 8, 16, 32, 64].map(ram => (
                            <button
                              key={ram}
                              type="button"
                              onClick={() => handleCustomRamChange(ram)}
                              style={{
                                padding: '3px 8px',
                                fontSize: '0.73rem',
                                borderRadius: '4px',
                                border: ramGB === ram ? '1px solid var(--navy-primary)' : '1px solid var(--border-subtle)',
                                background: ramGB === ram ? 'var(--navy-light)' : '#ffffff',
                                color: ramGB === ram ? 'var(--navy-primary)' : 'var(--text-muted)',
                                fontWeight: ramGB === ram ? 600 : 500,
                              }}
                            >
                              {ram} GB
                            </button>
                          ))}
                        </div>
                        <span style={{ fontSize: '0.74rem', color: 'var(--text-dim)' }}>Maks 64 GB</span>
                      </div>
                    </div>

                    {/* Disk (GB) */}
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.82rem', marginBottom: '6px' }}>
                        <span style={{ color: 'var(--text-muted)', fontWeight: 500 }}>Kapasitas Disk</span>
                        <span style={{ color: 'var(--text-main)', fontWeight: 600 }}>
                          {diskGB} GB ({formatCurrencyIDR(diskGB * (activeTierDef.rates.storageRates?.['STR-SSATA']?.monthly || 1100))} / bln)
                        </span>
                      </div>
                      <input 
                        type="range" 
                        min="10" 
                        max="500" 
                        step="10" 
                        value={diskGB} 
                        onChange={(e) => handleCustomDiskChange(e.target.value)}
                        style={{ width: '100%' }}
                      />
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '6px', gap: '8px', flexWrap: 'wrap' }}>
                        <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                          {[20, 50, 100, 200, 300, 500].map(disk => (
                            <button
                              key={disk}
                              type="button"
                              onClick={() => handleCustomDiskChange(disk)}
                              style={{
                                padding: '3px 8px',
                                fontSize: '0.73rem',
                                borderRadius: '4px',
                                border: diskGB === disk ? '1px solid var(--navy-primary)' : '1px solid var(--border-subtle)',
                                background: diskGB === disk ? 'var(--navy-light)' : '#ffffff',
                                color: diskGB === disk ? 'var(--navy-primary)' : 'var(--text-muted)',
                                fontWeight: diskGB === disk ? 600 : 500,
                              }}
                            >
                              {disk} GB
                            </button>
                          ))}
                        </div>
                        <span style={{ fontSize: '0.74rem', color: 'var(--text-dim)' }}>Maks 500 GB</span>
                      </div>
                    </div>
                  </div>

                  {/* Sizing & Billing Estimation Summary */}
                  <div style={{
                    marginTop: '16px',
                    paddingTop: '12px',
                    borderTop: '1px solid var(--border-subtle)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '10px',
                    fontSize: '0.82rem'
                  }}>
                    <div style={{ color: 'var(--text-muted)' }}>
                      Estimasi rutin: <strong style={{ color: 'var(--navy-primary)' }}>{formatCurrencyIDR(estimatedCost.monthly)} / bln</strong>
                      <span style={{ fontSize: '0.75rem', color: 'var(--text-dim)', marginLeft: '6px' }}>
                        ({formatCurrencyIDR(estimatedCost.hourly, 2)} / jam)
                      </span>
                    </div>

                    <div style={{ fontSize: '0.78rem', color: 'var(--text-main)', fontWeight: 600 }}>
                      {cpuCores} vCPU, {ramGB} GB RAM, {diskGB} GB Disk
                    </div>
                  </div>
                </div>
              )}

              {/* Flat Backup Add-On Selector */}
              <div style={{ marginTop: '18px', paddingTop: '16px', borderTop: '1px solid var(--border-subtle)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
                  <div>
                    <div style={{ fontSize: '0.86rem', fontWeight: 600, color: 'var(--text-main)' }}>
                      Add-On Backup &amp; Restore
                    </div>
                    <div style={{ fontSize: '0.76rem', color: 'var(--text-dim)' }}>
                      {selectedCluster?.type === 'VMWARE'
                        ? `Target: vCenter (${backupProvider === 'VEEAM' ? 'Veeam B&R' : 'NetApp ONTAP'})`
                        : 'Target: Proxmox VE (Proxmox Backup Server)'}
                    </div>
                  </div>
                  {clusters.length > 1 && (
                    <select
                      aria-label="Pilih target cluster"
                      className="form-select"
                      value={selectedClusterId}
                      onChange={(e) => handleClusterChange(e.target.value)}
                      style={{ width: 'auto', height: '30px', padding: '0 8px', fontSize: '0.76rem' }}
                    >
                      {clusters.map(c => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.type})
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {selectedCluster?.type === 'VMWARE' && (
                  <div style={{ display: 'flex', gap: '6px', marginBottom: '10px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className={`btn btn-sm ${backupProvider === 'NETAPP' ? 'btn-primary' : 'btn-secondary'}`}
                      onClick={() => setBackupProvider('NETAPP')}
                    >
                      NetApp ONTAP
                    </button>
                    <button
                      type="button"
                      className={`btn btn-sm ${backupProvider === 'VEEAM' ? 'btn-primary' : 'btn-secondary'}`}
                      onClick={() => setBackupProvider('VEEAM')}
                    >
                      Veeam B&amp;R
                    </button>
                  </div>
                )}

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '8px' }}>
                  {[
                    { id: 'NONE', label: 'Tanpa Backup', desc: 'Manual (Rp 0)' },
                    {
                      id: 'WARM',
                      label: 'Warm Backup',
                      desc: selectedCluster?.type === 'VMWARE'
                        ? (backupProvider === 'VEEAM' ? 'Veeam Live Snapshot' : 'NetApp Live Snapshot')
                        : 'PBS Live Snapshot'
                    },
                    {
                      id: 'COLD',
                      label: 'Cold Backup',
                      desc: selectedCluster?.type === 'VMWARE'
                        ? (backupProvider === 'VEEAM' ? 'Veeam Archive' : 'NetApp SnapVault')
                        : 'PBS Offline Archive'
                    }
                  ].map(opt => {
                    const isAct = backupMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setBackupMode(opt.id);
                          if (opt.id !== 'NONE') setBackupQuotaGB(diskGB);
                          if (opt.id === 'WARM') setBackupSchedule('DAILY');
                          if (opt.id === 'COLD') setBackupSchedule('WEEKLY');
                        }}
                        style={{
                          padding: '9px 12px',
                          borderRadius: '4px',
                          border: isAct ? '1px solid var(--navy-primary)' : '1px solid var(--border-subtle)',
                          background: isAct ? 'var(--navy-light)' : '#ffffff',
                          boxShadow: isAct ? 'inset 2px 0 0 var(--navy-primary)' : 'none',
                          textAlign: 'left',
                        }}
                      >
                        <div style={{ fontSize: '0.82rem', fontWeight: 600, color: isAct ? 'var(--navy-primary)' : 'var(--text-main)' }}>
                          {opt.label}
                        </div>
                        <div style={{ fontSize: '0.73rem', color: 'var(--text-dim)', marginTop: '2px' }}>
                          {opt.desc}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* ========================================================================= */}
          {/* BAGAN 2: IDENTITAS & LOKASI CLUSTER / NODE */}
          {/* ========================================================================= */}
          {currentStep === 2 && (
            <div>
              <div style={{ marginBottom: '16px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                  <Server size={18} style={{ color: '#1e3a8a' }} />
                  <h3 style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
                    Langkah 2: Identitas & Penempatan Cluster Node
                  </h3>
                </div>
                <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', margin: 0 }}>
                  Tentukan hostname VM dan pilih hypervisor cluster target untuk penempatan beban kerja komputasi.
                </p>
              </div>

              {/* VM Name */}
              <div className="form-group" style={{ marginBottom: '16px' }}>
                <label className="form-label" style={{ fontWeight: 700 }}>
                  Virtual Machine Name (Hostname) <span style={{ color: '#dc2626' }}>*</span>
                </label>
                <input 
                  type="text" 
                  className="form-input" 
                  placeholder="e.g. web-app-prod-01 atau db-postgres-node"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (stepError) setStepError('');
                  }}
                  autoFocus
                  required
                />
                <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', marginTop: '4px' }}>
                  Gunakan karakter alfanumerik dan tanda hubung (-) tanpa spasi.
                </div>
              </div>

              {/* Cluster & Node Selection */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))', gap: '14px', marginBottom: '16px' }}>
                <div className="form-group">
                  <label className="form-label" style={{ fontWeight: 700 }}>
                    Target Cluster ({clusters.length} Tersedia) <span style={{ color: '#dc2626' }}>*</span>
                  </label>
                  <select 
                    className="form-select" 
                    value={selectedClusterId} 
                    onChange={(e) => handleClusterChange(e.target.value)}
                  >
                    {clusters.length === 0 ? (
                      <option value="">Tidak ada cluster terdaftar</option>
                    ) : (
                      clusters.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.type})
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <div className="form-group">
                  <label className="form-label" style={{ fontWeight: 700 }}>
                    Target Compute Node ({availableNodes.length} Tersedia) <span style={{ color: '#dc2626' }}>*</span>
                  </label>
                  <select 
                    className="form-select" 
                    value={selectedNodeId} 
                    onChange={(e) => setSelectedNodeId(e.target.value)}
                    disabled={availableNodes.length === 0}
                  >
                    {availableNodes.length === 0 ? (
                      <option value="">Belum ada node pada cluster terpilih</option>
                    ) : (
                      availableNodes.map((n) => (
                        <option key={n.id} value={n.id}>
                          {n.name} ({n.ip_address})
                        </option>
                      ))
                    )}
                  </select>
                </div>
              </div>

              {/* Node warning if cluster has no nodes */}
              {selectedCluster && availableNodes.length === 0 && (
                <div style={{ 
                  background: '#fffbeb', 
                  border: '1px solid #fde68a', 
                  padding: '10px 14px', 
                  borderRadius: '4px', 
                  color: '#92400e', 
                  fontSize: '0.82rem', 
                  marginBottom: '16px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px'
                }}>
                  <AlertCircle size={16} aria-hidden="true" />
                  <span>
                    Cluster <strong>{selectedCluster.name}</strong> belum memiliki host terdaftar. Sinkronkan cluster terlebih dahulu di menu <strong>Cluster &amp; Host</strong>.
                  </span>
                </div>
              )}

              {/* Cluster Info Summary */}
              {selectedCluster && (
                <div style={{
                  background: 'var(--bg-dark)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: '4px',
                  padding: '12px 14px',
                  fontSize: '0.82rem'
                }}>
                  <div style={{ fontWeight: 600, color: 'var(--text-main)', marginBottom: '6px' }}>
                    Infrastruktur Terpilih
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px', color: 'var(--text-muted)' }}>
                    <div>Hypervisor: <strong style={{ color: 'var(--text-main)' }}>{selectedCluster.type}</strong></div>
                    <div>Endpoint: <strong style={{ color: 'var(--text-main)' }}>{selectedCluster.endpoint || selectedCluster.host || '-'}</strong></div>
                    <div>Host Node: <strong style={{ color: 'var(--text-main)' }}>{selectedNodeObj?.name || 'Auto'}</strong></div>
                    <div>IP Host: <strong style={{ color: 'var(--text-main)' }}>{selectedNodeObj?.ip_address || '-'}</strong></div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ========================================================================= */}
          {/* BAGAN 3: SISTEM OPERASI & MEDIA BOOT (ISO) */}
          {/* ========================================================================= */}
          {currentStep === 3 && (
            <div>
              <div style={{ marginBottom: '16px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                  <Disc size={18} style={{ color: '#1e3a8a' }} />
                  <h3 style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
                    Langkah 3: Sistem Operasi & Media Boot
                  </h3>
                </div>
                <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', margin: 0 }}>
                  Pilih distro sistem operasi yang akan dipasang, lalu tentukan file ISO boot installer dari storage cluster untuk memilih versinya.
                </p>
              </div>

              {/* OS Profile Selection */}
              <div className="form-group" style={{ marginBottom: '16px' }}>
                <label className="form-label" style={{ fontWeight: 700 }}>
                  Profil Sistem Operasi (OS Type)
                </label>
                <select 
                  className="form-select" 
                  value={osType} 
                  onChange={(e) => setOsType(e.target.value)}
                >
                  {OS_OPTIONS.map((os) => (
                    <option key={os} value={os}>{os}</option>
                  ))}
                </select>
                <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', marginTop: '4px' }}>
                  Distro sistem operasi dasar. Pilihan versi spesifik dipilih pada file ISO boot installer di bawah.
                </div>
              </div>

              {/* Boot / Installer ISO (CD-ROM) */}
              <div className="form-group" style={{ marginBottom: '14px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                  <label className="form-label" style={{ marginBottom: 0, display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 700 }}>
                    <Disc size={15} style={{ color: 'var(--ocean-blue)' }} />
                    <span>Boot / Installer ISO: Pilih Versi (CD-ROM Virtual)</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => fetchISOs(selectedClusterId, selectedNodeId)}
                    disabled={isLoadingIsos}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      color: 'var(--ocean-blue)',
                      fontSize: '0.75rem',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '4px',
                      padding: '2px 6px',
                      borderRadius: '4px',
                      fontWeight: 600
                    }}
                    title="Pindai ulang ISO di datastore storage"
                  >
                    <RefreshCw size={12} className={isLoadingIsos ? 'spin' : ''} />
                    <span>{isLoadingIsos ? 'Memindai Storage...' : 'Scan Storage'}</span>
                  </button>
                </div>

                <select
                  className="form-select"
                  value={selectedIso}
                  onChange={(e) => setSelectedIso(e.target.value)}
                  disabled={isLoadingIsos}
                >
                  <option value="">Tanpa ISO (Blank Virtual Disk / PXE Boot)</option>
                  {filteredIsoList.map((iso) => {
                    const version = extractIsoVersion(iso.filename);
                    return (
                      <option key={iso.volid} value={iso.volid}>
                        {iso.filename} {version ? `(Versi ${version} • ${iso.storage} • ${iso.size_gb} GB)` : `(${iso.storage} • ${iso.size_gb} GB)`}
                      </option>
                    );
                  })}
                </select>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: '8px', gap: '8px', flexWrap: 'wrap' }}>
                  {selectedIso ? (
                    <div style={{ fontSize: '0.78rem', color: '#166534' }}>
                      ISO <strong>{selectedIsoObj?.filename || selectedIso}</strong> {extractIsoVersion(selectedIsoObj?.filename) ? `(Versi ${extractIsoVersion(selectedIsoObj.filename)})` : ''} akan dipasang sebagai boot installer {osType}.
                    </div>
                  ) : (
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-dim)' }}>
                      {filteredIsoList.length === 0 && !isLoadingIsos ? (
                        <span>Tidak ditemukan file ISO khusus <strong>{osType}</strong> di datastore storage.</span>
                      ) : (
                        <span>VM dibuat dengan virtual disk kosong tanpa installer CD-ROM (PXE Boot).</span>
                      )}
                    </div>
                  )}

                  {isoList.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setFilterByOS(!filterByOS)}
                      style={{
                        background: 'none',
                        border: 'none',
                        color: 'var(--navy-primary)',
                        fontSize: '0.76rem',
                        fontWeight: 600,
                        textDecoration: 'underline'
                      }}
                    >
                      {filterByOS ? `Tampilkan Semua ISO (${isoList.length})` : `Filter Khusus ${osType} (${filteredIsoList.length})`}
                    </button>
                  )}
                </div>
              </div>

              {/* OS Note */}
              <div style={{
                background: 'var(--bg-dark)',
                border: '1px solid var(--border-subtle)',
                borderRadius: '4px',
                padding: '12px 14px',
                fontSize: '0.8rem',
                marginTop: '14px'
              }}>
                <div style={{ fontWeight: 600, color: 'var(--text-main)', marginBottom: '4px' }}>
                  Catatan Konfigurasi ({osType})
                </div>
                <div style={{ color: 'var(--text-dim)', lineHeight: 1.45 }}>
                  {osType === 'Windows Server' ? (
                    'Untuk Windows Server, pastikan ISO VirtIO driver terpasang untuk disk bus SCSI dan adapter jaringan vmbr.'
                  ) : osType === 'Alpine Linux' ? (
                    'Untuk Alpine Linux, konfigurasi minimalis dengan serial console dan VirtIO SCSI disarankan.'
                  ) : (
                    `Untuk ${osType}, hypervisor menggunakan profil standar ACPI dan VirtIO SCSI.`
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ========================================================================= */}
          {/* BAGAN 4: JARINGAN & VLAN (802.1Q) */}
          {/* ========================================================================= */}
          {currentStep === 4 && (
            <div>
              <div style={{ marginBottom: '16px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                  <Network size={18} style={{ color: '#1e3a8a' }} />
                  <h3 style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
                    Langkah 4: Konfigurasi Jaringan & VLAN 802.1Q
                  </h3>
                </div>
                <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', margin: 0 }}>
                  Konfigurasi virtual network interface (vNIC), bridge switch, VLAN tagging, dan aturan firewall hypervisor.
                </p>
              </div>

              <div style={{
                background: 'var(--bg-dark)',
                padding: '14px 16px',
                borderRadius: '6px',
                border: '1px solid var(--border-subtle)',
                marginBottom: '16px'
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap', gap: '8px' }}>
                  <span style={{ fontSize: '0.86rem', fontWeight: 600, color: 'var(--text-main)' }}>
                    Virtual Network Adapter (net0)
                  </span>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                    <input
                      type="checkbox"
                      checked={noNetwork}
                      onChange={(e) => setNoNetwork(e.target.checked)}
                    />
                    <span>Tanpa adapter jaringan (Air-gapped)</span>
                  </label>
                </div>

                {!noNetwork ? (
                  <>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: '12px' }}>
                      <div className="form-group" style={{ marginBottom: 0 }}>
                        <label className="form-label">Bridge Interface</label>
                        <input
                          type="text"
                          className="form-input"
                          placeholder="mis. vmbr0"
                          value={networkBridge}
                          onChange={(e) => setNetworkBridge(e.target.value)}
                          required={!noNetwork}
                        />
                      </div>

                      <div className="form-group" style={{ marginBottom: 0 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <label className="form-label" style={{ marginBottom: '5px' }}>VLAN Tag (802.1Q)</label>
                          {vlanTag && parseInt(vlanTag, 10) > 0 && (
                            <span style={{ fontSize: '0.73rem', color: 'var(--navy-primary)', fontWeight: 600 }}>
                              Tag {vlanTag}
                            </span>
                          )}
                        </div>
                        <input
                          type="number"
                          min="1"
                          max="4094"
                          className="form-input"
                          placeholder="Kosongkan jika tanpa VLAN"
                          value={vlanTag}
                          onChange={(e) => setVlanTag(e.target.value)}
                        />
                      </div>

                      <div className="form-group" style={{ marginBottom: 0 }}>
                        <label className="form-label">Model vNIC</label>
                        <select
                          className="form-select"
                          value={networkModel}
                          onChange={(e) => setNetworkModel(e.target.value)}
                        >
                          <option value="virtio">VirtIO (Paravirtualized)</option>
                          <option value="e1000">Intel E1000</option>
                          <option value="vmxnet3">VMware vmxnet3</option>
                          <option value="rtl8139">Realtek RTL8139</option>
                        </select>
                      </div>

                      <div className="form-group" style={{ marginBottom: 0 }}>
                        <label className="form-label">MAC Address</label>
                        <input
                          type="text"
                          className="form-input"
                          placeholder="Otomatis dari hypervisor"
                          value={macAddress}
                          onChange={(e) => setMacAddress(e.target.value)}
                        />
                      </div>
                    </div>

                    <div style={{
                      marginTop: '12px',
                      paddingTop: '12px',
                      borderTop: '1px solid var(--border-subtle)',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      gap: '8px'
                    }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.82rem', color: 'var(--text-main)', fontWeight: 500 }}>
                        <input
                          type="checkbox"
                          checked={firewall}
                          onChange={(e) => setFirewall(e.target.checked)}
                        />
                        <span>Aktifkan Firewall Hypervisor</span>
                      </label>

                      <code className="tag-neutral">
                        net0: {networkModel},bridge={networkBridge || 'vmbr0'}{vlanTag && parseInt(vlanTag, 10) > 0 ? `,tag=${vlanTag}` : ''}{firewall ? ',firewall=1' : ',firewall=0'}
                      </code>
                    </div>
                  </>
                ) : (
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-dim)', padding: '6px 0' }}>
                    VM akan dibuat tanpa virtual network adapter (isolated).
                  </div>
                )}
              </div>

              {/* Add-On Backup & Restore */}
              <div style={{ paddingTop: '14px', borderTop: '1px solid var(--border-subtle)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
                  <span style={{ fontSize: '0.86rem', fontWeight: 600, color: 'var(--text-main)' }}>
                    Add-On Backup &amp; Restore
                  </span>
                  <span className={selectedCluster?.type === 'VMWARE' ? 'badge-vmware' : 'badge-proxmox'}>
                    {selectedCluster?.type === 'VMWARE'
                      ? (backupProvider === 'VEEAM' ? 'VMware, Veeam B&R' : 'VMware, NetApp ONTAP')
                      : 'Proxmox, PBS'}
                  </span>
                </div>

                {selectedCluster?.type === 'VMWARE' && (
                  <div style={{ display: 'flex', gap: '6px', marginBottom: '10px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className={`btn btn-sm ${backupProvider === 'NETAPP' ? 'btn-primary' : 'btn-secondary'}`}
                      onClick={() => setBackupProvider('NETAPP')}
                    >
                      NetApp ONTAP
                    </button>
                    <button
                      type="button"
                      className={`btn btn-sm ${backupProvider === 'VEEAM' ? 'btn-primary' : 'btn-secondary'}`}
                      onClick={() => setBackupProvider('VEEAM')}
                    >
                      Veeam B&amp;R
                    </button>
                  </div>
                )}

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '8px', marginBottom: backupMode !== 'NONE' ? '14px' : 0 }}>
                  {[
                    { id: 'NONE', title: 'Tanpa Backup', desc: 'Manual, tanpa jadwal otomatis.' },
                    {
                      id: 'WARM',
                      title: 'Warm Backup',
                      desc: selectedCluster?.type === 'VMWARE'
                        ? (backupProvider === 'VEEAM' ? 'Veeam live snapshot tanpa downtime.' : 'NetApp live snapshot tanpa downtime.')
                        : 'PBS live snapshot tanpa mematikan VM.'
                    },
                    {
                      id: 'COLD',
                      title: 'Cold Backup',
                      desc: selectedCluster?.type === 'VMWARE'
                        ? (backupProvider === 'VEEAM' ? 'Veeam consistent offline archive.' : 'NetApp SnapVault untuk arsip jangka panjang.')
                        : 'PBS consistent offline archive terkompresi.'
                    }
                  ].map(opt => {
                    const isAct = backupMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setBackupMode(opt.id);
                          if (opt.id !== 'NONE' && (!backupQuotaGB || backupQuotaGB < diskGB)) {
                            setBackupQuotaGB(diskGB);
                          }
                          if (opt.id === 'WARM') setBackupSchedule('DAILY');
                          if (opt.id === 'COLD') setBackupSchedule('WEEKLY');
                        }}
                        style={{
                          padding: '10px 12px',
                          borderRadius: '4px',
                          border: isAct ? '1px solid var(--navy-primary)' : '1px solid var(--border-subtle)',
                          background: isAct ? 'var(--navy-light)' : '#ffffff',
                          boxShadow: isAct ? 'inset 2px 0 0 var(--navy-primary)' : 'none',
                          textAlign: 'left',
                        }}
                      >
                        <div style={{ fontSize: '0.82rem', fontWeight: 600, color: isAct ? 'var(--navy-primary)' : 'var(--text-main)' }}>
                          {opt.title}
                        </div>
                        <div style={{ fontSize: '0.73rem', color: 'var(--text-dim)', marginTop: '3px', lineHeight: 1.35 }}>
                          {opt.desc}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {backupMode !== 'NONE' && (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', paddingTop: '12px', borderTop: '1px solid var(--border-subtle)' }}>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label">Kuota Repository Backup (GB)</label>
                      <input
                        type="number"
                        min={diskGB}
                        max="2000"
                        step="10"
                        className="form-input"
                        value={backupQuotaGB}
                        onChange={(e) => setBackupQuotaGB(e.target.value)}
                      />
                    </div>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label">Jadwal Auto-Backup</label>
                      <select
                        className="form-select"
                        value={backupSchedule}
                        onChange={(e) => setBackupSchedule(e.target.value)}
                      >
                        <option value="HOURLY">Setiap Jam (Hourly)</option>
                        <option value="DAILY">Harian (Daily)</option>
                        <option value="WEEKLY">Mingguan (Weekly)</option>
                      </select>
                    </div>
                    <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 12px', background: 'var(--bg-dark)', border: '1px solid var(--border-subtle)', borderRadius: '4px', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                      <span>
                        Auto-Backup: <strong style={{ color: 'var(--text-main)' }}>{estimatedCost.backupProviderLabel}</strong> ({backupMode}, {backupSchedule})
                      </span>
                      <strong style={{ color: 'var(--navy-primary)' }}>
                        +{formatCurrencyIDR(estimatedCost.backupCost)} / bln
                      </strong>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ========================================================================= */}
          {/* BAGAN 5: REVIEW RINGKASAN & KONFIRMASI DEPLOY */}
          {/* ========================================================================= */}
          {currentStep === 5 && (
            <div>
              <div style={{ marginBottom: '14px' }}>
                <h3 style={{ fontSize: '0.95rem', fontWeight: 600, color: 'var(--text-main)', margin: 0 }}>
                  Ringkasan &amp; Konfirmasi Provisioning
                </h3>
                <p style={{ fontSize: '0.8rem', color: 'var(--text-dim)', marginTop: '3px' }}>
                  Periksa seluruh parameter konfigurasi sebelum membuat virtual machine.
                </p>
              </div>

              {/* Review Key-Value Table */}
              <div style={{
                background: '#ffffff',
                border: '1px solid var(--border-subtle)',
                borderRadius: '6px',
                overflow: 'hidden'
              }}>
                <div className="section-header-bar">
                  <span style={{ fontSize: '0.9rem', fontWeight: 700 }}>
                    {name || 'vm-untitled'}
                  </span>
                  <span className={selectedCluster?.type === 'VMWARE' ? 'badge-vmware' : 'badge-proxmox'}>
                    {selectedCluster?.type || 'PROXMOX'}
                  </span>
                </div>

                <div style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: '10px', fontSize: '0.83rem' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '140px 1fr', alignItems: 'baseline', gap: '10px' }}>
                    <span style={{ color: 'var(--text-dim)', fontWeight: 500 }}>Paket &amp; Spesifikasi</span>
                    <div style={{ color: 'var(--text-main)', fontWeight: 600 }}>
                      {activeTierDef.name} ({cpuCores} vCPU, {ramGB} GB RAM, {diskGB} GB Disk)
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '140px 1fr', alignItems: 'baseline', gap: '10px' }}>
                    <span style={{ color: 'var(--text-dim)', fontWeight: 500 }}>Penempatan</span>
                    <div style={{ color: 'var(--text-main)' }}>
                      <strong>{selectedCluster?.name || 'Default Cluster'}</strong>
                      <span style={{ color: 'var(--text-dim)', marginLeft: '6px' }}>
                        (Node {selectedNodeObj?.name || 'Auto'}{selectedNodeObj?.ip_address ? `, ${selectedNodeObj.ip_address}` : ''})
                      </span>
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '140px 1fr', alignItems: 'baseline', gap: '10px' }}>
                    <span style={{ color: 'var(--text-dim)', fontWeight: 500 }}>Sistem Operasi</span>
                    <div>
                      <strong style={{ color: 'var(--text-main)' }}>{osType}</strong>
                      {selectedIsoObj && extractIsoVersion(selectedIsoObj.filename) && (
                        <span style={{ color: 'var(--text-dim)', marginLeft: '6px' }}>
                          (Versi {extractIsoVersion(selectedIsoObj.filename)})
                        </span>
                      )}
                      <div style={{ fontSize: '0.76rem', color: 'var(--text-dim)', marginTop: '2px' }}>
                        {selectedIso ? `ISO: ${selectedIsoObj?.filename || selectedIso}` : 'Tanpa ISO (Blank Boot Disk)'}
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '140px 1fr', alignItems: 'baseline', gap: '10px' }}>
                    <span style={{ color: 'var(--text-dim)', fontWeight: 500 }}>Jaringan</span>
                    <div style={{ color: 'var(--text-main)' }}>
                      {!noNetwork ? (
                        <span>
                          Bridge {networkBridge || 'vmbr0'}, {vlanTag && parseInt(vlanTag, 10) > 0 ? `VLAN ${vlanTag}` : 'Tanpa VLAN'}, {networkModel}, Firewall {firewall ? 'Aktif' : 'Nonaktif'}
                        </span>
                      ) : (
                        <span style={{ color: 'var(--text-dim)' }}>Tanpa adapter jaringan (Isolated)</span>
                      )}
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '140px 1fr', alignItems: 'baseline', gap: '10px' }}>
                    <span style={{ color: 'var(--text-dim)', fontWeight: 500 }}>Backup Add-On</span>
                    <div style={{ color: 'var(--text-main)' }}>
                      {backupMode !== 'NONE' ? (
                        <span>
                          <strong>{estimatedCost.backupProviderLabel} ({backupMode})</strong>, kuota {backupQuotaGB} GB, jadwal {backupSchedule} (+{formatCurrencyIDR(estimatedCost.backupCost)}/bln)
                        </span>
                      ) : (
                        <span style={{ color: 'var(--text-dim)' }}>Tanpa Auto-Backup (Manual)</span>
                      )}
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '140px 1fr', alignItems: 'baseline', gap: '10px', paddingTop: '10px', borderTop: '1px solid var(--border-subtle)' }}>
                    <span style={{ color: 'var(--text-dim)', fontWeight: 500 }}>Estimasi Sewa</span>
                    <div>
                      <strong style={{ color: 'var(--navy-primary)', fontSize: '0.9rem' }}>
                        {formatCurrencyIDR(estimatedCost.monthly)} / bulan
                      </strong>
                      <span style={{ fontSize: '0.78rem', color: 'var(--text-dim)', marginLeft: '8px' }}>
                        (Setup OTC {formatCurrencyIDR(estimatedCost.otc)} di bulan ke-1)
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

        </div>

        {/* Modal Footer */}
        <div className="modal-footer" style={{ justifyContent: 'space-between' }}>
          <button 
            type="button" 
            className="btn btn-secondary" 
            onClick={onClose}
            disabled={isSubmitting}
          >
            Batal
          </button>

          <div style={{ fontSize: '0.78rem', color: 'var(--text-dim)', fontWeight: 500 }}>
            Langkah {currentStep} / {STEPS.length}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {currentStep > 1 && (
              <button 
                type="button" 
                className="btn btn-secondary" 
                onClick={handleBack}
                disabled={isSubmitting}
              >
                Kembali
              </button>
            )}

            {currentStep < STEPS.length ? (
              <button 
                type="button" 
                className="btn btn-primary" 
                onClick={handleNext}
                disabled={clusters.length === 0}
              >
                Lanjut
              </button>
            ) : (
              <button 
                type="button" 
                className="btn btn-primary" 
                onClick={handleSubmit}
                disabled={isSubmitting || clusters.length === 0}
              >
                {isSubmitting ? (
                  <>
                    <RefreshCw size={14} className="spin" aria-hidden="true" />
                    <span>Memproses...</span>
                  </>
                ) : (
                  <span>Deploy VM</span>
                )}
              </button>
            )}
          </div>
        </div>

      </div>
    </div>
  );
}
