/**
 * PDF Rendering Service powered by Mozilla PDF.js (loaded on demand from CDN)
 * Converts uploaded scanned PDF pages into high-resolution HTMLCanvasElements
 * for OMR X-in-box detection.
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
        // Fetch worker script into same-origin Blob URL to avoid cross-origin Worker errors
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
 * Render all pages from an array of PDF File objects (up to `maxPages` total).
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

  const pdfjsLib = await loadPdfJs();

  // First open each document to count total pages cleanly
  const loadedDocs = [];
  let totalFoundPages = 0;

  for (const file of files) {
    const arrayBuffer = await file.arrayBuffer();
    const loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(arrayBuffer),
      useSystemFonts: true,
    });
    const pdfDoc = await loadingTask.promise;
    loadedDocs.push({ file, pdfDoc, numPages: pdfDoc.numPages });
    totalFoundPages += pdfDoc.numPages;
  }

  const pagesToProcess = Math.min(totalFoundPages, maxPages);
  const skippedCount = Math.max(0, totalFoundPages - pagesToProcess);
  const renderedPages = [];
  let processed = 0;

  for (const docEntry of loadedDocs) {
    const { file, pdfDoc, numPages } = docEntry;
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

      // Crisp white background before rendering PDF page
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
