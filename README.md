# KoreksiLJK — Aplikasi Koreksi Pilihan Ganda Scan PDF (A–E)

Aplikasi web koreksi otomatis lembar jawaban pilihan ganda (LJK) yang di-scan dalam format **PDF**, khusus mendeteksi jawaban bertanda **silang (`✕`) di dalam kotak** untuk pilihan **A sampai E**, dengan kapasitas hingga **36 siswa per paket ujian**.

Semua proses pembacaan PDF dan deteksi OMR berjalan **100% di sisi browser** sehingga cepat, aman (dokumen siswa tidak dikirim ke server pihak ketiga), dan siap langsung dideploy ke **GitHub + Vercel** tanpa konfigurasi build yang rumit.

## Fitur Utama

- **Manajemen Paket Ujian & Kunci Jawaban (Tambah, Edit, Hapus)**
  - Pengisian identitas lengkap: **Nama Ujian**, **Nama Guru**, **Mata Pelajaran (Mapel)**, **Kelas**, **Tanggal**, **Jumlah Soal (1–50)**, dan **KKM**.
  - Tool interaktif pengisian **Kunci Jawaban (A–E)** dengan kotak silang, plus fitur **Tempel Cepat** (cukup ketik/tempel `A B C D E ...`).
  - Menyimpan banyak paket ujian di browser (`localStorage`), lengkap dengan tombol **Edit** (otomatis menghitung ulang nilai siswa) dan **Hapus**.
- **Template LJK Resmi Siap Cetak (PDF A4)**
  - Unduh template LJK A4 otomatis berisi Nama Guru, Mapel, kotak pilihan `A–E`, dan **4 penanda sudut (fiducial)** untuk deteksi otomatis.
- **Koreksi Scan PDF Bertanda Silang (`✕`) dalam Kotak — Maksimal 36 Siswa**
  - Mendukung unggah **1 file PDF banyak halaman** (hingga 36 halaman) maupun **beberapa file PDF terpisah** hingga total **36 siswa**.
  - **Mode Otomatis (Auto-Fiducial)**: Menyelaraskan kemiringan/pergeseran kertas hasil scan secara otomatis.
  - **Mode Kalibrasi Manual**: Cocok untuk format LJK custom milik guru sendiri — cukup seret sudut area biru pada pratinjau scan.
  - **Deteksi Silang Cerdas**: Mengabaikan bingkai kotak & huruf cetak samar di dalam kotak, menghitung densitas goresan diagonal `\` & `/` (silang `X`), serta menandai otomatis jawaban **Kosong** dan **Ganda/Ragu**.
  - Tombol **Coba PDF Scan Simulasi (5 Siswa)** untuk pengujian instan langsung di browser.
- **Inspeksi Visual, Edit & Hapus Hasil Siswa**
  - Tabel rekap nilai lengkap (Absen, Nama Siswa, Benar, Salah, Kosong/Ganda, Nilai, Status Tuntas/Remedial) dengan pencarian, filter, dan pengurutan.
  - Modal **Lihat / Edit Siswa**: menampilkan gambar scan LJK siswa dengan overlay warna (Hijau = benar, Merah = salah, Kuning = ganda), zoom, edit nama/no. absen, serta klik kotak A–E untuk mengoreksi jawaban secara manual.
  - **Analisis Butir Soal** otomatis per nomor soal.
- **Ekspor & Backup**
  - Export **Excel (CSV UTF-8)** lengkap beserta matriks jawaban per soal.
  - Unduh **Laporan Rekap Nilai PDF** siap cetak & tanda tangan guru.
  - **Backup / Impor JSON** untuk menyimpan atau memindahkan data antar perangkat.

## Struktur Proyek

```text
.
├── index.html             # Halaman utama aplikasi web
├── vercel.json            # Konfigurasi hosting & header keamanan Vercel
├── css/
│   └── styles.css         # Desain UI responsif & komponen
└── js/
    ├── main.js            # Kontroler UI, CRUD, kalibrasi, & modal edit
    ├── template-spec.js   # Spesifikasi geometri LJK A4 (sumber tunggal)
    ├── omr-engine.js      # Mesin Computer Vision deteksi silang (X) & fiducial
    ├── pdf-service.js     # Renderer PDF ke Canvas (PDF.js)
    ├── ljk-generator.js   # Generator Template LJK PDF, Demo Scan PDF, & Laporan PDF
    ├── storage.js         # Penyimpanan lokal, penilaian, & statistik kelas
    └── export-service.js  # Ekspor rekap Excel (CSV) & JSON
```

## Deploy Langsung ke GitHub & Vercel

1. **Push ke GitHub**:
   ```bash
   git remote add origin https://github.com/<username-anda>/<nama-repo>.git
   git branch -M main
   git push -u origin main
   ```
2. **Hubungkan ke Vercel**:
   - Buka [vercel.com/new](https://vercel.com/new) dan login dengan akun GitHub Anda.
   - Pilih repositori `<nama-repo>`, biarkan pengaturan Framework Preset pada **Other** (static site — tanpa build command).
   - Klik **Deploy**. Setiap kali Anda melakukan `git push` ke GitHub, Vercel akan otomatis memperbarui aplikasi secara langsung.
