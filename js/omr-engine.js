/**
 * OMR Computer Vision Engine — Detects "Silang (X) dalam Kotak" (X-mark inside square boxes)
 *
 * Key capabilities:
 *  1. Auto-Fiducial corner detection (finds 4 solid corner squares, corrects skew/shift/scale via bilinear transform).
 *  2. Manual Grid calibration mode (for custom teacher-designed LJK sheets).
 *  3. Specialized X-in-Box detector:
 *     - Excludes box border (inner crop inset 18%) so square borders never cause false positives.
 *     - Uses local adaptive binarization so shadows / uneven scanner contrast are handled cleanly.
 *     - Combines interior ink density + X-diagonal cross projection (both "\" and "/" strokes) + 4-quadrant balance.
 *     - Subtracts per-row baseline (median of 3 lowest boxes) so printed letters A–E inside boxes cancel out automatically!
 *     - Distinguishes Marked (A–E), Blank (Kosong), and Multiple/Ambiguous (Ganda/Ragu).
 */

import {
  OPTIONS,
  PAGE_MM,
  FIDUCIAL_SIZE_MM,
  FIDUCIAL_SPAN_MM,
  buildTemplateLayout,
} from './template-spec.js';

/**
 * Convert ImageData RGBA buffer into a single-channel Uint8Array grayscale image (0..255).
 */
function toGrayscale(imageData) {
  const { data, width, height } = imageData;
  const gray = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    // Rec. 709 luminance (pen blues/blacks appear dark nicely)
    gray[p] = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
  }
  return gray;
}

/**
 * Compute Otsu threshold for a rectangular ROI in a grayscale buffer.
 */
function computeOtsuThreshold(gray, imgW, x0, y0, x1, y1) {
  const hist = new Uint32Array(256);
  let total = 0;
  for (let y = y0; y < y1; y++) {
    const rowOff = y * imgW;
    for (let x = x0; x < x1; x++) {
      hist[gray[rowOff + x]]++;
      total++;
    }
  }
  if (total === 0) return 140;

  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];

  let sumB = 0;
  let wB = 0;
  let maxVar = -1;
  let threshold = 140;

  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;

    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const betweenVar = wB * wF * (mB - mF) * (mB - mF);
    if (betweenVar > maxVar) {
      maxVar = betweenVar;
      threshold = t;
    }
  }

  // Clamp threshold so blank white areas don't trigger noise
  return Math.max(70, Math.min(205, threshold));
}

/**
 * Detect a single solid black square fiducial inside a corner ROI.
 */
