# TeKo — Teman Koreksi

Aplikasi web koreksi otomatis lembar jawaban pilihan ganda (LJK) yang di-scan dalam format **PDF**, khusus mendeteksi jawaban bertanda **silang (`✕`) di dalam kotak** untuk pilihan **A sampai E**, dengan kapasitas hingga **36 siswa per paket ujian**.

Live URL target: https://temankoreksi.vercel.app

Semua proses pembacaan PDF dan deteksi OMR berjalan **100% di sisi browser** sehingga cepat, aman (dokumen siswa tidak dikirim ke server pihak ketiga), dan siap langsung dideploy ke **GitHub + Vercel**.

## Fitur Utama

- **Manajemen Paket Ujian & Kunci Jawaban (Tambah, Edit, Hapus)**
  - Pengisian identitas lengkap: **Nama Ujian**, **Nama Guru**, **Mata Pelajaran (Mapel)**, **Kelas**, **Tanggal**, **Jumlah Soal (1–50)**, dan **KKM**.
  - Tool interaktif pengisian **Kunci Jawaban (A–E)** dengan kotak silang, plus fitur **Tempel Cepat** (`A B C D E ...`).
  - Menyimpan banyak paket ujian di browser (`localStorage`), lengkap dengan aksi **Edit** (otomatis menghitung ulang nilai siswa) dan **Hapus**.
- **Template LJK Resmi Siap Cetak (PDF A4)**
  - Unduh template LJK A4 otomatis berisi Nama Guru, Mapel, kotak pilihan `A–E`, dan **4 penanda sudut (fiducial)** untuk deteksi otomatis.
- **Koreksi Scan PDF Bertanda Silang (`✕`) dalam Kotak — Maksimal 36 Siswa**
  - Mendukung unggah **1 file PDF banyak halaman** (hingga 36 halaman) maupun **beberapa file PDF terpisah** hingga total **36 siswa**.
  - **Mode Otomatis (Auto-Fiducial)** & **Mode Kalibrasi Manual** untuk format LJK custom milik guru sendiri.
  - **Deteksi Silang Cerdas**: Mengabaikan bingkai kotak & huruf cetak samar di dalam kotak, menghitung densitas goresan diagonal `\` & `/` (silang `X`), serta menandai otomatis jawaban **Kosong** dan **Ganda/Ragu**.
  - Tombol **Coba PDF Scan Simulasi (5 Siswa)** untuk pengujian instan langsung di browser.
- **Inspeksi Visual, Edit & Hapus Hasil Siswa + Ekspor**
  - Modal **Lihat / Edit Siswa** dengan gambar scan LJK ber-overlay warna, zoom, edit nama/absen, dan koreksi manual jawaban per nomor.
  - **Analisis Butir Soal**, **Export Excel (CSV UTF-8)**, **Unduh Laporan Rekap Nilai PDF**, dan **Backup/Impor JSON**.

## Deploy GitHub & Vercel (`temankoreksi.vercel.app`)

1. Hubungkan repositori `iamkhafid77/koreksi-ljk` di Vercel dengan **Project Name** `temankoreksi` melalui:
   https://vercel.com/new/import?s=https://github.com/iamkhafid77/koreksi-ljk&project-name=temankoreksi
2. Klik **Deploy** — setiap `git push` ke branch `main` akan otomatis memperbarui https://temankoreksi.vercel.app.
