/**
 * OMR Computer Vision Engine — Detects "Silang (X) dalam Kotak" (X-mark inside square or tabular boxes)
 *
 * Key capabilities:
 *  1. Auto-Fiducial corner detection (official TeKo A4 template with 4 solid corner squares).
 *  2. Flexible Custom / Tabular Grid Calibration Mode:
 *     - Supports 1–6 column blocks, custom rows per column (e.g. 5×10 = 50 slots used for 40 or 50 questions),
 *       4 or 5 options (A–D / A–E), vertical or horizontal numbering, and per-block "No." column offset.
 *     - Full 4-corner perspective homography (handles rotation, skew, and camera/scanner keystone distortion).
 *     - 1-click Auto-Detect Tabular Grid (finds bordered answer tables on both cropped images & full A4 pages).
 *     - Continuity-based periodic comb grid-line snapping (locks each column block & row cleanly between printed
 *       table dividers, compensating uneven column widths and per-page ADF scanner drift).
 *  3. Specialized X-in-Box + Dark-Printed-Letter Filter Detector:
 *     - Samples homography-warped inner cell patches (excludes printed table/box borders cleanly).
 *     - Learns per-option clean printed letter templates (A..E) from the page and subtracts them so dark printed
 *       letters inside cells cancel out automatically (with an all-same-answer safety guard).
 *     - Combines excess ink density + X-diagonal cross projection + 4-quadrant balance + per-row baseline subtraction.
 *     - Distinguishes Marked (A–E), Blank (Kosong), and Multiple/Ambiguous (Ganda/Ragu).
 */

import {
  OPTIONS,
  PAGE_MM,
  FIDUCIAL_SIZE_MM,
  FIDUCIAL_SPAN_MM,
  buildTemplateLayout,
  normalizeManualCalibration,
  cornersToBoundsPct,
} from './template-spec.js';

/**
 * Convert ImageData RGBA buffer into a single-channel Uint8Array grayscale image (0..255).
 */
export function toGrayscale(imageData) {
  const { data, width, height } = imageData;
  const gray = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    // Rec. 709 luminance (pen blues/blacks appear dark nicely)
    gray[p] = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
  }
  return gray;
}

/**
 * Bilinear grayscale sampler for sub-pixel coordinates.
 */
function sampleGrayBilinear(gray, imgW, imgH, x, y) {
  const cx = Math.max(0, Math.min(imgW - 1, x));
  const cy = Math.max(0, Math.min(imgH - 1, y));
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(imgW - 1, x0 + 1);
  const y1 = Math.min(imgH - 1, y0 + 1);
  const fx = cx - x0;
  const fy = cy - y0;
  const r0 = y0 * imgW;
  const r1 = y1 * imgW;
  const top = gray[r0 + x0] * (1 - fx) + gray[r0 + x1] * fx;
  const bot = gray[r1 + x0] * (1 - fx) + gray[r1 + x1] * fx;
  return top * (1 - fy) + bot * fy;
}

/**
 * Exact 3x3 projective homography mapping unit square (u, v) in [0, 1]^2
 * onto an arbitrary quadrilateral { tl, tr, bl, br } in pixel coordinates.
 */
