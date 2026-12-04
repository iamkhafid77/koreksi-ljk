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
 * Default manual calibration parameters (percentages of page dimensions)
 * for teachers using their own custom LJK scan format.
 */
export function getDefaultManualCalibration(numQuestions = 20) {
  return {
    cols: numQuestions > 15 ? 2 : 1,
    topPct: 27.5,
    bottomPct: 90.0,
    leftPct: 16.0,
    rightPct: 90.0,
    colGapPct: 12.0,
    boxScalePct: 70,
  };
}
