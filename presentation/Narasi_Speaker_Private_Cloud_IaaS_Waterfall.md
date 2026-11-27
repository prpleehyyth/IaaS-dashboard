# 🎤 Naskah Narasi Speaker — Presentasi Private Cloud IaaS
**File Slide:** `Private_Cloud_IaaS_Waterfall.pptx` (14 Slide • 16:9 Widescreen)  
**Metodologi:** Waterfall (SDLC)  
**Estimasi Durasi Total:** ± 12 – 15 Menit *(di luar sesi Live Demo & Q&A)*

> **Petunjuk Penggunaan:**  
> - Naskah di bawah ini sinkron 1-ke-1 dengan 14 slide pada [Private_Cloud_IaaS_Waterfall.pptx](file:///home/ubuntu/IaaS-dashboard/presentation/Private_Cloud_IaaS_Waterfall.pptx) (ringkasannya juga sudah tertanam di *Notes Pane* PowerPoint).  
> - Tanda **`[Tunjuk ...]`** menandakan momen visual saat presenter mengarahkan perhatian audiens ke bagian tertentu pada slide.

---

## Slide 1: Cover / Judul
**⏱️ Estimasi:** 30 detik

> "Selamat pagi/siang Bapak/Ibu dan rekan-rekan sekalian. Perkenalkan, saya `[Nama Anda]`. Pada kesempatan kali ini, saya akan mempresentasikan proyek **Private Cloud IaaS** — sebuah *Multi-Tenant Hybrid Cloud Controller & Fleet Orchestrator* yang kami kembangkan menggunakan **Metodologi Waterfall**. Platform ini dirancang untuk mengelola infrastruktur **Proxmox VE 9.2** dan **Proxmox Backup Server (PBS)** secara terpusat, aman, dan 100% berbasis data nyata."

---

## Slide 2: Latar Belakang & Rumusan Masalah
**⏱️ Estimasi:** 1 menit

> "Ada empat tantangan utama yang melatarbelakangi pembangunan sistem ini. **`[Tunjuk 4 kartu masalah]`**
>
> Pertama, **risiko akses langsung ke hypervisor**. Memberikan akses langsung ke panel Proxmox VE kepada operator berisiko mengubah konfigurasi host fisik atau mengganggu VM milik tim lain.
>
> Kedua, **pemantauan performa dan manajemen backup belum terpadu** — monitoring resource, konsol remote, serta backup *Warm* dan *Cold* ke PBS masih terpisah.
>
> Ketiga, **kebutuhan standarisasi tarif dan privasi finansial**. Perhitungan biaya sewa berdasarkan Master Rate Card dan RAB perlu terotomatisasi namun tetap tersembunyi dari peran Operator.
>
> Keempat, **kebutuhan keamanan tingkat enterprise** untuk melindungi kredensial klaster dan sesi login.
>
> Oleh karena itu, tujuan proyek ini adalah membangun satu *control plane* Private Cloud terpusat, multi-tenant, 100% data real Proxmox VE dan PBS, dengan pendekatan **Waterfall**."

---

## Slide 3: Metodologi Pengembangan — Model Waterfall
**⏱️ Estimasi:** 1 menit

> "Kami memilih **Metodologi Waterfall** karena sistem ini menyentuh lapisan infrastruktur kritikal dan kalkulasi finansial korporasi. **`[Tunjuk diagram tangga 5 tahap]`**
>
> Pengembangan dilakukan secara sekuensial melalui lima tahap terukur:
> 1. **Requirement Analysis** — pemetaan kebutuhan fungsional, non-fungsional, dan isolasi RBAC.
> 2. **System Design** — perancangan arsitektur Multi-Tier dan 10 tabel basis data PostgreSQL.
> 3. **Implementation** — pengkodean backend Go, frontend React, integrasi PBS nyata, Master Rate Card, dan *Security Hardening*.
> 4. **Testing & Verification** — uji fungsional, verifikasi RBAC, serta remediasi 11 temuan asesmen keamanan.
> 5. **Deployment & Maintenance** — pengemasan kontainer Docker Compose siap pakai.
>
> Mari kita telusuri hasil dari setiap tahapannya."

---

## Slide 4: Tahap 1 — Requirement Analysis (Fungsional & Non-Fungsional)
**⏱️ Estimasi:** 1 menit

> "Pada tahap pertama, **Requirement Analysis**, kami menetapkan tujuh kebutuhan fungsional utama **`[Tunjuk tabel kiri]`**: orkestrasi klaster Proxmox VE nyata, manajemen siklus hidup VM dalam 3 tier, telemetri visual SVG, remote console di browser, backup & restore PBS (*Warm* dan *Cold*), sistem billing Master Rate Card khusus Admin, serta audit log.
>
> Di sisi **non-fungsional** **`[Tunjuk 4 kartu kanan]`**, kami menetapkan standar keamanan ketat — enkripsi AES-256-GCM, session timeout 15 menit, mitigasi SSRF, *distributed lock* Redis, jaminan *zero dummy data*, serta portabilitas deployment via Docker Compose."

---

## Slide 5: Tahap 1 — Pemetaan Aktor & RBAC Multi-Tenant
**⏱️ Estimasi:** 1 menit

> "Berikut adalah matriks **Role-Based Access Control (RBAC)** yang memisahkan peran **Administrator** dan **VM Operator**. **`[Tunjuk tabel perbandingan]`**
>
> Administrator memiliki kendali penuh atas klaster, host fisik, pembuatan dan penghapusan VM, manajemen user, serta seluruh modul keuangan.
>
> Sementara Operator hanya dapat mengelola VM yang secara eksplisit ditugaskan kepadanya — seperti Start, Stop, Restart, Rebuild OS, Live Monitor, Remote Console, dan Restore backup.
>
> Satu kebijakan tegas yang kami terapkan: **`[Tunjuk baris Billing]`** seluruh modul **Billing & Metering** dihapus dari tampilan Operator dan diblokir di backend dengan status **HTTP 403 Forbidden**, dilengkapi pengecekan anti-IDOR pada endpoint telemetri."

---

## Slide 6: Tahap 2 — System Design (Arsitektur Sistem Multi-Tier)
**⏱️ Estimasi:** 1 menit 15 detik

> "Berlanjut ke tahap kedua, **System Design**. Diagram ini menggambarkan alur komunikasi sistem dari kiri ke kanan. **`[Tunjuk diagram arsitektur]`**
>
> Seluruh trafik dari browser pengguna masuk melalui **Nginx Alpine** pada port `3000` yang menyajikan React SPA, meneruskan koneksi WebSocket, dan menyuntikkan *HTTP security headers*.
>
> Di belakangnya berdiri **Backend Core berbasis Go 1.22 dan Gin** (`:8080`) yang berjalan sebagai user *non-root* `appuser`. Backend berkomunikasi langsung dengan **Proxmox VE 9.2** (`:8006`) yang terhubung ke **Proxmox Backup Server (PBS)** (`:8007`).
>
> Untuk penyimpanan, **PostgreSQL 16** menyimpan data relasional dan kredensial terenkripsi, sedangkan **Redis 7** menangani *distributed lock* operasi daya & backup, tiket konsol sekali pakai, serta daftar revokasi JWT."

---

## Slide 7: Tahap 2 — Perancangan Basis Data Relasional
**⏱️ Estimasi:** 1 menit

> "Pada sisi perancangan basis data PostgreSQL 16, terdapat **10 tabel utama** yang dikelompokkan dalam empat domain. **`[Tunjuk 4 kartu domain]`**
>
> 1. **Multi-Tenancy & RBAC:** tabel `tenants`, `users`, dan `user_vm_assignments` untuk kuota serta pemetaan akses VM granular.
> 2. **Infrastruktur Fisik:** `clusters` (dengan kolom `auth_secret` terenkripsi `enc:v1:...`) dan `nodes`.
> 3. **Komputasi & Backup PBS:** `virtual_machines` dan `vm_backups` yang menyimpan *volid* snapshot nyata dari PBS.
> 4. **Audit, Metering & Billing:** `vm_activity_logs`, `resource_metering_samples`, serta `billing_rates` berpresisi tinggi untuk Master Rate Card."

---

## Slide 8: Tahap 3 — Implementation (Tech Stack & 100% Data Real)
**⏱️ Estimasi:** 1 menit

> "Masuk ke tahap ketiga, **Implementation**. Tabel di kiri memperlihatkan *tech stack* yang kami pakai: Go 1.22 + Gin + Gorilla WebSocket, React 18 + Vite, PostgreSQL 16, Redis 7, Proxmox VE 9.2 + PBS, dan Docker Compose.
>
> Di sisi kanan **`[Tunjuk panel gelap]`**, kami menekankan bahwa **seluruh data dummy dan fallback simulasi telah dihapus**. Dashboard murni menampilkan data real Proxmox VE dan PBS:
> - Saat menghapus VM yang sedang berjalan, backend otomatis menjalankan **Force-Stop → tunggu `STOPPED` → Destroy + Purge → verifikasi task UPID `OK`**.
> - Saat menghapus arsip backup, backend memanggil API `DELETE` langsung ke PBS/Proxmox.
> - Dan kami menambahkan status `IN_PROGRESS` serta *Redis lock* agar tidak terjadi duplikasi backup."

---

## Slide 9: Tahap 3 — Live SVG Telemetry, Remote Console & Warm vs Cold Backup
**⏱️ Estimasi:** 1 menit 15 detik

> "Ada tiga kapabilitas operasional utama yang kami bangun pada tahap implementasi:
>
> Pertama, **Live Resource Telemetry** menggunakan diagram **SVG kustom** — *Radial Donut Gauge* untuk CPU dan RAM, ditambah *Live SVG Wave Timeline Chart* dengan pembaruan otomatis setiap 3,5 detik.
>
> Kedua, **In-Browser Remote Console** bertema *dark slate* yang mendukung **Web Shell** sekaligus layar grafis **NoVNC**, diamankan tiket sekali pakai (`GetDel`, 60 detik) di Redis.
>
> Ketiga, implementasi nyata **Warm vs Cold Backup ke PBS** **`[Tunjuk tabel bawah]`**:
> - **Warm Backup (`BCK-WRM`)** menggunakan `vzdump mode=snapshot` sehingga VM **tetap menyala tanpa downtime**, jadwal default harian (`DAILY`), dengan tarif **Rp 500/GB/bulan**.
> - **Cold Backup (`BCK-CLD`)** menggunakan `vzdump mode=stop` (VM mati sejenak untuk konsistensi disk 100% penuh), jadwal default mingguan (`WEEKLY`), dengan tarif lebih hemat **Rp 250/GB/bulan**."

---

## Slide 10: Tahap 3 — Master Rate Card, 3 Tier & Kalkulator Billing
**⏱️ Estimasi:** 1 menit 15 detik

> "Di modul finansial khusus Administrator, kami menerapkan **Master Rate Card** beracuan **730 jam/bulan** (harga netto bebas pajak) dengan **3 klasifikasi tier** yang ringkas **`[Tunjuk 3 kartu tier atas]`**:
> - **Tier Kecil:** 2 vCPU, 4 GB RAM, 260 GB Storage.
> - **Tier Besar:** 8 vCPU, 64 GB RAM, 700 GB Storage.
> - **Full Custom:** bebas mengatur vCPU, RAM, Primary + Secondary Storage, OS, Backup, dan Paket Jaringan.
>
> Selain katalog tarif **`[Tunjuk tabel kiri]`**, tersedia dua kalkulator interaktif: **Kalkulator RAB Custom per VM** serta **Kalkulator Host Fisik vs Alokasi VM** **`[Tunjuk panel kanan]`** yang pada skenario 1 Host (52 Core, 392 GB RAM, 2.290 GB SSD) menampung 8 VM menunjukkan efisiensi penghematan hingga **Rp 3.888.000/bulan** atau **Rp 233,28 juta dalam kontrak 5 tahun**."

---

## Slide 11: Tahap 3 — Enterprise Security Hardening
**⏱️ Estimasi:** 1 menit 15 detik

> "Dari sisi keamanan, kami menerapkan pendekatan *Defense-in-Depth* pada empat lapisan **`[Tunjuk 4 kartu keamanan]`**:
>
> 1. **Enkripsi Kredensial:** seluruh `auth_secret` klaster dienkripsi **AES-256-GCM** di PostgreSQL dan disembunyikan dari respons API (`json:"-"`).
> 2. **Sesi Ketat 15 Menit:** masa berlaku token JWT kami perketat dari 24 jam menjadi **15 menit (900 detik)** lengkap dengan *auto-logout* otomatis di frontend, hash **Bcrypt**, *rate limiter* login, dan revokasi JWT instan di Redis.
> 3. **Proteksi Jaringan & WebSocket:** validasi anti-SSRF yang memblokir metadata cloud dan layanan internal, sanitasi path node, CORS allowlist, serta tiket konsol atomik sekali pakai.
> 4. **Hardening Kontainer:** backend Alpine berjalan sebagai *non-root* `appuser` (UID 10001) dan Nginx menyuntikkan empat header keamanan utama."

---

## Slide 12: Tahap 4 — Testing & Verification
**⏱️ Estimasi:** 1 menit

> "Pada tahap keempat, **Testing & Verification**, seluruh fitur dan lapisan keamanan telah diuji secara langsung. **`[Tunjuk tabel kiri]`**
>
> Seluruh skenario uji fungsional berstatus **PASS** — termasuk verifikasi JWT tepat 900 detik, secret tersimpan sebagai `enc:v1:...`, penolakan `403 Forbidden` bagi Operator pada modul billing, pengujian nyata backup & hapus arsip di `pbs-datastore-01`, hingga uji destroy VM yang sedang *running* di Proxmox VE.
>
> Di sisi kanan **`[Tunjuk panel kanan]`**, dari asesmen keamanan awal yang menemukan **11 kerentanan** (2 Kritis, 3 Tinggi, 4 Menengah, 2 Rendah), seluruhnya (`SEC-01` hingga `SEC-11`) telah **100% diremediasi dan diverifikasi ulang**."

---

## Slide 13: Tahap 5 — Deployment, Maintenance & Alur Live Demo
**⏱️ Estimasi:** 1 menit *(transisi menuju Live Demo)*

> "Pada tahap kelima, **Deployment & Maintenance**, seluruh aplikasi telah dikemas dalam **Docker Compose** (*Virgin State*). Cukup jalankan tiga langkah — *clone*, konfigurasi `.env`, dan `docker compose up --build -d` — maka keempat kontainer langsung aktif dan *healthy*.
>
> Selanjutnya, kita akan masuk ke sesi **Live Demo 5 langkah** **`[Tunjuk 5 kartu bawah]`**:
> 1. Login sebagai Administrator untuk meninjau klaster Proxmox VE 9.2.
> 2. Melihat pilihan 3 Tier (**Kecil**, **Besar**, **Full Custom**) dan backup PBS.
> 3. Membuka **Live Monitor SVG** dan **Remote Console**.
> 4. Meninjau arsip nyata di **Backup Center** serta **Master Rate Card & Kalkulator RAB**.
> 5. Beralih ke akun **Operator** untuk membuktikan isolasi VM dan tersembunyinya fitur Billing."

*(Lakukan Live Demo 3–5 menit, lalu kembali ke Slide 14)*

---

## Slide 14: Kesimpulan & Tanya Jawab
**⏱️ Estimasi:** 45 detik

> "Sebagai penutup, penerapan **Metodologi Waterfall** pada proyek **Private Cloud IaaS** telah menghasilkan platform manajemen private cloud yang sistematis, 100% terintegrasi dengan data nyata Proxmox VE dan PBS, transparan dalam perhitungan Master Rate Card 3 Tier, terisolasi melalui RBAC ketat, dan teruji keamanannya dengan 11/11 temuan diremediasi serta session timeout 15 menit.
>
> Demikian presentasi dari saya. Terima kasih atas perhatian Bapak/Ibu dan rekan-rekan sekalian, saya persilakan jika ada pertanyaan."

---

## 💡 Bank Jawaban Antisipasi Q&A (Untuk Presenter)

1. **Q: Mengapa memilih metodologi Waterfall dibanding Agile?**  
   **A:** Karena proyek ini mengendalikan infrastruktur hypervisor fisik, keamanan multi-tenant, serta perhitungan billing resmi. Model Waterfall memastikan kontrak API Proxmox/PBS, skema 10 tabel database, dan kontrol keamanan dikunci matang sejak fase desain sebelum implementasi dan audit keamanan.

2. **Q: Apa bedanya Warm Backup dan Cold Backup di sistem ini?**  
   **A:** **Warm Backup (`BCK-WRM`)** mengirim `vzdump mode=snapshot` ke Proxmox/PBS sehingga VM tetap menyala (*zero downtime*, default harian, Rp 500/GB/bln). **Cold Backup (`BCK-CLD`)** mengirim `vzdump mode=stop` sehingga VM berhenti sesaat demi konsistensi blok disk 100% penuh (default mingguan, Rp 250/GB/bln — 50% lebih hemat).

3. **Q: Di mana jadwal auto-backup disimpan, dan apakah file backup-nya benar-benar masuk ke PBS?**  
   **A:** Jadwal `HOURLY / DAILY / WEEKLY` disimpan di PostgreSQL dan dijalankan oleh *background worker* Go yang dilindungi *Redis lock* agar tidak duplikat. Ketika dieksekusi, perintah `vzdump` dikirim langsung ke Proxmox VE dan file arsipnya **benar-benar tersimpan nyata** pada datastore `pbs-datastore-01` di Proxmox Backup Server.

4. **Q: Mengapa masa sesi login dibuat 15 menit?**  
   **A:** Untuk meminimalkan risiko pembajakan sesi (*session hijacking*) apabila terminal admin/operator ditinggalkan tanpa terkunci. Setelah 15 menit (900 detik), token JWT otomatis kedaluwarsa dan frontend langsung menutup semua modal serta mengarahkan kembali ke layar login.

5. **Q: Bagaimana proteksi jika database bocor atau operator mencoba membuka halaman billing?**  
   **A:** Kredensial hypervisor di database sudah terenkripsi **AES-256-GCM** (`enc:v1:...`) dan tidak pernah dikembalikan di respons API (`json:"-"`). Untuk billing, menu disembunyikan di UI Operator **sekaligus** diblokir di middleware backend dengan **HTTP 403 Forbidden**, sehingga tidak bisa ditembus bahkan lewat pemanggilan API langsung.
