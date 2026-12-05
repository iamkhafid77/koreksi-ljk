/**
 * Shared A4 LJK Template Geometry Specification (in millimeters)
 * Single source of truth used by BOTH:
 *  - Printable LJK PDF Generator (js/ljk-generator.js)
 *  - Auto-Fiducial OMR Detection Engine (js/omr-engine.js)
 */

export const MAX_STUDENTS = 36;
export const OPTIONS = ['A', 'B', 'C', 'D', 'E'];

export const PAGE_MM = {
  width: 210,
  height: 297,
};

// 4 solid black corner fiducial markers (7mm x 7mm)
export const FIDUCIAL_SIZE_MM = 7;

export const FIDUCIAL_CENTERS_MM = {
  tl: { x: 13.5, y: 13.5 },
  tr: { x: 196.5, y: 13.5 },
  bl: { x: 13.5, y: 283.5 },
  br: { x: 196.5, y: 283.5 },
};

export const FIDUCIAL_SPAN_MM = {
  x0: FIDUCIAL_CENTERS_MM.tl.x,
  y0: FIDUCIAL_CENTERS_MM.tl.y,
  w: FIDUCIAL_CENTERS_MM.tr.x - FIDUCIAL_CENTERS_MM.tl.x, // 183 mm
  h: FIDUCIAL_CENTERS_MM.bl.y - FIDUCIAL_CENTERS_MM.tl.y, // 270 mm
};

/**
 * Convert A4 mm coordinates to normalized fiducial-space (u, v) in [0, 1]
 */
export function mmToFiducialUV(xMm, yMm) {
  return {
    u: (xMm - FIDUCIAL_SPAN_MM.x0) / FIDUCIAL_SPAN_MM.w,
    v: (yMm - FIDUCIAL_SPAN_MM.y0) / FIDUCIAL_SPAN_MM.h,
  };
}

/**
 * Compute exact layout of all question boxes (A-E) in mm for a given question count (1..50).
 */
export function buildTemplateLayout(numQuestions) {
  const count = Math.max(1, Math.min(50, Number(numQuestions) || 20));
  const useTwoCols = count > 15;
  const cols = useTwoCols ? 2 : 1;
  const rowsPerCol = Math.ceil(count / cols);

  const gridTopY = 84; // mm, first row center starts below column header
  const gridBottomY = 269; // mm
  const availH = gridBottomY - gridTopY;

  const rowPitch = Math.min(11.0, availH / Math.max(1, rowsPerCol));
  const boxSize = rowsPerCol > 20 ? 5.2 : rowsPerCol > 15 ? 5.8 : 6.4;

  const colWidth = 78; // mm
  const colStarts = useTwoCols ? [21, 111] : [66]; // centered when 1 col
  const numLabelOffset = 9; // right edge of "01."
  const firstBoxCenterOffset = 17.5; // from colStart
  const boxPitchX = 12.8; // center-to-center across A..E

  const headerY = gridTopY - 7.5;

  const columns = [];
  for (let c = 0; c < cols; c++) {
    const startQ = c * rowsPerCol + 1;
    const endQ = Math.min(count, (c + 1) * rowsPerCol);
    if (startQ > count) break;
    columns.push({
      colIndex: c,
      x: colStarts[c],
      width: colWidth,
      headerY,
      startQ,
      endQ,
      optionCentersX: OPTIONS.map((_, i) => colStarts[c] + firstBoxCenterOffset + i * boxPitchX),
    });
  }

  const questions = [];
  for (let q = 1; q <= count; q++) {
    const colIndex = Math.floor((q - 1) / rowsPerCol);
    const rowIndex = (q - 1) % rowsPerCol;
    const colX = colStarts[colIndex];
    const cy = gridTopY + rowIndex * rowPitch;

    const boxes = OPTIONS.map((opt, idx) => {
      const cx = colX + firstBoxCenterOffset + idx * boxPitchX;
      const uv = mmToFiducialUV(cx, cy);
      return {
        option: opt,
        cxMm: cx,
        cyMm: cy,
        wMm: boxSize,
        hMm: boxSize,
        u: uv.u,
        v: uv.v,
        wU: boxSize / FIDUCIAL_SPAN_MM.w,
        hV: boxSize / FIDUCIAL_SPAN_MM.h,
      };
    });

    questions.push({
      number: q,
      colIndex,
      rowIndex,
      labelXMm: colX + numLabelOffset,
      cyMm: cy,
      boxes,
    });
  }

  return {
    numQuestions: count,
    cols,
    rowsPerCol,
    rowPitch,
    boxSize,
    gridTopY,
    headerY,
    columns,
    questions,
  };
}

