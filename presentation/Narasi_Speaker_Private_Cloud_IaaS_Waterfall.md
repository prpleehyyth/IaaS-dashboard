# 🎤 Naskah Narasi Speaker — Presentasi Private Cloud IaaS
**Pendekatan:** Metodologi Waterfall (14 Slide)  
**Estimasi Durasi Total:** ± 12 – 15 Menit (di luar sesi Q&A & Live Demo)

> **Petunjuk Penggunaan:**  
> - Teks dalam tanda kutip adalah kalimat narasi yang dapat langsung dibacakan atau diparafrasekan secara natural.  
> - Tanda **`[Klik / Tunjuk ...]`** menandakan momen visual saat presenter menunjuk bagian tertentu pada slide.

---

## Slide 1: Cover / Judul
**⏱️ Estimasi:** 30 detik

> "Selamat pagi/siang Bapak/Ibu dan rekan-rekan sekalian. Perkenalkan, saya `[Nama Anda]`. Pada kesempatan kali ini, saya akan mempresentasikan proyek pengembangan sistem **Private Cloud IaaS**—sebuah *Multi-Tenant Hybrid Cloud Controller & Fleet Orchestrator* yang dibangun menggunakan pendekatan **Metodologi Waterfall**. Platform ini dirancang untuk menyatukan pengelolaan infrastruktur virtualisasi **Proxmox VE** dan **VMware vSphere** ke dalam satu dashboard terpusat yang modern dan aman."

---

## Slide 2: Latar Belakang & Rumusan Masalah
**⏱️ Estimasi:** 1 menit

> "Sebelum masuk ke solusi, mari kita lihat latar belakang permasalahan yang sering dihadapi tim infrastruktur IT saat ini.
>
> Pertama, adanya **fragmentasi platform**. Di lingkungan enterprise, tidak jarang infrastruktur menggunakan lebih dari satu hypervisor—seperti Proxmox VE dan VMware vSphere. Administrator terpaksa berpindah-pindah dashboard dengan alur kerja yang berbeda.
>
> Kedua, **risiko keamanan akses langsung**. Jika operator atau tim pengembang diberi akses langsung ke panel hypervisor, ada risiko salah konfigurasi pada host fisik atau mengganggu VM milik tim lain.
>
> Ketiga, **pemantauan performa dan backup belum terpadu**, serta keempat, perlunya **privasi finansial** agar data biaya komputasi atau billing hanya dapat dilihat oleh administrator, bukan oleh operator harian.
>
> Dari permasalahan tersebut, tujuan proyek ini adalah membangun satu *control plane* Private Cloud terpusat yang aman, multi-tenant, dan mudah di-deploy."

---

## Slide 3: Metodologi Pengembangan — Waterfall
**⏱️ Estimasi:** 1 menit

> "Dalam membangun proyek ini, kami menerapkan **Metodologi Waterfall**. **`[Tunjuk diagram alur Waterfall dari atas ke bawah]`**
>
> Model Waterfall dipilih karena sistem yang kami bangun menyentuh lapisan infrastruktur kritikal. Spesifikasi integrasi API hypervisor, struktur basis data multi-tenant, hingga kebijakan keamanan harus didefinisikan secara matang sebelum masuk ke tahap penulisan kode.
>
> Seperti terlihat pada alur di layar, pengerjaan berjalan secara sekuensial dan terukur melalui lima tahapan utama: **Requirement Analysis**, **System Design**, **Implementation**, **Testing & Verification**, hingga **Deployment & Maintenance**. Mari kita bahas hasil dari setiap tahapannya satu per satu."

---

## Slide 4: Tahap 1 — Requirement Analysis (Kebutuhan Sistem)
**⏱️ Estimasi:** 1 menit

> "Kita masuk ke tahap pertama, yaitu **Requirement Analysis**. Pada tahap ini, kami memetakan kebutuhan menjadi dua kategori utama: fungsional dan non-fungsional.
>
> Secara **fungsional**, sistem wajib mampu melakukan orkestrasi lintas hypervisor Proxmox dan VMware, penemuan klaster serta katalog ISO secara dinamis, kontrol siklus hidup VM, pemantauan sumber daya *real-time*, konsol jarak jauh di browser, manajemen backup *warm/cold*, hingga pencatatan metering dan audit log.
>
> Sementara secara **non-fungsional**, kami menetapkan standar keamanan tinggi seperti enkripsi kredensial *at-rest* menggunakan AES-256-GCM, konkurensi tinggi untuk mencegah bentrokan perintah daya VM, serta kemudahan instalasi berbasis kontainer Docker."

