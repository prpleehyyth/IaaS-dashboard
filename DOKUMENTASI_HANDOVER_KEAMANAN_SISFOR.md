# DOKUMENTASI HANDOVER, ARSITEKTUR KEAMANAN & PANDUAN OPERASIONAL (MANUAL GUIDE)
**Sistem**: Private Cloud Multi-Tenant Hybrid IaaS Controller (Proxmox VE & VMware vSphere/vCenter)  
**Organisasi**: PT PAL Indonesia — Divisi Teknologi Informasi / Sistem Informasi (Sisfor)  
**Tujuan Dokumen**: Handover Teknis, Panduan Pengguna (Admin & Operator), dan Referensi Pemeriksaan Keamanan Sistem Informasi (InfoSec / Security Assessment)

---

## 1. Ringkasan Eksekutif (Executive Summary)

**Private Cloud Multi-Tenant Hybrid IaaS Controller** adalah platform orkestrasi dan portal *self-service* infrastruktur virtualisasi terpusat yang mengintegrasikan dua ekosistem hypervisor enterprise:
1. **Proxmox VE (KVM/QEMU & LXC)** beserta **Proxmox Backup Server (PBS)**.
2. **VMware vSphere / vCenter Server (ESXi)** beserta **NetApp ONTAP SnapCenter (SnapMirror/SnapVault)** dan **Veeam Backup & Replication (vSphere CBT & Scale-Out Repository)**.

Sistem ini dirancang dengan prinsip **Defense-in-Depth**, **Strict Role-Based Access Control (RBAC)** antara **Administrator** dan **Operator**, **isolasi Multi-Tenant**, serta **otomatisasi penuh Backup (Warm & Cold) dan Self-Service Restore**.

---

## 2. Arsitektur Sistem & Topologi Jaringan

```mermaid
flowchart LR
    subgraph Client["Jaringan Internal User"]
        Browser["Web Browser (Admin / Operator)"]
    end

    subgraph DMZ_App["Docker Host / Application Tier"]
        Nginx["iaas-frontend (Nginx :3000 -> :80)"]
        API["iaas-backend (Go Gin API :8080)"]
        PG[("iaas-postgres (PostgreSQL 16 :5432 Local-Only)")]
        Redis[("iaas-redis (Redis 7 :6379 Local-Only)")]
    end

    subgraph Infra["Jaringan Manajemen Hypervisor & Storage"]
        PVE["Proxmox VE Cluster (:8006 HTTPS API)"]
        PBS["Proxmox Backup Server (via PVE Storage API)"]
        VC["VMware vCenter Server (:443 REST/SOAP)"]
        NetApp["NetApp ONTAP / Veeam B&R Repo"]
    end

    Browser -->|"HTTP/HTTPS (:3000) + Bearer JWT"| Nginx
    Nginx -->|"Reverse Proxy /api/v1 & WebSocket"| API
    API -->|"SQLx Connection Pool"| PG
    API -->|"Distributed Lock & Session Revocation"| Redis
    API -->|"PVEAPIToken (TLS)"| PVE
    PVE -->|"vzdump / qmrestore"| PBS
    API -->|"vSphere Session Token (TLS)"| VC
    VC -->|"SnapMirror / SnapVault / CBT"| NetApp
```

### 2.1 Daftar Komponen & Port Layanan ([`docker-compose.yml`](file:///home/ubuntu/IaaS-dashboard/docker-compose.yml))

| Nama Container | Teknologi | Port Ekspos | Binding Jaringan | Fungsi Utama |
| :--- | :--- | :--- | :--- | :--- |
| `iaas-frontend` | React 18 + Vite + Nginx Alpine | `3000 -> 80/tcp` | `0.0.0.0:3000` | Antarmuka Web SPA & Reverse Proxy |
| `iaas-backend` | Go (Golang) + Gin Framework | `8080 -> 8080/tcp` | `0.0.0.0:8080` | REST API Controller, Auth, Hypervisor Driver, Auto-Backup Scheduler |
| `iaas-postgres` | PostgreSQL 16 Alpine | `5432/tcp` | `127.0.0.1:5432` (**Host-Local Only**) | Penyimpanan utama (Tenants, Users, Clusters, VMs, Backups, Audit Logs) |
| `iaas-redis` | Redis 7 Alpine | `6379/tcp` | `127.0.0.1:6379` (**Host-Local Only**) | Distributed Mutex Lock operasi VM, Konsol Tiket Satu-Kali-Pakai, & Revokasi Sesi JWT |