/**
 * Built-in flexible calibration presets for common Indonesian LJK layouts.
 */
export const BUILTIN_CALIBRATION_PRESETS = [
  {
    id: 'tabel-5x10',
    name: 'Tabel 5 Kolom × 10 (1–50)',
    description: 'Lembar jawab tabel 5 blok (1–10, 11–20, ..., 41–50) dengan kolom nomor & garis batas.',
    config: {
      cols: 5,
      rowsPerCol: 10,
      optionCount: 5,
      numberingOrder: 'vertical',
      numColPct: 22,
      colGapPct: 1.2,
      boxScaleXPct: 72,
      boxScaleYPct: 72,
      topPct: 6.0,
      bottomPct: 95.5,
      leftPct: 1.5,
      rightPct: 98.5,
      lockRect: false,
      autoSnapGrid: true,
      useLetterFilter: true,
    },
  },
  {
    id: 'tabel-4x10',
    name: 'Tabel 4 Kolom × 10 (1–40)',
    description: 'Lembar jawab tabel 4 blok (1–10, 11–20, 21–30, 31–40) bergaris.',
    config: {
      cols: 4,
      rowsPerCol: 10,
      optionCount: 5,
      numberingOrder: 'vertical',
      numColPct: 22,
      colGapPct: 1.5,
      boxScaleXPct: 72,
      boxScaleYPct: 72,
      topPct: 24.0,
      bottomPct: 68.0,
      leftPct: 7.0,
      rightPct: 93.0,
      lockRect: false,
      autoSnapGrid: true,
      useLetterFilter: true,
    },
  },
  {
    id: 'tabel-3col',
    name: 'Tabel 3 Kolom Bergaris',
    description: 'Format 3 blok kolom sejajar dengan kolom nomor di tiap blok.',
    config: {
      cols: 3,
      rowsPerCol: 0,
      optionCount: 5,
      numberingOrder: 'vertical',
      numColPct: 20,
      colGapPct: 2.2,
      boxScaleXPct: 72,
      boxScaleYPct: 72,
      topPct: 25.0,
      bottomPct: 86.0,
      leftPct: 8.0,
      rightPct: 92.0,
      lockRect: false,
      autoSnapGrid: true,
      useLetterFilter: true,
    },
  },
  {
    id: 'tabel-2col',
    name: 'Tabel 2 Kolom Bergaris',
    description: 'Format 2 blok kolom sejajar dengan kolom nomor di tiap blok.',
    config: {
      cols: 2,
      rowsPerCol: 0,
      optionCount: 5,
      numberingOrder: 'vertical',
      numColPct: 18,
      colGapPct: 4.5,
      boxScaleXPct: 72,
      boxScaleYPct: 72,
      topPct: 26.0,
      bottomPct: 88.0,
      leftPct: 10.0,
      rightPct: 90.0,
      lockRect: false,
      autoSnapGrid: true,
      useLetterFilter: true,
    },
  },
  {
    id: 'polos-2col',
    name: 'Kotak Bebas Tanpa Garis (2 Kolom)',
    description: 'Format kotak A–E tanpa tabel pembatas, bingkai langsung di area huruf A–E.',
    config: {
      cols: 2,
      rowsPerCol: 0,
      optionCount: 5,
      numberingOrder: 'vertical',
      numColPct: 0,
      colGapPct: 12.0,
      boxScaleXPct: 70,
      boxScaleYPct: 70,
      topPct: 27.5,
      bottomPct: 90.0,
      leftPct: 16.0,
      rightPct: 90.0,
      lockRect: true,
      autoSnapGrid: false,
      useLetterFilter: true,
    },
  },
];

