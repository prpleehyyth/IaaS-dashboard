# ☁️ Private Cloud IaaS
### Multi-Tenant Hybrid Cloud Controller & Fleet Orchestrator
**Pengembangan Sistem Berbasis Metodologi Waterfall**

---

## Slide 1: Cover / Judul

<div align="center">

# ☁️ Private Cloud IaaS
### Multi-Tenant Hybrid Cloud Controller & Fleet Orchestrator

**Pendekatan Pengembangan: Metodologi Waterfall (SDLC)**

Solusi Manajemen Private Cloud Terpusat untuk Orkestrasi Klaster **Proxmox VE** & **VMware vSphere**

<br/>

**Presenter / Tim:** `[Nama Anda / Tim]`  
**Instansi / Mata Kuliah / Divisi:** `[Nama Instansi / Acara]`  
**Tanggal:** `[Tanggal Presentasi]`

</div>

> **💡 Catatan Layout:** Gunakan tema *Light Navy Maritime* (latar putih bersih `#F8FAFC`, aksen biru dongker `#0F172A` & biru kobalt `#2563EB`) agar selaras dengan antarmuka dashboard aplikasi.

---

## Slide 2: Latar Belakang & Rumusan Masalah

### Tantangan Pengelolaan Infrastruktur Virtualisasi Hybrid

1. **Fragmentasi Platform Hypervisor**  
   Administrator harus mengelola **Proxmox VE** dan **VMware vCenter** pada panel terpisah dengan antarmuka serta alur kerja yang berbeda.
2. **Risiko Keamanan Akses Langsung**  
   Memberikan akses langsung ke konsol hypervisor fisik bagi operator berisiko mengganggu host produksi atau VM milik divisi/tenant lain.
3. **Keterbatasan Pemantauan & Backup Terpadu**  
   Monitoring performa VM secara *real-time* dan orkestrasi backup lintas platform (PBS, NetApp, Veeam) belum terintegrasi dalam satu tempat.
4. **Privasi Finansial & Isolasi Multi-Tenant**  
   Diperlukan pemisahan tegas antara hak operasional harian (**Operator**) dengan pengelolaan kapasitas, pengguna, serta laporan **Billing/Metering** (**Admin**).

### 🎯 Tujuan Proyek
Membangun sistem **Private Cloud IaaS** terpusat, aman, multi-tenant, dan mudah di-deploy untuk mengorkestrasi infrastruktur hybrid secara terstruktur menggunakan **Metodologi Waterfall**.

---

## Slide 3: Metodologi Pengembangan — Waterfall

### Alur Sekuensial Pengembangan Sistem (SDLC Waterfall)

```mermaid
flowchart TD
    A["1️⃣ Requirement Analysis\n(Analisis Kebutuhan Sistem & RBAC)"] --> B["2️⃣ System Design\n(Arsitektur, ERD 9 Tabel, UI/UX & Security)"]
    B --> C["3️⃣ Implementation\n(Backend Go/Gin, Frontend React, Drivers, Hardening)"]
    C --> D["4️⃣ Testing & Verification\n(Fungsional, RBAC 403, Security Audit 11 Temuan)"]
    D --> E["5️⃣ Deployment & Maintenance\n(Docker Compose Virgin-State & Operasional)"]
```

### Mengapa Memilih Metodologi Waterfall?
- **Kebutuhan Infrastruktur Terdefinisi Jelas:** Spesifikasi integrasi API Proxmox VE, VMware vSphere, skema database, dan batasan hak akses harus matang sebelum pengkodean.
- **Keamanan Terancang Sejak Awal (*Security by Design*):** Perancangan enkripsi, isolasi jaringan, dan validasi akses dapat dikunci pada fase desain dan diverifikasi ketat pada fase pengujian.
- **Dokumentasi Terstruktur:** Setiap tahapan menghasilkan artefak terukur (spesifikasi kebutuhan, ERD, kode sumber, laporan asesmen keamanan, dan panduan deployment).

---

## Slide 4: Tahap 1 — Requirement Analysis (Kebutuhan Sistem)

