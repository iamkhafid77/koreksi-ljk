/**
 * Export Service — Excel-compatible CSV (UTF-8 BOM) & JSON Backup downloads
 */

function csvCell(val) {
  const str = String(val ?? '');
  if (/[",\r\n;]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function sanitizeFileName(str) {
  return String(str || 'rekap')
    .trim()
    .replace(/[^a-zA-Z0-9\s_-]/g, '')
    .replace(/\s+/g, '_')
    .slice(0, 60) || 'rekap';
}

export function triggerBlobDownload(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Download full exam results table + per-question answer breakdown as Excel-ready CSV.
 */
export function downloadExcelCsv(exam, stats) {
  const numQ = exam.numQuestions || 20;
  const students = [...(exam.students || [])].sort((a, b) => (a.absen || 0) - (b.absen || 0));

  const lines = [];

  // Metadata header rows
  lines.push(['REKAP HASIL KOREKSI PILIHAN GANDA (TeKo - Teman Koreksi)'].map(csvCell).join(','));
  lines.push(['Nama Ujian', exam.title || '-'].map(csvCell).join(','));
  lines.push(['Nama Guru', exam.teacher || '-'].map(csvCell).join(','));
  lines.push(['Mata Pelajaran', exam.subject || '-'].map(csvCell).join(','));
  lines.push(['Kelas', exam.className || '-'].map(csvCell).join(','));
  lines.push(['Tanggal', exam.date || '-'].map(csvCell).join(','));
  lines.push(['Jumlah Soal', numQ, 'KKM', exam.kkm, 'Rata-Rata', stats.avg.toFixed(1), 'Tuntas', `${stats.passRate}%`].map(csvCell).join(','));
  lines.push('');

  // Table headers
  const qHeaders = Array.from({ length: numQ }, (_, i) => `S${i + 1}`);
  const headerRow = [
    'No',
    'No. Absen',
    'Nama Siswa',
    'Benar',
    'Salah',
    'Kosong',
    'Ganda',
    'Nilai',
    'Status',
    ...qHeaders,
  ];
  lines.push(headerRow.map(csvCell).join(','));

  // Reference answer key row
  const keyRow = [
    '-',
    '-',
    'KUNCI JAWABAN',
    numQ,
    0,
    0,
    0,
    100,
    'KUNCI',
    ...Array.from({ length: numQ }, (_, i) => exam.answerKey?.[i] || '-'),
  ];
  lines.push(keyRow.map(csvCell).join(','));

  // Student rows
  students.forEach((st, idx) => {
    const isPass = st.score >= exam.kkm;
    const ansCols = Array.from({ length: numQ }, (_, i) => {
      const a = st.answers?.[i] || '';
      if (a === 'MULTI') return 'GANDA';
      return a || '-';
    });
    const row = [
      idx + 1,
      st.absen || idx + 1,
      st.name || `Siswa ${idx + 1}`,
      st.correct,
      st.wrong,
      st.blank,
      st.multiple,
      st.score.toFixed(1),
      isPass ? 'Tuntas' : 'Remedial',
      ...ansCols,
    ];
    lines.push(row.map(csvCell).join(','));
  });

  // Prepend UTF-8 BOM so Microsoft Excel detects UTF-8 encoding automatically
  const csvContent = '\uFEFF' + lines.join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const fileName = `Rekap_Nilai_TeKo_${sanitizeFileName(exam.subject)}_${sanitizeFileName(exam.className || 'kelas')}.csv`;
  triggerBlobDownload(blob, fileName);
  return fileName;
}
