/**
 * DAFTAR HARGA SATUAN SEWA SERVER (MASTER RATE CARD) & SKEMA TIER
 * Acuan Tarif Bulanan & Per Jam (730 Jam/Bulan) — Harga Netto (Bebas Pajak)
 */

export const HOURS_PER_MONTH = 730;

export const MASTER_RATES = {
  cpuHourly: 100,
  cpuMonthly: 73000,
  ramHourly: 50,
  ramMonthly: 36500,
  storageDefault: 'STR-SSATA',
  storageRates: {
    'STR-HSATA': {
      code: 'STR-HSATA',
      name: 'HDD SATA (7.2K RPM)',
      shortName: 'HDD SATA (7.2K)',
      spec: 'HDD SATA 6Gbps RAID 6 - File Server, Archive',
      hourly: 500 / HOURS_PER_MONTH,
      monthly: 500,
      perTBMonthly: 500000,
    },
    'STR-HSAS': {
      code: 'STR-HSAS',
      name: 'HDD SAS (10K/15K RPM)',
      shortName: 'HDD SAS (10K/15K)',
      spec: 'HDD SAS 12Gbps RAID 10 - OS VM Standar',
      hourly: 800 / HOURS_PER_MONTH,
      monthly: 800,
      perTBMonthly: 800000,
    },
    'STR-SSATA': {
      code: 'STR-SSATA',
      name: 'SSD SATA Enterprise (6Gbps)',
      shortName: 'SSD SATA (6Gbps)',
      spec: 'SSD SATA 6Gbps RAID 5/6 - Web/App & DB Menengah',
      hourly: 1100 / HOURS_PER_MONTH,
      monthly: 1100,
      perTBMonthly: 1100000,
    },
    'STR-SSAS': {
      code: 'STR-SSAS',
      name: 'SSD SAS Enterprise (12Gbps)',
      shortName: 'SSD SAS (12Gbps)',
      spec: 'SSD SAS 12Gbps Dual-Port RAID 10 - DB & ERP',
      hourly: 1400 / HOURS_PER_MONTH,
      monthly: 1400,
      perTBMonthly: 1400000,
    },
  },
  virtMonthly: 15000,          // VRT-CST: per 1 Core / bulan
  manCostMonthly: 150000,      // MAN-CST: per 1 VM / bulan (wajib)
  rhelPer2CoreMonthly: 185000, // LIC-RHEL: per 2 Core / bulan
  freeOSMonthly: 0,            // LIC-FREE: per 1 VM / bulan
  backupWarmPerGB: 500,        // BCK-WRM: per 1 GB / bulan
  backupColdPerGB: 250,        // BCK-CLD: per 1 GB / bulan
  netVlanMonthly: 100000,      // NET-VLAN: Paket Internal / VLAN Only
  netPubMonthly: 150000,       // NET-PUB: Paket Public Single IP
  bandwidthMonthly: 100000,    // Default network package (NET-VLAN)
  dedicatedIPMonthly: 50000,   // Selisih upgrade NET-VLAN -> NET-PUB
  setupFeeOTC: 250000,         // OTC-STP: Sekali Bayar per 1 VM
};

// 1. Komponen Utama (Compute & Storage)
export const COMPUTE_STORAGE_CATALOG = [
  {
    code: 'CMP-CPU',
    name: 'vCPU (Processor Core)',
    unit: 'per 1 Core',
    spec: 'Enterprise Xeon / EPYC Dedicated Thread',
    hourly: 100,
    monthly: 73000,
    perTBMonthly: null,
  },
  {
    code: 'CMP-RAM',
    name: 'Memory (vRAM)',
    unit: 'per 1 GB',
    spec: 'DDR4 / DDR5 ECC Registered Server Memory',
    hourly: 50,
    monthly: 36500,
    perTBMonthly: null,
  },
  {
    code: 'STR-HSATA',
    name: 'HDD SATA (7.2K RPM)',
    unit: 'per 1 GB',
    spec: 'HDD SATA 6Gbps RAID 6 - File Server, Archive',
    hourly: 500 / HOURS_PER_MONTH,
    monthly: 500,
    perTBMonthly: 500000,
  },
  {
    code: 'STR-HSAS',
    name: 'HDD SAS (10K/15K RPM)',
    unit: 'per 1 GB',
    spec: 'HDD SAS 12Gbps RAID 10 - OS VM Standar',
    hourly: 800 / HOURS_PER_MONTH,
    monthly: 800,
    perTBMonthly: 800000,
  },
  {
    code: 'STR-SSATA',
    name: 'SSD SATA Enterprise (6Gbps)',
    unit: 'per 1 GB',
    spec: 'SSD SATA 6Gbps RAID 5/6 - Web/App & DB Menengah',
    hourly: 1100 / HOURS_PER_MONTH,
    monthly: 1100,
    perTBMonthly: 1100000,
  },
  {
    code: 'STR-SSAS',
    name: 'SSD SAS Enterprise (12Gbps)',
    unit: 'per 1 GB',
    spec: 'SSD SAS 12Gbps Dual-Port RAID 10 - DB & ERP',
    hourly: 1400 / HOURS_PER_MONTH,
    monthly: 1400,
    perTBMonthly: 1400000,
  },
];

