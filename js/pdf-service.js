/**
 * PDF & Scan Image Rendering Service
 * - Renders multi-page scanned PDF files via Mozilla PDF.js (loaded lazily from CDN)
 * - Also renders scanned/photographed image files (JPG, PNG, WebP) directly to HTMLCanvasElement
 * so teachers can calibrate & grade both PDF scans and image photos seamlessly.
 */

const PDFJS_VERSION = '4.4.168';
const PDFJS_URLS = [
  {
    lib: `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/build/pdf.min.mjs`,
    worker: `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/build/pdf.worker.min.mjs`,
  },
  {
    lib: `https://unpkg.com/pdfjs-dist@${PDFJS_VERSION}/build/pdf.min.mjs`,
    worker: `https://unpkg.com/pdfjs-dist@${PDFJS_VERSION}/build/pdf.worker.min.mjs`,
  },
];

let pdfjsPromise = null;

export function isPdfFile(file) {
  if (!file) return false;
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
}

export function isImageFile(file) {
  if (!file) return false;
  return /^image\/(png|jpe?g|webp|bmp)$/i.test(file.type || '') || /\.(png|jpe?g|webp|bmp)$/i.test(file.name || '');
}

export function isSupportedScanFile(file) {
  return isPdfFile(file) || isImageFile(file);
}

/**
 * Lazily load pdf.js ESM bundle and configure a same-origin Blob worker
 * so cross-origin CDN workers never trigger browser SecurityError.
 */
export async function loadPdfJs() {
  if (pdfjsPromise) return pdfjsPromise;

  pdfjsPromise = (async () => {
    let lastErr = null;
    for (const src of PDFJS_URLS) {
      try {
        const pdfjsLib = await import(src.lib);
        try {
          const resp = await fetch(src.worker);
          if (resp.ok) {
            const workerCode = await resp.text();
            const blob = new Blob([workerCode], { type: 'text/javascript' });
            pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(blob);
          } else {
            pdfjsLib.GlobalWorkerOptions.workerSrc = src.worker;
          }
        } catch {
          pdfjsLib.GlobalWorkerOptions.workerSrc = src.worker;
        }
        return pdfjsLib;
      } catch (err) {
        lastErr = err;
      }
    }
    pdfjsPromise = null;
    throw new Error(
      `Gagal memuat pustaka pembaca PDF (PDF.js). Pastikan koneksi internet aktif. Detail: ${lastErr?.message || 'unknown'}`
    );
  })();

  return pdfjsPromise;
}

/**
 * Decode a browser File image (PNG/JPG/WebP) onto an HTMLCanvasElement.
 * Gently normalizes oversized phone photos (>1600px) and tiny crops (<720px) for crisp OMR & overlays.
 */
async function renderImageFileToCanvas(file, targetWidth = 1240) {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Gagal membaca file gambar "${file.name}".`));
      el.src = objectUrl;
    });

    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;
    if (!natW || !natH) {
      throw new Error(`Dimensi gambar "${file.name}" tidak valid.`);
    }

    let scale = 1;
    if (natW > 1600) {
      scale = targetWidth / natW;
    } else if (natW < 720) {
      scale = Math.min(2.4, 880 / natW);
    }

    const outW = Math.max(80, Math.round(natW * scale));
    const outH = Math.max(40, Math.round(natH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, outW, outH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, outW, outH);

    return canvas;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Render all pages from an array of PDF and/or Image File objects (up to `maxPages` total).
 *
 * @param {File[]} files
 * @param {object} options
 * @param {number} options.maxPages - Remaining capacity (max 36 students)
 * @param {number} options.targetWidth - Target pixel width for A4 rasterization (default 1240px)
 * @param {function} options.onProgress - Callback ({ current, total, fileName, pageNum })
 * @returns {Promise<{ pages: Array, skippedCount: number, totalFoundPages: number }>}
 */
export async function renderPdfFilesToCanvases(files, options = {}) {
  const {
    maxPages = 36,
    targetWidth = 1240,
    onProgress = () => {},
  } = options;

  const hasAnyPdf = files.some((f) => isPdfFile(f));
  const pdfjsLib = hasAnyPdf ? await loadPdfJs() : null;

  // Build unified queue of entries (each PDF may have N pages; each image = 1 page)
  const entries = [];
  let totalFoundPages = 0;

  for (const file of files) {
    if (isPdfFile(file)) {
      const arrayBuffer = await file.arrayBuffer();
      const loadingTask = pdfjsLib.getDocument({
        data: new Uint8Array(arrayBuffer),
        useSystemFonts: true,
      });
      const pdfDoc = await loadingTask.promise;
      entries.push({ kind: 'pdf', file, pdfDoc, numPages: pdfDoc.numPages });
      totalFoundPages += pdfDoc.numPages;
    } else if (isImageFile(file)) {
      entries.push({ kind: 'image', file, numPages: 1 });
      totalFoundPages += 1;
    }
  }

  const pagesToProcess = Math.min(totalFoundPages, maxPages);
  const skippedCount = Math.max(0, totalFoundPages - pagesToProcess);
  const renderedPages = [];
  let processed = 0;

  for (const entry of entries) {
    if (entry.kind === 'image') {
      if (processed >= pagesToProcess) break;
      processed++;
      onProgress({
        current: processed,
        total: pagesToProcess,
        fileName: entry.file.name,
        pageNum: 1,
      });

      const canvas = await renderImageFileToCanvas(entry.file, targetWidth);
      renderedPages.push({
        fileName: entry.file.name,
        pageNumber: 1,
        totalPagesInFile: 1,
        canvas,
        width: canvas.width,
        height: canvas.height,
      });
      continue;
    }

    const { file, pdfDoc, numPages } = entry;
    for (let pageNum = 1; pageNum <= numPages; pageNum++) {
      if (processed >= pagesToProcess) break;

      processed++;
      onProgress({
        current: processed,
        total: pagesToProcess,
        fileName: file.name,
        pageNum,
      });

      const page = await pdfDoc.getPage(pageNum);
      const baseViewport = page.getViewport({ scale: 1 });
      const scale = Math.max(1.2, Math.min(3.0, targetWidth / baseViewport.width));
      const viewport = page.getViewport({ scale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({
        canvasContext: ctx,
        viewport,
      }).promise;

      renderedPages.push({
        fileName: file.name,
        pageNumber: pageNum,
        totalPagesInFile: numPages,
        canvas,
        width: canvas.width,
        height: canvas.height,
      });
    }
    await pdfDoc.destroy();
    if (processed >= pagesToProcess) break;
  }

  return {
    pages: renderedPages,
    skippedCount,
    totalFoundPages,
  };
}