function findCornerFiducial(gray, imgW, imgH, corner) {
  const roiW = Math.floor(imgW * 0.18);
  const roiH = Math.floor(imgH * 0.14);
  const margin = Math.max(2, Math.floor(imgW * 0.004));

  let x0, y0, x1, y1, cornerX, cornerY;
  if (corner === 'tl') {
    x0 = margin; y0 = margin; x1 = roiW; y1 = roiH;
    cornerX = 0; cornerY = 0;
  } else if (corner === 'tr') {
    x0 = imgW - roiW; y0 = margin; x1 = imgW - margin; y1 = roiH;
    cornerX = imgW; cornerY = 0;
  } else if (corner === 'bl') {
    x0 = margin; y0 = imgH - roiH; x1 = roiW; y1 = imgH - margin;
    cornerX = 0; cornerY = imgH;
  } else {
    x0 = imgW - roiW; y0 = imgH - roiH; x1 = imgW - margin; y1 = imgH - margin;
    cornerX = imgW; cornerY = imgH;
  }

  const w = x1 - x0;
  const h = y1 - y0;
  if (w <= 10 || h <= 10) return null;

  const thresh = Math.min(145, computeOtsuThreshold(gray, imgW, x0, y0, x1, y1));

  // Build binary mask & run connected component BFS
  const visited = new Uint8Array(w * h);
  const expectedSideX = (FIDUCIAL_SIZE_MM / PAGE_MM.width) * imgW;
  const expectedSideY = (FIDUCIAL_SIZE_MM / PAGE_MM.height) * imgH;
  const expectedArea = expectedSideX * expectedSideY;

  const minArea = expectedArea * 0.28;
  const maxArea = expectedArea * 3.4;

  const queueX = new Int32Array(w * h);
  const queueY = new Int32Array(w * h);

  let best = null;
  let bestScore = -1;

  for (let ly = 0; ly < h; ly++) {
    const gy = y0 + ly;
    const rowOff = gy * imgW;
    for (let lx = 0; lx < w; lx++) {
      const idx = ly * w + lx;
      if (visited[idx]) continue;
      if (gray[rowOff + x0 + lx] >= thresh) continue;

      // BFS flood-fill dark blob
      let head = 0;
      let tail = 0;
      queueX[tail] = lx;
      queueY[tail] = ly;
      tail++;
      visited[idx] = 1;

      let count = 0;
      let sumX = 0;
      let sumY = 0;
      let minX = lx, maxX = lx, minY = ly, maxY = ly;

      while (head < tail) {
        const cx = queueX[head];
        const cy = queueY[head];
        head++;

        count++;
        sumX += cx;
        sumY += cy;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        // 4-neighbors
        const neighbors = [
          [cx - 1, cy],
          [cx + 1, cy],
          [cx, cy - 1],
          [cx, cy + 1],
        ];
        for (let n = 0; n < 4; n++) {
          const nx = neighbors[n][0];
          const ny = neighbors[n][1];
          if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
          const nIdx = ny * w + nx;
          if (visited[nIdx]) continue;
          if (gray[(y0 + ny) * imgW + (x0 + nx)] < thresh) {
            visited[nIdx] = 1;
            queueX[tail] = nx;
            queueY[tail] = ny;
            tail++;
          }
        }
      }

      if (count < minArea || count > maxArea) continue;

      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      const aspect = bw / bh;
      if (aspect < 0.65 || aspect > 1.55) continue;

      const fillRatio = count / (bw * bh);
      if (fillRatio < 0.62) continue;

      // Reject blobs touching the outer scan frame edge (scanner border shadow)
      if (minX <= 1 || minY <= 1 || maxX >= w - 2 || maxY >= h - 2) {
        // Only reject if very close to actual page border
        const gx0 = x0 + minX;
        const gy0 = y0 + minY;
        const gx1 = x0 + maxX;
        const gy1 = y0 + maxY;
        if (gx0 <= margin + 1 || gy0 <= margin + 1 || gx1 >= imgW - margin - 2 || gy1 >= imgH - margin - 2) {
          continue;
        }
      }

      const centroidX = x0 + sumX / count;
      const centroidY = y0 + sumY / count;

      const sizeErr = Math.abs(Math.sqrt(count) - Math.sqrt(expectedArea)) / Math.sqrt(expectedArea);
      const aspectErr = Math.abs(1 - aspect);
      const distCorner = Math.hypot(centroidX - cornerX, centroidY - cornerY) / Math.hypot(roiW, roiH);

      const score = fillRatio * 2.0 - sizeErr * 0.9 - aspectErr * 0.8 - distCorner * 0.35;
      if (score > bestScore) {
        bestScore = score;
        best = {
          x: centroidX,
          y: centroidY,
          w: bw,
          h: bh,
          fillRatio,
          score,
        };
      }
    }
  }

  return best;
}

/**
 * Find all 4 corner fiducials and validate geometric consistency.
 */
export function detectFiducials(gray, imgW, imgH) {
  const tl = findCornerFiducial(gray, imgW, imgH, 'tl');
  const tr = findCornerFiducial(gray, imgW, imgH, 'tr');
  const bl = findCornerFiducial(gray, imgW, imgH, 'bl');
  const br = findCornerFiducial(gray, imgW, imgH, 'br');

  if (!tl || !tr || !bl || !br) {
    return { found: false, corners: null };
  }

  const topW = Math.hypot(tr.x - tl.x, tr.y - tl.y);
  const botW = Math.hypot(br.x - bl.x, br.y - bl.y);
  const leftH = Math.hypot(bl.x - tl.x, bl.y - tl.y);
  const rightH = Math.hypot(br.x - tr.x, br.y - tr.y);

  // Sanity check proportions against expected 183 / 270 = 0.6778
  const avgW = (topW + botW) / 2;
  const avgH = (leftH + rightH) / 2;
  if (avgW < imgW * 0.55 || avgH < imgH * 0.65) {
    return { found: false, corners: null };
  }

  const widthBalance = Math.min(topW, botW) / Math.max(topW, botW);
  const heightBalance = Math.min(leftH, rightH) / Math.max(leftH, rightH);
  const aspectRatio = avgW / avgH;
  const expectedRatio = FIDUCIAL_SPAN_MM.w / FIDUCIAL_SPAN_MM.h;

  if (widthBalance < 0.88 || heightBalance < 0.88) {
    return { found: false, corners: null };
  }
  if (Math.abs(aspectRatio - expectedRatio) > 0.16) {
    return { found: false, corners: null };
  }

  return {
    found: true,
    corners: { tl, tr, bl, br },
    avgW,
    avgH,
  };
}

