/**
 * LJK Template PDF Generator, Simulated Scanned PDF Generator, and Grade Report PDF Generator
 * Uses jsPDF loaded cleanly on demand from CDN.
 */

import {
  OPTIONS,
  PAGE_MM,
  FIDUCIAL_SIZE_MM,
  FIDUCIAL_CENTERS_MM,
  buildTemplateLayout,
} from './template-spec.js';

const JSPDF_URLS = [
  'https://cdn.jsdelivr.net/npm/jspdf@2.5.2/dist/jspdf.umd.min.js',
  'https://unpkg.com/jspdf@2.5.2/dist/jspdf.umd.min.js',
];

let jsPdfPromise = null;

export async function loadJsPDF() {
  if (window.jspdf && window.jspdf.jsPDF) {
    return window.jspdf.jsPDF;
  }
  if (jsPdfPromise) return jsPdfPromise;

  jsPdfPromise = new Promise((resolve, reject) => {
    let idx = 0;
    const tryNext = () => {
      if (idx >= JSPDF_URLS.length) {
        jsPdfPromise = null;
        reject(new Error('Gagal memuat pustaka pembuat PDF (jsPDF). Pastikan koneksi internet aktif.'));
        return;
      }
      const script = document.createElement('script');
      script.src = JSPDF_URLS[idx++];
      script.async = true;
      script.onload = () => {
        if (window.jspdf && window.jspdf.jsPDF) {
          resolve(window.jspdf.jsPDF);
        } else {
          tryNext();
        }
      };
      script.onerror = () => {
        script.remove();
        tryNext();
      };
      document.head.appendChild(script);
    };
    tryNext();
  });

  return jsPdfPromise;
}

function sanitizeFileName(str) {
  return String(str || 'ujian')
    .trim()
    .replace(/[^a-zA-Z0-9\s_-]/g, '')
    .replace(/\s+/g, '_')
    .slice(0, 60) || 'ujian';
}

function formatDateID(isoDate) {
  if (!isoDate) return '-';
  try {
    const d = new Date(`${isoDate}T00:00:00`);
    return d.toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric' });
  } catch {
    return isoDate;
  }
}

/**
 * Draw the official printable LJK page directly inside a jsPDF document (A4 portrait, mm).
 */