// 2. Komponen Layanan, Virtualisasi, Man Cost, Lisensi OS, Backup & Jaringan
export const SERVICES_LICENSE_CATALOG = [
  {
    code: 'VRT-CST',
    name: 'Cost Virtualization (Hypervisor)',
    unit: 'per 1 Core',
    coverage: 'Lisensi & manajemen cluster Hypervisor Layer',
    scheme: 'Bulanan Rutin',
    monthly: 15000,
    note: 'Mengikuti jumlah Core vCPU',
    isOTC: false,
  },
  {
    code: 'MAN-CST',
    name: 'Man Cost (Engineer & Operations)',
    unit: 'per 1 VM',
    coverage: 'Biaya personel IT, operasional 24/7 & monitoring',
    scheme: 'Bulanan Rutin',
    monthly: 150000,
    note: 'Wajib per VM',
    isOTC: false,
  },
  {
    code: 'LIC-RHEL',
    name: 'Lisensi OS RedHat (RHEL Server)',
    unit: 'per 2 Core',
    coverage: 'Red Hat Enterprise Linux Server Subscription',
    scheme: 'Bulanan Rutin',
    monthly: 185000,
    note: '1 Sub mencakup hingga 2 vCPU',
    isOTC: false,
  },
  {
    code: 'LIC-FREE',
    name: 'Non-RedHat / Community Linux',
    unit: 'per 1 VM',
    coverage: 'Ubuntu, Debian, Rocky Linux, AlmaLinux',
    scheme: 'Bulanan Rutin',
    monthly: 0,
    note: 'Gratis (Rp 0)',
    isOTC: false,
  },
  {
    code: 'BCK-WRM',
    name: 'Backup Warm Storage',
    unit: 'per 1 GB',
    coverage: 'Penyimpanan backup cepat (Incremental harian, RTO/RPO rendah)',
    scheme: 'Bulanan Rutin',
    monthly: 500,
    note: 'Dihitung per GB kuota',
    isOTC: false,
  },
  {
    code: 'BCK-CLD',
    name: 'Backup Cold Storage',
    unit: 'per 1 GB',
    coverage: 'Penyimpanan arsip backup jangka panjang (RTO/RPO tinggi)',
    scheme: 'Bulanan Rutin',
    monthly: 250,
    note: 'Dihitung per GB kuota',
    isOTC: false,
  },
  {
    code: 'NET-VLAN',
    name: 'Paket Internal / VLAN Only',
    unit: 'per 1 Paket',
    coverage: 'IP Private + IPv6 + Firewall Internal',
    scheme: 'Bulanan Rutin',
    monthly: 100000,
    note: 'Jaringan internal / lokal',
    isOTC: false,
  },
  {
    code: 'NET-PUB',
    name: 'Paket Public Single IP',
    unit: 'per 1 Paket',
    coverage: '1 Dedicated IPv4 + IPv6 + Bandwidth + Firewall',
    scheme: 'Bulanan Rutin',
    monthly: 150000,
    note: 'Termasuk 1 IP Publik Statis',
    isOTC: false,
  },
  {
    code: 'OTC-STP',
    name: 'Setup, Provisioning & Hardening',
    unit: 'per 1 VM',
    coverage: 'Instalasi OS, jaringan & hardening awal',
    scheme: 'Sekali Bayar (OTC)',
    monthly: 250000,
    note: 'Ditagihkan 1x di awal',
    isOTC: true,
  },
];

// 3 Klasifikasi Tier Utama: Kecil, Besar, dan Full Custom (Master Rate Card)
export const TIER_DEFINITIONS = {
  TIER_KECIL: {
    key: 'TIER_KECIL',
    name: 'Tier Kecil',
    badge: '2 Core • 4 GB • 260 GB',
    desc: 'Paket VM Kecil (2 vCPU, 4 GB RAM, 260 GB Storage) untuk aplikasi ringan, web service, & utility.',
    color: '#0284c7',
    bg: '#f0f9ff',
    border: '#bae6fd',
    networkPackage: 'NET-VLAN',
    spec: { cpu: 2, ram: 4, disk: 260 },
    rates: {
      ...MASTER_RATES,
      bandwidthMonthly: MASTER_RATES.netVlanMonthly, // Rp 100.000
      networkHourly: 0,
    },
  },
  TIER_BESAR: {
    key: 'TIER_BESAR',
    name: 'Tier Besar',
    badge: '8 Core • 64 GB • 700 GB',
    desc: 'Paket VM Besar (8 vCPU, 64 GB RAM, 700 GB Storage) untuk database produksi, ERP, & beban tinggi.',
    color: '#b45309',
    bg: '#fffbeb',
    border: '#fde68a',
    networkPackage: 'NET-VLAN',
    spec: { cpu: 8, ram: 64, disk: 700 },
    rates: {
      ...MASTER_RATES,
      bandwidthMonthly: MASTER_RATES.netVlanMonthly, // Rp 100.000
      networkHourly: 0,
    },
  },
  MASTER_RATE: {
    key: 'MASTER_RATE',
    name: 'Full Custom',
    badge: 'Master Rate Card',
    desc: 'Konfigurasi bebas vCPU, RAM, Storage & Paket Jaringan (NET-VLAN / NET-PUB) sesuai Master Rate Card.',
    color: '#1e3a8a',
    bg: '#eff6ff',
    border: '#bfdbfe',
    networkPackage: 'NET-VLAN',
    spec: { cpu: 4, ram: 8, disk: 250 },
    rates: {
      ...MASTER_RATES,
      bandwidthMonthly: MASTER_RATES.netVlanMonthly, // Rp 100.000
      networkHourly: 0,
    },
  },
};