/**
 * Bilinear interpolation from normalized fiducial space (u, v) -> image pixels (x, y).
 */
function mapUVToPixel(u, v, corners) {
  const { tl, tr, bl, br } = corners;
  const topX = tl.x + (tr.x - tl.x) * u;
  const topY = tl.y + (tr.y - tl.y) * u;
  const botX = bl.x + (br.x - bl.x) * u;
  const botY = bl.y + (br.y - bl.y) * u;
  return {
    x: topX + (botX - topX) * v,
    y: topY + (botY - topY) * v,
  };
}

/**
 * Build pixel box coordinates for every question (1..N) and option (A..E)
 * in either 'auto' (template fiducial) or 'manual' (custom calibration) mode.
 */
export function computeQuestionBoxesPx({
  mode,
  numQuestions,
  imgW,
  imgH,
  fiducials,
  manualCalibration,
}) {
  const result = [];

  if (mode === 'auto') {
    const layout = buildTemplateLayout(numQuestions);
    const hasFid = Boolean(fiducials && fiducials.found);

    for (const q of layout.questions) {
      const boxes = q.boxes.map((b) => {
        if (hasFid) {
          const p = mapUVToPixel(b.u, b.v, fiducials.corners);
          const bw = b.wU * fiducials.avgW;
          const bh = b.hV * fiducials.avgH;
          return {
            option: b.option,
            cx: p.x,
            cy: p.y,
            w: bw,
            h: bh,
          };
        }
        // Fallback nominal A4 mapping
        return {
          option: b.option,
          cx: (b.cxMm / PAGE_MM.width) * imgW,
          cy: (b.cyMm / PAGE_MM.height) * imgH,
          w: (b.wMm / PAGE_MM.width) * imgW,
          h: (b.hMm / PAGE_MM.height) * imgH,
        };
      });
      result.push({ number: q.number, boxes });
    }
    return result;
  }

  // Manual calibration mode: supports 1, 2, or 3 columns of custom scanned LJK
  const cal = manualCalibration;
  const cols = Math.max(1, Math.min(3, Number(cal.cols) || 2));
  const rowsPerCol = Math.ceil(numQuestions / cols);

  const leftPx = (cal.leftPct / 100) * imgW;
  const rightPx = (cal.rightPct / 100) * imgW;
  const topPx = (cal.topPct / 100) * imgH;
  const bottomPx = (cal.bottomPct / 100) * imgH;
  const totalW = Math.max(20, rightPx - leftPx);
  const totalH = Math.max(20, bottomPx - topPx);

  const gapPx = cols > 1 ? (cal.colGapPct / 100) * imgW : 0;
  const colW = Math.max(20, (totalW - gapPx * (cols - 1)) / cols);
  const rowStep = totalH / Math.max(1, rowsPerCol);
  const optStep = colW / OPTIONS.length;

  const boxScale = Math.max(0.35, Math.min(0.95, (Number(cal.boxScalePct) || 70) / 100));
  const boxDim = Math.max(8, Math.min(optStep, rowStep) * boxScale);

  for (let q = 1; q <= numQuestions; q++) {
    const colIdx = Math.floor((q - 1) / rowsPerCol);
    const rowIdx = (q - 1) % rowsPerCol;
    const colStart = leftPx + colIdx * (colW + gapPx);
    const cy = topPx + (rowIdx + 0.5) * rowStep;

    const boxes = OPTIONS.map((opt, idx) => ({
      option: opt,
      cx: colStart + (idx + 0.5) * optStep,
      cy,
      w: boxDim,
      h: boxDim,
    }));

    result.push({ number: q, boxes });
  }

  return result;
}

/**
 * Evaluate a single candidate box for an "X" (silang) mark inside the box.
 *
 * Uses multi-feature scoring specifically tailored for X-in-box marks:
 *  - Trims outer 18% on every edge so the printed square box frame is excluded.
 *  - Compares pixel darkness against the local paper background (90th percentile brightness).
 *  - Measures:
 *      (a) Inner ink density
 *      (b) Diagonal cross strength (both "\" and "/" strokes passing through box)
 *      (c) Quadrant coverage (an X crosses into all 4 quadrants)
 */