### A. Kebutuhan Fungsional (Functional Requirements)
| Kode | Kebutuhan Fungsional | Deskripsi |
| :--- | :--- | :--- |
| **FR-01** | Hybrid Hypervisor Orchestration | Kontrol klaster & VM pada Proxmox VE dan VMware vSphere melalui abstraksi driver terpadu. |
| **FR-02** | Dynamic Discovery & ISO Catalog | Registrasi klaster via Web UI, sinkronisasi host fisik (*nodes*), dan pembacaan katalog ISO otomatis. |
| **FR-03** | VM Lifecycle & Power Control | Pembuatan, pengubahan spesifikasi (*resize*), Start/Stop/Restart, Rebuild OS, dan penghapusan VM. |
| **FR-04** | Live Resource Telemetry | Visualisasi metrik CPU, RAM, Storage, dan Network secara *real-time* dalam bentuk diagram interaktif. |
| **FR-05** | In-Browser Remote Console | Akses terminal/grafis VM langsung dari browser via WebSocket (NoVNC / WebMKS). |
| **FR-06** | Backup & Restore Center | Manajemen backup Warm/Cold lintas provider (Proxmox PBS, NetApp ONTAP, Veeam B&R). |
| **FR-07** | Metering, Billing & Audit Log | Pencatatan sampel penggunaan sumber daya, laporan biaya (khusus Admin), dan log aktivitas. |

### B. Kebutuhan Non-Fungsional (Non-Functional Requirements)
- **Security:** Enkripsi kredensial *at-rest* (`AES-256-GCM`), proteksi SSRF, CORS/WebSocket origin allowlist, dan eksekusi kontainer *non-root*.
- **Performance & Concurrency:** Backend Go dengan *distributed lock* Redis untuk mencegah konflik aksi daya VM bersamaan.
- **Portability:** Deployment otomatis berbasis Docker Compose (*Virgin State Ready*).

---

## Slide 5: Tahap 1 — Requirement Analysis (Pemetaan Aktor & RBAC)

### Granular Role-Based Access Control (Multi-Tenant)

| Modul / Hak Akses | 👑 Administrator (`ADMIN`) | 🧑‍💻 VM Operator (`OPERATOR`) |
| :--- | :---: | :---: |
| **Dashboard Overview & Topologi Klaster** | ✅ Seluruh Infrastruktur | ✅ Ringkasan Terbatas |
| **Kelola Klaster, Node Fisik & Katalog ISO** | ✅ Penuh (Create/Sync/Delete) | ❌ Tidak Diizinkan |
| **Provisioning, Resize & Hapus VM** | ✅ Penuh | ❌ Tidak Diizinkan |
| **Kontrol Daya VM (Start/Stop/Restart/Rebuild)** | ✅ Semua VM | ✅ Hanya VM yang Ditugaskan |
| **Live Telemetry & In-Browser Console** | ✅ Semua VM | ✅ Hanya VM yang Ditugaskan |
| **Backup Policy & Delete Snapshot** | ✅ Penuh | ❌ Hanya Restore VM Miliknya |
| **Billing, Metering & Pengaturan Tarif** | ✅ **Khusus Admin** | ❌ **Dihapus & Diblokir (`403`)** |
| **Manajemen Tenant, Kuota & User Assignment** | ✅ Penuh | ❌ Tidak Diizinkan |

> **📌 Kebijakan Kunci:** Fitur **Billing & Metering** dihapus sepenuhnya dari peran `OPERATOR` (baik di sisi UI maupun API backend) guna menjaga kerahasiaan data finansial perusahaan.

---

## Slide 6: Tahap 2 — System Design (Arsitektur Sistem)

### Arsitektur Multi-Tier & Alur Komunikasi

```mermaid
flowchart LR
    User["👤 Admin & Operator\n(Web Browser)"] -->|"HTTPS / WSS"| Nginx["🌐 Nginx Alpine\n(React SPA + Security Headers)"]
    Nginx -->|"/api/v1 & /ws"| API["⚙️ Backend Core\nGo 1.22 + Gin + Gorilla WS"]
    API -->|"SQLx Parameterized\n& AES-256-GCM Secrets"| PG[("🐘 PostgreSQL 16\n(9 Relational Tables)")]
    API -->|"Distributed Lock\nSingle-Use Ticket & JWT Revoke"| Redis[("⚡ Redis 7\n(In-Memory State)")]
    API -->|"REST Driver"| PVE["🟠 Proxmox VE 8\n(KVM / PBS)"]
    API -->|"REST Driver"| VMW["🔵 VMware vSphere 8\n(vCenter / NetApp / Veeam)"]
```