function clampNum(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

/**
 * Compute axis-aligned bounding percentages from 4 corner points.
 */
export function cornersToBoundsPct(corners) {
  const xs = [corners.tl.x, corners.tr.x, corners.bl.x, corners.br.x];
  const ys = [corners.tl.y, corners.tr.y, corners.bl.y, corners.br.y];
  return {
    leftPct: Number(((corners.tl.x + corners.bl.x) / 2).toFixed(2)),
    rightPct: Number(((corners.tr.x + corners.br.x) / 2).toFixed(2)),
    topPct: Number(((corners.tl.y + corners.tr.y) / 2).toFixed(2)),
    bottomPct: Number(((corners.bl.y + corners.br.y) / 2).toFixed(2)),
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minY: Math.min(...ys),
    maxY: Math.max(...ys),
  };
}

/**
 * Default manual calibration parameters (percentages of page dimensions)
 * for teachers using their own custom LJK scan format.
 */
export function getDefaultManualCalibration(numQuestions = 20) {
  const cols = numQuestions >= 41 ? 5 : numQuestions >= 31 ? 4 : numQuestions > 15 ? 2 : 1;
  const isDenseTable = cols >= 4;
  const topPct = isDenseTable ? 12.0 : 27.5;
  const bottomPct = isDenseTable ? 90.0 : 90.0;
  const leftPct = isDenseTable ? 3.0 : 16.0;
  const rightPct = isDenseTable ? 97.0 : 90.0;

  return {
    cols,
    rowsPerCol: isDenseTable ? 10 : 0,
    optionCount: 5,
    numberingOrder: 'vertical',
    topPct,
    bottomPct,
    leftPct,
    rightPct,
    corners: {
      tl: { x: leftPct, y: topPct },
      tr: { x: rightPct, y: topPct },
      bl: { x: leftPct, y: bottomPct },
      br: { x: rightPct, y: bottomPct },
    },
    numColPct: isDenseTable ? 22 : 0,
    colGapPct: isDenseTable ? 1.2 : 12.0,
    boxScalePct: 72,
    boxScaleXPct: 72,
    boxScaleYPct: 72,
    lockRect: false,
    autoSnapGrid: true,
    useLetterFilter: true,
  };
}

/**
 * Normalize & upgrade legacy or partial manualCalibration objects cleanly.
 */
export function normalizeManualCalibration(cal, numQuestions = 20) {
  const base = getDefaultManualCalibration(numQuestions);
  if (!cal || typeof cal !== 'object') return base;

  const leftPct = clampNum(cal.leftPct, 0.2, 92, base.leftPct);
  const rightPct = clampNum(cal.rightPct, leftPct + 5, 99.8, Math.max(leftPct + 10, base.rightPct));
  const topPct = clampNum(cal.topPct, 0.2, 92, base.topPct);
  const bottomPct = clampNum(cal.bottomPct, topPct + 5, 99.8, Math.max(topPct + 10, base.bottomPct));

  let corners;
  if (
    cal.corners &&
    cal.corners.tl &&
    cal.corners.tr &&
    cal.corners.bl &&
    cal.corners.br
  ) {
    corners = {
      tl: {
        x: clampNum(cal.corners.tl.x, 0, 100, leftPct),
        y: clampNum(cal.corners.tl.y, 0, 100, topPct),
      },
      tr: {
        x: clampNum(cal.corners.tr.x, 0, 100, rightPct),
        y: clampNum(cal.corners.tr.y, 0, 100, topPct),
      },
      bl: {
        x: clampNum(cal.corners.bl.x, 0, 100, leftPct),
        y: clampNum(cal.corners.bl.y, 0, 100, bottomPct),
      },
      br: {
        x: clampNum(cal.corners.br.x, 0, 100, rightPct),
        y: clampNum(cal.corners.br.y, 0, 100, bottomPct),
      },
    };
  } else {
    corners = {
      tl: { x: leftPct, y: topPct },
      tr: { x: rightPct, y: topPct },
      bl: { x: leftPct, y: bottomPct },
      br: { x: rightPct, y: bottomPct },
    };
  }

  const synced = cornersToBoundsPct(corners);
  const legacyScale = clampNum(cal.boxScalePct, 35, 95, base.boxScalePct);

  return {
    cols: Math.round(clampNum(cal.cols, 1, 6, base.cols)),
    rowsPerCol: Math.round(clampNum(cal.rowsPerCol, 0, 50, 0)),
    optionCount: Number(cal.optionCount) === 4 ? 4 : 5,
    numberingOrder: cal.numberingOrder === 'horizontal' ? 'horizontal' : 'vertical',
    topPct: synced.topPct,
    bottomPct: synced.bottomPct,
    leftPct: synced.leftPct,
    rightPct: synced.rightPct,
    corners,
    numColPct: Number(clampNum(cal.numColPct, 0, 48, cal.numColPct === undefined ? 0 : base.numColPct).toFixed(1)),
    colGapPct: Number(clampNum(cal.colGapPct, 0, 30, base.colGapPct).toFixed(2)),
    boxScalePct: legacyScale,
    boxScaleXPct: Math.round(clampNum(cal.boxScaleXPct ?? legacyScale, 35, 95, legacyScale)),
    boxScaleYPct: Math.round(clampNum(cal.boxScaleYPct ?? legacyScale, 35, 95, legacyScale)),
    lockRect: Boolean(cal.lockRect),
    autoSnapGrid: cal.autoSnapGrid === undefined ? true : Boolean(cal.autoSnapGrid),
    useLetterFilter: cal.useLetterFilter === undefined ? true : Boolean(cal.useLetterFilter),
  };
}