function renderLjkIntoJsPdf(doc, exam) {
  const layout = buildTemplateLayout(exam.numQuestions);
  const halfFid = FIDUCIAL_SIZE_MM / 2;

  // 1. 4 Solid Black Corner Fiducial Registration Squares
  doc.setFillColor(15, 23, 42);
  for (const key of ['tl', 'tr', 'bl', 'br']) {
    const c = FIDUCIAL_CENTERS_MM[key];
    doc.rect(c.x - halfFid, c.y - halfFid, FIDUCIAL_SIZE_MM, FIDUCIAL_SIZE_MM, 'F');
  }

  // 2. Header Banner
  doc.setDrawColor(51, 65, 85);
  doc.setLineWidth(0.45);
  doc.roundedRect(24, 13, 162, 42, 2, 2, 'S');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(15, 23, 42);
  doc.text('LEMBAR JAWABAN PILIHAN GANDA (LJK)', 105, 20.5, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(51, 65, 85);
  doc.text(String(exam.title || 'Ujian Pilihan Ganda').slice(0, 70), 105, 25.8, { align: 'center' });

  // Horizontal divider inside header
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.3);
  doc.line(27, 28.5, 183, 28.5);

  // Left info: Mapel, Guru, Tanggal
  doc.setFontSize(8.8);
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.text('Mapel', 28, 34);
  doc.text('Guru', 28, 40);
  doc.text('Tanggal', 28, 46);

  doc.setFont('helvetica', 'normal');
  doc.text(`: ${String(exam.subject || '-').slice(0, 34)}`, 44, 34);
  doc.text(`: ${String(exam.teacher || '-').slice(0, 34)}`, 44, 40);
  doc.text(`: ${formatDateID(exam.date)}`, 44, 46);

  // Right info: Nama Siswa, Kelas, No. Absen
  doc.setFont('helvetica', 'bold');
  doc.text('Nama Siswa', 110, 34);
  doc.text('Kelas', 110, 40);
  doc.text('No. Absen', 110, 46);

  doc.setFont('helvetica', 'normal');
  doc.text(':', 131, 34);
  doc.setDrawColor(148, 163, 184);
  doc.line(133, 34.5, 182, 34.5);

  doc.text(`: ${exam.className ? String(exam.className).slice(0, 22) : ''}`, 131, 40);
  if (!exam.className) {
    doc.line(133, 40.5, 182, 40.5);
  }

  doc.text(':', 131, 46);
  // 2 small boxes for 01..36
  doc.setDrawColor(71, 85, 105);
  doc.rect(134, 42.2, 6, 5.2);
  doc.rect(141, 42.2, 6, 5.2);
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text('(01 - 36)', 149.5, 46);

  // 3. Instruction Banner
  doc.setFillColor(241, 245, 249);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(24, 58, 162, 9.5, 1.5, 1.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(15, 23, 42);
  doc.text('PETUNJUK:', 28, 63.8);
  doc.setFont('helvetica', 'normal');
  doc.text('Berilah tanda SILANG (X) yang tegas di dalam kotak jawaban (A, B, C, D, atau E).', 47, 63.8);

  // Small visual example of a crossed box inside banner
  const exX = 169;
  const exY = 60.2;
  doc.setDrawColor(51, 65, 85);
  doc.setLineWidth(0.35);
  doc.rect(exX, exY, 5, 5);
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.6);
  doc.line(exX + 0.8, exY + 0.8, exX + 4.2, exY + 4.2);
  doc.line(exX + 4.2, exY + 0.8, exX + 0.8, exY + 4.2);
  doc.setFontSize(7.2);
  doc.setTextColor(5, 150, 105);
  doc.text('BENAR', 175.5, 63.8);

  // 4. Column Headers (No | A B C D E)
  for (const col of layout.columns) {
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.3);
    doc.rect(col.x, col.headerY - 4.2, col.width, 6.2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(30, 41, 59);
    doc.text('No', col.x + 6, col.headerY, { align: 'center' });

    col.optionCentersX.forEach((cx, i) => {
      doc.text(OPTIONS[i], cx, col.headerY, { align: 'center' });
    });
  }

  // 5. Question Rows & Square Checkboxes [A] [B] [C] [D] [E]
  for (const q of layout.questions) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.8);
    doc.setTextColor(30, 41, 59);
    const numStr = String(q.number).padStart(2, '0') + '.';
    doc.text(numStr, q.labelXMm, q.cyMm + 1.1, { align: 'right' });

    for (const box of q.boxes) {
      const bx = box.cxMm - box.wMm / 2;
      const by = box.cyMm - box.hMm / 2;

      // Crisp dark-gray square frame
      doc.setDrawColor(71, 85, 105);
      doc.setLineWidth(0.35);
      doc.rect(bx, by, box.wMm, box.hMm, 'S');

      // Very light watermark letter inside box (does not interfere with X detection!)
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.2);
      doc.setTextColor(210, 218, 228);
      doc.text(box.option, box.cxMm, box.cyMm + 0.9, { align: 'center' });
    }
  }

  // Footer note between bottom fiducials
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(148, 163, 184);
  doc.text('Jangan mencoret kotak hitam di 4 sudut kertas • TeKo — Teman Koreksi Auto-OMR', 105, 285.5, { align: 'center' });
}

/**
 * Download printable A4 LJK template PDF for the current exam.
 */
export async function downloadPrintableLJK(exam) {
  const JsPDF = await loadJsPDF();
  const doc = new JsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  renderLjkIntoJsPdf(doc, exam);
  const fileName = `Template_LJK_TeKo_${sanitizeFileName(exam.subject)}_${exam.numQuestions}soal.pdf`;
  doc.save(fileName);
  return fileName;
}

/**
 * Render a realistic simulated "scanned LJK" page onto a Canvas (including hand-drawn X marks,
 * slight scanner tilt, paper texture, and realistic mistakes/blank/double-mark).
 */