### Komponen Desain Utama
- **Reverse Proxy Layer (`Nginx`):** Menyajikan aset SPA React, meneruskan *upgrade* WebSocket, serta menyisipkan HTTP Security Headers.
- **Application & Driver Layer (`Go/Gin`):** Menggunakan pola *Driver Factory* agar operasi bisnis seragam di atas Proxmox VE maupun VMware vCenter, dilengkapi *background workers* (Metering & Auto-Backup).
- **State & Persistence Layer (`PostgreSQL` + `Redis`):** Pemisahan tegas antara data relasional persisten dengan *ephemeral state* (tiket VNC sekali pakai, *lock* operasi VM, dan daftar revokasi JWT).

---

## Slide 7: Tahap 2 — System Design (Perancangan Basis Data)

### Entity Relationship Diagram (ERD) — 9 Tabel Utama PostgreSQL 16

```mermaid
erDiagram
    TENANTS ||--o{ USERS : "memiliki"
    TENANTS ||--o{ VIRTUAL_MACHINES : "mengalokasikan"
    CLUSTERS ||--o{ NODES : "terdiri_dari"
    CLUSTERS ||--o{ VIRTUAL_MACHINES : "menjalankan"
    NODES ||--o{ VIRTUAL_MACHINES : "menghosting"
    USERS ||--o{ USER_VM_ASSIGNMENTS : "ditugaskan"
    VIRTUAL_MACHINES ||--o{ USER_VM_ASSIGNMENTS : "diakses_oleh"
    VIRTUAL_MACHINES ||--o{ VM_BACKUPS : "memiliki"
    VIRTUAL_MACHINES ||--o{ VM_ACTIVITY_LOGS : "mencatat"
    VIRTUAL_MACHINES ||--o{ RESOURCE_METERING_SAMPLES : "diukur_pada"
```

### Ringkasan Entitas Basis Data
| Kelompok | Nama Tabel | Fungsi Utama |
| :--- | :--- | :--- |
| **Multi-Tenancy & Akses** | `tenants`, `users`, `user_vm_assignments` | Kuota CPU/RAM/Storage/VM per tenant, akun RBAC, & pemetaan akses VM granular per operator. |
| **Infrastruktur Fisik** | `clusters`, `nodes` | Endpoint hypervisor (`auth_secret` terenkripsi `enc:v1:...`), kapasitas core, RAM, & storage host. |
| **Komputasi & Proteksi** | `virtual_machines`, `vm_backups` | Inventaris VM lintas hypervisor, status daya, serta metadata snapshot Warm/Cold (PBS/NetApp/Veeam). |
| **Observability & Billing** | `vm_activity_logs`, `resource_metering_samples` | Jejak audit seluruh aksi pengguna & sampel utilisasi periodik untuk kalkulasi billing Admin. |

---

## Slide 8: Tahap 3 — Implementation (Tech Stack & Struktur Modul)

### Teknologi & Tools Implementasi

| Lapisan | Teknologi | Implementasi pada Proyek |
| :--- | :--- | :--- |
| **Backend Core** | `Go 1.22` • `Gin Gonic` • `SQLx` | REST API modular (`handlers`, `services`, `drivers`, `middleware`) & background workers. |
| **Real-Time Tunnel** | `Gorilla WebSocket` | Bidirectional stream tunnel untuk konsol VNC / WebMKS langsung di browser. |
| **Frontend UI** | `React 18` • `Vite` • `Lucide` • `Custom SVG` | 18 komponen SPA responsif bertema *Light Navy Maritime* & diagram SVG interaktif. |
| **Database & Cache** | `PostgreSQL 16` • `Redis 7` | Skema terindeks (`01-init.sql`), Redis distributed lock, *atomic ticket*, & JWT blacklist. |
| **Hypervisors** | `Proxmox VE 8` • `VMware vSphere 8` | Driver REST API dengan mode operasi `PRODUCTION`, `DEVELOPMENT`, dan `SIMULATOR`. |
| **Container & Proxy** | `Docker` • `Docker Compose` • `Nginx Alpine` | Multi-stage build ringan, eksekusi *non-root*, dan reverse proxy aman. |

### Modul Antarmuka Utama (`frontend/src/components/`)
- **Operasional:** `DashboardOverview`, `ClusterTopology`, `ClusterDetail`, `VMManagement`, `VMDetail`
- **Interaktif & Proteksi:** `VMResourceModal` (Diagram SVG), `VMConsoleModal` (WebSocket), `BackupCenter`, `VMBackupModal`
- **Administrasi (Admin-Only):** `BillingPreview`, `BillingRatesConfig`, `TenantManagement`, `UserManagement`

