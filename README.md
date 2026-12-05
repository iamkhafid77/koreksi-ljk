# TeKo — Teman Koreksi (`v1.0.0`)

Aplikasi web koreksi otomatis lembar jawaban pilihan ganda (LJK) dari hasil scan **PDF maupun gambar (JPG/PNG/WebP)**, dilengkapi **Login Google (OAuth 2.0)**, khusus mendeteksi jawaban bertanda **silang (`✕`) di dalam kotak/tabel** untuk pilihan **A–D / A–E**, dengan kapasitas hingga **36 siswa per paket ujian**.

Live URL: https://temankoreksi.vercel.app  
Versi Rilis: **v1.0.0**  
Pembuat Aplikasi: **Omah Joglo Production - Jepara**

## Fitur Utama

- **Login Google Terverifikasi (Google Identity Services + Vercel API)**
  - Gerbang masuk menggunakan akun Google (mendukung semua akun `@gmail.com` maupun `@belajar.id`).
  - Verifikasi token ID Google di sisi server (`/api/auth/google`) dengan sesi cookie `HttpOnly` bertanda tangan HMAC-SHA256 (`/api/auth/me`, `/api/auth/logout`).
  - Data ujian dan hasil koreksi tersimpan terpisah per akun Google, nama guru otomatis terisi dari profil Google, serta foto profil + tombol **Keluar** di pojok kanan atas.
- **Manajemen Paket Ujian & Kunci Jawaban (Tambah, Edit, Hapus)**
  - Pengisian identitas lengkap: **Nama Ujian**, **Nama Guru**, **Mata Pelajaran (Mapel)**, **Kelas**, **Tanggal**, **Jumlah Soal (1–50)**, dan **KKM**.
  - Tool interaktif pengisian **Kunci Jawaban (A–E)** urut vertikal dari `01` ke bawah dengan pilihan **2 format (`5 ke bawah` atau `10 ke bawah`)**, plus fitur **Tempel Cepat** (`A B C D E ...`).
- **Template LJK Resmi Siap Cetak (PDF A4)**
  - Unduh template LJK A4 otomatis berisi Nama Guru, Mapel, kotak pilihan `A–E`, dan **4 penanda sudut (fiducial)** untuk deteksi otomatis.
- **Koreksi Scan PDF / Foto LJK & Kalibrasi Fleksibel — Maksimal 36 Siswa**
  - Mendukung unggah **1 file PDF banyak halaman**, **beberapa file PDF**, maupun **foto/gambar scan (JPG/PNG/WebP)** hingga total **36 siswa**.
  - **Mode Otomatis (Auto-Fiducial)** untuk template resmi TeKo & **Mode Kalibrasi Fleksibel** untuk lembar jawab custom 1–6 kolom (mis. tabel 5×10 = 50 nomor, 4×10 = 40 nomor, 4/5 pilihan, urutan nomor vertikal/horizontal, kolom nomor).
  - **Auto-Deteksi Grid Tabel (1 Klik)**, koreksi perspektif **4 sudut bebas**, **Auto-Snap Garis Tabel** (ikut koreksi geser antar halaman), **Filter Huruf Cetak Gelap (A–E)**, serta **Simpan / Muat Preset Kalibrasi Sekolah**.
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