export function computeHomography(corners) {
  const { tl, tr, bl, br } = corners;
  const x0 = tl.x, y0 = tl.y;
  const x1 = tr.x, y1 = tr.y;
  const x2 = br.x, y2 = br.y;
  const x3 = bl.x, y3 = bl.y;

  const dx1 = x1 - x2;
  const dx2 = x3 - x2;
  const dx3 = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2;
  const dy2 = y3 - y2;
  const dy3 = y0 - y1 + y2 - y3;

  const det = dx1 * dy2 - dx2 * dy1;
  if (Math.abs(det) < 1e-9) {
    return (u, v) => mapUVToPixel(u, v, corners);
  }

  const g = (dx3 * dy2 - dx2 * dy3) / det;
  const h = (dx1 * dy3 - dx3 * dy1) / det;
  const a = x1 - x0 + g * x1;
  const b = x3 - x0 + h * x3;
  const c = x0;
  const d = y1 - y0 + g * y1;
  const e = y3 - y0 + h * y3;
  const f = y0;

  return (u, v) => {
    const denom = g * u + h * v + 1;
    if (Math.abs(denom) < 1e-9) return mapUVToPixel(u, v, corners);
    return {
      x: (a * u + b * v + c) / denom,
      y: (d * u + e * v + f) / denom,
    };
  };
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
 * Estimate paper-white brightness (85th percentile) and ink cutoff for a grayscale buffer.
 */
function estimatePageDarkThreshold(gray) {
  const hist = new Uint32Array(256);
  const step = gray.length > 300000 ? 4 : 1;
  let count = 0;
  for (let i = 0; i < gray.length; i += step) {
    hist[gray[i]]++;
    count++;
  }
  let acc = 0;
  let paperWhite = 240;
  for (let t = 255; t >= 0; t--) {
    acc += hist[t];
    if (acc >= count * 0.15) {
      paperWhite = Math.max(170, t);
      break;
    }
  }
  return {
    paperWhite,
    darkThresh: Math.min(206, paperWhite - 36),
  };
}

// ============================================================================
// 1. Official TeKo Template Auto-Fiducial Detection
// ============================================================================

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

      if (minX <= 1 || minY <= 1 || maxX >= w - 2 || maxY >= h - 2) {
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

// ============================================================================
// 2. Flexible Tabular Grid Auto-Detection & Line-Continuity Snapping
// ============================================================================

/**
 * Refine a top or bottom corner's Y coordinate by scanning PARALLEL to the tilted edge vector
 * `pt -> peerPt` (handles arbitrary page rotation/tilt accurately!).
 * Prefers the true outermost table border (dark horizontal line with table interior on the inward side
 * and bright margin on the outward side).
 */
function refineSlopedHorizontalCorner(gray, imgW, imgH, pt, peerPt, dir, rad, rowHpx, darkThresh) {
  const dx = peerPt.x - pt.x;
  const dy = peerPt.y - pt.y;
  const edgeLen = Math.hypot(dx, dy);
  if (edgeLen < 16) return { y: pt.y, found: false };

  const samples = Math.max(16, Math.min(80, Math.round(edgeLen * 0.24)));
  const tStart = 0.02;
  const tEnd = 0.28;
  const outSign = dir === 'top' ? -1 : 1;
  const probeOffset = Math.max(3, Math.min(14, Math.round(rowHpx * 0.32)));

  let bestOff = 0;
  let bestSc = -1;
  let bestFrac = 0;

  for (let off = -rad; off <= rad; off++) {
    let lineDark = 0;
    let outDark = 0;
    let inDark = 0;

    for (let s = 0; s < samples; s++) {
      const t = tStart + (s / (samples - 1)) * (tEnd - tStart);
      const sx = pt.x + dx * t;
      const sy = pt.y + dy * t + off;
      const lum = sampleGrayBilinear(gray, imgW, imgH, sx, sy);
      if (lum < darkThresh + 10) lineDark++;

      const lumOut = sampleGrayBilinear(gray, imgW, imgH, sx, sy + outSign * probeOffset);
      if (lumOut < darkThresh + 10) outDark++;

      const lumIn = sampleGrayBilinear(gray, imgW, imgH, sx, sy - outSign * probeOffset);
      if (lumIn < darkThresh + 10) inDark++;
    }

    const lineFrac = lineDark / samples;
    const outFrac = outDark / samples;
    const inFrac = inDark / samples;

    if (lineFrac < 0.46) continue;

    // Outermost border signature: strong line + cleaner outside + active inside
    const outerBonus = Math.max(0, 0.28 - outFrac) * 0.65 + Math.min(0.35, inFrac) * 0.25;
    const distPen = (Math.abs(off) / Math.max(1, rad)) * 0.06;
    const sc = lineFrac + outerBonus - distPen;
    if (sc > bestSc) {
      bestSc = sc;
      bestFrac = lineFrac;
      bestOff = off;
    }
  }

  return { y: pt.y + bestOff, found: bestFrac >= 0.46 };
}

/**
 * Refine a left or right corner's X coordinate by scanning PARALLEL to the tilted vertical edge
 * `pt -> peerPt` (handles rotation & camera keystone distortion!).
 */
function refineSlopedVerticalCorner(gray, imgW, imgH, pt, peerPt, dir, rad, colStepPx, darkThresh) {
  const dx = peerPt.x - pt.x;
  const dy = peerPt.y - pt.y;
  const edgeLen = Math.hypot(dx, dy);
  if (edgeLen < 12) return { x: pt.x, found: false };

  const samples = Math.max(12, Math.min(60, Math.round(edgeLen * 0.28)));
  const tStart = 0.03;
  const tEnd = 0.30;
  const outSign = dir === 'left' ? -1 : 1;
  const probeOffset = Math.max(3, Math.min(14, Math.round(colStepPx * 0.35)));

  let bestOff = 0;
  let bestSc = -1;
  let bestFrac = 0;

  for (let off = -rad; off <= rad; off++) {
    let lineDark = 0;
    let outDark = 0;
    let inDark = 0;

    for (let s = 0; s < samples; s++) {
      const t = tStart + (s / (samples - 1)) * (tEnd - tStart);
      const sx = pt.x + dx * t + off;
      const sy = pt.y + dy * t;
      const lum = sampleGrayBilinear(gray, imgW, imgH, sx, sy);
      if (lum < darkThresh + 10) lineDark++;

      const lumOut = sampleGrayBilinear(gray, imgW, imgH, sx + outSign * probeOffset, sy);
      if (lumOut < darkThresh + 10) outDark++;

      const lumIn = sampleGrayBilinear(gray, imgW, imgH, sx - outSign * probeOffset, sy);
      if (lumIn < darkThresh + 10) inDark++;
    }

    const lineFrac = lineDark / samples;
    const outFrac = outDark / samples;
    const inFrac = inDark / samples;

    if (lineFrac < 0.48) continue;

    const outerBonus = Math.max(0, 0.25 - outFrac) * 0.70 + Math.min(0.35, inFrac) * 0.20;
    const distPen = (Math.abs(off) / Math.max(1, rad)) * 0.06;
    const sc = lineFrac + outerBonus - distPen;
    if (sc > bestSc) {
      bestSc = sc;
      bestFrac = lineFrac;
      bestOff = off;
    }
  }

  return { x: pt.x + bestOff, found: bestFrac >= 0.48 };
}

/**
 * Automatically locate a bordered tabular answer sheet grid (1–6 columns, 3–55 rows)
 * on either a tightly cropped photo or a full A4 scanned sheet with headers/essays.
 */
export function autoDetectTabularGridFromGray(gray, imgW, imgH, options = {}) {
  const expectedOptions = Number(options.optionCount) === 4 ? 4 : 5;
  const expectedQuestions = Math.max(1, Math.min(50, Number(options.numQuestions) || 50));

  const scale = imgW > 560 ? 560 / imgW : 1;
  const sw = Math.max(80, Math.round(imgW * scale));
  const sh = Math.max(40, Math.round(imgH * scale));
  const small = new Uint8Array(sw * sh);
  for (let y = 0; y < sh; y++) {
    const sy = y / scale;
    const rowOff = y * sw;
    for (let x = 0; x < sw; x++) {
      small[rowOff + x] = Math.round(sampleGrayBilinear(gray, imgW, imgH, x / scale, sy));
    }
  }

  const { darkThresh } = estimatePageDarkThreshold(small);
  const bin = new Uint8Array(sw * sh);
  for (let i = 0; i < small.length; i++) bin[i] = small[i] < darkThresh ? 1 : 0;

  const cx = sw / 2;
  const cy = sh / 2;

  function evaluateAngle(deg) {
    const rad = (deg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const rot = new Uint8Array(sw * sh);

    for (let y = 0; y < sh; y++) {
      const dy = y - cy;
      const off = y * sw;
      for (let x = 0; x < sw; x++) {
        const dx = x - cx;
        const ox = Math.round(cx + dx * cos - dy * sin);
        const oy = Math.round(cy + dx * sin + dy * cos);
        if (ox >= 0 && ox < sw && oy >= 0 && oy < sh) {
          rot[off + x] = bin[oy * sw + ox];
        }
      }
    }

    // Horizontal run-length line density (filters out short text strokes!)
    const minHRun = Math.max(14, Math.round(sw * 0.06));
    const hLineDensity = new Float64Array(sh);
    for (let y = 0; y < sh; y++) {
      let run = 0, gap = 0, linePx = 0;
      const off = y * sw;
      for (let x = 0; x < sw; x++) {
        const isDark = rot[off + x] ||
          (y > 0 && rot[(y - 1) * sw + x] && y + 1 < sh && rot[(y + 1) * sw + x]);
        if (isDark) {
          run += gap + 1;
          gap = 0;
        } else if (gap < 1 && run > 0) {
          gap++;
        } else {
          if (run >= minHRun) linePx += run;
          run = 0;
          gap = 0;
        }
      }
      if (run >= minHRun) linePx += run;
      hLineDensity[y] = linePx / sw;
    }

    // Distinct horizontal line peaks
    const hLines = [];
    let y = 0;
    while (y < sh) {
      if (hLineDensity[y] >= 0.18) {
        let peakY = y;
        let peakVal = hLineDensity[y];
        while (y < sh && hLineDensity[y] >= 0.12) {
          if (hLineDensity[y] > peakVal) {
            peakVal = hLineDensity[y];
            peakY = y;
          }
          y++;
        }
        hLines.push({ y: peakY, strength: peakVal });
      } else {
        y++;
      }
    }
    if (hLines.length < 3) return null;

    let bestBand = null;
    for (let i = 0; i < hLines.length - 1; i++) {
      const pitch = hLines[i + 1].y - hLines[i].y;
      if (pitch < 7 || pitch > sh * 0.28) continue;

      const chain = [hLines[i]];
      let lastY = hLines[i].y;
      for (let j = i + 1; j < hLines.length; j++) {
        const dy = hLines[j].y - lastY;
        const mult = Math.round(dy / pitch);
        if (mult >= 1 && mult <= 2 && Math.abs(dy - mult * pitch) <= Math.max(2.2, pitch * 0.22)) {
          chain.push(hLines[j]);
          lastY = hLines[j].y;
        }
      }
      if (chain.length < 4) continue;

      // Extend backward so top rows are never dropped
      let firstY = chain[0].y;
      for (let j = i - 1; j >= 0; j--) {
        const dy = firstY - hLines[j].y;
        const mult = Math.round(dy / pitch);
        if (mult >= 1 && mult <= 2 && Math.abs(dy - mult * pitch) <= Math.max(2.2, pitch * 0.22)) {
          chain.unshift(hLines[j]);
          firstY = hLines[j].y;
        }
      }

      const y0 = chain[0].y;
      const y1 = chain[chain.length - 1].y;
      const rows = Math.round((y1 - y0) / pitch);
      if (rows < 3 || rows > 55) continue;

      // Require continuous vertical lines inside [y0, y1] (eliminates essay lines & text blocks)
      const bandH = Math.max(8, y1 - y0);
      let strongVLines = 0;
      let xL = -1;
      let xR = -1;
      let inV = false;
      for (let x = 0; x < sw; x++) {
        let dark = 0;
        for (let yy = y0; yy <= y1; yy++) {
          const rowOff = yy * sw;
          if (
            rot[rowOff + x] ||
            (x > 0 && rot[rowOff + x - 1]) ||
            (x + 1 < sw && rot[rowOff + x + 1])
          ) {
            dark++;
          }
        }
        const frac = dark / (bandH + 1);
        if (frac >= 0.55) {
          if (xL < 0) xL = x;
          xR = x;
          if (!inV) {
            strongVLines++;
            inV = true;
          }
        } else if (frac < 0.42) {
          inV = false;
        }
      }

      if (strongVLines < expectedOptions + 1 || xR - xL < sw * 0.20) continue;

      const avgHStr = chain.reduce((s, l) => s + l.strength, 0) / chain.length;
      const completeness = Math.min(1, chain.length / (rows + 1));
      const score = avgHStr * completeness * Math.min(36, strongVLines) * Math.pow(rows, 0.85);

      if (!bestBand || score > bestBand.score) {
        bestBand = { deg, cos, sin, y0, y1, xL, xR, rows, pitch, strongVLines, score };
      }
    }
    return bestBand;
  }

  // Coarse rotation sweep -3.5°..+3.5°, then fine sweep ±0.6°
  let best = null;
  for (let deg = -3.5; deg <= 3.51; deg += 0.7) {
    const cand = evaluateAngle(deg);
    if (cand && (!best || cand.score > best.score)) best = cand;
  }
  if (best) {
    const centerDeg = best.deg;
    for (let deg = centerDeg - 0.6; deg <= centerDeg + 0.61; deg += 0.2) {
      const cand = evaluateAngle(deg);
      if (cand && cand.score > best.score) best = cand;
    }
  }
  if (!best) {
    return {
      found: false,
      calibration: null,
      message: 'Garis tabel lembar jawaban tidak terdeteksi secara otomatis. Atur 4 sudut kotak biru secara manual.',
    };
  }

  // Map 4 corners back to original pixel space & refine outer edges (captures perspective/keystone!)
  const unrot = (dx, dy) => ({
    x: (cx + (dx - cx) * best.cos - (dy - cy) * best.sin) / scale,
    y: (cy + (dx - cx) * best.sin + (dy - cy) * best.cos) / scale,
  });

  const tl = unrot(best.xL, best.y0);
  const tr = unrot(best.xR, best.y0);
  const bl = unrot(best.xL, best.y1);
  const br = unrot(best.xR, best.y1);

  const bandHpx = Math.max(12, ((bl.y - tl.y) + (br.y - tr.y)) / 2);
  const bandWpx = Math.max(20, ((tr.x - tl.x) + (br.x - bl.x)) / 2);
  const estRowH = bandHpx / Math.max(1, best.rows);
  const estColStep = bandWpx / Math.max(6, best.strongVLines);
  const hRad = Math.max(5, Math.round(estRowH * 0.48));
  const vRad = Math.max(6, Math.round(imgW * 0.028));

  const newTLy = refineSlopedHorizontalCorner(gray, imgW, imgH, tl, tr, 'top', hRad, estRowH, darkThresh).y;
  const newTRy = refineSlopedHorizontalCorner(gray, imgW, imgH, tr, tl, 'top', hRad, estRowH, darkThresh).y;
  const newBLy = refineSlopedHorizontalCorner(gray, imgW, imgH, bl, br, 'bottom', hRad, estRowH, darkThresh).y;
  const newBRy = refineSlopedHorizontalCorner(gray, imgW, imgH, br, bl, 'bottom', hRad, estRowH, darkThresh).y;
  tl.y = newTLy; tr.y = newTRy; bl.y = newBLy; br.y = newBRy;

  const newTLx = refineSlopedVerticalCorner(gray, imgW, imgH, tl, bl, 'left', vRad, estColStep, darkThresh).x;
  const newBLx = refineSlopedVerticalCorner(gray, imgW, imgH, bl, tl, 'left', vRad, estColStep, darkThresh).x;
  const newTRx = refineSlopedVerticalCorner(gray, imgW, imgH, tr, br, 'right', vRad, estColStep, darkThresh).x;
  const newBRx = refineSlopedVerticalCorner(gray, imgW, imgH, br, tr, 'right', vRad, estColStep, darkThresh).x;
  tl.x = newTLx; bl.x = newBLx; tr.x = newTRx; br.x = newBRx;

  // Multi-hypothesis column block + gap + numCol detector strictly in homography-warped (u, v) space
  const mapUV = computeHomography({ tl, tr, bl, br });
  const sampleU = 420;
  const rows = best.rows;
  const vLineScore = new Float64Array(sampleU + 1);
  const vMeanBright = new Float64Array(sampleU + 1);

  for (let i = 0; i <= sampleU; i++) {
    const u = i / sampleU;
    let gDark = 0, gCnt = 0, mDark = 0, mCnt = 0, bSum = 0, bCnt = 0;
    for (let r = 0; r < rows; r++) {
      for (const f of [0.14, 0.86]) {
        const p = mapUV(u, (r + f) / rows);
        const lum = sampleGrayBilinear(gray, imgW, imgH, p.x, p.y);
        if (lum < darkThresh + 12) gDark++;
        gCnt++;
        bSum += lum;
        bCnt++;
      }
      for (const f of [0.30, 0.50, 0.70]) {
        const p = mapUV(u, (r + f) / rows);
        const lum = sampleGrayBilinear(gray, imgW, imgH, p.x, p.y);
        if (lum < darkThresh + 12) mDark++;
        mCnt++;
        bSum += lum;
        bCnt++;
      }
    }
    const gFrac = gDark / Math.max(1, gCnt);
    const mFrac = mDark / Math.max(1, mCnt);
    vLineScore[i] = Math.min(gFrac, mFrac) * 0.65 + gFrac * 0.35;
    vMeanBright[i] = (bSum / Math.max(1, bCnt)) / 255;
  }

  const peakAt = (uPos) => {
    const idx = Math.max(0, Math.min(sampleU, Math.round(uPos * sampleU)));
    let pk = vLineScore[idx];
    if (idx > 0) pk = Math.max(pk, vLineScore[idx - 1] * 0.90);
    if (idx < sampleU) pk = Math.max(pk, vLineScore[idx + 1] * 0.90);
    if (idx > 1) pk = Math.max(pk, vLineScore[idx - 2] * 0.65);
    if (idx < sampleU - 1) pk = Math.max(pk, vLineScore[idx + 2] * 0.65);
    return pk;
  };

  // Detect candidate inter-block white gaps directly in warped U-space:
  // Any bright valley (vLineScore < 0.22 & vMeanBright > 0.78) flanked on BOTH sides by vertical border lines.
  const detectedGaps = [];
  {
    let gi = Math.round(sampleU * 0.08);
    const giMax = Math.round(sampleU * 0.92);
    while (gi < giMax) {
      if (vLineScore[gi] < 0.22 && vMeanBright[gi] > 0.78) {
        const gs = gi;
        let maxB = vMeanBright[gi];
        while (gi < giMax && vLineScore[gi] < 0.28 && vMeanBright[gi] > 0.72) {
          if (vMeanBright[gi] > maxB) maxB = vMeanBright[gi];
          gi++;
        }
        const ge = gi - 1;
        // Find nearest strong vertical border lines flanking left and right of this bright run
        let leftX = -1, rightX = -1;
        for (let d = 1; d <= 5; d++) {
          if (leftX < 0 && gs - d >= 0 && vLineScore[gs - d] >= 0.48) leftX = gs - d;
          if (rightX < 0 && ge + d <= sampleU && vLineScore[ge + d] >= 0.48) rightX = ge + d;
        }
        if (leftX >= 0 && rightX >= 0) {
          const gapSpanU = (rightX - leftX) / sampleU;
          // Either a tight double-border gap (very bright & narrower than a cell) OR a wide blank column margin
          detectedGaps.push({
            leftU: leftX / sampleU,
            rightU: rightX / sampleU,
            centerU: (leftX + rightX) / (2 * sampleU),
            widthU: gapSpanU,
            maxBright: maxB,
          });
        }
      } else {
        gi++;
      }
    }
  }

  let bestModel = { cols: 1, colGapU: 0, numColRatio: 0.22, score: -1e9 };
  const updatedBandWpx = Math.max(20, ((tr.x - tl.x) + (br.x - bl.x)) / 2);

  for (let c = 1; c <= 6; c++) {
    // Check if detectedGaps cleanly partition [0, 1] into c blocks (handles slightly unequal Block 1 width!)
    const matchedGaps = [];
    if (c > 1 && detectedGaps.length >= c - 1) {
      let allMatched = true;
      for (let k = 1; k < c; k++) {
        const expectedU = k / c;
        let bestG = null;
        let bestDist = 0.032; // allow ±3.2% block-width variation (e.g. narrow 1-digit Block 1)
        for (const g of detectedGaps) {
          const dist = Math.abs(g.centerU - expectedU);
          // For narrow double-border gaps, widthU must be <= 0.45 / (c * 5) OR wide white margin >= 0.025
          if (dist < bestDist && g.maxBright > 0.85) {
            bestDist = dist;
            bestG = g;
          }
        }
        if (bestG) matchedGaps.push(bestG);
        else { allMatched = false; break; }
      }
      if (!allMatched) matchedGaps.length = 0;
    }

    // Build candidate block partitions for column count `c`:
    // (1) Gap-aligned blocks (if c-1 clean double-border gaps matched!)
    // (2) Uniform parametric grid (for border-touching or wider-gap layouts)
    const partitionCandidates = [];
    if (matchedGaps.length === c - 1 && c > 1) {
      const blocks = [];
      let curL = 0;
      for (const g of matchedGaps) {
        blocks.push({ l: curL, r: g.leftU });
        curL = g.rightU;
      }
      blocks.push({ l: curL, r: 1 });
      const avgGapU = matchedGaps.reduce((s, g) => s + g.widthU, 0) / matchedGaps.length;
      const minBW = Math.min(...blocks.map((b) => b.r - b.l));
      if (minBW > 0.10) {
        partitionCandidates.push({ blocks, gapU: avgGapU, hasCleanGaps: true });
      }
    }

    const gapCandidates = c === 1 ? [0] : [0, 0.010, 0.018, 0.032, 0.055];
    for (const gapU of gapCandidates) {
      const blockW = (1 - gapU * (c - 1)) / c;
      if (blockW < 0.11) continue;
      const blocks = [];
      for (let b = 0; b < c; b++) {
        const l = b * (blockW + gapU);
        blocks.push({ l, r: l + blockW });
      }
      partitionCandidates.push({ blocks, gapU, hasCleanGaps: false });
    }

    const numColCandidates = [0, 0.17, 0.20, 0.22, 0.25, 0.29, 0.34];

    for (const part of partitionCandidates) {
      for (const ncR of numColCandidates) {
        let borderHitSum = 0, borderCnt = 0;
        let midLineSum = 0, midCnt = 0;
        let numMidPenalty = 0, numMidCnt = 0;
        let avgOptStep = 0;

        for (let b = 0; b < c; b++) {
          const blk = part.blocks[b];
          const blkW = blk.r - blk.l;
          const optStartOffset = blkW * ncR;
          const optStep = (blkW - optStartOffset) / expectedOptions;
          avgOptStep += optStep;

          if (ncR > 0) {
            borderHitSum += peakAt(blk.l);
            borderCnt++;
            const noMidIdx = Math.max(0, Math.min(sampleU, Math.round((blk.l + optStartOffset * 0.5) * sampleU)));
            numMidPenalty += vLineScore[noMidIdx];
            numMidCnt++;
          }

          for (let k = 0; k <= expectedOptions; k++) {
            const uLine = blk.l + optStartOffset + k * optStep;
            borderHitSum += peakAt(uLine);
            borderCnt++;
            if (k < expectedOptions) {
              const uMid = uLine + optStep * 0.5;
              const midIdx = Math.max(0, Math.min(sampleU, Math.round(uMid * sampleU)));
              midLineSum += vLineScore[midIdx];
              midCnt++;
            }
          }
        }

        avgOptStep /= c;
        const avgBorder = borderHitSum / Math.max(1, borderCnt);
        const avgMid = midLineSum / Math.max(1, midCnt);
        const avgNumMid = numMidCnt > 0 ? numMidPenalty / numMidCnt : 0;

        // Strong positive bonus when ALL (c - 1) double-border inter-block gaps cleanly matched!
        let gapBonus = 0;
        if (part.hasCleanGaps) {
          // Verify that the detected gaps are distinct from normal option cell interiors:
          // either visibly narrower than an option cell (double-border!) OR wider than 1.2x cell (wide margin)
          const isTrueInterBlockGap = part.gapU < avgOptStep * 0.72 || part.gapU > avgOptStep * 1.15;
          gapBonus = isTrueInterBlockGap ? 0.36 : 0.05;
        } else if (c > 1 && part.gapU > 0.005) {
          // Penalize parametric gaps that cut across actual vertical grid lines
          let lineHits = 0;
          for (let b = 0; b < c - 1; b++) {
            const gL = part.blocks[b].r;
            const gR = part.blocks[b + 1].l;
            for (const f of [0.3, 0.5, 0.7]) {
              const gi = Math.max(0, Math.min(sampleU, Math.round((gL + (gR - gL) * f) * sampleU)));
              lineHits = Math.max(lineHits, vLineScore[gi]);
            }
          }
          gapBonus = -lineHits * 0.45;
        }

        // Realistic option cell aspect ratio check
        const cellWpx = avgOptStep * updatedBandWpx;
        const rowHpx = bandHpx / rows;
        const cellAspect = cellWpx / Math.max(1, rowHpx);
        let aspectBonus = 0;
        if (cellAspect < 0.38 || cellAspect > 2.8) aspectBonus = -0.45;
        else if (cellAspect >= 0.52 && cellAspect <= 1.75) aspectBonus = 0.08;

        // Gentle prior favoring capacity >= expectedQuestions without overriding real visual evidence
        const capacity = c * rows;
        let capBonus = 0;
        if (capacity === expectedQuestions) capBonus = 0.03;
        else if (capacity > expectedQuestions && capacity <= expectedQuestions + rows * 2) capBonus = 0.015;
        else if (capacity < expectedQuestions) capBonus = -0.04;

        const score =
          avgBorder * 1.30 -
          avgMid * 0.85 -
          avgNumMid * 0.40 +
          gapBonus +
          aspectBonus +
          capBonus;

        if (score > bestModel.score) {
          bestModel = { cols: c, colGapU: part.gapU, numColRatio: ncR, score };
        }
      }
    }
  }

  const colGapPct = Number((bestModel.colGapU * ((updatedBandWpx / imgW) * 100)).toFixed(2));
  const numColPct = Math.round(bestModel.numColRatio * 100);
  const toPct = (pt) => ({
    x: Number(((pt.x / imgW) * 100).toFixed(2)),
    y: Number(((pt.y / imgH) * 100).toFixed(2)),
  });

  const cornersPct = {
    tl: toPct(tl),
    tr: toPct(tr),
    bl: toPct(bl),
    br: toPct(br),
  };
  const bounds = cornersToBoundsPct(cornersPct);

  const calibration = normalizeManualCalibration(
    {
      cols: bestModel.cols,
      rowsPerCol: rows,
      optionCount: expectedOptions,
      numberingOrder: 'vertical',
      numColPct,
      colGapPct,
      boxScaleXPct: 72,
      boxScaleYPct: 72,
      corners: cornersPct,
      topPct: bounds.topPct,
      bottomPct: bounds.bottomPct,
      leftPct: bounds.leftPct,
      rightPct: bounds.rightPct,
      lockRect: false,
      autoSnapGrid: true,
      useLetterFilter: true,
    },
    expectedQuestions
  );

  return {
    found: true,
    skewDeg: Number(best.deg.toFixed(2)),
    confidence: Number(bestModel.score.toFixed(3)),
    calibration,
    message: `Grid terdeteksi: ${calibration.cols} kolom × ${calibration.rowsPerCol} baris (kolom nomor ${calibration.numColPct}%, kemiringan ${best.deg.toFixed(1)}°).`,
  };
}

/**
 * Convenience Canvas wrapper for 1-click Auto-Detect Tabular Grid.
 */
export function autoDetectTabularGrid(canvas, options = {}) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const imgW = canvas.width;
  const imgH = canvas.height;
  const imageData = ctx.getImageData(0, 0, imgW, imgH);
  const gray = toGrayscale(imageData);
  return autoDetectTabularGridFromGray(gray, imgW, imgH, options);
}

/**
 * Gently track small per-page scanner drift/shift on multi-page batches when Auto-Snap is active.
 * Only adjusts corners if clear outer printed table borders are found inside a conservative local window.
 */
function refineCornersForPage(gray, imgW, imgH, cornersPx, rowsPerCol, cols = 2) {
  const { darkThresh } = estimatePageDarkThreshold(gray);
  const tl = { ...cornersPx.tl };
  const tr = { ...cornersPx.tr };
  const bl = { ...cornersPx.bl };
  const br = { ...cornersPx.br };

  const bandH = Math.max(12, ((bl.y - tl.y) + (br.y - tr.y)) / 2);
  const bandW = Math.max(20, ((tr.x - tl.x) + (br.x - bl.x)) / 2);
  const estRowH = bandH / Math.max(1, rowsPerCol);
  const estColStep = bandW / Math.max(5, cols * 6);

  // Two-pass sloped outer-border tracker (handles ADF scanner shift up to ±3.5% AND ±1.5° tilt delta!)
  const vRad = Math.max(5, Math.min(Math.round(imgW * 0.036), Math.round(bandW * 0.045)));
  const hRad = Math.max(5, Math.min(Math.round(imgH * 0.042), Math.round(estRowH * 0.85)));

  const rTLy = refineSlopedHorizontalCorner(gray, imgW, imgH, tl, tr, 'top', hRad, estRowH, darkThresh);
  const rTRy = refineSlopedHorizontalCorner(gray, imgW, imgH, tr, tl, 'top', hRad, estRowH, darkThresh);
  const rBLy = refineSlopedHorizontalCorner(gray, imgW, imgH, bl, br, 'bottom', hRad, estRowH, darkThresh);
  const rBRy = refineSlopedHorizontalCorner(gray, imgW, imgH, br, bl, 'bottom', hRad, estRowH, darkThresh);

  const pTL = { x: tl.x, y: rTLy.found ? rTLy.y : tl.y };
  const pTR = { x: tr.x, y: rTRy.found ? rTRy.y : tr.y };
  const pBL = { x: bl.x, y: rBLy.found ? rBLy.y : bl.y };
  const pBR = { x: br.x, y: rBRy.found ? rBRy.y : br.y };

  const rTLx = refineSlopedVerticalCorner(gray, imgW, imgH, pTL, pBL, 'left', vRad, estColStep, darkThresh);
  const rBLx = refineSlopedVerticalCorner(gray, imgW, imgH, pBL, pTL, 'left', vRad, estColStep, darkThresh);
  const rTRx = refineSlopedVerticalCorner(gray, imgW, imgH, pTR, pBR, 'right', vRad, estColStep, darkThresh);
  const rBRx = refineSlopedVerticalCorner(gray, imgW, imgH, pBR, pTR, 'right', vRad, estColStep, darkThresh);

  const foundEdges =
    (rTLy.found ? 1 : 0) + (rTRy.found ? 1 : 0) + (rBLy.found ? 1 : 0) + (rBRy.found ? 1 : 0) +
    (rTLx.found ? 1 : 0) + (rBLx.found ? 1 : 0) + (rTRx.found ? 1 : 0) + (rBRx.found ? 1 : 0);

  if (foundEdges < 6) {
    return { corners: cornersPx, drifted: false };
  }

  // Pass 2: fine re-lock along the newly corrected edge slope (±8px)
  const c2 = {
    tl: { x: rTLx.found ? rTLx.x : pTL.x, y: pTL.y },
    tr: { x: rTRx.found ? rTRx.x : pTR.x, y: pTR.y },
    bl: { x: rBLx.found ? rBLx.x : pBL.x, y: pBL.y },
    br: { x: rBRx.found ? rBRx.x : pBR.x, y: pBR.y },
  };
  const fineRad = Math.max(4, Math.round(estRowH * 0.25));
  const fTLy = refineSlopedHorizontalCorner(gray, imgW, imgH, c2.tl, c2.tr, 'top', fineRad, estRowH, darkThresh);
  const fTRy = refineSlopedHorizontalCorner(gray, imgW, imgH, c2.tr, c2.tl, 'top', fineRad, estRowH, darkThresh);
  const fBLy = refineSlopedHorizontalCorner(gray, imgW, imgH, c2.bl, c2.br, 'bottom', fineRad, estRowH, darkThresh);
  const fBRy = refineSlopedHorizontalCorner(gray, imgW, imgH, c2.br, c2.bl, 'bottom', fineRad, estRowH, darkThresh);

  return {
    corners: {
      tl: { x: c2.tl.x, y: fTLy.found ? fTLy.y : c2.tl.y },
      tr: { x: c2.tr.x, y: fTRy.found ? fTRy.y : c2.tr.y },
      bl: { x: c2.bl.x, y: fBLy.found ? fBLy.y : c2.bl.y },
      br: { x: c2.br.x, y: fBRy.found ? fBRy.y : c2.br.y },
    },
    drifted: true,
  };
}

/**
 * Continuity-based periodic comb snapper in homography-warped (u, v) space.
 * Locks row dividers and per-column option dividers strictly onto printed table grid lines
 * (immune to dark printed letters A–E and hand-drawn X marks), gracefully falling back to
 * nominal spacing on borderless custom sheets.
 */
function snapGridInWarpedUV(gray, imgW, imgH, mapUV, {
  cols,
  rowsPerCol,
  numColRatio,
  colGapRatioU,
  optionCount,
}) {
  const { darkThresh } = estimatePageDarkThreshold(gray);
  const lineCut = Math.min(218, darkThresh + 12);

  const totalGapU = cols > 1 ? colGapRatioU * (cols - 1) : 0;
  const nomColW = Math.max(0.05, (1 - totalGapU) / cols);

  // 1. Horizontal row-divider continuity profile
  const sampleV = Math.max(200, rowsPerCol * 22);
  const hLineScore = new Float64Array(sampleV + 1);
  for (let i = 0; i <= sampleV; i++) {
    const v = i / sampleV;
    let darkFrac = 0;
    let darkSum = 0;
    let cnt = 0;
    for (let s = 2; s <= 98; s++) {
      const p = mapUV(s / 100, v);
      const g = sampleGrayBilinear(gray, imgW, imgH, p.x, p.y);
      if (g < lineCut) darkFrac++;
      darkSum += Math.max(0, 228 - g);
      cnt++;
    }
    hLineScore[i] = (darkFrac / cnt) * 0.72 + Math.min(1, (darkSum / cnt) / 100) * 0.28;
  }

  let snappedRowsCount = 0;
  const rowDivsV = [];
  for (let r = 0; r <= rowsPerCol; r++) {
    const nomV = r / rowsPerCol;
    const rad = 0.22 / rowsPerCol;
    const iMin = Math.max(0, Math.round((nomV - rad) * sampleV));
    const iMax = Math.min(sampleV, Math.round((nomV + rad) * sampleV));
    let bestI = Math.round(nomV * sampleV);
    let bestSc = -1;
    let avg = 0;
    for (let i = iMin; i <= iMax; i++) avg += hLineScore[i];
    avg /= Math.max(1, iMax - iMin + 1);

    for (let i = iMin; i <= iMax; i++) {
      const dist = Math.abs(i / sampleV - nomV) / Math.max(1e-6, rad);
      const sc = hLineScore[i] - dist * 0.08;
      if (sc > bestSc) {
        bestSc = sc;
        bestI = i;
      }
    }
    if (hLineScore[bestI] > Math.max(0.45, avg + 0.12)) {
      rowDivsV.push(bestI / sampleV);
      snappedRowsCount++;
    } else {
      rowDivsV.push(nomV);
    }
  }

  // 2. Vertical continuous-line profile using cell top/bottom gutter bands (f=0.14 & 0.86)
  // Printed letters A..E occupy f=[0.25..0.75], so gutter bands isolate true vertical grid lines!
  const sampleU = Math.max(400, cols * (optionCount + 2) * 16);
  const vLineScore = new Float64Array(sampleU + 1);
  for (let i = 0; i <= sampleU; i++) {
    const u = i / sampleU;
    let gDark = 0, gCnt = 0;
    let mDark = 0, mCnt = 0;
    for (let r = 0; r < rowsPerCol; r++) {
      const v0 = rowDivsV[r];
      const v1 = rowDivsV[r + 1];
      for (const f of [0.14, 0.86]) {
        const p = mapUV(u, v0 + f * (v1 - v0));
        if (sampleGrayBilinear(gray, imgW, imgH, p.x, p.y) < lineCut) gDark++;
        gCnt++;
      }
      for (const f of [0.30, 0.50, 0.70]) {
        const p = mapUV(u, v0 + f * (v1 - v0));
        if (sampleGrayBilinear(gray, imgW, imgH, p.x, p.y) < lineCut) mDark++;
        mCnt++;
      }
    }
    const gFrac = gDark / Math.max(1, gCnt);
    const mFrac = mDark / Math.max(1, mCnt);
    vLineScore[i] = Math.min(gFrac, mFrac) * 0.65 + gFrac * 0.35;
  }

  // 3. Per-column periodic comb fit for (optionCount + 1) vertical option borders
  let snappedColsCount = 0;
  const colSpecs = [];

  for (let c = 0; c < cols; c++) {
    const nomBlockL = c * (nomColW + colGapRatioU);
    const nomBlockR = nomBlockL + nomColW;
    const nomOptStart = nomBlockL + nomColW * numColRatio;
    const nomOptSpan = Math.max(0.02, nomBlockR - nomOptStart);
    const nomStep = nomOptSpan / optionCount;

    let baseAvg = 0;
    let baseCnt = 0;
    const iBlockMin = Math.max(0, Math.round(nomBlockL * sampleU));
    const iBlockMax = Math.min(sampleU, Math.round(nomBlockR * sampleU));
    for (let i = iBlockMin; i <= iBlockMax; i++) {
      baseAvg += vLineScore[i];
      baseCnt++;
    }
    baseAvg /= Math.max(1, baseCnt);

    let bestCombScore = -1;
    let bestStart = nomOptStart;
    let bestStep = nomStep;

    const startShiftMax = nomStep * 0.62;
    const stepShiftStride = Math.max(1 / sampleU, startShiftMax / 18);

    for (let ds = -startShiftMax; ds <= startShiftMax + 1e-6; ds += stepShiftStride) {
      const candStart = nomOptStart + ds;
      for (let sc = 0.84; sc <= 1.161; sc += 0.02) {
        const candStep = nomStep * sc;
        const candEnd = candStart + optionCount * candStep;
        if (candStart < Math.max(0, nomBlockL - nomStep * 0.35) || candEnd > Math.min(1, nomBlockR + nomStep * 0.35)) {
          continue;
        }

        let lineSum = 0;
        let midPenalty = 0;
        for (let k = 0; k <= optionCount; k++) {
          const idx = Math.max(0, Math.min(sampleU, Math.round((candStart + k * candStep) * sampleU)));
          let peak = vLineScore[idx];
          if (idx > 0) peak = Math.max(peak, vLineScore[idx - 1]);
          if (idx < sampleU) peak = Math.max(peak, vLineScore[idx + 1]);
          lineSum += peak;
          if (k < optionCount) {
            const midIdx = Math.max(0, Math.min(sampleU, Math.round((candStart + (k + 0.5) * candStep) * sampleU)));
            midPenalty += vLineScore[midIdx];
          }
        }
        const combMean = lineSum / (optionCount + 1);
        const midMean = midPenalty / optionCount;
        const reg = (Math.abs(ds) / nomStep) * 0.04 + Math.abs(sc - 1) * 0.08;
        const score = combMean - midMean * 0.55 - reg;
        if (score > bestCombScore) {
          bestCombScore = score;
          bestStart = candStart;
          bestStep = candStep;
        }
      }
    }

    const useSnapped = bestCombScore > Math.max(0.28, baseAvg * 0.82);
    if (useSnapped) snappedColsCount++;

    const optDivsU = [];
    for (let k = 0; k <= optionCount; k++) {
      const baseU = useSnapped ? (bestStart + k * bestStep) : (nomOptStart + k * nomStep);
      if (useSnapped) {
        const rad = bestStep * 0.14;
        const iMin = Math.max(0, Math.round((baseU - rad) * sampleU));
        const iMax = Math.min(sampleU, Math.round((baseU + rad) * sampleU));
        let bI = Math.max(0, Math.min(sampleU, Math.round(baseU * sampleU)));
        let bVal = -1;
        for (let i = iMin; i <= iMax; i++) {
          if (vLineScore[i] > bVal) {
            bVal = vLineScore[i];
            bI = i;
          }
        }
        optDivsU.push(bI / sampleU);
      } else {
        optDivsU.push(baseU);
      }
    }

    colSpecs.push({
      blockL: nomBlockL,
      blockR: useSnapped ? optDivsU[optionCount] : nomBlockR,
      optStartU: optDivsU[0],
      optDivsU,
      snapped: useSnapped,
      combScore: bestCombScore,
    });
  }

  return {
    rowDivsV,
    colSpecs,
    snapped: snappedColsCount > 0 || snappedRowsCount > Math.ceil(rowsPerCol / 2),
    snappedColsCount,
    snappedRowsCount,
  };
}

// ============================================================================
// 3. Question Geometry Builder (Auto Fiducial & Flexible Manual Calibration)
// ============================================================================

/**
 * Build pixel box coordinates for every question (1..N) and option (A..D or A..E)
 * in either 'auto' (template fiducial) or 'manual' (flexible 4-corner/tabular calibration) mode.
 */
export function computeQuestionBoxesPx({
  mode,
  numQuestions,
  imgW,
  imgH,
  fiducials,
  manualCalibration,
  gray = null,
  skipOuterDrift = false,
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
    return { questions: result, gridMeta: null };
  }

  // Flexible Manual / Tabular Calibration Mode
  const cal = normalizeManualCalibration(manualCalibration, numQuestions);
  const cols = cal.cols;
  const optionCount = cal.optionCount;
  const activeOptions = OPTIONS.slice(0, optionCount);
  const minRowsNeeded = Math.ceil(numQuestions / cols);
  const rowsPerCol = cal.rowsPerCol > 0 ? Math.max(cal.rowsPerCol, minRowsNeeded) : minRowsNeeded;

  let cornersPx = {
    tl: { x: (cal.corners.tl.x / 100) * imgW, y: (cal.corners.tl.y / 100) * imgH },
    tr: { x: (cal.corners.tr.x / 100) * imgW, y: (cal.corners.tr.y / 100) * imgH },
    bl: { x: (cal.corners.bl.x / 100) * imgW, y: (cal.corners.bl.y / 100) * imgH },
    br: { x: (cal.corners.br.x / 100) * imgW, y: (cal.corners.br.y / 100) * imgH },
  };

  let outerDrifted = false;
  if (cal.autoSnapGrid && gray && !skipOuterDrift) {
    const refined = refineCornersForPage(gray, imgW, imgH, cornersPx, rowsPerCol, cols);
    cornersPx = refined.corners;
    outerDrifted = refined.drifted;
  }

  const mapUV = computeHomography(cornersPx);
  const avgFrameW = Math.max(20, (Math.hypot(cornersPx.tr.x - cornersPx.tl.x, cornersPx.tr.y - cornersPx.tl.y) +
    Math.hypot(cornersPx.br.x - cornersPx.bl.x, cornersPx.br.y - cornersPx.bl.y)) / 2);

  // Convert colGapPct (% of page width) into normalized frame U-space
  const colGapRatioU = cols > 1
    ? Math.min(0.45 / Math.max(1, cols - 1), ((cal.colGapPct / 100) * imgW) / avgFrameW)
    : 0;
  const numColRatio = cal.numColPct / 100;

  let rowDivsV;
  let colSpecs;
  let gridSnapped = false;

  if (cal.autoSnapGrid && gray) {
    const snapped = snapGridInWarpedUV(gray, imgW, imgH, mapUV, {
      cols,
      rowsPerCol,
      numColRatio,
      colGapRatioU,
      optionCount,
    });
    rowDivsV = snapped.rowDivsV;
    colSpecs = snapped.colSpecs;
    gridSnapped = snapped.snapped;
  } else {
    rowDivsV = Array.from({ length: rowsPerCol + 1 }, (_, r) => r / rowsPerCol);
    const totalGapU = cols > 1 ? colGapRatioU * (cols - 1) : 0;
    const nomColW = Math.max(0.05, (1 - totalGapU) / cols);
    colSpecs = [];
    for (let c = 0; c < cols; c++) {
      const bL = c * (nomColW + colGapRatioU);
      const bR = bL + nomColW;
      const optStart = bL + nomColW * numColRatio;
      const optStep = (bR - optStart) / optionCount;
      colSpecs.push({
        blockL: bL,
        blockR: bR,
        optStartU: optStart,
        optDivsU: Array.from({ length: optionCount + 1 }, (_, k) => optStart + k * optStep),
        snapped: false,
      });
    }
  }

  const scaleX = Math.max(0.35, Math.min(0.95, cal.boxScaleXPct / 100));
  const scaleY = Math.max(0.35, Math.min(0.95, cal.boxScaleYPct / 100));

  for (let q = 1; q <= numQuestions; q++) {
    let colIdx, rowIdx;
    if (cal.numberingOrder === 'horizontal') {
      rowIdx = Math.floor((q - 1) / cols);
      colIdx = (q - 1) % cols;
    } else {
      colIdx = Math.floor((q - 1) / rowsPerCol);
      rowIdx = (q - 1) % rowsPerCol;
    }

    const cs = colSpecs[Math.min(cols - 1, colIdx)];
    const v0 = rowDivsV[Math.min(rowsPerCol - 1, rowIdx)];
    const v1 = rowDivsV[Math.min(rowsPerCol, rowIdx + 1)];
    const rowSpanV = Math.max(1e-5, v1 - v0);

    const padV = ((1 - scaleY) / 2) * rowSpanV;

    const boxes = activeOptions.map((opt, idx) => {
      const u0 = cs.optDivsU[idx];
      const u1 = cs.optDivsU[idx + 1];
      const cellSpanU = Math.max(1e-5, u1 - u0);
      const padU = ((1 - scaleX) / 2) * cellSpanU;

      const su0 = u0 + padU;
      const su1 = u1 - padU;
      const sv0 = v0 + padV;
      const sv1 = v1 - padV;

      const cPt = mapUV((u0 + u1) / 2, (v0 + v1) / 2);
      const qTL = mapUV(su0, sv0);
      const qTR = mapUV(su1, sv0);
      const qBL = mapUV(su0, sv1);
      const qBR = mapUV(su1, sv1);

      const cellTL = mapUV(u0, v0);
      const cellTR = mapUV(u1, v0);
      const cellBL = mapUV(u0, v1);

      const bw = Math.max(4, Math.hypot(qTR.x - qTL.x, qTR.y - qTL.y));
      const bh = Math.max(4, Math.hypot(qBL.x - qTL.x, qBL.y - qTL.y));

      return {
        option: opt,
        cx: cPt.x,
        cy: cPt.y,
        w: bw,
        h: bh,
        // Exact UV cell boundaries for homography-warped patch extraction
        u0,
        u1,
        v0,
        v1,
        cellW: Math.hypot(cellTR.x - cellTL.x, cellTR.y - cellTL.y),
        cellH: Math.hypot(cellBL.x - cellTL.x, cellBL.y - cellTL.y),
        quad: { tl: qTL, tr: qTR, bl: qBL, br: qBR },
      };
    });

    result.push({ number: q, colIdx, rowIdx, boxes });
  }

  return {
    questions: result,
    gridMeta: {
      cornersPx,
      mapUV,
      cols,
      rowsPerCol,
      optionCount,
      activeOptions,
      numberingOrder: cal.numberingOrder,
      numColPct: cal.numColPct,
      rowDivsV,
      colSpecs,
      gridSnapped,
      outerDrifted,
      scaleX,
      scaleY,
      useLetterFilter: cal.useLetterFilter,
    },
  };
}

// ============================================================================
// 4. Mark Scoring Engines (Official Template + Warped Tabular Letter-Filtered)
// ============================================================================

/**
 * Evaluate a single candidate axis-aligned box for an "X" (silang) mark (used in Auto-Fiducial mode).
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
  const p80Idx = Math.floor(vals.length * 0.8);
  for (let i = p80Idx; i < vals.length; i++) {
    brightSum += vals[i];
    brightCount++;
  }
  const paperWhite = Math.max(150, brightCount > 0 ? brightSum / brightCount : 240);
  const darkCutoff = Math.min(182, paperWhite - 46);
  const diagBand = 0.24;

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

      let ink = 0;
      if (lum < darkCutoff) {
        ink = Math.min(1, (darkCutoff - lum) / Math.max(35, darkCutoff * 0.55));
        ink = Math.min(1, ink * 1.35);
      }

      darkWeightSum += ink;

      if (Math.abs(nx - ny) <= diagBand) {
        diag1Total++;
        diag1Sum += ink;
      }
      if (Math.abs(nx + ny - 1) <= diagBand) {
        diag2Total++;
        diag2Sum += ink;
      }

      const qIdx = qRow + (nx < 0.5 ? 0 : 1);
      quadTotal[qIdx]++;
      quadDark[qIdx] += ink;
    }
  }

  const inkDensity = darkWeightSum / area;
  const d1 = diag1Total > 0 ? diag1Sum / diag1Total : 0;
  const d2 = diag2Total > 0 ? diag2Sum / diag2Total : 0;
  const crossStrength = Math.min(d1, d2) * 0.72 + Math.max(d1, d2) * 0.28;

  let activeQuads = 0;
  for (let q = 0; q < 4; q++) {
    const qDens = quadTotal[q] > 0 ? quadDark[q] / quadTotal[q] : 0;
    if (qDens > 0.06) activeQuads += Math.min(1, qDens / 0.16);
  }
  const quadScore = activeQuads / 4;

  const raw = inkDensity * 0.40 + crossStrength * 0.45 + quadScore * 0.15;
  return { raw, inkDensity, crossStrength, quadScore };
}

/**
 * Evaluate all questions in Flexible / Tabular mode using homography-warped normalized cell patches
 * and per-option clean printed-letter template subtraction!
 */
function scoreWarpedQuestions(gray, imgW, imgH, questionGeometries, gridMeta) {
  const P = 12;
  const numQ = questionGeometries.length;
  const optionCount = gridMeta.optionCount;
  const mapUV = gridMeta.mapUV;

  // Inner crop inset derived from user's boxScaleXPct/boxScaleYPct (clamped safely away from grid borders)
  const minInset = gridMeta.gridSnapped ? 0.155 : 0.11;
  const insetU = Math.max(minInset, Math.min(0.32, (1 - gridMeta.scaleX) / 2));
  const insetV = Math.max(minInset, Math.min(0.32, (1 - gridMeta.scaleY) / 2));

  // Step 1: Extract normalized darkness patches [numQ][optionCount][P*P]
  const patches = new Array(numQ);
  const rawBuf = new Float32Array(P * P);

  for (let q = 0; q < numQ; q++) {
    const qBoxes = questionGeometries[q].boxes;
    const qPatches = new Array(optionCount);

    for (let o = 0; o < optionCount; o++) {
      const box = qBoxes[o];
      const patch = new Float32Array(P * P);
      const uSpan = box.u1 - box.u0;
      const vSpan = box.v1 - box.v0;

      let k = 0;
      for (let py = 0; py < P; py++) {
        const fv = insetV + (py / (P - 1)) * (1 - 2 * insetV);
        const v = box.v0 + fv * vSpan;
        for (let px = 0; px < P; px++) {
          const fu = insetU + (px / (P - 1)) * (1 - 2 * insetU);
          const u = box.u0 + fu * uSpan;
          const pt = mapUV(u, v);
          const lum = sampleGrayBilinear(gray, imgW, imgH, pt.x, pt.y);
          patch[k] = lum;
          rawBuf[k] = lum;
          k++;
        }
      }

      rawBuf.sort();
      const localWhite = Math.max(165, rawBuf[Math.floor(rawBuf.length * 0.90)]);
      for (let i = 0; i < P * P; i++) {
        patch[i] = Math.max(0, (localWhite - patch[i]) / localWhite);
      }
      qPatches[o] = patch;
    }
    patches[q] = qPatches;
  }

  // Step 2: Learn per-option clean printed-letter template (30th percentile darkness across all rows)
  // This removes dark printed letters A, B, C, D, E cleanly!
  let cleanTemplates = null;
  if (gridMeta.useLetterFilter && numQ >= 5) {
    cleanTemplates = new Array(optionCount);
    const tmplMeans = new Float64Array(optionCount);
    const colVals = new Float32Array(numQ);
    const pIdx = Math.floor(numQ * 0.30);

    for (let o = 0; o < optionCount; o++) {
      const tmpl = new Float32Array(P * P);
      let meanSum = 0;
      for (let k = 0; k < P * P; k++) {
        for (let q = 0; q < numQ; q++) colVals[q] = patches[q][o][k];
        colVals.sort();
        tmpl[k] = colVals[pIdx];
        meanSum += tmpl[k];
      }
      cleanTemplates[o] = tmpl;
      tmplMeans[o] = meanSum / (P * P);
    }

    // All-same-answer safety guard (e.g. if a student marked 'A' on >70% of questions!)
    const sortedMeans = Array.from(tmplMeans).sort((a, b) => a - b);
    const medMean = sortedMeans[Math.floor(sortedMeans.length / 2)];
    for (let o = 0; o < optionCount; o++) {
      if (tmplMeans[o] > medMean + 0.14 && tmplMeans[o] > 0.01) {
        const shrink = medMean / tmplMeans[o];
        const tmpl = cleanTemplates[o];
        for (let k = 0; k < P * P; k++) tmpl[k] *= shrink;
      }
    }
  }

  // Step 3: Score every cell using shift-aligned clean-letter subtraction + X-diagonal cross + 4-quadrant balance.
  // Aligning `tmpl` over small shifts (dx, dy in {-1, 0, 1}) cancels ±1px print/scan registration jitter
  // on unmarked dark printed letters (A..E) without ever weakening real hand-drawn X marks!
  const allMetrics = new Array(numQ);
  const diagBand = 0.28;

  for (let q = 0; q < numQ; q++) {
    const qBoxes = questionGeometries[q].boxes;
    const rowMetrics = new Array(optionCount);

    for (let o = 0; o < optionCount; o++) {
      const patch = patches[q][o];
      const tmpl = cleanTemplates ? cleanTemplates[o] : null;

      // Find the (dx, dy) in {-1, 0, 1}^2 where the clean letter template best explains the cell
      let bestDx = 0;
      let bestDy = 0;
      if (tmpl) {
        let bestResidual = Infinity;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            let res = 0;
            for (let py = 1; py < P - 1; py++) {
              const ty = py - dy;
              const pOff = py * P;
              const tOff = ty * P;
              for (let px = 1; px < P - 1; px++) {
                const diff = patch[pOff + px] - tmpl[tOff + (px - dx)] * 0.88;
                if (diff > 0.03) res += diff;
              }
            }
            if (res < bestResidual) {
              bestResidual = res;
              bestDx = dx;
              bestDy = dy;
            }
          }
        }
      }

      let diffSum = 0;
      let d1Sum = 0, d1Cnt = 0;
      let d2Sum = 0, d2Cnt = 0;
      const qSum = [0, 0, 0, 0];
      const qCnt = [0, 0, 0, 0];

      for (let py = 0; py < P; py++) {
        const ny = py / (P - 1);
        const qRow = ny < 0.5 ? 0 : 2;
        const ty = Math.max(0, Math.min(P - 1, py - bestDy));
        for (let px = 0; px < P; px++) {
          const nx = px / (P - 1);
          const k = py * P + px;
          const tx = Math.max(0, Math.min(P - 1, px - bestDx));
          const rawExtra = tmpl
            ? Math.max(0, patch[k] - tmpl[ty * P + tx] * 0.88 - 0.032)
            : Math.max(0, patch[k] - 0.14);
          const extra = Math.min(1, rawExtra * 1.35);

          diffSum += extra;
          if (Math.abs(nx - ny) <= diagBand) {
            d1Sum += extra;
            d1Cnt++;
          }
          if (Math.abs(nx + ny - 1) <= diagBand) {
            d2Sum += extra;
            d2Cnt++;
          }
          const qi = qRow + (nx < 0.5 ? 0 : 1);
          qSum[qi] += extra;
          qCnt[qi]++;
        }
      }

      const inkDensity = diffSum / (P * P);
      const d1 = d1Cnt > 0 ? d1Sum / d1Cnt : 0;
      const d2 = d2Cnt > 0 ? d2Sum / d2Cnt : 0;
      const crossStrength = Math.min(d1, d2) * 0.70 + Math.max(d1, d2) * 0.30;

      let activeQ = 0;
      for (let qi = 0; qi < 4; qi++) {
        const qd = qCnt[qi] > 0 ? qSum[qi] / qCnt[qi] : 0;
        if (qd > 0.065) {
          activeQ += Math.min(1, (qd - 0.065) / 0.14);
        }
      }
      const quadScore = activeQ / 4;

      const raw = inkDensity * 0.42 + crossStrength * 0.43 + quadScore * 0.15;
      rowMetrics[o] = {
        option: qBoxes[o].option,
        box: qBoxes[o],
        raw,
        inkDensity,
        crossStrength,
        quadScore,
      };
    }

    allMetrics[q] = rowMetrics;
  }

  return allMetrics;
}