function renderSimulatedScanCanvas(exam, studentSpec) {
  const pxPerMm = 5.6; // ~142 DPI -> 1176 x 1663 px (crisp & fast)
  const w = Math.round(PAGE_MM.width * pxPerMm);
  const h = Math.round(PAGE_MM.height * pxPerMm);

  // First draw clean sheet onto an inner canvas
  const sheet = document.createElement('canvas');
  sheet.width = w;
  sheet.height = h;
  const ctx = sheet.getContext('2d');

  // Slight off-white scanned paper color
  ctx.fillStyle = '#fcfcfd';
  ctx.fillRect(0, 0, w, h);

  const mm = (val) => val * pxPerMm;
  const layout = buildTemplateLayout(exam.numQuestions);
  const halfFid = FIDUCIAL_SIZE_MM / 2;

  // 4 corner fiducials
  ctx.fillStyle = '#0f172a';
  for (const key of ['tl', 'tr', 'bl', 'br']) {
    const c = FIDUCIAL_CENTERS_MM[key];
    ctx.fillRect(mm(c.x - halfFid), mm(c.y - halfFid), mm(FIDUCIAL_SIZE_MM), mm(FIDUCIAL_SIZE_MM));
  }

  // Header box
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = mm(0.45);
  ctx.strokeRect(mm(24), mm(13), mm(162), mm(42));

  ctx.fillStyle = '#0f172a';
  ctx.font = `700 ${mm(4.6)}px Arial, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText('LEMBAR JAWABAN PILIHAN GANDA (LJK)', mm(105), mm(20.5));

  ctx.fillStyle = '#334155';
  ctx.font = `400 ${mm(3.3)}px Arial, sans-serif`;
  ctx.fillText(String(exam.title || 'Ujian Pilihan Ganda').slice(0, 60), mm(105), mm(25.8));

  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = mm(0.3);
  ctx.beginPath();
  ctx.moveTo(mm(27), mm(28.5));
  ctx.lineTo(mm(183), mm(28.5));
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.fillStyle = '#0f172a';
  ctx.font = `400 ${mm(3.1)}px Arial, sans-serif`;
  ctx.fillText(`Mapel   : ${exam.subject || '-'}`, mm(28), mm(34));
  ctx.fillText(`Guru    : ${exam.teacher || '-'}`, mm(28), mm(40));
  ctx.fillText(`Tanggal : ${formatDateID(exam.date)}`, mm(28), mm(46));

  ctx.fillText('Nama Siswa :', mm(110), mm(34));
  ctx.fillText('Kelas          :', mm(110), mm(40));
  ctx.fillText('No. Absen  :', mm(110), mm(46));

  // Simulated handwritten student name & absen in dark blue ink
  ctx.fillStyle = '#1e3a8a';
  ctx.font = `italic 600 ${mm(3.6)}px Georgia, serif`;
  ctx.fillText(studentSpec.name, mm(134), mm(34));
  ctx.fillText(exam.className || 'XI IPA 1', mm(134), mm(40));
  ctx.fillText(String(studentSpec.absen).padStart(2, '0'), mm(135), mm(46));

  // Instruction banner
  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(mm(24), mm(58), mm(162), mm(9.5));
  ctx.strokeStyle = '#cbd5e1';
  ctx.strokeRect(mm(24), mm(58), mm(162), mm(9.5));
  ctx.fillStyle = '#0f172a';
  ctx.font = `600 ${mm(2.8)}px Arial, sans-serif`;
  ctx.fillText('PETUNJUK: Berilah tanda SILANG (X) yang tegas di dalam kotak jawaban (A–E).', mm(28), mm(63.8));

  // Column Headers
  for (const col of layout.columns) {
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(mm(col.x), mm(col.headerY - 4.2), mm(col.width), mm(6.2));
    ctx.strokeStyle = '#cbd5e1';
    ctx.strokeRect(mm(col.x), mm(col.headerY - 4.2), mm(col.width), mm(6.2));

    ctx.fillStyle = '#1e293b';
    ctx.font = `700 ${mm(3.0)}px Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText('No', mm(col.x + 6), mm(col.headerY));
    col.optionCentersX.forEach((cx, i) => {
      ctx.fillText(OPTIONS[i], mm(cx), mm(col.headerY));
    });
  }

  // Deterministic pseudo-random helper for realistic pen jitter
  let seed = studentSpec.absen * 1337 + 91;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  // Draw boxes and student's hand-drawn X marks
  for (const q of layout.questions) {
    ctx.fillStyle = '#1e293b';
    ctx.font = `700 ${mm(3.0)}px Arial, sans-serif`;
    ctx.textAlign = 'right';
    ctx.fillText(`${String(q.number).padStart(2, '0')}.`, mm(q.labelXMm), mm(q.cyMm + 1.1));

    const markedOptions = studentSpec.markedByQ[q.number - 1] || [];

    for (const box of q.boxes) {
      const bx = mm(box.cxMm - box.wMm / 2);
      const by = mm(box.cyMm - box.hMm / 2);
      const bw = mm(box.wMm);
      const bh = mm(box.hMm);

      ctx.strokeStyle = '#475569';
      ctx.lineWidth = mm(0.35);
      ctx.strokeRect(bx, by, bw, bh);

      // Light watermark letter inside box
      ctx.fillStyle = '#d2dae4';
      ctx.font = `400 ${mm(2.6)}px Arial, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText(box.option, mm(box.cxMm), mm(box.cyMm + 0.9));

      // Draw hand-drawn pen "X" (silang) inside box if student selected this option!
      if (markedOptions.includes(box.option)) {
        ctx.save();
        ctx.strokeStyle = studentSpec.inkColor || '#111827';
        ctx.lineWidth = mm(0.65 + rand() * 0.2);
        ctx.lineCap = 'round';

        const pad = bw * 0.14;
        const j = () => (rand() - 0.5) * bw * 0.12;

        // Stroke 1: top-left to bottom-right
        ctx.beginPath();
        ctx.moveTo(bx + pad + j(), by + pad + j());
        ctx.quadraticCurveTo(
          bx + bw * 0.5 + j(),
          by + bh * 0.5 + j(),
          bx + bw - pad + j(),
          by + bh - pad + j()
        );
        ctx.stroke();

        // Stroke 2: top-right to bottom-left
        ctx.beginPath();
        ctx.moveTo(bx + bw - pad + j(), by + pad + j());
        ctx.quadraticCurveTo(
          bx + bw * 0.5 + j(),
          by + bh * 0.5 + j(),
          bx + pad + j(),
          by + bh - pad + j()
        );
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  // Apply realistic scanner tilt (-1.3° to +1.3°) + slight shift onto output canvas
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const octx = out.getContext('2d');
  octx.fillStyle = '#f3f4f6';
  octx.fillRect(0, 0, w, h);

  const angleRad = ((studentSpec.tiltDeg || 0) * Math.PI) / 180;
  const shiftX = mm(studentSpec.shiftXMm || 0);
  const shiftY = mm(studentSpec.shiftYMm || 0);

  octx.save();
  octx.translate(w / 2 + shiftX, h / 2 + shiftY);
  octx.rotate(angleRad);
  octx.drawImage(sheet, -w / 2, -h / 2);
  octx.restore();

  return out;
}

/**
 * Generate a real multi-page scanned PDF File containing 5 realistic student answer sheets
 * (with hand-drawn X marks in boxes, scanner rotation, 1 blank, and 1 double-mark)
 * so the user can test the PDF OMR scanner immediately in 1 click.
 */
export async function generateSimulatedScanPdf(exam, count = 5) {
  const JsPDF = await loadJsPDF();
  const doc = new JsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  const sampleNames = [
    'Ahmad Fauzi',
    'Siti Rahmawati',
    'Budi Pratama',
    'Dewi Lestari',
    'Rizky Ramadhan',
    'Nadia Putri',
    'Dimas Saputra',
    'Fitri Handayani',
  ];

  const key = exam.answerKey || [];
  const numQ = exam.numQuestions || 20;

  const wrongOption = (correct) => {
    const idx = OPTIONS.indexOf(correct);
    return OPTIONS[(idx + 1) % OPTIONS.length];
  };

  const specs = [];
  for (let i = 0; i < count; i++) {
    const markedByQ = [];
    for (let q = 0; q < numQ; q++) {
      const k = key[q] || OPTIONS[q % 5];
      if (i === 0) {
        // Student 1: 100% correct
        markedByQ.push([k]);
      } else if (i === 1) {
        // Student 2: 85% correct (every 7th question wrong)
        markedByQ.push((q + 1) % 7 === 0 ? [wrongOption(k)] : [k]);
      } else if (i === 2) {
        // Student 3: 75% correct + 1 blank on question 4
        if (q === 3) {
          markedByQ.push([]);
        } else if ((q + 1) % 5 === 0) {
          markedByQ.push([wrongOption(k)]);
        } else {
          markedByQ.push([k]);
        }
      } else if (i === 3) {
        // Student 4: includes 1 double-marked (GANDA) on question 2!
        if (q === 1) {
          markedByQ.push([k, wrongOption(k)]);
        } else if ((q + 1) % 4 === 0) {
          markedByQ.push([wrongOption(k)]);
        } else {
          markedByQ.push([k]);
        }
      } else {
        // Student 5+: 90% correct
        markedByQ.push((q + 1) % 10 === 0 ? [wrongOption(k)] : [k]);
      }
    }

    specs.push({
      absen: i + 1,
      name: sampleNames[i % sampleNames.length],
      markedByQ,
      inkColor: i % 2 === 0 ? '#0f172a' : '#1e3a8a',
      tiltDeg: [-1.1, 0.9, -0.7, 1.25, -0.5][i % 5],
      shiftXMm: [1.5, -1.8, 1.0, -1.2, 0.8][i % 5],
      shiftYMm: [-1.2, 1.4, -0.8, 1.5, -1.0][i % 5],
    });
  }

  for (let i = 0; i < specs.length; i++) {
    if (i > 0) doc.addPage('a4', 'portrait');
    const canvas = renderSimulatedScanCanvas(exam, specs[i]);
    const imgData = canvas.toDataURL('image/jpeg', 0.9);
    doc.addImage(imgData, 'JPEG', 0, 0, PAGE_MM.width, PAGE_MM.height);
  }

  const pdfBlob = doc.output('blob');
  const fileName = `Simulasi_Scan_LJK_${sanitizeFileName(exam.subject)}_${count}siswa.pdf`;
  return {
    file: new File([pdfBlob], fileName, { type: 'application/pdf' }),
    specs,
  };
}

/**
 * Download an official A4 PDF Grade Report (Rekap Nilai) with Guru, Mapel, KPI summary,
 * up to 36 students, and signature area.
 */
export async function downloadGradeReportPdf(exam, students, stats) {
  const JsPDF = await loadJsPDF();
  const doc = new JsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  // Title Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(19, 59, 92);
  doc.text('TeKo — Teman Koreksi | REKAP HASIL PILIHAN GANDA', 105, 18, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(71, 85, 105);
  doc.text(String(exam.title || 'Ujian Pilihan Ganda'), 105, 24, { align: 'center' });

  doc.setDrawColor(242, 140, 40);
  doc.setLineWidth(0.75);
  doc.line(15, 27.5, 195, 27.5);

  // Metadata Box
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.text('Nama Guru', 16, 34);
  doc.text('Mata Pelajaran', 16, 39.5);
  doc.text('Kelas / Tanggal', 16, 45);

  doc.setFont('helvetica', 'normal');
  doc.text(`: ${exam.teacher || '-'}`, 44, 34);
  doc.text(`: ${exam.subject || '-'}`, 44, 39.5);
  doc.text(`: ${exam.className || '-'}  /  ${formatDateID(exam.date)}`, 44, 45);

  doc.setFont('helvetica', 'bold');
  doc.text('Jumlah Soal / KKM', 120, 34);
  doc.text('Jumlah Siswa', 120, 39.5);
  doc.text('Rata-Rata / Tuntas', 120, 45);

  doc.setFont('helvetica', 'normal');
  doc.text(`: ${exam.numQuestions} soal  /  KKM ${exam.kkm}`, 154, 34);
  doc.text(`: ${students.length} siswa (maks. 36)`, 154, 39.5);
  doc.text(`: ${stats.avg.toFixed(1)}  /  ${stats.passRate}% (${stats.passCount} tuntas)`, 154, 45);

  // Table Header
  let y = 53;
  const cols = [
    { label: 'No', x: 16, w: 12, align: 'center' },
    { label: 'Absen', x: 28, w: 16, align: 'center' },
    { label: 'Nama Siswa', x: 44, w: 68, align: 'left' },
    { label: 'Benar', x: 112, w: 16, align: 'center' },
    { label: 'Salah', x: 128, w: 16, align: 'center' },
    { label: 'Ksg/Gnd', x: 144, w: 18, align: 'center' },
    { label: 'Nilai', x: 162, w: 15, align: 'center' },
    { label: 'Status', x: 177, w: 18, align: 'center' },
  ];

  const drawTableHeader = (startY) => {
    doc.setFillColor(15, 23, 42);
    doc.rect(15, startY, 180, 7.5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(255, 255, 255);
    for (const c of cols) {
      const tx = c.align === 'center' ? c.x + c.w / 2 : c.x + 2;
      doc.text(c.label, tx, startY + 5, { align: c.align });
    }
    return startY + 7.5;
  };

  y = drawTableHeader(y);

  // Table Rows (36 students fits comfortably across 1-2 pages)
  const rowH = 6.2;
  const sorted = [...students].sort((a, b) => (a.absen || 0) - (b.absen || 0));

  sorted.forEach((st, idx) => {
    if (y + rowH > 268) {
      doc.addPage('a4', 'portrait');
      y = drawTableHeader(18);
    }

    if (idx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(15, y, 180, rowH, 'F');
    }
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.2);
    doc.line(15, y + rowH, 195, y + rowH);

    const isPass = st.score >= exam.kkm;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(15, 23, 42);

    doc.text(String(idx + 1), 16 + 6, y + 4.3, { align: 'center' });
    doc.text(String(st.absen || idx + 1).padStart(2, '0'), 28 + 8, y + 4.3, { align: 'center' });
    doc.text(String(st.name || `Siswa ${idx + 1}`).slice(0, 34), 46, y + 4.3);
    doc.text(String(st.correct), 112 + 8, y + 4.3, { align: 'center' });
    doc.text(String(st.wrong), 128 + 8, y + 4.3, { align: 'center' });
    doc.text(String(st.blank + st.multiple), 144 + 9, y + 4.3, { align: 'center' });

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(isPass ? 5 : 220, isPass ? 150 : 38, isPass ? 105 : 38);
    doc.text(st.score.toFixed(1), 162 + 7.5, y + 4.3, { align: 'center' });
    doc.text(isPass ? 'Tuntas' : 'Remedial', 177 + 9, y + 4.3, { align: 'center' });

    y += rowH;
  });

  // Signature block
  if (y + 34 > 282) {
    doc.addPage('a4', 'portrait');
    y = 24;
  } else {
    y += 12;
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text(`Tanggal Cetak: ${formatDateID(new Date().toISOString().slice(0, 10))}`, 132, y);
  doc.text('Guru Mata Pelajaran,', 132, y + 5.5);
  doc.setFont('helvetica', 'bold');
  doc.text(String(exam.teacher || '______________________'), 132, y + 25);

  // Subtle creator credit footer on last page
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(148, 163, 184);
  doc.text('Dicetak melalui TeKo — Teman Koreksi • Omah Joglo Production - Jepara', 105, 290, { align: 'center' });

  const fileName = `Rekap_Nilai_TeKo_${sanitizeFileName(exam.subject)}_${sanitizeFileName(exam.className || 'kelas')}.pdf`;
  doc.save(fileName);
  return fileName;
}