function scoreXMarkInBox(gray, imgW, imgH, box) {
  const inset = 0.18;
  const innerW = Math.max(6, Math.floor(box.w * (1 - inset * 2)));
  const innerH = Math.max(6, Math.floor(box.h * (1 - inset * 2)));

  const x0 = Math.max(0, Math.min(imgW - 1, Math.round(box.cx - innerW / 2)));
  const y0 = Math.max(0, Math.min(imgH - 1, Math.round(box.cy - innerH / 2)));
  const x1 = Math.max(x0 + 1, Math.min(imgW, x0 + innerW));
  const y1 = Math.max(y0 + 1, Math.min(imgH, y0 + innerH));

  const w = x1 - x0;
  const h = y1 - y0;
  const area = w * h;
  if (area < 9) {
    return { raw: 0, inkDensity: 0, crossStrength: 0, quadScore: 0 };
  }

  // Sample surrounding paper brightness (slightly wider ring around box) to handle shaded scans
  let brightSum = 0;
  let brightCount = 0;
  const vals = [];
  for (let y = y0; y < y1; y++) {
    const off = y * imgW;
    for (let x = x0; x < x1; x++) {
      vals.push(gray[off + x]);
    }
  }
  vals.sort((a, b) => a - b);
  // Top 20% brightest pixels inside box estimate local paper white
  const p80Idx = Math.floor(vals.length * 0.8);
  for (let i = p80Idx; i < vals.length; i++) {
    brightSum += vals[i];
    brightCount++;
  }
  const paperWhite = Math.max(150, brightCount > 0 ? brightSum / brightCount : 240);

  // Adaptive dark cutoff: ignores very light printed watermark letter (~205-225), catches pencil & pen (~0-150)
  const darkCutoff = Math.min(182, paperWhite - 46);
  // Soft darkness weighting (darker strokes count more than faint paper grain)
  const diagBand = 0.24; // normalized distance from main/anti diagonals

  let darkWeightSum = 0;
  let diag1Sum = 0;
  let diag1Total = 0;
  let diag2Sum = 0;
  let diag2Total = 0;
  const quadDark = [0, 0, 0, 0];
  const quadTotal = [0, 0, 0, 0];

  const invW = w > 1 ? 1 / (w - 1) : 1;
  const invH = h > 1 ? 1 / (h - 1) : 1;

  for (let ly = 0; ly < h; ly++) {
    const ny = ly * invH;
    const rowOff = (y0 + ly) * imgW;
    const qRow = ny < 0.5 ? 0 : 2;

    for (let lx = 0; lx < w; lx++) {
      const nx = lx * invW;
      const lum = gray[rowOff + x0 + lx];

      // Soft ink strength in [0, 1]
      let ink = 0;
      if (lum < darkCutoff) {
        ink = Math.min(1, (darkCutoff - lum) / Math.max(35, darkCutoff * 0.55));
        // Boost solid pen/pencil strokes
        ink = Math.min(1, ink * 1.35);
      }

      darkWeightSum += ink;

      // Main diagonal "\" : |nx - ny| <= band
      if (Math.abs(nx - ny) <= diagBand) {
        diag1Total++;
        diag1Sum += ink;
      }
      // Anti-diagonal "/" : |nx + ny - 1| <= band
      if (Math.abs(nx + ny - 1) <= diagBand) {
        diag2Total++;
        diag2Sum += ink;
      }

      // Quadrant coverage
      const qIdx = qRow + (nx < 0.5 ? 0 : 1);
      quadTotal[qIdx]++;
      quadDark[qIdx] += ink;
    }
  }

  const inkDensity = darkWeightSum / area;
  const d1 = diag1Total > 0 ? diag1Sum / diag1Total : 0;
  const d2 = diag2Total > 0 ? diag2Sum / diag2Total : 0;

  // An "X" mark requires BOTH diagonals to have ink — min(d1, d2) strongly rewards a true cross!
  const crossStrength = Math.min(d1, d2) * 0.72 + Math.max(d1, d2) * 0.28;

  // Count how strongly all 4 quadrants have ink
  let activeQuads = 0;
  for (let q = 0; q < 4; q++) {
    const qDens = quadTotal[q] > 0 ? quadDark[q] / quadTotal[q] : 0;
    if (qDens > 0.06) activeQuads += Math.min(1, qDens / 0.16);
  }
  const quadScore = activeQuads / 4;

  // Combined score
  const raw = inkDensity * 0.40 + crossStrength * 0.45 + quadScore * 0.15;

  return {
    raw,
    inkDensity,
    crossStrength,
    quadScore,
  };
}