/**
 * Pure grayscale OMR scanner (usable both in browser and headless verification tests).
 */
export function scanGrayscaleImage(gray, imgW, imgH, config) {
  const mode = config.mode || 'auto';
  const threshold = Number(config.sensitivity) || 0.09;

  const fiducials = mode === 'auto' ? detectFiducials(gray, imgW, imgH) : { found: false, corners: null };

  const { questions: questionGeometries, gridMeta } = computeQuestionBoxesPx({
    mode,
    numQuestions: config.numQuestions,
    imgW,
    imgH,
    fiducials,
    manualCalibration: config.manualCalibration,
    gray,
    skipOuterDrift: Boolean(config.skipOuterDrift),
  });

  const allMetrics = mode === 'manual' && gridMeta
    ? scoreWarpedQuestions(gray, imgW, imgH, questionGeometries, gridMeta)
    : questionGeometries.map((qGeo) =>
        qGeo.boxes.map((box) => ({
          option: box.option,
          box,
          ...scoreXMarkInBox(gray, imgW, imgH, box),
        }))
      );

  const detections = [];
  const answers = [];
  let doubtfulCount = 0;

  for (let i = 0; i < questionGeometries.length; i++) {
    const qGeo = questionGeometries[i];
    const metrics = allMetrics[i];

    // Baseline subtraction cancels out uniform row shading or residual faint letters
    const sortedRaws = metrics.map((m) => m.raw).sort((a, b) => a - b);
    const baseCount = Math.max(1, sortedRaws.length - 2);
    let baseSum = 0;
    for (let k = 0; k < baseCount; k++) baseSum += sortedRaws[k];
    const baseline = baseSum / baseCount;

    const scored = metrics.map((m) => ({
      ...m,
      net: Math.max(0, m.raw - baseline),
    }));

    const byNet = [...scored].sort((a, b) => b.net - a.net);
    const best = byNet[0];
    const second = byNet[1] || { net: 0 };

    let status = 'blank';
    let selected = '';
    let confidence = 0;

    if (best && best.net >= threshold) {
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
    }

    answers.push(selected);
    detections.push({
      number: qGeo.number,
      status,
      selected,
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
    gridSnapped: Boolean(gridMeta?.gridSnapped),
    outerDrifted: Boolean(gridMeta?.outerDrifted),
    gridMeta: gridMeta
      ? {
          cornersPx: gridMeta.cornersPx,
          cols: gridMeta.cols,
          rowsPerCol: gridMeta.rowsPerCol,
          optionCount: gridMeta.optionCount,
          activeOptions: gridMeta.activeOptions,
          numberingOrder: gridMeta.numberingOrder,
          numColPct: gridMeta.numColPct,
          rowDivsV: gridMeta.rowDivsV,
          colSpecs: gridMeta.colSpecs,
          gridSnapped: gridMeta.gridSnapped,
        }
      : null,
    answers,
    detections,
    doubtfulCount,
  };
}

/**
 * Analyze a rendered page canvas and detect all marked answers (A–D or A–E).
 */
export function scanPageCanvas(canvas, config) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const imgW = canvas.width;
  const imgH = canvas.height;
  const imageData = ctx.getImageData(0, 0, imgW, imgH);
  const gray = toGrayscale(imageData);
  return scanGrayscaleImage(gray, imgW, imgH, config);
}

// ============================================================================
// 5. Visual Verification & Interactive 4-Corner Calibration Overlay
// ============================================================================

function traceQuadPath(ctx, quad, sx, sy, pad = 0) {
  const { tl, tr, br, bl } = quad;
  if (pad === 0) {
    ctx.beginPath();
    ctx.moveTo(tl.x * sx, tl.y * sy);
    ctx.lineTo(tr.x * sx, tr.y * sy);
    ctx.lineTo(br.x * sx, br.y * sy);
    ctx.lineTo(bl.x * sx, bl.y * sy);
    ctx.closePath();
    return;
  }
  const cx = (tl.x + tr.x + br.x + bl.x) * 0.25 * sx;
  const cy = (tl.y + tr.y + br.y + bl.y) * 0.25 * sy;
  const expand = (pt) => {
    const px = pt.x * sx;
    const py = pt.y * sy;
    const dx = px - cx;
    const dy = py - cy;
    const len = Math.hypot(dx, dy) || 1;
    return { x: px + (dx / len) * pad, y: py + (dy / len) * pad };
  };
  const p0 = expand(tl);
  const p1 = expand(tr);
  const p2 = expand(br);
  const p3 = expand(bl);
  ctx.beginPath();
  ctx.moveTo(p0.x, p0.y);
  ctx.lineTo(p1.x, p1.y);
  ctx.lineTo(p2.x, p2.y);
  ctx.lineTo(p3.x, p3.y);
  ctx.closePath();
}

/**
 * Draw visual verification overlay onto a target canvas showing:
 *  - Detected fiducial corner markers (cyan crosshairs) in Auto mode
 *  - Flexible 4-corner quadrilateral frame, draggable corner + edge handles, No-column strips,
 *    snapped grid lines, and block labels (#1, #11, A..E) in Manual mode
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
    interactiveHandles = true,
    activeHandle = null,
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

  // 2. Draw flexible 4-corner calibration guide frame + column block hints in Manual mode
  if (mode === 'manual' && manualCalibration) {
    const cal = normalizeManualCalibration(manualCalibration, scanResult.detections.length || 20);
    const w = scanResult.imgW * scaleX;
    const h = scanResult.imgH * scaleY;

    // User-controlled 4-corner quadrilateral in display pixels
    const userQuad = {
      tl: { x: (cal.corners.tl.x / 100) * w, y: (cal.corners.tl.y / 100) * h },
      tr: { x: (cal.corners.tr.x / 100) * w, y: (cal.corners.tr.y / 100) * h },
      bl: { x: (cal.corners.bl.x / 100) * w, y: (cal.corners.bl.y / 100) * h },
      br: { x: (cal.corners.br.x / 100) * w, y: (cal.corners.br.y / 100) * h },
    };

    // Draw subtle column blocks, No.-column shading, and header letters using active gridMeta
    const gm = scanResult.gridMeta;
    if (gm && gm.cornersPx && gm.colSpecs) {
      const mapUV = computeHomography(gm.cornersPx);

      // Subtle shaded "No." column zone & column block labels (#1, #11, A..E)
      for (let c = 0; c < gm.colSpecs.length; c++) {
        const cs = gm.colSpecs[c];
        if (gm.numColPct > 0 && cs.optStartU > cs.blockL + 0.005) {
          const noQuad = {
            tl: mapUV(cs.blockL, gm.rowDivsV[0]),
            tr: mapUV(cs.optStartU, gm.rowDivsV[0]),
            br: mapUV(cs.optStartU, gm.rowDivsV[gm.rowDivsV.length - 1]),
            bl: mapUV(cs.blockL, gm.rowDivsV[gm.rowDivsV.length - 1]),
          };
          traceQuadPath(ctx, noQuad, scaleX, scaleY);
          ctx.fillStyle = 'rgba(19, 59, 92, 0.08)';
          ctx.fill();
        }

        // Draw subtle block border
        const blkQuad = {
          tl: mapUV(cs.blockL, gm.rowDivsV[0]),
          tr: mapUV(cs.blockR, gm.rowDivsV[0]),
          br: mapUV(cs.blockR, gm.rowDivsV[gm.rowDivsV.length - 1]),
          bl: mapUV(cs.blockL, gm.rowDivsV[gm.rowDivsV.length - 1]),
        };
        traceQuadPath(ctx, blkQuad, scaleX, scaleY);
        ctx.strokeStyle = cs.snapped ? 'rgba(14, 165, 233, 0.65)' : 'rgba(37, 99, 235, 0.42)';
        ctx.lineWidth = 1.2;
        ctx.stroke();

        // Compact floating label above each column block showing starting question # and A..E
        const topLeftPt = mapUV(cs.blockL, gm.rowDivsV[0]);
        const firstQ = gm.numberingOrder === 'horizontal' ? c + 1 : c * gm.rowsPerCol + 1;
        if (firstQ <= scanResult.detections.length) {
          const lx = topLeftPt.x * scaleX + 2;
          const ly = Math.max(12, topLeftPt.y * scaleY - 4);
          ctx.font = '700 10px "JetBrains Mono", monospace';
          ctx.fillStyle = cs.snapped ? '#0369a1' : '#1d4ed8';
          ctx.fillText(`#${firstQ}`, lx, ly);
        }
      }
    }

    // Outer 4-corner user calibration quad
    ctx.beginPath();
    ctx.moveTo(userQuad.tl.x, userQuad.tl.y);
    ctx.lineTo(userQuad.tr.x, userQuad.tr.y);
    ctx.lineTo(userQuad.br.x, userQuad.br.y);
    ctx.lineTo(userQuad.bl.x, userQuad.bl.y);
    ctx.closePath();
    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.stroke();
    ctx.setLineDash([]);

    if (interactiveHandles) {
      // 4 Edge midpoint handles (for sliding entire edges)
      const edgeHandles = [
        { id: 't', x: (userQuad.tl.x + userQuad.tr.x) / 2, y: (userQuad.tl.y + userQuad.tr.y) / 2 },
        { id: 'b', x: (userQuad.bl.x + userQuad.br.x) / 2, y: (userQuad.bl.y + userQuad.br.y) / 2 },
        { id: 'l', x: (userQuad.tl.x + userQuad.bl.x) / 2, y: (userQuad.tl.y + userQuad.bl.y) / 2 },
        { id: 'r', x: (userQuad.tr.x + userQuad.br.x) / 2, y: (userQuad.tr.y + userQuad.br.y) / 2 },
      ];
      for (const eh of edgeHandles) {
        const isAct = activeHandle === eh.id;
        ctx.beginPath();
        ctx.arc(eh.x, eh.y, isAct ? 6 : 4.5, 0, Math.PI * 2);
        ctx.fillStyle = isAct ? '#f28c28' : '#0ea5e9';
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }

      // 4 Corner drag handles (independent perspective corners!)
      const cornerHandles = [
        { id: 'tl', pt: userQuad.tl },
        { id: 'tr', pt: userQuad.tr },
        { id: 'bl', pt: userQuad.bl },
        { id: 'br', pt: userQuad.br },
      ];
      for (const ch of cornerHandles) {
        const isAct = activeHandle === ch.id;
        const size = isAct ? 13 : 11;
        ctx.fillStyle = isAct ? '#f28c28' : '#2563eb';
        ctx.fillRect(ch.pt.x - size / 2, ch.pt.y - size / 2, size, size);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.8;
        ctx.strokeRect(ch.pt.x - size / 2, ch.pt.y - size / 2, size, size);
      }
    }
  }

  // 3. Draw every question's boxes (using exact warped quad when available!)
  for (let i = 0; i < scanResult.detections.length; i++) {
    const det = scanResult.detections[i];
    const keyAns = answerKey[i] || '';
    const finalAns = overrideAnswers ? overrideAnswers[i] : det.selected;

    for (const bInfo of det.boxes) {
      const hasQuad = Boolean(bInfo.box.quad);
      const bx = (bInfo.box.cx - bInfo.box.w / 2) * scaleX;
      const by = (bInfo.box.cy - bInfo.box.h / 2) * scaleY;
      const bw = bInfo.box.w * scaleX;
      const bh = bInfo.box.h * scaleY;

      const isChosen = finalAns === bInfo.option;
      const isKey = keyAns && keyAns === bInfo.option;
      const isMultiCandidate = finalAns === 'MULTI' && bInfo.net >= 0.055;

      // Subtle guide box in manual mode so user sees exact alignment on every cell
      if (mode === 'manual' && !isChosen && !isMultiCandidate) {
        ctx.strokeStyle = scanResult.gridSnapped
          ? 'rgba(14, 165, 233, 0.34)'
          : 'rgba(37, 99, 235, 0.32)';
        ctx.lineWidth = 1;
        if (hasQuad) {
          traceQuadPath(ctx, bInfo.box.quad, scaleX, scaleY);
          ctx.stroke();
        } else {
          ctx.strokeRect(bx, by, bw, bh);
        }
      }

      if (isMultiCandidate) {
        ctx.fillStyle = 'rgba(245, 158, 11, 0.34)';
        ctx.strokeStyle = '#d97706';
        ctx.lineWidth = 2.2;
        if (hasQuad) {
          traceQuadPath(ctx, bInfo.box.quad, scaleX, scaleY, 1.2);
          ctx.fill();
          ctx.stroke();
        } else {
          ctx.fillRect(bx - 1, by - 1, bw + 2, bh + 2);
          ctx.strokeRect(bx - 1, by - 1, bw + 2, bh + 2);
        }
      } else if (isChosen) {
        const isCorrect = keyAns ? finalAns === keyAns : true;
        ctx.fillStyle = isCorrect ? 'rgba(16, 185, 129, 0.28)' : 'rgba(239, 68, 68, 0.28)';
        ctx.strokeStyle = isCorrect ? '#059669' : '#dc2626';
        ctx.lineWidth = 2.4;
        if (hasQuad) {
          traceQuadPath(ctx, bInfo.box.quad, scaleX, scaleY, 1.2);
          ctx.fill();
          ctx.stroke();
        } else {
          ctx.fillRect(bx - 1, by - 1, bw + 2, bh + 2);
          ctx.strokeRect(bx - 1, by - 1, bw + 2, bh + 2);
        }
      } else if (isKey && finalAns !== keyAns) {
        ctx.strokeStyle = '#2563eb';
        ctx.lineWidth = 1.9;
        ctx.setLineDash([4, 3]);
        if (hasQuad) {
          traceQuadPath(ctx, bInfo.box.quad, scaleX, scaleY, 1.0);
          ctx.stroke();
        } else {
          ctx.strokeRect(bx - 1, by - 1, bw + 2, bh + 2);
        }
        ctx.setLineDash([]);
      }
    }
  }

  ctx.restore();
}