---

## Slide 9: Tahap 3 — Implementation (Fitur Visual & Operasional)

### 1. Live Resource Telemetry (Diagram SVG Interaktif)
- **Radial Donut Gauges (SVG):** Indikator persentase **CPU Utilization** dan **Memory (RAM)** secara presisi dengan pewarnaan ambang batas dinamis.
- **Live SVG Wave Timeline Chart:** Grafik gelombang waktu-nyata dengan *auto-refresh* **3,5 detik**, *gradient area*, dan filter metrik.
- **Storage & Network Cards:** Informasi kapasitas disk terpakai serta trafik Inbound (RX) & Outbound (TX).

### 2. In-Browser Remote Console
- Terhubung via WebSocket tunnel tanpa membuka akses langsung ke jaringan manajemen hypervisor.
- Mendukung tampilan grafis **NoVNC** dan *quick command buttons*.
- Proteksi sesi dengan **tiket sekali pakai (`single-use ticket`)** di Redis.

### 3. Hybrid Backup & Restore Center
- Mendukung kebijakan backup **Warm & Cold** terintegrasi dengan **Proxmox Backup Server (PBS)**, **VMware NetApp ONTAP**, dan **Veeam Backup & Replication**.

> **💡 Catatan Layout:** Tempatkan *screenshot* modal **Live Resource Telemetry** di sisi kanan slide sebagai bukti visual implementasi.

---

## Slide 10: Tahap 3 — Implementation (Enterprise Security Hardening)

### Penerapan Keamanan Berlapis (*Defense-in-Depth*)

| Lapisan Keamanan | Mekanisme Implementasi |
| :--- | :--- |
| **🔐 Proteksi Data & Kredensial** | Kredensial hypervisor (`auth_secret`) dienkripsi **AES-256-GCM** (`enc:v1:...`) sebelum masuk PostgreSQL dan disembunyikan dari JSON (`json:"-"`). Lookup secret dilakukan *server-side*. |
| **🛡️ Mitigasi SSRF & Injection** | `validateHypervisorEndpoint` memblokir IP metadata cloud (`169.254.0.0/16`), hostname internal (`redis`, `postgres`, `backend`), & port sensitif. Sanitasi node ID via `sanitizePVEIdentifier`. |
| **🔑 Autentikasi & Sesi** | Hash password **Bcrypt**, rate limiter login (10 req/menit/IP), penghapusan token dari query string URL, **atomic `GetDel` console ticket**, & revokasi JWT di Redis saat user dihapus. |
| **🌐 Jaringan & Origin** | Validasi ketat `CORS_ALLOWED_ORIGINS` menggunakan `url.Parse`, proteksi *trusted proxies*, dan validasi origin WebSocket. |
| **📦 Hardening Kontainer & Web** | Backend berjalan sebagai **non-root `appuser` (UID 10001)** di Alpine Linux; Nginx menyuntikkan `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, & `Permissions-Policy`. |

---

## Slide 11: Tahap 4 — Testing & Verification

### A. Pengujian Fungsional & Kontrol Akses (RBAC)
| Skenario Pengujian | Hasil yang Diharapkan | Status |
| :--- | :--- | :---: |
| Health Check & Identitas Layanan | `/api/v1/health` mengembalikan `status: healthy` & service `Private Cloud` | ✅ PASS |
| Enkripsi Secret Klaster di DB | Kolom `auth_secret` tersimpan berawalan `enc:v1:...` & absen dari respons API | ✅ PASS |
| Pembatasan Billing pada Operator | Akses Operator ke `/billing/report`, `/billing/rates`, `/metering/summary` → `403 Forbidden` | ✅ PASS |
| Isolasi Telemetry & Akses VM | Operator ditolak saat mengakses telemetri VM yang tidak ditugaskan (`CheckOperatorVMAccess`) | ✅ PASS |
| Visualisasi Live Telemetry | Radial Donut Gauge & SVG Wave Chart memperbarui data otomatis tiap 3,5 detik | ✅ PASS |

### B. Hasil Security Assessment & Remediasi (11 Temuan)
Seluruh **11 temuan asesmen keamanan** telah diperbaiki dan diverifikasi ulang:
- 🔴 **2 Kritis (`SEC-01`, `SEC-02`):** Kebocoran `auth_secret` & manajemen `.env`/kredensial default → **Terselesaikan**
- 🟠 **3 Tinggi (`SEC-03` – `SEC-05`):** CORS terbuka, SSRF/Path Injection, & bypass lab vCenter → **Terselesaikan**
- 🟡 **4 Menengah (`SEC-06` – `SEC-09`):** IDOR telemetry, WS ticket non-atomic, revokasi JWT, & TLS → **Terselesaikan**
- 🔵 **2 Rendah (`SEC-10`, `SEC-11`):** Spoofing rate limiter, kontainer root, & Nginx security headers → **Terselesaikan**

---

## Slide 12: Tahap 5 — Deployment & Maintenance

### Deployment Mandiri dengan Docker Compose (*Virgin State*)

```bash
# 1. Clone repositori proyek
git clone https://github.com/saiful/IaaS-dashboard.git && cd IaaS-dashboard