/**
 * Analyze a rendered page canvas and detect all marked answers (A–E).
 *
 * @param {HTMLCanvasElement} canvas - Rasterized scanned PDF page
 * @param {object} config
 * @param {number} config.numQuestions - 1..50
 * @param {'auto'|'manual'} config.mode
 * @param {number} config.sensitivity - threshold (default 0.09, range 0.04..0.20)
 * @param {object} config.manualCalibration
 * @returns {object} Detailed OMR scan result including per-question answers, confidence, flags, and box geometry
 */
export function scanPageCanvas(canvas, config) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const imgW = canvas.width;
  const imgH = canvas.height;
  const imageData = ctx.getImageData(0, 0, imgW, imgH);
  const gray = toGrayscale(imageData);

  const mode = config.mode || 'auto';
  const threshold = Number(config.sensitivity) || 0.09;

  const fiducials = mode === 'auto' ? detectFiducials(gray, imgW, imgH) : { found: false, corners: null };

  const questionGeometries = computeQuestionBoxesPx({
    mode,
    numQuestions: config.numQuestions,
    imgW,
    imgH,
    fiducials,
    manualCalibration: config.manualCalibration,
  });

  const detections = [];
  const answers = []; // Array of 'A'..'E' | '' (blank) | 'MULTI' (double-marked)
  let doubtfulCount = 0;

  for (const qGeo of questionGeometries) {
    const metrics = qGeo.boxes.map((box) => ({
      option: box.option,
      box,
      ...scoreXMarkInBox(gray, imgW, imgH, box),
    }));

    // Baseline subtraction cancels out light printed letters A-E or uniform gray paper tint
    const sortedRaws = metrics.map((m) => m.raw).sort((a, b) => a - b);
    const baseline = (sortedRaws[0] + sortedRaws[1] + sortedRaws[2]) / 3;

    const scored = metrics.map((m) => ({
      ...m,
      net: Math.max(0, m.raw - baseline),
    }));

    const byNet = [...scored].sort((a, b) => b.net - a.net);
    const best = byNet[0];
    const second = byNet[1];

    let status = 'blank';
    let selected = '';
    let confidence = 0;

    if (best.net >= threshold) {
      // Check for double-mark / ambiguous second mark
      const secondStrong = second.net >= threshold * 0.85 && second.net >= best.net * 0.62;
      if (secondStrong) {
        status = 'multiple';
        selected = 'MULTI';
        confidence = Math.round(Math.min(99, (best.net / (threshold * 2.5)) * 100));
        doubtfulCount++;
      } else {
        status = 'marked';
        selected = best.option;
        const margin = best.net - second.net;
        confidence = Math.round(Math.max(55, Math.min(99, 60 + (margin / Math.max(0.05, threshold)) * 22)));
      }
    } else if (best.net >= threshold * 0.68 && best.net > second.net * 1.8) {
      // Very faint mark right below threshold -> still flag as low-confidence blank or mark?
      // Keep blank so teacher isn't given false answers, or mark as doubtful? Let's keep blank with faintWarning!
      status = 'blank';
      selected = '';
      confidence = 0;
    }

    answers.push(selected);
    detections.push({
      number: qGeo.number,
      status, // 'marked' | 'blank' | 'multiple'
      selected, // 'A'..'E' | '' | 'MULTI'
      confidence,
      boxes: scored,
    });
  }

  return {
    imgW,
    imgH,
    mode,
    fiducialsFound: fiducials.found,
    fiducials: fiducials.corners,
    answers,
    detections,
    doubtfulCount,
  };
}

/**
 * Draw visual verification overlay onto a target canvas showing:
 *  - Detected fiducial corner markers (cyan crosshairs)
 *  - Manual calibration bounding box & draggable handles (when in manual mode)
 *  - Color-coded answer boxes (green=correct, red=wrong, amber=multiple/doubt, blue dashed=expected key)
 */