> [!IMPORTANT]
> Port database PostgreSQL (`5432`) dan Redis (`6379`) diikat secara ketat ke `127.0.0.1` pada [`docker-compose.yml`](file:///home/ubuntu/IaaS-dashboard/docker-compose.yml#L13-L28) sehingga **tidak terekspos ke jaringan luar**.

---

## 3. Kontrol Keamanan Sistem Informasi (Untuk Pemeriksaan Tim Security / Sisfor)

Bagian ini merinci kendali keamanan aplikasi (*Application & Infrastructure Security Controls*) yang telah diimplementasikan pada kode sumber untuk keperluan audit/uji keamanan (VA/Pentest):

### 3.1 Autentikasi, Manajemen Sesi & Proteksi Brute-Force
1. **Password Hashing (`bcrypt`)**:
   - Seluruh password pengguna di-hash menggunakan algoritma `golang.org/x/crypto/bcrypt` (`bcrypt.DefaultCost`) sebelum disimpan ke kolom `password_hash` pada tabel `users`. Plaintext password tidak pernah disimpan atau dicatat di log.
2. **Stateless JWT dengan Verifikasi Algoritma Ketat ([`auth_middleware.go`](file:///home/ubuntu/IaaS-dashboard/backend/internal/middleware/auth_middleware.go#L43-L61))**:
   - Token menggunakan tanda tangan `HMAC-SHA256` (`HS256`) dan memvalidasi klaim `user_id`, `tenant_id`, `username`, `role`, serta `exp` (masa berlaku).
   - Mencegah serangan *JWT Algorithm Confusion* (`none` / `RS256` downgrade) dengan pengecekan eksplisit `token.Method.(*jwt.SigningMethodHMAC)`.
3. **Revokasi Sesi Instan via Redis ([`auth_middleware.go`](file:///home/ubuntu/IaaS-dashboard/backend/internal/middleware/auth_middleware.go#L59-L63))**:
   - Saat user dihapus atau dinonaktifkan oleh Admin, ID user dimasukkan ke daftar revokasi Redis (`redisClient.IsUserRevoked`), sehingga token JWT yang masih aktif langsung ditolak (`401 Unauthorized`) tanpa menunggu kedaluwarsa.
4. **Rate Limiting Anti Brute-Force ([`rate_limit.go`](file:///home/ubuntu/IaaS-dashboard/backend/internal/middleware/rate_limit.go#L14-L98))**:
   - Endpoint `/api/v1/auth/login` dilindungi oleh *IP-based Sliding Window Rate Limiter* (maksimal **10 percobaan per menit per IP**) dengan batas memori anti-flooding (`maxTrackedIPs = 10000`) dan pembersihan otomatis setiap 10 menit.

### 3.2 Enkripsi Kredensial Hypervisor saat Istirahat (Encryption-at-Rest)
- **AES-256-GCM ([`config.go`](file:///home/ubuntu/IaaS-dashboard/backend/internal/config/config.go#L110-L162))**:
  - Rahasia autentikasi hypervisor (`auth_secret` seperti Proxmox API Token Secret dan password vCenter) **dienkripsi menggunakan AES-256-GCM** dengan *authenticated nonce* acak (`crypto/rand`) dan disimpan dengan prefix `enc:v1:<base64>`.
  - Selain itu, field `AuthSecret` pada struct `models.Cluster` diberi tag `json:"-"` ([`models.go`](file:///home/ubuntu/IaaS-dashboard/backend/internal/models/models.go#L100)) sehingga **tidak pernah ikut terkirim dalam respons JSON API** ke browser.

### 3.3 Proteksi Server-Side Request Forgery (SSRF)
- **Validasi Endpoint Hypervisor Ketat ([`cluster_service.go`](file:///home/ubuntu/IaaS-dashboard/backend/internal/services/cluster_service.go#L323-L388))**:
  - Fungsi `validateHypervisorEndpoint` memvalidasi setiap URL cluster sebelum backend melakukan koneksi keluar:
    - Hanya mengizinkan skema `http://` atau `https://`.
    - Memblokir host metadata cloud dan layanan internal (`169.254.169.254`, `metadata.google.internal`, `postgres`, `iaas-postgres`, `redis`, `iaas-redis`, `backend`, `frontend`).
    - Memblokir port sensitif internal (`5432` PostgreSQL, `6379` Redis, `8080` API internal, `22` SSH).
    - Memblokir resolusi DNS ke IP *link-local* (`169.254.0.0/16`, `fe80::/10`) dan *loopback* (`127.0.0.1`, `::1`).

### 3.4 Proteksi SQL Injection & Concurrency Race Condition
- **Parameterized Queries**: Seluruh query database di [`vm_service.go`](file:///home/ubuntu/IaaS-dashboard/backend/internal/services/vm_service.go), [`cluster_service.go`](file:///home/ubuntu/IaaS-dashboard/backend/internal/services/cluster_service.go), dan [`user_service.go`](file:///home/ubuntu/IaaS-dashboard/backend/internal/services/user_service.go) menggunakan *prepared/parameterized statements* (`$1, $2, ...` atau `:named_param`).
- **Distributed Redis Locking**: Operasi kritikal pada VM (Start, Stop, Restart, Rebuild, Restore Backup) dilindungi oleh Redis Mutex Lock (`vm:<uuid>:power` selama 15–20 detik) untuk mencegah *race condition* atau *double-execution*.

### 3.5 Kebijakan CORS & Keamanan Konsol WebSocket
- **Strict CORS Validation ([`main.go`](file:///home/ubuntu/IaaS-dashboard/backend/cmd/api/main.go#L72-L81) & [`main.go`](file:///home/ubuntu/IaaS-dashboard/backend/cmd/api/main.go#L171-L193))**:
  - Hanya mengizinkan origin yang terdaftar pada `CORS_ALLOWED_ORIGINS`, domain internal `*.pal.co.id`, dan subnet privat RFC1918.
- **One-Time Ephemeral Console Ticket**:
  - Akses konsol layar VM (noVNC / WebMKS) pada `/api/v1/vms/:id/console/ws` menggunakan tiket acak yang disimpan di Redis dengan TTL singkat dan langsung dihapus saat koneksi WebSocket terbentuk.

---

## 4. Matriks Hak Akses Role-Based Access Control (RBAC)

Sistem memisahkan secara tegas kewenangan antara **Administrator (`admin`)** dan **Operator (`operator`)**:

| Modul / Fitur | Administrator (`admin`) | Operator (`operator`) | Keterangan Penegakan Keamanan |
| :--- | :---: | :---: | :--- |
| **Manajemen Cluster & Node Fisik** | Penuh (CRUD & Sync) | Tidak Ada Akses | Diblokir di `RequireRole("admin")` & disembunyikan di UI |
| **Manajemen User & Tenant Quota** | Penuh (CRUD & Assign VM) | Tidak Ada Akses | Diblokir di `RequireRole("admin")` |
| **Provisioning (Create / Edit / Delete VM)** | Penuh | Tidak Ada Akses | Hanya Admin yang dapat membuat/menghapus VM |
| **Menentukan Lokasi Storage & Kebijakan Backup** | **Penuh** (PBS / NetApp / Veeam, Warm & Cold) | **Tidak Diizinkan (`403 Forbidden`)** | Operator **tidak dapat memilih lokasi penyimpanan backup** maupun menghapus snapshot |
| **Operasi Daya VM (Start / Stop / Restart)** | Semua VM | Hanya VM yang Ditugaskan | Dicek melalui tabel `user_vm_assignments` |
| **Konsol Remote VM (noVNC / WebMKS)** | Semua VM | Hanya VM yang Ditugaskan | Dicek melalui tabel `user_vm_assignments` |
| **Melihat Daftar Backup (Warm & Cold)** | Semua Backup | Hanya Backup milik VM yang Ditugaskan | Filter otomatis di query SQL & validasi kepemilikan |
| **Self-Service Restore VM (Warm & Cold)** | Semua VM | **Diizinkan** (Hanya VM yang Ditugaskan) | Operator dapat melakukan **Restore Warm** maupun **Restore Cold** mandiri |
| **Billing, Tarif & Audit Log Global** | Penuh | Terbatas pada Aktivitas Sendiri | Enforced di API |

---

## 5. Arsitektur Backup & Disaster Recovery (Warm & Cold Otomatis)

### 5.1 Mekanisme Backup Multi-Hypervisor
1. **Proxmox VE $\rightarrow$ Proxmox Backup Server (PBS)**:
   - Terintegrasi melalui **Proxmox VE Storage API** (`/api2/json/nodes/{node}/storage`, `/api2/json/nodes/{node}/vzdump`, dan `/api2/json/nodes/{node}/qemu`).
   - **Warm Backup (Live Snapshot)**: Mode `snapshot` dengan *QEMU dirty-bitmap incremental* dan kompresi `ZSTD` tanpa *downtime* (VM tetap menyala).
   - **Cold Backup (Offline Archive)**: Mode `stop` konsisten penuh dengan deduplikasi chunk SHA-256 ke datastore PBS.
2. **VMware vCenter $\rightarrow$ NetApp ONTAP & Veeam B&R**:
   - **NetApp ONTAP SnapCenter**: Menggunakan **SnapMirror** untuk *Warm Backup* (live storage snapshot) dan **SnapVault** untuk *Cold Backup* (arsip jangka panjang).
   - **Veeam Backup & Replication**: Menggunakan **vSphere Changed Block Tracking (CBT)** (`.vib`) untuk *Warm Backup* dan **Scale-Out Backup Repository (SOBR)** (`.vbk`) untuk *Cold Backup*.

### 5.2 Auto-Backup & Pembacaan Backup Lingkungan Otomatis (`SyncEnvironmentBackups`)
- **Berjalan Otomatis Tanpa Take Snapshot Manual**:
  - Ketika Administrator memilih add-on **Warm Backup** atau **Cold Backup** saat pembuatan/pengaturan VM, sistem langsung membuat *baseline backup* secara otomatis dan menjadwalkan backup berkala (`HOURLY`, `DAILY`, atau `WEEKLY`) melalui *background worker* (`startAutoBackupWorker` di [`main.go`](file:///home/ubuntu/IaaS-dashboard/backend/cmd/api/main.go#L211-L227)).
- **Auto-Discovery Backup Lingkungan Eksisting**:
  - Sistem secara otomatis memindai job backup aktif (`/cluster/backup`) dan isi repository storage (`/nodes/{node}/storage/{storage}/content?content=backup` pada Proxmox serta kebijakan NetApp/Veeam pada vCenter) sehingga seluruh backup **Warm** dan **Cold** yang sudah berjalan di lingkungan langsung terbaca di dashboard.

---

## 6. Panduan Operasional Pengguna (Manual Guide)

### 6.1 Cara Menjalankan & Memverifikasi Sistem (Deployment Guide)
1. Pastikan Docker dan Docker Compose telah terpasang di server host.
2. Sesuaikan konfigurasi variabel lingkungan pada file [`.env`](file:///home/ubuntu/IaaS-dashboard/.env) (khususnya `JWT_SECRET` minimal 32 karakter unik saat mode `PRODUCTION`).
3. Jalankan seluruh layanan dengan perintah:
   ```bash
   cd /home/ubuntu/IaaS-dashboard
   docker compose up -d --build
   ```
4. Verifikasi status kesehatan layanan:
   ```bash
   curl -s http://localhost:8080/api/v1/health
   docker compose ps
   ```
5. Akses antarmuka web melalui browser pada `http://<IP-SERVER>:3000`.

### 6.2 Panduan untuk Administrator
1. **Mendaftarkan & Menyinkronkan Cluster Hypervisor**:
   - Buka menu **Overview** $\rightarrow$ klik **Tambah Cluster** untuk mendaftarkan endpoint **Proxmox VE** (`https://<IP-PVE>:8006` dengan API Token `USER@REALM!TOKENID` + `SECRET`) atau **VMware vCenter**.
   - Klik **Sync Cluster** untuk memindai node fisik dan seluruh VM yang sudah berjalan di hypervisor secara otomatis.
2. **Membuat VM dengan Add-On Auto-Backup (Warm / Cold)**:
   - Buka menu **Virtual Machines** $\rightarrow$ klik **Deploy Instance Baru**.
   - Pada **Langkah 4 (Jaringan & Keamanan / Add-On Backup)**:
     - Untuk **Proxmox VE**, engine otomatis menggunakan **Proxmox Backup Server (PBS)**.
     - Untuk **VMware vCenter**, Admin dapat memilih antara **Engine 1: NetApp ONTAP / SnapCenter** atau **Engine 2: Veeam Backup & Replication**.
     - Pilih **Warm Backup (Live)** atau **Cold Backup (Offline)** beserta kuota repository dan jadwal otomatis (`Setiap Jam`, `Harian`, atau `Mingguan`).
   - Begitu VM selesai dibuat, backup berjalan **100% otomatis di latar belakang** tanpa perlu menekan tombol *Take Snapshot* manual.
3. **Menugaskan VM ke Operator**:
   - Buka menu **Users & Access** $\rightarrow$ pilih akun Operator $\rightarrow$ klik **Assign VM** $\rightarrow$ centang VM yang boleh dikelola dan di-*restore* oleh Operator tersebut.

### 6.3 Panduan untuk Operator (Self-Service Restore Warm & Cold)
1. **Login sebagai Operator**:
   - Masuk ke portal menggunakan akun Operator. Operator hanya akan melihat daftar VM yang telah ditugaskan kepadanya.
2. **Melihat Daftar Backup (Warm & Cold)**:
   - Buka menu **Backup & Restore** di bilah navigasi atas, atau klik tombol **Backup & Restore** pada kolom tabel VM.
   - Operator dapat melihat seluruh titik pemulihan (**🔥 Warm Backup** maupun **❄️ Cold Backup**) yang berjalan di lingkungan beserta informasi ukuran, komposisi kompresi, waktu pembuatan, dan nama repository penyimpanan.
   - Sesuai kebijakan keamanan, Operator **tidak dapat mengubah lokasi penyimpanan backup** maupun menghapus arsip backup.
3. **Melakukan Restore VM Mandiri (Warm / Cold)**:
   - Pada daftar *Restore Point*, pilih titik waktu backup yang diinginkan (baik bertipe **WARM** maupun **COLD**).
   - Klik tombol **Restore Warm** atau **Restore Cold**.
   - Pada kotak konfirmasi yang muncul, centang opsi *"Nyalakan VM otomatis setelah proses Restore selesai (Auto-Start VM)"* bila diinginkan, lalu klik **Ya, Restore Sekarang**.
   - Sistem akan mengakuisisi *lock* eksklusif, memulihkan volume disk VM dari PBS / NetApp / Veeam, menyalakan kembali VM, dan mencatat aktivitas tersebut ke dalam **Audit Logs**.

---

## 7. Daftar Endpoint REST API & Cakupan Pengujian Keamanan (Pentest Scope)

Berikut adalah daftar endpoint API pada `http://<IP-SERVER>:8080/api/v1` yang dapat diuji oleh Tim Keamanan Sisfor:

| Method | Endpoint | Autentikasi | Role Diizinkan | Deskripsi & Titik Uji Keamanan |
| :--- | :--- | :---: | :---: | :--- |
| `GET` | `/api/v1/health` | Publik | Semua | Pemeriksaan status layanan |
| `POST` | `/api/v1/auth/login` | Publik (Rate-Limited) | Semua | Autentikasi JWT (Uji Brute-Force Rate Limit: maks 10 req/menit) |
| `GET` | `/api/v1/auth/me` | Bearer JWT | Admin, Operator | Profil user aktif & verifikasi revokasi token |
| `GET` | `/api/v1/vms` | Bearer JWT | Admin, Operator | Daftar VM (Uji IDOR/Isolasi: Operator hanya menerima VM yang di-*assign*) |
| `POST` | `/api/v1/vms` | Bearer JWT | **Admin Only** | Provisioning VM & konfigurasi Add-On Auto-Backup |
| `PUT` | `/api/v1/vms/:id` | Bearer JWT | **Admin Only** | Rekonfigurasi spesifikasi & kebijakan backup VM |
| `DELETE` | `/api/v1/vms/:id` | Bearer JWT | **Admin Only** | Penghapusan VM |
| `POST` | `/api/v1/vms/:id/action` | Bearer JWT | Admin, Operator* | Start / Stop / Restart VM (*Operator hanya pada VM yang di-*assign*) |
| `GET` | `/api/v1/backups` | Bearer JWT | Admin, Operator* | Daftar seluruh backup Warm & Cold yang berjalan di lingkungan |
| `POST` | `/api/v1/backups/sync` | Bearer JWT | Admin, Operator | Sinkronisasi pembacaan backup dari PBS / NetApp / Veeam |
| `GET` | `/api/v1/backups/storages` | Bearer JWT | Admin, Operator | Daftar repository penyimpanan backup |
| `GET` | `/api/v1/vms/:id/backups` | Bearer JWT | Admin, Operator* | Daftar restore point Warm & Cold milik satu VM |
| `POST` | `/api/v1/vms/:id/backup` | Bearer JWT | **Admin Only** | Mengatur lokasi/kebijakan backup & pemicu backup (`403` jika diakses Operator) |
| `POST` | `/api/v1/vms/:id/backups/:backupId/restore` | Bearer JWT | Admin, Operator* | **Self-Service Restore VM** dari titik backup Warm atau Cold |
| `DELETE` | `/api/v1/vms/:id/backups/:backupId` | Bearer JWT | **Admin Only** | Menghapus snapshot backup (`403` jika diakses Operator) |
| `POST` | `/api/v1/clusters/test-connection` | Bearer JWT | **Admin Only** | Uji koneksi hypervisor (Uji proteksi SSRF terhadap IP internal/loopback) |
| `GET` | `/api/v1/audit-logs` | Bearer JWT | Admin, Operator* | Jejak audit seluruh aktivitas kritikal |

---

## 8. Checklist Kesiapan Pemeriksaan Keamanan (Security Assessment Checklist)

- [x] **Kredensial Default & Secret**: Mendukung pergantian `JWT_SECRET` dan `MASTER_ENCRYPTION_KEY` melalui environment variable.
- [x] **Enkripsi Data Sensitif**: Token/Password Hypervisor dienkripsi dengan `AES-256-GCM` di PostgreSQL dan disembunyikan dari respons API (`json:"-"`).
- [x] **Pemisahan Hak Akses (RBAC)**: Operator diblokir di level API (`403 Forbidden`) dan UI dari memilih lokasi penyimpanan backup, membuat/menghapus VM, maupun menghapus backup; Operator hanya dapat melakukan **Restore (Warm & Cold)** dan operasi daya pada VM miliknya.
- [x] **Isolasi Port Database**: PostgreSQL (`5432`) dan Redis (`6379`) hanya terikat pada loopback host (`127.0.0.1`).
- [x] **Jejak Audit (Non-Repudiation)**: Seluruh aksi `CREATE_VM`, `EDIT_VM`, `BACKUP_VM`, `AUTO_BACKUP_VM`, `RESTORE_VM`, `DELETE_BACKUP`, dan aksi daya tercatat lengkap beserta `user_id`, `tenant_id`, `vm_id`, waktu, dan detail status pada tabel `vm_activity_logs`.