# 2. Konfigurasi variabel lingkungan & kunci enkripsi AES-256 (>= 32 karakter)
cp .env.example .env

# 3. Build image dan jalankan seluruh kontainer
docker compose up --build -d
```

### Peta Layanan Aktif & Operasional Pemeliharaan
| Kontainer | Port | Status & Peran |
| :--- | :---: | :--- |
| `iaas-frontend` | `3000` | Web Dashboard React + Nginx Security Headers |
| `iaas-backend` | `8080` | Go REST API & WebSocket Tunnel (`appuser` non-root) |
| `iaas-postgres` | `5432` | Basis Data Relasional (`iaas_db`, healthcheck aktif) |
| `iaas-redis` | `6379` | Distributed Lock, Tiket Konsol & JWT Revocation |

**Prosedur Maintenance Berkala:**
- Rotasi berkala `JWT_SECRET`, `MASTER_ENCRYPTION_KEY`, dan penggantian password default `admin`.
- Pemantauan log real-time (`docker compose logs -f`) dan pencadangan volume database PostgreSQL.

---

## Slide 13: Skenario Live Demo Aplikasi

### Alur Demonstrasi 5 Langkah

```mermaid
flowchart LR
    S1["1. Login Admin\n(Overview & Health)"] --> S2["2. Cluster Discovery\n(Proxmox & VMware)"]
    S2 --> S3["3. Live Telemetry\n(SVG Donut & Wave)"]
    S3 --> S4["4. Remote Console\n& Backup Center"]
    S4 --> S5["5. Uji RBAC Operator\n(Billing Tersembunyi)"]
```

1. **Login sebagai `ADMIN`:** Menampilkan ringkasan kapasitas klaster, status kontainer sehat, dan menu Billing/Metering.
2. **Eksplorasi Klaster & Topologi:** Menunjukkan host fisik (*nodes*), kapasitas sumber daya, dan katalog ISO.
3. **Buka Modal Live Telemetry:** Memperlihatkan **diagram radial gauge** CPU/RAM serta **grafik gelombang real-time** (interval 3,5 detik).
4. **Remote Console & Backup:** Membuka konsol VM langsung di browser melalui WebSocket dan meninjau manajemen snapshot backup.
5. **Beralih ke Akun `OPERATOR`:** Membuktikan bahwa operator hanya melihat VM miliknya dan seluruh fitur Billing tidak tampil serta diblokir (`403 Forbidden`).

---

## Slide 14: Kesimpulan & Tanya Jawab

### Kesimpulan Proyek
- **Berhasil Diterapkan Secara Terstruktur:** Seluruh fase **Metodologi Waterfall** (Analisis Kebutuhan, Desain Sistem, Implementasi, Pengujian, hingga Deployment) telah diselesaikan dan terdokumentasi secara utuh.
- **Orkestrasi Hybrid Terpusat:** Menyatukan manajemen **Proxmox VE** dan **VMware vSphere** dalam satu portal **Private Cloud IaaS** yang responsif.
- **Observabilitas Modern:** Monitoring VM ditingkatkan menjadi diagram **SVG Radial Gauge** & **Wave Timeline Chart** interaktif beserta *in-browser console*.
- **Teruji Secara Fungsional & Keamanan:** Isolasi RBAC (Admin vs Operator) berjalan ketat dan seluruh **11 temuan asesmen keamanan** telah dimitigasi sesuai standar enterprise.

<br/>

<div align="center">

### 🙏 Terima Kasih
**Sesi Tanya Jawab (Q&A)**

</div>