---

## Slide 5: Tahap 1 — Requirement Analysis (Pemetaan Aktor & RBAC)
**⏱️ Estimasi:** 1 menit

> "Masih pada tahap analisis kebutuhan, kami merancang matriks **Role-Based Access Control (RBAC)** untuk dua peran utama: **Administrator** dan **VM Operator**. **`[Tunjuk tabel perbandingan]`**
>
> Administrator memiliki kendali penuh atas seluruh infrastruktur fisik, pembuatan dan penghapusan VM, penugasan akses, serta manajemen tarif dan laporan billing.
>
> Di sisi lain, **VM Operator** hanya diberikan ruang gerak terbatas pada VM yang secara eksplisit ditugaskan kepadanya—seperti Start, Stop, Restart, Rebuild OS, monitoring, dan konsol remote.
>
> Satu poin penting yang kami tegaskan di sini: **`[Tunjuk baris Billing]`** seluruh modul **Billing dan Metering** secara khusus dihapus dari peran Operator demi menjaga kerahasiaan data finansial perusahaan."

---

## Slide 6: Tahap 2 — System Design (Arsitektur Sistem)
**⏱️ Estimasi:** 1 menit 15 detik

> "Berlanjut ke tahap kedua, yaitu **System Design**. Berikut adalah arsitektur sistem secara menyeluruh. **`[Tunjuk diagram arsitektur dari kiri ke kanan]`**
>
> Seluruh interaksi pengguna melalui browser akan melewati **Nginx Alpine** yang berperan ganda: menyajikan antarmuka React SPA, meneruskan koneksi WebSocket, sekaligus menyisipkan *HTTP security headers*.
>
> Di belakangnya terdapat **Backend Core** berbasis **Go 1.22 dan Gin**, yang menerapkan pola *Driver Factory*. Pola ini membuat layanan bisnis cukup memanggil satu antarmuka seragam, sementara penerjemahan ke REST API Proxmox VE atau VMware vSphere ditangani secara otomatis oleh masing-masing driver.
>
> Untuk penyimpanan, kami memisahkan **PostgreSQL 16** sebagai basis data persisten dan **Redis 7** sebagai *in-memory state* untuk penguncian operasi VM, tiket konsol sekali pakai, dan pencabutan token JWT."

---

## Slide 7: Tahap 2 — System Design (Perancangan Basis Data)
**⏱️ Estimasi:** 1 menit

> "Pada sisi perancangan basis data, kami merancang **9 tabel relasional utama** di PostgreSQL 16. **`[Tunjuk ERD]`**
>
> Struktur ini dibagi menjadi empat kelompok:
> 1. **Multi-Tenancy dan Akses**, yaitu tabel `tenants`, `users`, dan `user_vm_assignments` yang mengatur pemetaan VM ke setiap operator.
> 2. **Infrastruktur Fisik**, yaitu `clusters` dan `nodes`, di mana kolom kredensial `auth_secret` dirancang untuk menyimpan nilai terenkripsi.
> 3. **Komputasi dan Proteksi**, yaitu `virtual_machines` dan `vm_backups` untuk mencatat snapshot dari PBS, NetApp, maupun Veeam.
> 4. **Observability dan Billing**, yaitu `vm_activity_logs` serta `resource_metering_samples` untuk jejak audit dan perhitungan biaya khusus Admin."

---

## Slide 8: Tahap 3 — Implementation (Tech Stack & Struktur Modul)
**⏱️ Estimasi:** 1 menit

> "Masuk ke tahap ketiga, **Implementation**. Seluruh rancangan dari tahap sebelumnya diterjemahkan ke dalam kode menggunakan *tech stack* modern yang teruji.
>
> Di sisi backend, **Go 1.22**, **Gin**, dan **Gorilla WebSocket** dipilih karena konsumsi memorinya sangat rendah dan unggul menangani banyak koneksi bersamaan.
>
> Di sisi frontend, kami membangun 18 komponen **React 18** dengan **Vite** yang dikelompokkan secara rapi—mulai dari topologi klaster, manajemen VM, pusat backup, hingga panel billing khusus Admin. Semuanya dikemas ke dalam kontainer Docker menggunakan *multi-stage build* agar ukurannya ringan."