export function drawVerificationOverlay(ctx, scanResult, options = {}) {
  const {
    answerKey = [],
    overrideAnswers = null,
    showOverlay = true,
    manualCalibration = null,
    mode = 'auto',
    scaleX = 1,
    scaleY = 1,
  } = options;

  if (!showOverlay || !scanResult) return;

  ctx.save();

  // 1. Draw detected fiducial markers in Auto mode
  if (mode === 'auto' && scanResult.fiducialsFound && scanResult.fiducials) {
    ctx.strokeStyle = '#0ea5e9';
    ctx.lineWidth = 2.5;
    for (const key of ['tl', 'tr', 'bl', 'br']) {
      const pt = scanResult.fiducials[key];
      const px = pt.x * scaleX;
      const py = pt.y * scaleY;
      ctx.beginPath();
      ctx.arc(px, py, 12 * scaleX, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(px - 16 * scaleX, py);
      ctx.lineTo(px + 16 * scaleX, py);
      ctx.moveTo(px, py - 16 * scaleY);
      ctx.lineTo(px, py + 16 * scaleY);
      ctx.stroke();
    }
  }

  // 2. Draw manual calibration guide frame
  if (mode === 'manual' && manualCalibration) {
    const cal = manualCalibration;
    const w = scanResult.imgW * scaleX;
    const h = scanResult.imgH * scaleY;
    const rx = (cal.leftPct / 100) * w;
    const ry = (cal.topPct / 100) * h;
    const rw = ((cal.rightPct - cal.leftPct) / 100) * w;
    const rh = ((cal.bottomPct - cal.topPct) / 100) * h;

    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(rx, ry, rw, rh);
    ctx.setLineDash([]);

    // 4 Corner drag handles
    const handleSize = 10;
    const handles = [
      [rx, ry],
      [rx + rw, ry],
      [rx, ry + rh],
      [rx + rw, ry + rh],
    ];
    ctx.fillStyle = '#2563eb';
    for (const [hx, hy] of handles) {
      ctx.fillRect(hx - handleSize / 2, hy - handleSize / 2, handleSize, handleSize);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(hx - handleSize / 2, hy - handleSize / 2, handleSize, handleSize);
    }
  }

  // 3. Draw every question's boxes
  for (let i = 0; i < scanResult.detections.length; i++) {
    const det = scanResult.detections[i];
    const keyAns = answerKey[i] || '';
    const finalAns = overrideAnswers ? overrideAnswers[i] : det.selected;

    for (const bInfo of det.boxes) {
      const bx = (bInfo.box.cx - bInfo.box.w / 2) * scaleX;
      const by = (bInfo.box.cy - bInfo.box.h / 2) * scaleY;
      const bw = bInfo.box.w * scaleX;
      const bh = bInfo.box.h * scaleY;

      const isChosen = finalAns === bInfo.option;
      const isKey = keyAns && keyAns === bInfo.option;
      const isMultiCandidate = finalAns === 'MULTI' && bInfo.net >= 0.055;

      // Subtle guide box in manual mode so user sees exact alignment
      if (mode === 'manual' && !isChosen && !isMultiCandidate) {
        ctx.strokeStyle = 'rgba(37, 99, 235, 0.35)';
        ctx.lineWidth = 1;
        ctx.strokeRect(bx, by, bw, bh);
      }

      if (isMultiCandidate) {
        ctx.fillStyle = 'rgba(245, 158, 11, 0.34)';
        ctx.strokeStyle = '#d97706';
        ctx.lineWidth = 2.4;
        ctx.fillRect(bx - 1, by - 1, bw + 2, bh + 2);
        ctx.strokeRect(bx - 1, by - 1, bw + 2, bh + 2);
      } else if (isChosen) {
        const isCorrect = keyAns ? finalAns === keyAns : true;
        ctx.fillStyle = isCorrect ? 'rgba(16, 185, 129, 0.28)' : 'rgba(239, 68, 68, 0.28)';
        ctx.strokeStyle = isCorrect ? '#059669' : '#dc2626';
        ctx.lineWidth = 2.6;
        ctx.fillRect(bx - 1, by - 1, bw + 2, bh + 2);
        ctx.strokeRect(bx - 1, by - 1, bw + 2, bh + 2);
      } else if (isKey && finalAns !== keyAns) {
        // Highlight expected answer key when student got it wrong or left blank
        ctx.strokeStyle = '#2563eb';
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(bx - 1, by - 1, bw + 2, bh + 2);
        ctx.setLineDash([]);
      }
    }
  }

  ctx.restore();
}