export const getTierDefinition = (tierKey) => {
  if (tierKey && TIER_DEFINITIONS[tierKey]) {
    return TIER_DEFINITIONS[tierKey];
  }
  return TIER_DEFINITIONS.MASTER_RATE;
};

// Default Skenario Kalkulator RAB Custom per VM (sesuai Spreadsheet)
export const RAB_CUSTOM_DEFAULTS = {
  cpu: 4,
  ramGB: 8,
  primaryDiskType: 'STR-SSATA',
  primaryDiskGB: 250,
  secondaryDiskType: 'STR-HSATA',
  secondaryDiskGB: 500,
  osType: 'FREE', // 'FREE' | 'RHEL'
  backupMode: 'WARM', // 'NONE' | 'WARM' | 'COLD'
  backupGB: 250,
  networkPkg: 'NET-VLAN', // 'NET-VLAN' | 'NET-PUB'
};

// Default Skenario Kalkulator Penawaran Khusus — Host Fisik vs Alokasi VM
export const HOST_VS_VM_SCENARIO = {
  host: {
    cpu: 52,
    ramGB: 392,
    storageGB: 2290,
    totalVMs: 8,
  },
  vmTypes: [
    {
      id: 'vm-large',
      label: 'Tier Besar (VM Tipe 1)',
      units: 6,
      cpu: 8,
      ramGB: 64,
      storageGB: 700,
    },
    {
      id: 'vm-small',
      label: 'Tier Kecil (VM Tipe 2)',
      units: 2,
      cpu: 2,
      ramGB: 4,
      storageGB: 260,
    },
  ],
  storageType: 'STR-SSATA',
  osType: 'RHEL',
  backupMode: 'WARM',
  networkPkg: 'NET-VLAN',
};

/**
 * Menghitung biaya bulanan Backup Storage sesuai Master Rate Card:
 * - BCK-WRM (Backup Warm Storage): Rp 500 / GB / bulan
 * - BCK-CLD (Backup Cold Storage): Rp 250 / GB / bulan
 */
export const calculateBackupAddonCost = (tierKey, hypervisorType, backupMode, backupQuotaGB, diskGB = 50, requestedProvider = '') => {
  const mode = (backupMode || 'NONE').toUpperCase();
  if (mode !== 'WARM' && mode !== 'COLD') {
    return {
      baseMonthly: 0,
      repoPerGB: 0,
      quotaGB: 0,
      storageMonthly: 0,
      totalMonthly: 0,
      provider: 'NONE',
      providerLabel: 'Tanpa Backup',
      mode: 'NONE',
    };
  }

  const isVMware = (hypervisorType || '').toUpperCase() === 'VMWARE';
  const reqProv = (requestedProvider || '').toUpperCase();
  const provider = isVMware ? (reqProv === 'VEEAM' ? 'VEEAM' : 'NETAPP') : 'PBS';
  const providerLabel = !isVMware
    ? 'Proxmox Backup Server (PBS)'
    : provider === 'VEEAM'
      ? 'Veeam Backup & Replication'
      : 'NetApp ONTAP / SnapCenter';

  const quota = backupQuotaGB > 0 ? backupQuotaGB : diskGB;
  const repoPerGB = mode === 'COLD' ? MASTER_RATES.backupColdPerGB : MASTER_RATES.backupWarmPerGB;
  const storageMonthly = quota * repoPerGB;

  return {
    baseMonthly: 0,
    repoPerGB,
    quotaGB: quota,
    storageMonthly,
    totalMonthly: storageMonthly,
    provider,
    providerLabel,
    mode,
  };
};

export const formatCurrencyIDR = (val, maxFraction = 0) => {
  if (val === undefined || val === null || isNaN(val)) val = 0;
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: maxFraction,
    minimumFractionDigits: maxFraction,
  }).format(val);
};

export const formatNumber = (val, maxFraction = 2) => {
  if (val === undefined || val === null || isNaN(val)) val = 0;
  return new Intl.NumberFormat('id-ID', {
    maximumFractionDigits: maxFraction,
    minimumFractionDigits: maxFraction,
  }).format(val);
};
