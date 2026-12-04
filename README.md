# TeKo — Teman Koreksi

Aplikasi web koreksi otomatis lembar jawaban pilihan ganda (LJK) yang di-scan dalam format **PDF**, dilengkapi **Login Google (OAuth 2.0)**, khusus mendeteksi jawaban bertanda **silang (`✕`) di dalam kotak** untuk pilihan **A sampai E**, dengan kapasitas hingga **36 siswa per paket ujian**.

Live URL: https://temankoreksi.vercel.app  
Pembuat Aplikasi: **Omah Joglo Production - Jepara**

## Fitur Utama

- **Login Google Terverifikasi (Google Identity Services + Vercel API)**
  - Gerbang masuk menggunakan akun Google (mendukung semua akun `@gmail.com` maupun `@belajar.id`).
  - Verifikasi token ID Google di sisi server (`/api/auth/google`) dengan sesi cookie `HttpOnly` bertanda tangan HMAC-SHA256 (`/api/auth/me`, `/api/auth/logout`).
  - Data ujian dan hasil koreksi tersimpan terpisah per akun Google, nama guru otomatis terisi dari profil Google, serta foto profil + tombol **Keluar** di pojok kanan atas.
- **Manajemen Paket Ujian & Kunci Jawaban (Tambah, Edit, Hapus)**
  - Pengisian identitas lengkap: **Nama Ujian**, **Nama Guru**, **Mata Pelajaran (Mapel)**, **Kelas**, **Tanggal**, **Jumlah Soal (1–50)**, dan **KKM**.
  - Tool interaktif pengisian **Kunci Jawaban (A–E)** dengan kotak silang, plus fitur **Tempel Cepat** (`A B C D E ...`).
- **Template LJK Resmi Siap Cetak (PDF A4)**
  - Unduh template LJK A4 otomatis berisi Nama Guru, Mapel, kotak pilihan `A–E`, dan **4 penanda sudut (fiducial)** untuk deteksi otomatis.
- **Koreksi Scan PDF Bertanda Silang (`✕`) dalam Kotak — Maksimal 36 Siswa**
  - Mendukung unggah **1 file PDF banyak halaman** maupun **beberapa file PDF terpisah** hingga total **36 siswa**.
  - **Mode Otomatis (Auto-Fiducial)** & **Mode Kalibrasi Manual** untuk format LJK custom milik guru sendiri.
  - Tombol **Coba PDF Scan Simulasi (5 Siswa)** untuk pengujian instan langsung di browser.
- **Inspeksi Visual, Edit & Hapus Hasil Siswa + Ekspor**
  - Modal **Lihat / Edit Siswa** dengan gambar scan LJK ber-overlay warna, zoom, edit nama/absen, dan koreksi manual jawaban per nomor.
  - **Analisis Butir Soal**, **Export Excel (CSV UTF-8)**, **Unduh Laporan Rekap Nilai PDF**, dan **Backup/Impor JSON**.

## Pengaturan Login Google di Vercel (`GOOGLE_CLIENT_ID`)

1. Buka [Google Cloud Console — Credentials](https://console.cloud.google.com/apis/credentials).
2. Jika belum ada OAuth Consent Screen, klik **Configure Consent Screen** → pilih **External** → isi nama aplikasi **TeKo — Teman Koreksi** → simpan.
3. Klik **Create Credentials → OAuth client ID**:
   - Application type: **Web application**
   - Name: `TeKo Teman Koreksi`
   - **Authorized JavaScript origins**:
     - `https://temankoreksi.vercel.app`
4. Salin **Client ID** (berakhiran `.apps.googleusercontent.com`).
5. Buka **Vercel Dashboard → Project `temankoreksi` → Settings → Environment Variables**:
   - Tambahkan variabel:
     - Name: `GOOGLE_CLIENT_ID`
     - Value: `<Client ID Google Anda>`
     - *(Opsional untuk keamanan ekstra)* Name: `SESSION_SECRET`, Value: `<string acak 32+ karakter>`
6. Klik **Save**, lalu lakukan **Redeploy** pada deployment terbaru di Vercel.