---

## Slide 9: Tahap 3 — Implementation (Fitur Visual & Operasional)
**⏱️ Estimasi:** 1 menit 15 detik

> "Ada tiga fitur operasional unggulan yang kami soroti pada tahap implementasi ini.
>
> Pertama, **Live Resource Telemetry**. Alih-alih menampilkan teks atau bar statis, kami merancangnya ulang menjadi **diagram SVG interaktif**: terdapat *Radial Donut Gauge* untuk memantau persentase CPU dan RAM secara instan, serta *Live SVG Wave Timeline Chart* yang mengalirkan data secara *real-time* setiap 3,5 detik.
>
> Kedua, **In-Browser Remote Console**. Pengguna dapat langsung mengakses konsol grafis NoVNC dari browser melalui WebSocket tunnel yang diamankan dengan tiket sekali pakai, tanpa perlu membuka akses VPN atau port hypervisor ke jaringan publik.
>
> Ketiga, **Hybrid Backup & Restore Center** yang mendukung kebijakan backup *warm* dan *cold* terintegrasi dengan Proxmox Backup Server, NetApp ONTAP, dan Veeam."

---

## Slide 10: Tahap 3 — Implementation (Enterprise Security Hardening)
**⏱️ Estimasi:** 1 menit 15 detik

> "Karena sistem ini memegang kendali atas server virtual, aspek keamanan kami implementasikan secara berlapis atau *Defense-in-Depth*.
>
> Pertama, seluruh kredensial hypervisor dienkripsi menggunakan **AES-256-GCM** sebelum disimpan ke database dan tidak pernah dikirim balik dalam respons API.
>
> Kedua, untuk mencegah serangan **SSRF dan Path Injection**, sistem memvalidasi setiap endpoint hypervisor agar memblokir alamat metadata cloud, kontainer internal seperti Redis dan Postgres, serta melakukan sanitasi parameter node.
>
> Ketiga, di lapisan autentikasi, kami menghapus pembacaan token lewat URL, menerapkan *rate limiter* login, menjadikan tiket konsol bersifat *atomic single-use* di Redis, dan menambahkan mekanisme pencabutan JWT instan saat user dihapus.
>
> Terakhir, kontainer backend kami jalankan sebagai *non-root user* `appuser` dan Nginx menyuntikkan header keamanan standar industri."

---

## Slide 11: Tahap 4 — Testing & Verification
**⏱️ Estimasi:** 1 menit 15 detik

> "Tahap keempat dalam Waterfall adalah **Testing & Verification**. Kami melaksanakan dua pengujian menyeluruh: pengujian fungsional/RBAC dan asesmen keamanan (*Security Assessment*).
>
> Pada pengujian fungsional, **`[Tunjuk tabel atas]`** seluruh skenario kritikal lulus verifikasi—termasuk pengecekan bahwa kredensial tersimpan dalam format terenkripsi `enc:v1:...`, diagram telemetri berjalan otomatis tiap 3,5 detik, serta pembuktian bahwa akun Operator benar-benar menerima respon `403 Forbidden` saat mencoba mengakses endpoint Billing atau telemetri VM milik orang lain.
>
> Pada asesmen keamanan, **`[Tunjuk ringkasan 11 temuan]`** kami mengidentifikasi 11 temuan awal mulai dari tingkat Kritis hingga Rendah—dan seluruhnya, dari `SEC-01` hingga `SEC-11`, telah berhasil diremediasi dan diverifikasi ulang."

---

## Slide 12: Tahap 5 — Deployment & Maintenance
**⏱️ Estimasi:** 1 menit

> "Tahap kelima sekaligus terakhir dalam siklus Waterfall adalah **Deployment & Maintenance**.
>
> Seluruh ekosistem aplikasi telah diotomatisasi dengan **Docker Compose** dalam kondisi *Virgin State*. Artinya, tim operasional cukup melakukan tiga langkah sederhana: *clone* repositori, menyalin serta mengatur kunci rahasia pada file `.env`, lalu menjalankan satu perintah `docker compose up --build -d`.
>
> Keempat kontainer—frontend, backend, PostgreSQL, dan Redis—akan aktif dan terverifikasi *healthy* dalam hitungan detik. Untuk fase pemeliharaan, prosedur mencakup rotasi berkala kunci enkripsi, penggantian password default admin, pemantauan log kontainer, serta backup rutin basis data."

---

## Slide 13: Skenario Live Demo Aplikasi
**⏱️ Estimasi:** 45 detik *(sebelum berpindah ke browser untuk demo)*

> "Agar gambaran sistem ini lebih nyata, sekarang kita masuk ke sesi **Live Demo**.
>
> Ada lima hal yang akan saya tunjukkan secara berurutan: pertama, masuk sebagai Administrator untuk melihat kondisi klaster; kedua, mengeksplorasi topologi dan node fisik; ketiga, membuka modal **Live Resource Telemetry** untuk melihat diagram radial dan grafik gelombang *real-time*; keempat, menguji **In-Browser Remote Console** dan pusat backup; dan terakhir, kita akan beralih ke akun **Operator** untuk membuktikan secara langsung bahwa isolasi VM berjalan ketat dan fitur Billing sepenuhnya tersembunyi. Mari kita beralih ke aplikasi."

*(Lakukan Live Demo 3–5 menit, lalu kembali ke Slide 14)*

---

## Slide 14: Kesimpulan & Tanya Jawab
**⏱️ Estimasi:** 45 detik

> "Sebagai penutup, penerapan **Metodologi Waterfall** pada pengembangan **Private Cloud IaaS** memungkinkan setiap lapisan—mulai dari analisis kebutuhan multi-tenant, desain arsitektur dan 9 tabel basis data, implementasi fitur visual serta keamanan berlapis, hingga verifikasi 11 poin asesmen keamanan—berjalan secara sistematis dan terukur.
>
> Hasilnya adalah satu platform private cloud hybrid yang menyatukan Proxmox VE dan VMware vSphere secara aman, intuitif, dan siap pakai di lingkungan produksi.
>
> Demikian presentasi dari saya. Terima kasih atas perhatian Bapak/Ibu dan rekan-rekan sekalian. Saya persilakan apabila ada pertanyaan atau masukan."

---

## 💡 Bank Jawaban Antisipasi Q&A (Bonus untuk Presenter)

1. **Q: Mengapa memilih metodologi Waterfall dibandingkan Agile/Scrum?**  
   **A:** Karena proyek ini menyangkut kontrol infrastruktur inti (hypervisor) dan keamanan multi-tenant. Perubahan skema database atau arsitektur keamanan di tengah jalan berisiko tinggi, sehingga pendekatan Waterfall memastikan spesifikasi RBAC, enkripsi, dan integrasi API Proxmox/VMware terkunci kuat sejak tahap desain sebelum implementasi dan audit keamanan.

2. **Q: Bagaimana jika secret hypervisor bocor dari database?**  
   **A:** Kolom `auth_secret` tidak disimpan dalam bentuk plaintext, melainkan dienkripsi dengan **AES-256-GCM** menggunakan `MASTER_ENCRYPTION_KEY` yang terpisah di environment server. Selain itu, field tersebut diberi tag `json:"-"` di Go sehingga tidak akan pernah bocor melalui respons API.

3. **Q: Apa yang terjadi jika dua pengguna menekan tombol Start/Stop VM secara bersamaan?**  
   **A:** Backend menggunakan mekanisme **Distributed Lock di Redis** untuk setiap aksi daya VM, sehingga perintah kedua akan dicegah atau diantrekan sampai perintah pertama selesai dieksekusi oleh hypervisor.

4. **Q: Mengapa fitur Billing dihapus dari akun Operator?**  
   **A:** Dalam tata kelola enterprise multi-tenant, informasi tarif infrastruktur dan kalkulasi biaya operasional bersifat sensitif secara finansial. Operator cukup fokus pada ketersediaan dan performa VM yang ditugaskan, sedangkan analisis biaya dan pengaturan tarif dikendalikan sepenuhnya oleh Administrator (`ADMIN`), dilindungi baik di sisi UI maupun middleware API (`403 Forbidden`).

5. **Q: Apakah aplikasi harus langsung terhubung ke server Proxmox/VMware fisik untuk diuji?**  
   **A:** Tidak harus. Kami menyediakan tiga mode pada `.env`, yaitu `SIMULATOR` (data simulasi), `DEVELOPMENT` (lab test), dan `PRODUCTION` (klaster fisik dengan proteksi penuh), sehingga pengujian dapat dilakukan fleksibel tanpa mengganggu infrastruktur produksi.
