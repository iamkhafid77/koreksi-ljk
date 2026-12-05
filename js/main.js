/**
 * TeKo — Teman Koreksi | Main Application Controller
 * Coordinates Exam/Key CRUD, PDF Scanning (max 36 students), Interactive Calibration,
 * Student Inspection/Edit Modal, Delete actions, and Exports.
 */

import {
  MAX_STUDENTS,
  OPTIONS,
  BUILTIN_CALIBRATION_PRESETS,
  getDefaultManualCalibration,
  normalizeManualCalibration,
  cornersToBoundsPct,
} from './template-spec.js';
import {
  scanPageCanvas,
  autoDetectTabularGrid,
  drawVerificationOverlay,
} from './omr-engine.js';
import {
  renderPdfFilesToCanvases,
  isSupportedScanFile,
} from './pdf-service.js';
import {
  downloadPrintableLJK,
  generateSimulatedScanPdf,
  downloadGradeReportPdf,
} from './ljk-generator.js';
import {
  generateId,
  todayISO,
  gradeAnswers,
  regradeExamStudents,
  computeClassStats,
  computeItemAnalysis,
  loadState,
  saveState,
  exportStateAsJsonBlob,
} from './storage.js';
import {
  downloadExcelCsv,
  triggerBlobDownload,
} from './export-service.js';
import {
  fetchSessionUser,
  fetchAuthConfig,
  mountGoogleSignInButton,
  logoutGoogleSession,
  getUserInitials,
} from './auth.js';

// ============================================================================
// Application Runtime State
// ============================================================================

let currentUser = null;
let appState = { exams: [], activeExamId: null, customPresets: [] };
let currentTab = 'setup';
let eventsBound = false;

// Editor working copy for answer key grid before pressing Save
let editorKeyDraft = [];
let editingExamId = null; // null when creating new, examId when editing existing
const KEY_FORMAT_STORAGE_KEY = 'teko_key_rows_per_col';
let keyRowsPerCol = (() => {
  try {
    return Number(localStorage.getItem(KEY_FORMAT_STORAGE_KEY)) === 5 ? 5 : 10;
  } catch {
    return 10;
  }
})();

// In-memory cache of rendered scan canvases & OMR detection results per student ID
// Map<studentId, { canvas: HTMLCanvasElement, scanResult: object }>
const scanRuntimeCache = new Map();

// Active preview index inside Tab 2 (maps to students of active exam that have scan canvases)
let previewPageIdx = 0;

// Flexible calibration 4-corner / edge / quad-pan drag state on preview canvas
let dragHandle = null; // 'tl' | 'tr' | 'bl' | 'br' | 't' | 'b' | 'l' | 'r' | 'move' | null
let dragStartPointer = null;
let dragStartCorners = null;
let selectedPresetId = '';

// Student modal state
let modalStudentId = null;
let modalAnswersDraft = [];
let modalZoom = 1.0;
let modalShowOverlay = true;

// Confirm modal callback
let confirmResolve = null;

// ============================================================================
// DOM References
// ============================================================================

const $ = (id) => document.getElementById(id);

const els = {
  // Auth Gate & User Profile
  authScreen: $('auth-screen'),
  appShell: $('app-shell'),
  authLoading: $('auth-loading'),
  authLoadingText: $('auth-loading-text'),
  authSigninWrap: $('auth-signin-wrap'),
  googleSigninButton: $('google-signin-button'),
  authErrorBox: $('auth-error-box'),
  authSetupNotice: $('auth-setup-notice'),
  authOriginCode: $('auth-origin-code'),
  userProfileChip: $('user-profile-chip'),
  userAvatarImg: $('user-avatar-img'),
  userAvatarFallback: $('user-avatar-fallback'),
  userProfileName: $('user-profile-name'),
  userProfileEmail: $('user-profile-email'),
  btnLogout: $('btn-logout'),

  // Tabs & Context
  tabBtns: document.querySelectorAll('.step-tab'),
  tabPanels: {
    setup: $('panel-setup'),
    scan: $('panel-scan'),
    results: $('panel-results'),
  },
  navStudentCount: $('nav-student-count'),
  ctxMapel: $('ctx-mapel'),
  ctxExamName: $('ctx-exam-name'),
  ctxTeacher: $('ctx-teacher'),
  ctxQuestions: $('ctx-questions'),
  ctxCapacityFill: $('ctx-capacity-fill'),
  ctxCapacityText: $('ctx-capacity-text'),

  // Backup
  btnBackupExport: $('btn-backup-export'),
  inputBackupImport: $('input-backup-import'),

  // Tab 1: Setup & Answer Key
  savedExamsList: $('saved-exams-list'),
  btnNewExam: $('btn-new-exam'),
  examForm: $('exam-form'),
  examFormHeading: $('exam-form-heading'),
  examEditBadge: $('exam-edit-badge'),
  btnCancelEdit: $('btn-cancel-edit'),
  btnSaveExam: $('btn-save-exam'),
  fieldExamId: $('field-exam-id'),
  fieldExamTitle: $('field-exam-title'),
  fieldTeacher: $('field-teacher'),
  fieldSubject: $('field-subject'),
  fieldClass: $('field-class'),
  fieldDate: $('field-date'),
  fieldNumQuestions: $('field-num-questions'),
  fieldKkm: $('field-kkm'),
  quickPills: document.querySelectorAll('.pill-btn[data-qcount]'),
  keyFormatBtns: document.querySelectorAll('.pill-btn[data-key-rows]'),
  keyFilledBadge: $('key-filled-badge'),
  btnKeyRandom: $('btn-key-random'),
  btnKeyClear: $('btn-key-clear'),
  inputQuickKey: $('input-quick-key'),
  btnApplyQuickKey: $('btn-apply-quick-key'),
  answerKeyGrid: $('answer-key-grid'),
  btnDownloadLjk: $('btn-download-ljk'),
  btnGotoScan: $('btn-goto-scan'),

  // Tab 2: Scan & OMR
  dropzone: $('pdf-dropzone'),
  inputPdfFiles: $('input-pdf-files'),
  btnGenerateDemoPdf: $('btn-generate-demo-pdf'),
  selectScanMode: $('select-scan-mode'),
  rangeSensitivity: $('range-sensitivity'),
  labelSensitivity: $('label-sensitivity'),
  selectAppendMode: $('select-append-mode'),
  manualCalBox: $('manual-cal-box'),
  btnAutoDetectGrid: $('btn-auto-detect-grid'),
  btnResetCal: $('btn-reset-cal'),
  calPresetSelect: $('cal-preset-select'),
  btnToggleSavePreset: $('btn-toggle-save-preset'),
  btnDeleteCalPreset: $('btn-delete-cal-preset'),
  calSavePresetRow: $('cal-save-preset-row'),
  inputCalPresetName: $('input-cal-preset-name'),
  btnConfirmSavePreset: $('btn-confirm-save-preset'),
  btnCancelSavePreset: $('btn-cancel-save-preset'),
  calCols: $('cal-cols'),
  calRowsPerCol: $('cal-rows-per-col'),
  calOptionCount: $('cal-option-count'),
  calNumberingOrder: $('cal-numbering-order'),
  calNumCol: $('cal-num-col'),
  calColGap: $('cal-col-gap'),
  calBoxScaleX: $('cal-box-scale-x'),
  calBoxScaleY: $('cal-box-scale-y'),
  calAutoSnap: $('cal-auto-snap'),
  calLetterFilter: $('cal-letter-filter'),
  calLockRect: $('cal-lock-rect'),
  calTop: $('cal-top'),
  calBottom: $('cal-bottom'),
  calLeft: $('cal-left'),
  calRight: $('cal-right'),
  btnSquareCorners: $('btn-square-corners'),
  scanProgress: $('scan-progress'),
  scanProgressText: $('scan-progress-text'),
  scanProgressPct: $('scan-progress-pct'),
  scanProgressBar: $('scan-progress-bar'),
  scanFooterActions: $('scan-footer-actions'),
  scanLoadedInfo: $('scan-loaded-info'),
  btnRescanAll: $('btn-rescan-all'),
  btnGotoResults: $('btn-goto-results'),
  previewPager: $('preview-pager'),
  btnPrevPage: $('btn-prev-page'),
  btnNextPage: $('btn-next-page'),
  previewPageLabel: $('preview-page-label'),
  previewEmpty: $('preview-empty'),
  previewCanvasWrap: $('preview-canvas-wrap'),
  previewCanvas: $('preview-canvas'),
  previewLegend: $('preview-legend'),
  previewFiducialStatus: $('preview-fiducial-status'),

  // Tab 3: Results & Student CRUD
  kpiCount: $('kpi-count'),
  kpiNeedReview: $('kpi-need-review'),
  kpiAvg: $('kpi-avg'),
  kpiKkmLabel: $('kpi-kkm-label'),
  kpiMinMax: $('kpi-minmax'),
  kpiPassRate: $('kpi-pass-rate'),
  kpiPassCounts: $('kpi-pass-counts'),
  resultsMetaSubtitle: $('results-meta-subtitle'),
  btnAddManualStudent: $('btn-add-manual-student'),
  btnExportCsv: $('btn-export-csv'),
  btnExportReportPdf: $('btn-export-report-pdf'),
  btnClearStudents: $('btn-clear-students'),
  inputSearchStudent: $('input-search-student'),
  selectFilterStatus: $('select-filter-status'),
  selectSortStudents: $('select-sort-students'),
  studentsTbody: $('students-tbody'),
  itemAnalysisCard: $('item-analysis-card'),
  itemAnalysisGrid: $('item-analysis-grid'),

  // Student Edit Modal
  studentModal: $('student-modal'),
  studentModalTitle: $('student-modal-title'),
  studentModalSubtitle: $('student-modal-subtitle'),
  btnCloseStudentModal: $('btn-close-student-modal'),
  modalScanSource: $('modal-scan-source'),
  btnToggleOverlay: $('btn-toggle-overlay'),
  btnZoomOut: $('btn-zoom-out'),
  btnZoomReset: $('btn-zoom-reset'),
  btnZoomIn: $('btn-zoom-in'),
  modalStudentCanvas: $('modal-student-canvas'),
  modalNoImage: $('modal-no-image'),
  modalStudentAbsen: $('modal-student-absen'),
  modalStudentName: $('modal-student-name'),
  modalLiveScore: $('modal-live-score'),
  modalAnswersList: $('modal-answers-list'),
  btnModalDeleteStudent: $('btn-modal-delete-student'),
  btnModalCancelStudent: $('btn-modal-cancel-student'),
  btnModalSaveStudent: $('btn-modal-save-student'),

  // Confirm Modal
  confirmModal: $('confirm-modal'),
  confirmTitle: $('confirm-title'),
  confirmMessage: $('confirm-message'),
  btnConfirmClose: $('btn-confirm-close'),
  btnConfirmCancel: $('btn-confirm-cancel'),
  btnConfirmOk: $('btn-confirm-ok'),

  // Toast
  toastContainer: $('toast-container'),
};

// ============================================================================
// Utility Helpers
// ============================================================================

function getActiveExam() {
  return appState.exams.find((e) => e.id === appState.activeExamId) || appState.exams[0] || null;
}

function persist() {
  saveState(appState, currentUser);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(message, type = 'info') {
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = message;
  els.toastContainer.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(6px)';
    toast.style.transition = 'all 0.2s ease';
    setTimeout(() => toast.remove(), 220);
  }, 3600);
}

function openConfirm({ title = 'Konfirmasi', message, okLabel = 'Hapus', danger = true }) {
  return new Promise((resolve) => {
    confirmResolve = resolve;
    els.confirmTitle.textContent = title;
    els.confirmMessage.textContent = message;
    els.btnConfirmOk.textContent = okLabel;
    els.btnConfirmOk.className = danger ? 'btn btn-danger' : 'btn btn-primary';
    els.confirmModal.hidden = false;
  });
}

function closeConfirm(result) {
  els.confirmModal.hidden = true;
  if (confirmResolve) {
    const fn = confirmResolve;
    confirmResolve = null;
    fn(result);
  }
}

function switchTab(tabName) {
  currentTab = tabName;
  els.tabBtns.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  Object.entries(els.tabPanels).forEach(([key, panel]) => {
    panel.classList.toggle('active', key === tabName);
  });

  if (tabName === 'scan') {
    syncScanSettingsUI();
    renderScanPreview();
  } else if (tabName === 'results') {
    renderResultsTab();
  }
}

// ============================================================================
// Context Header Bar
// ============================================================================

function renderContextBar() {
  const exam = getActiveExam();
  if (!exam) {
    els.ctxMapel.textContent = 'Belum ada Mapel';
    els.ctxExamName.textContent = 'Buat paket ujian terlebih dahulu';
    els.ctxTeacher.textContent = 'Guru: —';
    els.ctxQuestions.textContent = 'Soal: 0';
    els.ctxCapacityFill.style.width = '0%';
    els.ctxCapacityText.textContent = `0 / ${MAX_STUDENTS}`;
    els.navStudentCount.textContent = `0/${MAX_STUDENTS}`;
    return;
  }

  const count = exam.students.length;
  const pct = Math.min(100, Math.round((count / MAX_STUDENTS) * 100));

  els.ctxMapel.textContent = exam.subject || 'Tanpa Mapel';
  els.ctxExamName.textContent = exam.title || 'Paket Ujian';
  els.ctxTeacher.textContent = `Guru: ${exam.teacher || '—'}`;
  const optRange = exam.scanMode === 'manual' && exam.manualCalibration?.optionCount === 4 ? 'A–D' : 'A–E';
  els.ctxQuestions.textContent = `Soal: ${exam.numQuestions} (${optRange})`;
  els.ctxCapacityFill.style.width = `${pct}%`;
  els.ctxCapacityFill.classList.toggle('full', count >= MAX_STUDENTS);
  els.ctxCapacityText.textContent = `${count} / ${MAX_STUDENTS}`;
  els.navStudentCount.textContent = `${count}/${MAX_STUDENTS}`;
}

// ============================================================================
// TAB 1: Saved Exams List + Exam Form & Answer Key Tool (CRUD)
// ============================================================================

function renderSavedExamsList() {
  const active = getActiveExam();
  if (appState.exams.length === 0) {
    els.savedExamsList.innerHTML = `<p class="muted-sm">Belum ada paket ujian tersimpan.</p>`;
    return;
  }

  els.savedExamsList.innerHTML = appState.exams
    .map((exam) => {
      const isActive = active && active.id === exam.id;
      const filledKeys = exam.answerKey.filter(Boolean).length;
      return `
        <div class="exam-item ${isActive ? 'active' : ''}" data-exam-id="${exam.id}">
          <div class="exam-item-top">
            <div>
              <div class="exam-item-title">${escapeHtml(exam.title)}</div>
              <span class="exam-item-subject">${escapeHtml(exam.subject || '-')}</span>
            </div>
          </div>
          <div class="exam-item-meta">
            <span>Guru: ${escapeHtml(exam.teacher || '-')}</span>
            <span>${exam.numQuestions} soal (${filledKeys} kunci)</span>
          </div>
          <div class="exam-item-actions">
            <span class="exam-item-count">${exam.students.length}/${MAX_STUDENTS} siswa</span>
            <div class="btn-group">
              <button type="button" class="btn btn-ghost btn-xs" data-action="edit-exam" data-id="${exam.id}">Edit</button>
              <button type="button" class="btn btn-ghost btn-xs text-danger" data-action="delete-exam" data-id="${exam.id}">Hapus</button>
            </div>
          </div>
        </div>
      `;
    })
    .join('');
}

function loadExamIntoForm(exam, isEditMode = true) {
  editingExamId = isEditMode && exam ? exam.id : null;

  if (exam && isEditMode) {
    els.examFormHeading.textContent = 'Edit Paket Ujian & Kunci Jawaban';
    els.examEditBadge.hidden = false;
    els.btnCancelEdit.hidden = false;
    els.btnSaveExam.innerHTML = `
      <svg class="icon" viewBox="0 0 20 20" fill="none"><path d="M4.5 10.5l3.5 3.5 7.5-8" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
      Simpan Perubahan
    `;
    els.fieldExamId.value = exam.id;
    els.fieldExamTitle.value = exam.title || '';
    els.fieldTeacher.value = exam.teacher || '';
    els.fieldSubject.value = exam.subject || '';
    els.fieldClass.value = exam.className || '';
    els.fieldDate.value = exam.date || todayISO();
    els.fieldNumQuestions.value = exam.numQuestions || 20;
    els.fieldKkm.value = exam.kkm ?? 75;
    editorKeyDraft = Array.from({ length: exam.numQuestions }, (_, i) => exam.answerKey?.[i] || '');
  } else {
    els.examFormHeading.textContent = 'Buat Paket Ujian Baru';
    els.examEditBadge.hidden = true;
    els.btnCancelEdit.hidden = appState.exams.length === 0;
    els.btnSaveExam.innerHTML = `
      <svg class="icon" viewBox="0 0 20 20" fill="none"><path d="M4.5 10.5l3.5 3.5 7.5-8" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
      Simpan Paket Ujian
    `;
    els.fieldExamId.value = '';
    els.fieldExamTitle.value = '';
    els.fieldTeacher.value = currentUser?.name || '';
    els.fieldSubject.value = '';
    els.fieldClass.value = '';
    els.fieldDate.value = todayISO();
    els.fieldNumQuestions.value = 20;
    els.fieldKkm.value = 75;
    editorKeyDraft = Array(20).fill('');
  }

  els.inputQuickKey.value = '';
  syncQuestionCountPills(Number(els.fieldNumQuestions.value));
  renderAnswerKeyGrid();
}

function syncQuestionCountPills(count) {
  els.quickPills.forEach((btn) => {
    btn.classList.toggle('active', Number(btn.dataset.qcount) === count);
  });
}

function resizeKeyDraft(newCount) {
  const clamped = Math.max(1, Math.min(50, Number(newCount) || 20));
  els.fieldNumQuestions.value = clamped;
  syncQuestionCountPills(clamped);
  editorKeyDraft = Array.from({ length: clamped }, (_, i) => editorKeyDraft[i] || '');
  renderAnswerKeyGrid();
}

function syncKeyFormatButtons() {
  els.keyFormatBtns.forEach((btn) => {
    const isActive = Number(btn.dataset.keyRows) === keyRowsPerCol;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-pressed', String(isActive));
  });
}

function setKeyRowsPerCol(rows) {
  keyRowsPerCol = Number(rows) === 5 ? 5 : 10;
  try {
    localStorage.setItem(KEY_FORMAT_STORAGE_KEY, String(keyRowsPerCol));
  } catch {
    // Ignore storage quota errors
  }
  syncKeyFormatButtons();
  renderAnswerKeyGrid();
}

function renderAnswerKeyGrid() {
  const count = editorKeyDraft.length;
  const filled = editorKeyDraft.filter((v) => OPTIONS.includes(v)).length;

  syncKeyFormatButtons();
  els.keyFilledBadge.textContent = `Terisi: ${filled} / ${count}`;
  els.keyFilledBadge.classList.toggle('complete', filled === count && count > 0);

  const chunkSize = keyRowsPerCol === 5 ? 5 : 10;
  const blocksHtml = [];

  for (let start = 0; start < count; start += chunkSize) {
    const end = Math.min(count, start + chunkSize);
    let blockFilled = 0;
    const rowsHtml = [];

    for (let idx = start; idx < end; idx++) {
      const selected = editorKeyDraft[idx] || '';
      if (OPTIONS.includes(selected)) blockFilled++;
      const qNum = idx + 1;
      const buttons = OPTIONS.map(
        (opt) => `
          <button
            type="button"
            class="opt-box ${selected === opt ? 'selected' : ''}"
            data-qidx="${idx}"
            data-opt="${opt}"
            aria-label="Soal ${qNum} pilihan ${opt}"
            aria-pressed="${selected === opt}"
          >${opt}</button>
        `
      ).join('');

      rowsHtml.push(`
        <div class="key-row ${selected ? '' : 'missing'}">
          <span class="key-num">${String(qNum).padStart(2, '0')}.</span>
          <div class="opt-boxes">${buttons}</div>
        </div>
      `);
    }

    const rangeStart = String(start + 1).padStart(2, '0');
    const rangeEnd = String(end).padStart(2, '0');
    blocksHtml.push(`
      <div class="key-col-block">
        <div class="key-col-header">
          <span class="key-col-range">No. ${rangeStart} – ${rangeEnd}</span>
          <span class="key-col-count">${blockFilled}/${end - start}</span>
        </div>
        ${rowsHtml.join('')}
      </div>
    `);
  }

  els.answerKeyGrid.innerHTML = blocksHtml.join('');
}

function handleExamFormSubmit(e) {
  e.preventDefault();

  const title = els.fieldExamTitle.value.trim();
  const teacher = els.fieldTeacher.value.trim();
  const subject = els.fieldSubject.value.trim();
  const className = els.fieldClass.value.trim();
  const date = els.fieldDate.value || todayISO();
  const numQuestions = Math.max(1, Math.min(50, Number(els.fieldNumQuestions.value) || 20));
  const kkm = Math.max(0, Math.min(100, Number(els.fieldKkm.value) || 75));

  if (!title) {
    showToast('Mohon isi Nama Ujian / Tes terlebih dahulu.', 'warning');
    els.fieldExamTitle.focus();
    return;
  }
  if (!teacher) {
    showToast('Mohon isi Nama Guru terlebih dahulu.', 'warning');
    els.fieldTeacher.focus();
    return;
  }
  if (!subject) {
    showToast('Mohon isi Mata Pelajaran (Mapel) terlebih dahulu.', 'warning');
    els.fieldSubject.focus();
    return;
  }

  const normalizedKey = Array.from({ length: numQuestions }, (_, i) =>
    OPTIONS.includes(editorKeyDraft[i]) ? editorKeyDraft[i] : ''
  );
  const missingCount = normalizedKey.filter((v) => !v).length;

  if (editingExamId) {
    const existing = appState.exams.find((x) => x.id === editingExamId);
    if (existing) {
      existing.title = title;
      existing.teacher = teacher;
      existing.subject = subject;
      existing.className = className;
      existing.date = date;
      existing.numQuestions = numQuestions;
      existing.kkm = kkm;
      existing.answerKey = normalizedKey;
      existing.updatedAt = Date.now();
      regradeExamStudents(existing);
      appState.activeExamId = existing.id;
      persist();
      renderAll();
      showToast(
        missingCount > 0
          ? `Perubahan disimpan (${missingCount} kunci belum diisi). Nilai siswa otomatis diperbarui.`
          : 'Paket ujian & kunci jawaban berhasil diperbarui!',
        'success'
      );
      return;
    }
  }

  // Create new exam
  const newExam = {
    id: generateId('exam'),
    title,
    teacher,
    subject,
    className,
    date,
    numQuestions,
    kkm,
    answerKey: normalizedKey,
    scanMode: 'auto',
    sensitivity: 0.09,
    manualCalibration: getDefaultManualCalibration(numQuestions),
    students: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  appState.exams.unshift(newExam);
  appState.activeExamId = newExam.id;
  persist();
  loadExamIntoForm(newExam, true);
  renderAll();
  showToast(
    missingCount > 0
      ? `Paket ujian "${subject}" dibuat (${missingCount} kunci masih kosong).`
      : `Paket ujian "${subject}" berhasil disimpan!`,
    'success'
  );
}

async function handleDeleteExam(examId) {
  const target = appState.exams.find((e) => e.id === examId);
  if (!target) return;

  const confirmed = await openConfirm({
    title: 'Hapus Paket Ujian?',
    message: `Paket "${target.title}" (${target.subject}) beserta ${target.students.length} data hasil koreksi siswa di dalamnya akan dihapus permanen.`,
    okLabel: 'Ya, Hapus Paket',
    danger: true,
  });
  if (!confirmed) return;

  // Release runtime scan cache for deleted exam's students
  for (const st of target.students) {
    scanRuntimeCache.delete(st.id);
  }

  appState.exams = appState.exams.filter((e) => e.id !== examId);
  if (appState.activeExamId === examId) {
    appState.activeExamId = appState.exams[0]?.id || null;
  }

  if (appState.exams.length === 0) {
    loadExamIntoForm(null, false);
  } else {
    loadExamIntoForm(getActiveExam(), true);
  }

  persist();
  renderAll();
  showToast(`Paket ujian "${target.title}" telah dihapus.`, 'info');
}

// ============================================================================
// TAB 2: PDF Upload, OMR X-Mark Detection, & Visual Calibration
// ============================================================================

function getScannedStudentsOfActiveExam() {
  const exam = getActiveExam();
  if (!exam) return [];
  return exam.students.filter((st) => scanRuntimeCache.has(st.id));
}

function renderCalibrationPresetsDropdown() {
  if (!els.calPresetSelect) return;
  const customList = Array.isArray(appState.customPresets) ? appState.customPresets : [];

  const builtinOpts = BUILTIN_CALIBRATION_PRESETS.map(
    (p) => `<option value="builtin:${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`
  ).join('');

  const customOpts = customList.length > 0
    ? `<optgroup label="Preset Tersimpan Anda">
        ${customList.map((p) => `<option value="custom:${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`).join('')}
      </optgroup>`
    : '';

  els.calPresetSelect.innerHTML = `
    <option value="">— Pilih Preset Format LJK —</option>
    <optgroup label="Preset Cepat Bawaan">
      ${builtinOpts}
    </optgroup>
    ${customOpts}
  `;

  if (selectedPresetId) {
    const exists = Array.from(els.calPresetSelect.options).some((o) => o.value === selectedPresetId);
    els.calPresetSelect.value = exists ? selectedPresetId : '';
    if (!exists) selectedPresetId = '';
  }

  els.btnDeleteCalPreset.hidden = !selectedPresetId.startsWith('custom:');
}

function syncScanSettingsUI() {
  const exam = getActiveExam();
  if (!exam) return;

  exam.manualCalibration = normalizeManualCalibration(exam.manualCalibration, exam.numQuestions);
  const cal = exam.manualCalibration;

  els.selectScanMode.value = exam.scanMode || 'auto';
  els.rangeSensitivity.value = exam.sensitivity ?? 0.09;
  updateSensitivityLabel(Number(els.rangeSensitivity.value));

  const isManual = els.selectScanMode.value === 'manual';
  els.manualCalBox.hidden = !isManual;
  els.previewCanvas.classList.toggle('calibrating', isManual);
  if (!isManual) {
    els.previewCanvas.style.cursor = 'default';
  }

  renderCalibrationPresetsDropdown();

  els.calCols.value = cal.cols;
  els.calRowsPerCol.value = cal.rowsPerCol;
  els.calOptionCount.value = cal.optionCount;
  els.calNumberingOrder.value = cal.numberingOrder;
  els.calNumCol.value = cal.numColPct;
  els.calColGap.value = cal.colGapPct;
  els.calBoxScaleX.value = cal.boxScaleXPct;
  els.calBoxScaleY.value = cal.boxScaleYPct;
  els.calAutoSnap.checked = Boolean(cal.autoSnapGrid);
  els.calLetterFilter.checked = Boolean(cal.useLetterFilter);
  els.calLockRect.checked = Boolean(cal.lockRect);

  els.calTop.value = Number(cal.topPct.toFixed(1));
  els.calBottom.value = Number(cal.bottomPct.toFixed(1));
  els.calLeft.value = Number(cal.leftPct.toFixed(1));
  els.calRight.value = Number(cal.rightPct.toFixed(1));
}

function updateSensitivityLabel(val) {
  let desc = 'Normal';
  if (val <= 0.065) desc = 'Tinggi / Tinta Tipis';
  else if (val >= 0.13) desc = 'Ketat / Tinta Tebal';
  els.labelSensitivity.textContent = `${desc} (${val.toFixed(3)})`;
}

/**
 * Read calibration controls into a normalized manualCalibration object.
 * When `applyBoundsInputs` is false, preserves existing 4 independent skewed corners!
 * When `applyBoundsInputs` is true (user edited Top/Bottom/Left/Right inputs), shifts
 * the corresponding edges while respecting tilt or rectangular lock.
 */
function readManualCalFromInputs(existingCal = null, applyBoundsInputs = false) {
  const exam = getActiveExam();
  const prev = normalizeManualCalibration(
    existingCal || exam?.manualCalibration,
    exam?.numQuestions || 20
  );

  let corners = {
    tl: { ...prev.corners.tl },
    tr: { ...prev.corners.tr },
    bl: { ...prev.corners.bl },
    br: { ...prev.corners.br },
  };

  if (applyBoundsInputs) {
    const newTop = Math.max(0.2, Math.min(92, Number(els.calTop.value) || prev.topPct));
    const newBottom = Math.max(newTop + 5, Math.min(99.8, Number(els.calBottom.value) || prev.bottomPct));
    const newLeft = Math.max(0.2, Math.min(92, Number(els.calLeft.value) || prev.leftPct));
    const newRight = Math.max(newLeft + 5, Math.min(99.8, Number(els.calRight.value) || prev.rightPct));

    if (els.calLockRect.checked) {
      corners = {
        tl: { x: newLeft, y: newTop },
        tr: { x: newRight, y: newTop },
        bl: { x: newLeft, y: newBottom },
        br: { x: newRight, y: newBottom },
      };
    } else {
      const dTop = newTop - prev.topPct;
      const dBot = newBottom - prev.bottomPct;
      const dLeft = newLeft - prev.leftPct;
      const dRight = newRight - prev.rightPct;
      corners = {
        tl: { x: Math.max(0, Math.min(100, prev.corners.tl.x + dLeft)), y: Math.max(0, Math.min(100, prev.corners.tl.y + dTop)) },
        tr: { x: Math.max(0, Math.min(100, prev.corners.tr.x + dRight)), y: Math.max(0, Math.min(100, prev.corners.tr.y + dTop)) },
        bl: { x: Math.max(0, Math.min(100, prev.corners.bl.x + dLeft)), y: Math.max(0, Math.min(100, prev.corners.bl.y + dBot)) },
        br: { x: Math.max(0, Math.min(100, prev.corners.br.x + dRight)), y: Math.max(0, Math.min(100, prev.corners.br.y + dBot)) },
      };
    }
  }

  const synced = cornersToBoundsPct(corners);
  const scaleX = Math.max(35, Math.min(95, Number(els.calBoxScaleX.value) || 72));
  const scaleY = Math.max(35, Math.min(95, Number(els.calBoxScaleY.value) || 72));

  return normalizeManualCalibration(
    {
      cols: Math.max(1, Math.min(6, Number(els.calCols.value) || 2)),
      rowsPerCol: Math.max(0, Math.min(50, Number(els.calRowsPerCol.value) || 0)),
      optionCount: Number(els.calOptionCount.value) === 4 ? 4 : 5,
      numberingOrder: els.calNumberingOrder.value === 'horizontal' ? 'horizontal' : 'vertical',
      numColPct: Math.max(0, Math.min(48, Number(els.calNumCol.value) || 0)),
      colGapPct: Math.max(0, Math.min(30, Number(els.calColGap.value) || 0)),
      boxScalePct: Math.round((scaleX + scaleY) / 2),
      boxScaleXPct: scaleX,
      boxScaleYPct: scaleY,
      lockRect: Boolean(els.calLockRect.checked),
      autoSnapGrid: Boolean(els.calAutoSnap.checked),
      useLetterFilter: Boolean(els.calLetterFilter.checked),
      corners,
      topPct: synced.topPct,
      bottomPct: synced.bottomPct,
      leftPct: synced.leftPct,
      rightPct: synced.rightPct,
    },
    exam?.numQuestions || 20
  );
}

/**
 * 1-click Auto-Detect Tabular Grid on the currently previewed sheet.
 */
function handleAutoDetectGrid() {
  const exam = getActiveExam();
  if (!exam) return;

  const scannedList = getScannedStudentsOfActiveExam();
  if (scannedList.length === 0) {
    showToast('Unggah file PDF atau foto scan lembar jawaban terlebih dahulu sebelum menjalankan Auto-Deteksi Grid.', 'warning');
    return;
  }

  const student = scannedList[Math.max(0, Math.min(scannedList.length - 1, previewPageIdx))];
  const cached = scanRuntimeCache.get(student.id);
  if (!cached) return;

  const currentCal = normalizeManualCalibration(exam.manualCalibration, exam.numQuestions);
  const detected = autoDetectTabularGrid(cached.canvas, {
    numQuestions: exam.numQuestions,
    optionCount: currentCal.optionCount,
  });

  if (!detected.found || !detected.calibration) {
    showToast(detected.message || 'Grid tabel tidak terdeteksi otomatis. Atur 4 sudut biru secara manual.', 'warning');
    return;
  }

  exam.scanMode = 'manual';
  exam.manualCalibration = detected.calibration;
  selectedPresetId = '';
  syncScanSettingsUI();
  rescanLoadedPages(true);
  showToast(detected.message, 'success');
}

function handleApplyPresetSelection(value) {
  selectedPresetId = value || '';
  els.btnDeleteCalPreset.hidden = !selectedPresetId.startsWith('custom:');
  if (!selectedPresetId) return;

  const exam = getActiveExam();
  if (!exam) return;

  let presetConfig = null;
  let presetName = '';

  if (selectedPresetId.startsWith('builtin:')) {
    const id = selectedPresetId.slice('builtin:'.length);
    const found = BUILTIN_CALIBRATION_PRESETS.find((p) => p.id === id);
    if (found) {
      presetConfig = found.config;
      presetName = found.name;
    }
  } else if (selectedPresetId.startsWith('custom:')) {
    const id = selectedPresetId.slice('custom:'.length);
    const found = (appState.customPresets || []).find((p) => p.id === id);
    if (found) {
      presetConfig = found.config;
      presetName = found.name;
    }
  }

  if (!presetConfig) return;

  exam.scanMode = 'manual';
  exam.manualCalibration = normalizeManualCalibration(presetConfig, exam.numQuestions);
  syncScanSettingsUI();
  rescanLoadedPages(true);
  showToast(`Preset "${presetName}" diterapkan.`, 'success');
}

function handleSaveCustomPreset() {
  const exam = getActiveExam();
  if (!exam) return;
  const name = els.inputCalPresetName.value.trim();
  if (!name) {
    showToast('Masukkan nama preset terlebih dahulu.', 'warning');
    els.inputCalPresetName.focus();
    return;
  }

  if (!Array.isArray(appState.customPresets)) {
    appState.customPresets = [];
  }

  const calCopy = JSON.parse(JSON.stringify(normalizeManualCalibration(exam.manualCalibration, exam.numQuestions)));
  const existing = appState.customPresets.find((p) => p.name.toLowerCase() === name.toLowerCase());
  let presetId;
  if (existing) {
    existing.name = name;
    existing.config = calCopy;
    existing.updatedAt = Date.now();
    presetId = existing.id;
  } else {
    presetId = generateId('preset');
    appState.customPresets.push({
      id: presetId,
      name,
      config: calCopy,
      createdAt: Date.now(),
    });
  }

  selectedPresetId = `custom:${presetId}`;
  els.calSavePresetRow.hidden = true;
  els.inputCalPresetName.value = '';
  persist();
  renderCalibrationPresetsDropdown();
  showToast(`Preset kalibrasi "${name}" berhasil disimpan.`, 'success');
}

async function handleDeleteCustomPreset() {
  if (!selectedPresetId.startsWith('custom:')) return;
  const id = selectedPresetId.slice('custom:'.length);
  const target = (appState.customPresets || []).find((p) => p.id === id);
  if (!target) return;

  const ok = await openConfirm({
    title: 'Hapus Preset Kalibrasi?',
    message: `Hapus preset tersimpan "${target.name}"?`,
    okLabel: 'Ya, Hapus',
    danger: true,
  });
  if (!ok) return;

  appState.customPresets = (appState.customPresets || []).filter((p) => p.id !== id);
  selectedPresetId = '';
  persist();
  renderCalibrationPresetsDropdown();
  showToast(`Preset "${target.name}" telah dihapus.`, 'info');
}

function setScanProgress(visible, text = '', pct = 0) {
  els.scanProgress.hidden = !visible;
  els.scanProgressText.textContent = text;
  els.scanProgressPct.textContent = `${Math.round(pct)}%`;
  els.scanProgressBar.style.width = `${Math.max(0, Math.min(100, pct))}%`;
}

function getNextAvailableAbsen(existingStudents) {
  const used = new Set(existingStudents.map((s) => Number(s.absen)));
  for (let i = 1; i <= MAX_STUDENTS; i++) {
    if (!used.has(i)) return i;
  }
  return Math.min(MAX_STUDENTS, existingStudents.length + 1);
}

/**
 * Core PDF & Image scan processing pipeline: rasterizes uploaded PDF/JPG/PNG files (up to 36 total students),
 * runs OMR X-in-box detection on each page (auto-detecting tabular LJK grids if no fiducials exist),
 * grades against active exam key, and updates UI.
 */
async function processPdfFiles(fileList, presetNames = null) {
  const exam = getActiveExam();
  if (!exam) {
    showToast('Buat dan simpan paket ujian terlebih dahulu pada Langkah 1.', 'warning');
    switchTab('setup');
    return;
  }

  const scanFiles = Array.from(fileList || []).filter((f) => isSupportedScanFile(f));
  if (scanFiles.length === 0) {
    showToast('Mohon pilih file berformat PDF (.pdf) atau gambar scan (JPG, PNG, WebP).', 'warning');
    return;
  }

  const replaceMode = els.selectAppendMode.value === 'replace';
  const currentCount = replaceMode ? 0 : exam.students.length;
  const remainingSlots = MAX_STUDENTS - currentCount;

  if (remainingSlots <= 0) {
    showToast(
      `Kuota maksimal ${MAX_STUDENTS} siswa sudah penuh! Hapus beberapa siswa atau pilih mode "Ganti seluruh hasil scan".`,
      'warning'
    );
    return;
  }

  if (replaceMode) {
    for (const st of exam.students) {
      scanRuntimeCache.delete(st.id);
    }
    exam.students = [];
  }

  // Persist latest scan settings on the active exam
  exam.scanMode = els.selectScanMode.value;
  exam.sensitivity = Number(els.rangeSensitivity.value);
  exam.manualCalibration = readManualCalFromInputs(exam.manualCalibration, false);

  try {
    setScanProgress(true, 'Memuat berkas hasil scan...', 5);

    const { pages, skippedCount } = await renderPdfFilesToCanvases(scanFiles, {
      maxPages: remainingSlots,
      targetWidth: 1240,
      onProgress: ({ current, total, fileName, pageNum }) => {
        const pct = 10 + (current / Math.max(1, total)) * 45;
        setScanProgress(true, `Memuat ${fileName} (Hal. ${pageNum}) — ${current}/${total}`, pct);
      },
    });

    if (pages.length === 0) {
      setScanProgress(false);
      showToast('Berkas tidak memiliki halaman yang dapat dibaca.', 'warning');
      return;
    }

    let fiducialMatches = 0;
    let totalDoubtful = 0;
    let autoSwitchedToTabular = false;
    const newlyAddedStudents = [];

    for (let i = 0; i < pages.length; i++) {
      const p = pages[i];
      const pct = 55 + ((i + 1) / pages.length) * 42;
      setScanProgress(true, `Mendeteksi tanda silang (✕) halaman ${i + 1} / ${pages.length}...`, pct);

      await new Promise((r) => setTimeout(r, 10));

      const scanResult = scanPageCanvas(p.canvas, {
        numQuestions: exam.numQuestions,
        mode: exam.scanMode,
        sensitivity: exam.sensitivity,
        manualCalibration: exam.manualCalibration,
      });

      if (scanResult.fiducialsFound) fiducialMatches++;
      totalDoubtful += scanResult.doubtfulCount;

      const absen = getNextAvailableAbsen(exam.students);
      const defaultName = presetNames?.[i]?.name || `Siswa ${String(absen).padStart(2, '0')}`;
      const grade = gradeAnswers(scanResult.answers, exam.answerKey, exam.numQuestions);

      const studentObj = {
        id: generateId('stu'),
        absen: presetNames?.[i]?.absen || absen,
        name: defaultName,
        sourceFile: p.fileName,
        sourcePage: p.pageNumber,
        answers: [...scanResult.answers],
        ...grade,
        editedManually: false,
      };

      exam.students.push(studentObj);
      newlyAddedStudents.push(studentObj);
      scanRuntimeCache.set(studentObj.id, {
        canvas: p.canvas,
        scanResult,
      });
    }

    // Smart Auto-Detection fallback: if user uploaded a non-TeKo tabular sheet while in Auto mode,
    // automatically detect the tabular grid and switch to Flexible Calibration seamlessly!
    if (exam.scanMode === 'auto' && fiducialMatches === 0 && pages.length > 0) {
      setScanProgress(true, 'Mendeteksi bentuk grid tabel lembar jawab secara otomatis...', 98);
      const autoGrid = autoDetectTabularGrid(pages[0].canvas, {
        numQuestions: exam.numQuestions,
        optionCount: exam.manualCalibration?.optionCount || 5,
      });
      if (autoGrid.found && autoGrid.calibration) {
        exam.scanMode = 'manual';
        exam.manualCalibration = autoGrid.calibration;
        autoSwitchedToTabular = true;
        totalDoubtful = 0;

        for (const st of newlyAddedStudents) {
          const cached = scanRuntimeCache.get(st.id);
          if (!cached) continue;
          const res = scanPageCanvas(cached.canvas, {
            numQuestions: exam.numQuestions,
            mode: 'manual',
            sensitivity: exam.sensitivity,
            manualCalibration: exam.manualCalibration,
          });
          cached.scanResult = res;
          st.answers = [...res.answers];
          Object.assign(st, gradeAnswers(st.answers, exam.answerKey, exam.numQuestions));
          totalDoubtful += res.doubtfulCount;
        }
      }
    }

    setScanProgress(true, 'Selesai mengoreksi!', 100);
    setTimeout(() => setScanProgress(false), 600);

    previewPageIdx = Math.max(0, getScannedStudentsOfActiveExam().length - pages.length);
    persist();
    renderAll();
    renderScanPreview();

    let msg = `Berhasil mengoreksi ${pages.length} lembar siswa!`;
    if (skippedCount > 0) {
      msg += ` (${skippedCount} halaman dilewati karena batas maksimal ${MAX_STUDENTS} siswa).`;
    }
    if (autoSwitchedToTabular) {
      const cal = exam.manualCalibration;
      showToast(
        `${msg} Format tabel ${cal.cols}×${cal.rowsPerCol} terdeteksi otomatis (Kalibrasi Fleksibel aktif).`,
        'success'
      );
    } else if (exam.scanMode === 'auto' && fiducialMatches === 0) {
      showToast(
        `${msg} Penanda sudut template tidak terdeteksi — pilih "Kalibrasi Fleksibel" dan sesuaikan 4 sudut biru.`,
        'warning'
      );
    } else if (totalDoubtful > 0) {
      showToast(`${msg} Terdapat ${totalDoubtful} jawaban ganda/ragu yang ditandai kuning untuk dicek.`, 'info');
    } else {
      showToast(msg, 'success');
    }
  } catch (err) {
    setScanProgress(false);
    console.error(err);
    showToast(err.message || 'Terjadi kesalahan saat memproses file hasil scan.', 'error');
  }
}

/**
 * Re-run OMR detection on all currently loaded scan canvases (e.g., after tuning sensitivity or manual calibration).
 */
function rescanLoadedPages(silent = false, readFromInputs = false) {
  const exam = getActiveExam();
  if (!exam) return;

  exam.scanMode = els.selectScanMode.value;
  exam.sensitivity = Number(els.rangeSensitivity.value);
  if (readFromInputs) {
    exam.manualCalibration = readManualCalFromInputs(exam.manualCalibration, false);
  } else {
    exam.manualCalibration = normalizeManualCalibration(exam.manualCalibration, exam.numQuestions);
  }

  let rescanned = 0;
  for (const st of exam.students) {
    const cached = scanRuntimeCache.get(st.id);
    if (!cached) continue;

    const scanResult = scanPageCanvas(cached.canvas, {
      numQuestions: exam.numQuestions,
      mode: exam.scanMode,
      sensitivity: exam.sensitivity,
      manualCalibration: exam.manualCalibration,
    });
    cached.scanResult = scanResult;

    if (!silent || !st.editedManually) {
      st.answers = [...scanResult.answers];
      const g = gradeAnswers(st.answers, exam.answerKey, exam.numQuestions);
      Object.assign(st, g);
      st.editedManually = false;
    }
    rescanned++;
  }

  persist();
  renderContextBar();
  renderScanPreview();
  if (currentTab === 'results') renderResultsTab();

  if (!silent && rescanned > 0) {
    showToast(`Koreksi ulang selesai untuk ${rescanned} lembar scan.`, 'success');
  }
}

/**
 * Render the active scanned page + OMR visual overlay onto Tab 2's preview canvas.
 */
function renderScanPreview() {
  const exam = getActiveExam();
  const scannedList = getScannedStudentsOfActiveExam();

  if (!exam || scannedList.length === 0) {
    els.previewEmpty.hidden = false;
    els.previewCanvasWrap.hidden = true;
    els.previewPager.hidden = true;
    els.previewLegend.hidden = true;
    els.scanFooterActions.hidden = true;
    return;
  }

  previewPageIdx = Math.max(0, Math.min(scannedList.length - 1, previewPageIdx));
  const student = scannedList[previewPageIdx];
  const cached = scanRuntimeCache.get(student.id);
  if (!cached) return;

  els.previewEmpty.hidden = true;
  els.previewCanvasWrap.hidden = false;
  els.previewPager.hidden = false;
  els.previewLegend.hidden = false;
  els.scanFooterActions.hidden = false;

  els.previewPageLabel.textContent = `${previewPageIdx + 1} / ${scannedList.length} (${student.name})`;
  els.scanLoadedInfo.textContent = `${scannedList.length} lembar dimuat (${exam.students.length}/${MAX_STUDENTS} siswa)`;

  const src = cached.canvas;
  const maxDisplayW = 760;
  const scale = Math.min(1, maxDisplayW / src.width);
  const outW = Math.round(src.width * scale);
  const outH = Math.round(src.height * scale);

  const canvas = els.previewCanvas;
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(src, 0, 0, outW, outH);

  drawVerificationOverlay(ctx, cached.scanResult, {
    answerKey: exam.answerKey,
    overrideAnswers: student.answers,
    showOverlay: true,
    mode: exam.scanMode,
    manualCalibration: exam.manualCalibration,
    scaleX: scale,
    scaleY: scale,
    interactiveHandles: exam.scanMode === 'manual',
    activeHandle: dragHandle,
  });

  if (exam.scanMode === 'auto') {
    els.previewFiducialStatus.textContent = cached.scanResult.fiducialsFound
      ? '✓ Auto-Fiducial Aktif'
      : '⚠ Fiducial tidak ditemukan (pilih Kalibrasi Fleksibel)';
  } else {
    const gm = cached.scanResult.gridMeta;
    const shapeLabel = gm ? `${gm.cols}×${gm.rowsPerCol}` : `${exam.manualCalibration?.cols || 2} kol`;
    els.previewFiducialStatus.textContent = cached.scanResult.gridSnapped
      ? `✓ Grid Tabel Terkunci (${shapeLabel} • Auto-Snap)`
      : `Kalibrasi Fleksibel (${shapeLabel} • seret 4 sudut/sisi biru)`;
  }
}

/**
 * Helper: point-in-quadrilateral check (for panning the whole calibration frame by dragging inside).
 */
function isPointInsideQuad(px, py, quad) {
  const poly = [quad.tl, quad.tr, quad.br, quad.bl];
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y;
    const xj = poly[j].x, yj = poly[j].y;
    const intersect = (yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Interactive 4-corner (perspective/skew), 4-edge midpoint, and inside-quad pan dragging
 * on the preview canvas for Flexible Calibration mode.
 */
function setupCalibrationCanvasDrag() {
  const getPointerInfo = (evt) => {
    const rect = els.previewCanvas.getBoundingClientRect();
    const xPx = evt.clientX - rect.left;
    const yPx = evt.clientY - rect.top;
    const xPct = (xPx / Math.max(1, rect.width)) * 100;
    const yPct = (yPx / Math.max(1, rect.height)) * 100;
    return { xPx, yPx, xPct, yPct, width: rect.width, height: rect.height };
  };

  const hitTestHandle = (cal, ptr) => {
    const toPx = (c) => ({ x: (c.x / 100) * ptr.width, y: (c.y / 100) * ptr.height });
    const qPx = {
      tl: toPx(cal.corners.tl),
      tr: toPx(cal.corners.tr),
      bl: toPx(cal.corners.bl),
      br: toPx(cal.corners.br),
    };

    // Priority 1: 4 Corner handles (15px display radius — crisp on any aspect ratio!)
    const corners = [
      { id: 'tl', pt: qPx.tl },
      { id: 'tr', pt: qPx.tr },
      { id: 'bl', pt: qPx.bl },
      { id: 'br', pt: qPx.br },
    ];
    for (const h of corners) {
      if (Math.hypot(h.pt.x - ptr.xPx, h.pt.y - ptr.yPx) <= 15) return h.id;
    }

    // Priority 2: 4 Edge midpoint handles (13px radius)
    const edges = [
      { id: 't', x: (qPx.tl.x + qPx.tr.x) / 2, y: (qPx.tl.y + qPx.tr.y) / 2 },
      { id: 'b', x: (qPx.bl.x + qPx.br.x) / 2, y: (qPx.bl.y + qPx.br.y) / 2 },
      { id: 'l', x: (qPx.tl.x + qPx.bl.x) / 2, y: (qPx.tl.y + qPx.bl.y) / 2 },
      { id: 'r', x: (qPx.tr.x + qPx.br.x) / 2, y: (qPx.tr.y + qPx.br.y) / 2 },
    ];
    for (const e of edges) {
      if (Math.hypot(e.x - ptr.xPx, e.y - ptr.yPx) <= 13) return e.id;
    }

    // Priority 3: Inside quad -> pan entire grid
    if (isPointInsideQuad(ptr.xPx, ptr.yPx, qPx)) {
      return 'move';
    }
    return null;
  };

  const cursorForHandle = (id, isDragging) => {
    if (id === 'tl' || id === 'br') return 'nwse-resize';
    if (id === 'tr' || id === 'bl') return 'nesw-resize';
    if (id === 't' || id === 'b') return 'ns-resize';
    if (id === 'l' || id === 'r') return 'ew-resize';
    if (id === 'move') return isDragging ? 'grabbing' : 'grab';
    return 'crosshair';
  };

  const clampPct = (v) => Math.max(0.2, Math.min(99.8, Number(v.toFixed(2))));

  els.previewCanvas.addEventListener('pointerdown', (evt) => {
    const exam = getActiveExam();
    if (!exam || exam.scanMode !== 'manual') return;
    exam.manualCalibration = normalizeManualCalibration(exam.manualCalibration, exam.numQuestions);
    const cal = exam.manualCalibration;
    const ptr = getPointerInfo(evt);
    const hit = hitTestHandle(cal, ptr);
    if (hit) {
      dragHandle = hit;
      dragStartPointer = { xPct: ptr.xPct, yPct: ptr.yPct };
      dragStartCorners = {
        tl: { ...cal.corners.tl },
        tr: { ...cal.corners.tr },
        bl: { ...cal.corners.bl },
        br: { ...cal.corners.br },
      };
      els.previewCanvas.style.cursor = cursorForHandle(hit, true);
      els.previewCanvas.setPointerCapture(evt.pointerId);
      renderScanPreview();
    }
  });

  els.previewCanvas.addEventListener('pointermove', (evt) => {
    const exam = getActiveExam();
    if (!exam || exam.scanMode !== 'manual') return;
    const cal = normalizeManualCalibration(exam.manualCalibration, exam.numQuestions);
    const ptr = getPointerInfo(evt);

    if (!dragHandle) {
      const hover = hitTestHandle(cal, ptr);
      els.previewCanvas.style.cursor = cursorForHandle(hover, false);
      return;
    }

    const start = dragStartCorners;
    const dx = ptr.xPct - dragStartPointer.xPct;
    const dy = ptr.yPct - dragStartPointer.yPct;
    const keepRect = Boolean(cal.lockRect || evt.shiftKey);
    const next = {
      tl: { ...start.tl },
      tr: { ...start.tr },
      bl: { ...start.bl },
      br: { ...start.br },
    };

    if (dragHandle === 'move') {
      const xs = [start.tl.x, start.tr.x, start.bl.x, start.br.x];
      const ys = [start.tl.y, start.tr.y, start.bl.y, start.br.y];
      const minDx = 0.2 - Math.min(...xs);
      const maxDx = 99.8 - Math.max(...xs);
      const minDy = 0.2 - Math.min(...ys);
      const maxDy = 99.8 - Math.max(...ys);
      const cdx = Math.max(minDx, Math.min(maxDx, dx));
      const cdy = Math.max(minDy, Math.min(maxDy, dy));
      for (const k of ['tl', 'tr', 'bl', 'br']) {
        next[k].x = clampPct(start[k].x + cdx);
        next[k].y = clampPct(start[k].y + cdy);
      }
    } else if (dragHandle === 't') {
      const maxTop = Math.min(start.bl.y, start.br.y) - 6;
      const clampedDy = Math.max(0.2 - Math.min(start.tl.y, start.tr.y), Math.min(maxTop - Math.max(start.tl.y, start.tr.y), dy));
      next.tl.y = clampPct(start.tl.y + clampedDy);
      next.tr.y = clampPct(start.tr.y + clampedDy);
    } else if (dragHandle === 'b') {
      const minBot = Math.max(start.tl.y, start.tr.y) + 6;
      const clampedDy = Math.max(minBot - Math.min(start.bl.y, start.br.y), Math.min(99.8 - Math.max(start.bl.y, start.br.y), dy));
      next.bl.y = clampPct(start.bl.y + clampedDy);
      next.br.y = clampPct(start.br.y + clampedDy);
    } else if (dragHandle === 'l') {
      const maxLeft = Math.min(start.tr.x, start.br.x) - 6;
      const clampedDx = Math.max(0.2 - Math.min(start.tl.x, start.bl.x), Math.min(maxLeft - Math.max(start.tl.x, start.bl.x), dx));
      next.tl.x = clampPct(start.tl.x + clampedDx);
      next.bl.x = clampPct(start.bl.x + clampedDx);
    } else if (dragHandle === 'r') {
      const minRight = Math.max(start.tl.x, start.bl.x) + 6;
      const clampedDx = Math.max(minRight - Math.min(start.tr.x, start.br.x), Math.min(99.8 - Math.max(start.tr.x, start.br.x), dx));
      next.tr.x = clampPct(start.tr.x + clampedDx);
      next.br.x = clampPct(start.br.x + clampedDx);
    } else if (['tl', 'tr', 'bl', 'br'].includes(dragHandle)) {
      const cx = clampPct(ptr.xPct);
      const cy = clampPct(ptr.yPct);

      if (keepRect) {
        const curL = dragHandle === 'tl' || dragHandle === 'bl' ? Math.min(start.tr.x - 6, cx) : start.tl.x;
        const curR = dragHandle === 'tr' || dragHandle === 'br' ? Math.max(start.tl.x + 6, cx) : start.tr.x;
        const curT = dragHandle === 'tl' || dragHandle === 'tr' ? Math.min(start.bl.y - 6, cy) : start.tl.y;
        const curB = dragHandle === 'bl' || dragHandle === 'br' ? Math.max(start.tl.y + 6, cy) : start.bl.y;
        next.tl = { x: clampPct(curL), y: clampPct(curT) };
        next.tr = { x: clampPct(curR), y: clampPct(curT) };
        next.bl = { x: clampPct(curL), y: clampPct(curB) };
        next.br = { x: clampPct(curR), y: clampPct(curB) };
      } else {
        // Free independent corner movement (perspective / skew correction!)
        if (dragHandle === 'tl') {
          next.tl.x = clampPct(Math.min(start.tr.x - 6, cx));
          next.tl.y = clampPct(Math.min(start.bl.y - 6, cy));
        } else if (dragHandle === 'tr') {
          next.tr.x = clampPct(Math.max(start.tl.x + 6, cx));
          next.tr.y = clampPct(Math.min(start.br.y - 6, cy));
        } else if (dragHandle === 'bl') {
          next.bl.x = clampPct(Math.min(start.br.x - 6, cx));
          next.bl.y = clampPct(Math.max(start.tl.y + 6, cy));
        } else if (dragHandle === 'br') {
          next.br.x = clampPct(Math.max(start.bl.x + 6, cx));
          next.br.y = clampPct(Math.max(start.tr.y + 6, cy));
        }
      }
    }

    const synced = cornersToBoundsPct(next);
    cal.corners = next;
    cal.topPct = synced.topPct;
    cal.bottomPct = synced.bottomPct;
    cal.leftPct = synced.leftPct;
    cal.rightPct = synced.rightPct;
    exam.manualCalibration = cal;

    syncScanSettingsUI();

    // Live-update active preview page immediately while dragging (skip outer drift so frame tracks cursor smoothly)
    const scannedList = getScannedStudentsOfActiveExam();
    const activeStudent = scannedList[previewPageIdx];
    if (activeStudent) {
      const cached = scanRuntimeCache.get(activeStudent.id);
      if (cached) {
        cached.scanResult = scanPageCanvas(cached.canvas, {
          numQuestions: exam.numQuestions,
          mode: 'manual',
          sensitivity: exam.sensitivity,
          manualCalibration: cal,
          skipOuterDrift: true,
        });
        activeStudent.answers = [...cached.scanResult.answers];
        Object.assign(activeStudent, gradeAnswers(activeStudent.answers, exam.answerKey, exam.numQuestions));
      }
    }
    renderScanPreview();
  });

  const endDrag = () => {
    if (!dragHandle) return;
    dragHandle = null;
    dragStartPointer = null;
    dragStartCorners = null;
    els.previewCanvas.style.cursor = 'crosshair';
    rescanLoadedPages(true, false);
  };
  els.previewCanvas.addEventListener('pointerup', endDrag);
  els.previewCanvas.addEventListener('pointercancel', endDrag);
}

// ============================================================================
// TAB 3: Results Table, KPIs, Item Analysis, & Student Edit/Delete CRUD
// ============================================================================

function renderResultsTab() {
  const exam = getActiveExam();
  if (!exam) return;

  const stats = computeClassStats(exam);

  // KPI cards
  els.kpiCount.textContent = `${stats.count} / ${MAX_STUDENTS}`;
  els.kpiNeedReview.textContent =
    stats.needReviewCount > 0
      ? `${stats.needReviewCount} siswa perlu tinjauan`
      : 'Semua lembar bersih';
  els.kpiAvg.textContent = stats.count > 0 ? stats.avg.toFixed(1) : '0.0';
  els.kpiKkmLabel.textContent = `KKM: ${exam.kkm} • Mapel: ${exam.subject}`;
  els.kpiMinMax.textContent =
    stats.count > 0 ? `${stats.max.toFixed(1)} / ${stats.min.toFixed(1)}` : '—';
  els.kpiPassRate.textContent = `${stats.passRate}%`;
  els.kpiPassCounts.textContent = `${stats.passCount} tuntas • ${stats.failCount} remedial`;

  els.resultsMetaSubtitle.textContent = `${exam.title} • Guru: ${exam.teacher} • Mapel: ${exam.subject} (${exam.numQuestions} soal A–E)`;

  // Filter & sort students
  const query = els.inputSearchStudent.value.trim().toLowerCase();
  const statusFilter = els.selectFilterStatus.value;
  const sortMode = els.selectSortStudents.value;

  let list = [...exam.students];

  if (query) {
    list = list.filter(
      (s) =>
        (s.name || '').toLowerCase().includes(query) ||
        String(s.absen || '').includes(query)
    );
  }

  if (statusFilter === 'pass') {
    list = list.filter((s) => s.score >= exam.kkm);
  } else if (statusFilter === 'fail') {
    list = list.filter((s) => s.score < exam.kkm);
  } else if (statusFilter === 'review') {
    list = list.filter((s) => s.multiple > 0 || s.blank > 0);
  }

  list.sort((a, b) => {
    if (sortMode === 'score-desc') return b.score - a.score || (a.absen || 0) - (b.absen || 0);
    if (sortMode === 'score-asc') return a.score - b.score || (a.absen || 0) - (b.absen || 0);
    if (sortMode === 'name-asc') return (a.name || '').localeCompare(b.name || '', 'id');
    return (a.absen || 0) - (b.absen || 0);
  });

  if (list.length === 0) {
    els.studentsTbody.innerHTML = `
      <tr class="empty-table-row">
        <td colspan="8">
          ${
            exam.students.length === 0
              ? 'Belum ada data hasil koreksi siswa. Unggah scan PDF di Langkah 2 atau klik "Tambah Manual".'
              : 'Tidak ada siswa yang cocok dengan filter pencarian.'
          }
        </td>
      </tr>
    `;
  } else {
    els.studentsTbody.innerHTML = list
      .map((st) => {
        const isPass = st.score >= exam.kkm;
        const needsReview = st.multiple > 0;
        const hasScan = scanRuntimeCache.has(st.id);
        const sourceNote = st.sourceFile
          ? `${st.sourceFile} (Hal. ${st.sourcePage})${st.editedManually ? ' • Diedit' : ''}`
          : st.editedManually
            ? 'Input / Edit Manual'
            : 'Input Manual';

        return `
          <tr>
            <td class="col-absen"><span class="absen-pill">${String(st.absen || 0).padStart(2, '0')}</span></td>
            <td>
              <div class="student-name-cell">
                ${escapeHtml(st.name || 'Tanpa Nama')}
                <span class="student-source-sub">${escapeHtml(sourceNote)}</span>
              </div>
            </td>
            <td class="col-num"><strong>${st.correct}</strong></td>
            <td class="col-num">${st.wrong}</td>
            <td class="col-num">${st.blank}${st.multiple > 0 ? ` / <strong class="text-danger">${st.multiple}</strong>` : ''}</td>
            <td class="col-num">
              <span class="score-badge ${isPass ? 'pass' : 'fail'}">${st.score.toFixed(1)}</span>
            </td>
            <td>
              <span class="pill-status ${isPass ? 'pass' : 'fail'}">${isPass ? 'Tuntas' : 'Remedial'}</span>
              ${needsReview ? `<span class="pill-status review" title="Ada ${st.multiple} soal ganda">Cek (${st.multiple})</span>` : ''}
            </td>
            <td class="col-actions">
              <div class="btn-group">
                <button type="button" class="btn btn-outline btn-xs" data-action="edit-student" data-id="${st.id}">
                  ${hasScan ? 'Lihat / Edit' : 'Edit'}
                </button>
                <button type="button" class="btn btn-ghost btn-xs text-danger" data-action="delete-student" data-id="${st.id}">
                  Hapus
                </button>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  // Item analysis
  const analysis = computeItemAnalysis(exam);
  if (analysis.length > 0) {
    els.itemAnalysisCard.hidden = false;
    els.itemAnalysisGrid.innerHTML = analysis
      .map((item) => {
        const tier = item.pct >= 75 ? 'high' : item.pct >= 50 ? 'mid' : 'low';
        return `
          <div class="analysis-item" title="Soal ${item.number} (Kunci ${item.key}): ${item.correctCount} dari ${item.total} siswa benar">
            <div class="analysis-top">
              <strong>#${String(item.number).padStart(2, '0')} (${item.key})</strong>
              <span>${item.pct}%</span>
            </div>
            <div class="analysis-bar-track">
              <div class="analysis-bar-fill ${tier}" style="width: ${item.pct}%"></div>
            </div>
          </div>
        `;
      })
      .join('');
  } else {
    els.itemAnalysisCard.hidden = true;
  }
}

function handleAddManualStudent() {
  const exam = getActiveExam();
  if (!exam) return;
  if (exam.students.length >= MAX_STUDENTS) {
    showToast(`Batas maksimal ${MAX_STUDENTS} siswa sudah tercapai!`, 'warning');
    return;
  }

  const absen = getNextAvailableAbsen(exam.students);
  const blankAnswers = Array(exam.numQuestions).fill('');
  const g = gradeAnswers(blankAnswers, exam.answerKey, exam.numQuestions);

  const newStudent = {
    id: generateId('stu'),
    absen,
    name: `Siswa ${String(absen).padStart(2, '0')}`,
    sourceFile: '',
    sourcePage: 0,
    answers: blankAnswers,
    ...g,
    editedManually: true,
  };

  exam.students.push(newStudent);
  persist();
  renderAll();
  openStudentModal(newStudent.id);
}

async function handleDeleteStudent(studentId) {
  const exam = getActiveExam();
  if (!exam) return;
  const target = exam.students.find((s) => s.id === studentId);
  if (!target) return;

  const ok = await openConfirm({
    title: 'Hapus Data Siswa?',
    message: `Hapus hasil koreksi atas nama "${target.name}" (Absen ${target.absen})?`,
    okLabel: 'Ya, Hapus',
    danger: true,
  });
  if (!ok) return;

  exam.students = exam.students.filter((s) => s.id !== studentId);
  scanRuntimeCache.delete(studentId);

  if (modalStudentId === studentId) {
    closeStudentModal();
  }

  persist();
  renderAll();
  showToast(`Data siswa "${target.name}" berhasil dihapus.`, 'info');
}

async function handleClearAllStudents() {
  const exam = getActiveExam();
  if (!exam || exam.students.length === 0) return;

  const ok = await openConfirm({
    title: 'Hapus Semua Data Siswa?',
    message: `Seluruh ${exam.students.length} hasil koreksi siswa pada ujian "${exam.title}" akan dihapus. Kunci jawaban tetap tersimpan.`,
    okLabel: 'Hapus Semua',
    danger: true,
  });
  if (!ok) return;

  for (const st of exam.students) {
    scanRuntimeCache.delete(st.id);
  }
  exam.students = [];
  previewPageIdx = 0;

  persist();
  renderAll();
  showToast('Seluruh hasil koreksi siswa pada ujian ini telah dibersihkan.', 'info');
}

// ============================================================================
// Student Inspection & Edit Modal
// ============================================================================

function openStudentModal(studentId) {
  const exam = getActiveExam();
  if (!exam) return;
  const student = exam.students.find((s) => s.id === studentId);
  if (!student) return;

  modalStudentId = student.id;
  modalAnswersDraft = Array.from({ length: exam.numQuestions }, (_, i) => student.answers?.[i] || '');
  modalZoom = 1.0;
  modalShowOverlay = true;

  els.studentModalTitle.textContent = `Inspeksi & Edit — ${student.name}`;
  els.studentModalSubtitle.textContent = `${exam.subject} • ${exam.title} (KKM ${exam.kkm})`;
  els.modalStudentAbsen.value = student.absen || 1;
  els.modalStudentName.value = student.name || '';
  els.btnToggleOverlay.textContent = 'Sembunyikan Overlay';
  els.btnZoomReset.textContent = '100%';

  const cached = scanRuntimeCache.get(student.id);
  els.modalScanSource.textContent = student.sourceFile
    ? `Sumber: ${student.sourceFile} (Hal. ${student.sourcePage})`
    : 'Sumber: Input Manual';

  els.modalStudentCanvas.hidden = !cached;
  els.modalNoImage.hidden = Boolean(cached);

  renderModalCanvas();
  renderModalAnswersAndScore();
  els.studentModal.hidden = false;
}

function closeStudentModal() {
  els.studentModal.hidden = true;
  modalStudentId = null;
}

function renderModalCanvas() {
  const exam = getActiveExam();
  const cached = scanRuntimeCache.get(modalStudentId);
  if (!exam || !cached) return;

  const src = cached.canvas;
  const baseScale = Math.min(1, 620 / src.width);
  const scale = baseScale * modalZoom;
  const outW = Math.round(src.width * scale);
  const outH = Math.round(src.height * scale);

  const canvas = els.modalStudentCanvas;
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(src, 0, 0, outW, outH);

  drawVerificationOverlay(ctx, cached.scanResult, {
    answerKey: exam.answerKey,
    overrideAnswers: modalAnswersDraft,
    showOverlay: modalShowOverlay,
    mode: exam.scanMode,
    manualCalibration: exam.manualCalibration,
    scaleX: scale,
    scaleY: scale,
    interactiveHandles: false,
  });
}

function renderModalAnswersAndScore() {
  const exam = getActiveExam();
  if (!exam) return;

  const g = gradeAnswers(modalAnswersDraft, exam.answerKey, exam.numQuestions);
  const isPass = g.score >= exam.kkm;

  els.modalLiveScore.innerHTML = `
    <div class="live-stat-item"><span>Benar</span><strong style="color:var(--success)">${g.correct}</strong></div>
    <div class="live-stat-item"><span>Salah</span><strong style="color:var(--danger)">${g.wrong}</strong></div>
    <div class="live-stat-item"><span>Ksg / Gnd</span><strong>${g.blank} / ${g.multiple}</strong></div>
    <div class="live-stat-item"><span>Nilai</span><strong style="color:${isPass ? 'var(--success)' : 'var(--danger)'}">${g.score.toFixed(1)}</strong></div>
  `;

  els.modalAnswersList.innerHTML = modalAnswersDraft
    .map((ans, idx) => {
      const qNum = idx + 1;
      const key = exam.answerKey[idx] || '';
      let rowCls = '';
      if (ans === 'MULTI') rowCls = 'is-doubt';
      else if (ans && key) rowCls = ans === key ? 'is-correct' : 'is-wrong';

      const optBtns = OPTIONS.map((opt) => {
        let btnCls = 'opt-box sm';
        if (ans === opt) {
          btnCls += ' selected';
          if (key) {
            btnCls += opt === key ? ' correct-pick' : ' wrong-pick';
          }
        }
        return `<button type="button" class="${btnCls}" data-modal-qidx="${idx}" data-modal-opt="${opt}">${opt}</button>`;
      }).join('');

      return `
        <div class="student-ans-row ${rowCls}">
          <div class="ans-meta">
            <span class="key-num">${String(qNum).padStart(2, '0')}.</span>
            <span class="ans-key-chip" title="Kunci Jawaban">Kunci: ${key || '-'}</span>
            ${ans === 'MULTI' ? '<span class="ans-flag">GANDA!</span>' : ''}
          </div>
          <div class="opt-boxes">${optBtns}</div>
        </div>
      `;
    })
    .join('');
}

function handleSaveStudentModal() {
  const exam = getActiveExam();
  if (!exam || !modalStudentId) return;
  const student = exam.students.find((s) => s.id === modalStudentId);
  if (!student) return;

  const newAbsen = Math.max(1, Math.min(MAX_STUDENTS, Number(els.modalStudentAbsen.value) || 1));
  const newName = els.modalStudentName.value.trim() || `Siswa ${String(newAbsen).padStart(2, '0')}`;

  student.absen = newAbsen;
  student.name = newName;
  student.answers = [...modalAnswersDraft];
  student.editedManually = true;
  Object.assign(student, gradeAnswers(student.answers, exam.answerKey, exam.numQuestions));

  persist();
  closeStudentModal();
  renderAll();
  showToast(`Data & jawaban "${student.name}" berhasil disimpan.`, 'success');
}

// ============================================================================
// Master Render & Event Wiring
// ============================================================================

function renderAll() {
  renderContextBar();
  renderSavedExamsList();
  if (currentTab === 'scan') {
    syncScanSettingsUI();
    renderScanPreview();
  }
  if (currentTab === 'results') {
    renderResultsTab();
  }
}

function bindEvents() {
  // Top navigation tabs
  els.tabBtns.forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Logout Google
  els.btnLogout.addEventListener('click', handleLogout);

  // Backup Export / Import JSON
  els.btnBackupExport.addEventListener('click', () => {
    const blob = exportStateAsJsonBlob(appState);
    triggerBlobDownload(blob, `Backup_TeKo_${todayISO()}.json`);
    showToast('File backup JSON berhasil diunduh.', 'success');
  });

  els.inputBackupImport.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      if (!data || !Array.isArray(data.exams) || data.exams.length === 0) {
        throw new Error('Format file backup JSON tidak valid.');
      }
      appState = {
        exams: data.exams.map((ex) => {
          const copy = {
            ...ex,
            numQuestions: Math.max(1, Math.min(50, Number(ex.numQuestions) || 20)),
            manualCalibration: normalizeManualCalibration(ex.manualCalibration, ex.numQuestions),
            students: Array.isArray(ex.students) ? ex.students.slice(0, MAX_STUDENTS) : [],
          };
          regradeExamStudents(copy);
          return copy;
        }),
        activeExamId: data.activeExamId || data.exams[0].id,
        customPresets: Array.isArray(data.customPresets) ? data.customPresets : appState.customPresets || [],
      };
      scanRuntimeCache.clear();
      persist();
      loadExamIntoForm(getActiveExam(), true);
      renderAll();
      showToast(`Berhasil mengimpor ${appState.exams.length} paket ujian dari backup.`, 'success');
    } catch (err) {
      showToast(err.message || 'Gagal membaca file backup JSON.', 'error');
    }
  });

  // Saved exams list click (select / edit / delete)
  els.savedExamsList.addEventListener('click', (e) => {
    const actionBtn = e.target.closest('button[data-action]');
    if (actionBtn) {
      e.stopPropagation();
      const id = actionBtn.dataset.id;
      const action = actionBtn.dataset.action;
      if (action === 'edit-exam') {
        const exam = appState.exams.find((x) => x.id === id);
        if (exam) {
          appState.activeExamId = exam.id;
          persist();
          loadExamIntoForm(exam, true);
          renderAll();
          els.fieldExamTitle.focus();
        }
      } else if (action === 'delete-exam') {
        handleDeleteExam(id);
      }
      return;
    }

    const card = e.target.closest('.exam-item[data-exam-id]');
    if (card) {
      const exam = appState.exams.find((x) => x.id === card.dataset.examId);
      if (exam) {
        appState.activeExamId = exam.id;
        previewPageIdx = 0;
        selectedPresetId = '';
        persist();
        loadExamIntoForm(exam, true);
        renderAll();
      }
    }
  });

  // New exam button & cancel edit
  els.btnNewExam.addEventListener('click', () => {
    loadExamIntoForm(null, false);
    els.fieldExamTitle.focus();
  });

  els.btnCancelEdit.addEventListener('click', () => {
    const active = getActiveExam();
    if (active) loadExamIntoForm(active, true);
  });

  // Exam form submission
  els.examForm.addEventListener('submit', handleExamFormSubmit);

  // Question count input & quick pills
  els.fieldNumQuestions.addEventListener('change', () => {
    resizeKeyDraft(els.fieldNumQuestions.value);
  });

  els.quickPills.forEach((btn) => {
    btn.addEventListener('click', () => resizeKeyDraft(btn.dataset.qcount));
  });

  // Answer key vertical column format toggle (5 or 10 rows downward)
  els.keyFormatBtns.forEach((btn) => {
    btn.addEventListener('click', () => setKeyRowsPerCol(btn.dataset.keyRows));
  });

  // Interactive Answer Key grid clicks
  els.answerKeyGrid.addEventListener('click', (e) => {
    const btn = e.target.closest('.opt-box[data-qidx]');
    if (!btn) return;
    const idx = Number(btn.dataset.qidx);
    const opt = btn.dataset.opt;
    editorKeyDraft[idx] = editorKeyDraft[idx] === opt ? '' : opt;
    renderAnswerKeyGrid();
  });

  // Quick paste answer key parser
  els.btnApplyQuickKey.addEventListener('click', () => {
    const raw = els.inputQuickKey.value.toUpperCase();
    const letters = raw.match(/[A-E]/g) || [];
    if (letters.length === 0) {
      showToast('Tidak ditemukan huruf A sampai E pada teks yang ditempel.', 'warning');
      return;
    }
    for (let i = 0; i < editorKeyDraft.length && i < letters.length; i++) {
      editorKeyDraft[i] = letters[i];
    }
    renderAnswerKeyGrid();
    showToast(`${Math.min(editorKeyDraft.length, letters.length)} kunci jawaban berhasil diterapkan!`, 'success');
  });

  els.btnKeyRandom.addEventListener('click', () => {
    editorKeyDraft = editorKeyDraft.map(() => OPTIONS[Math.floor(Math.random() * OPTIONS.length)]);
    renderAnswerKeyGrid();
    showToast('Kunci contoh acak (A–E) telah diisi.', 'info');
  });

  els.btnKeyClear.addEventListener('click', () => {
    editorKeyDraft = editorKeyDraft.map(() => '');
    renderAnswerKeyGrid();
  });

  // Download printable LJK PDF
  els.btnDownloadLjk.addEventListener('click', async () => {
    const active = getActiveExam();
    const previewExam = {
      title: els.fieldExamTitle.value.trim() || active?.title || 'Ujian Pilihan Ganda',
      teacher: els.fieldTeacher.value.trim() || active?.teacher || '-',
      subject: els.fieldSubject.value.trim() || active?.subject || 'Umum',
      className: els.fieldClass.value.trim() || active?.className || '',
      date: els.fieldDate.value || active?.date || todayISO(),
      numQuestions: Math.max(1, Math.min(50, Number(els.fieldNumQuestions.value) || active?.numQuestions || 20)),
    };
    const origHtml = els.btnDownloadLjk.innerHTML;
    els.btnDownloadLjk.disabled = true;
    els.btnDownloadLjk.textContent = 'Menyiapkan PDF...';
    try {
      const fileName = await downloadPrintableLJK(previewExam);
      showToast(`Template LJK siap cetak diunduh: ${fileName}`, 'success');
    } catch (err) {
      showToast(err.message || 'Gagal membuat PDF template LJK.', 'error');
    } finally {
      els.btnDownloadLjk.disabled = false;
      els.btnDownloadLjk.innerHTML = origHtml;
    }
  });

  els.btnGotoScan.addEventListener('click', () => switchTab('scan'));

  // TAB 2: Dropzone & PDF Upload
  els.dropzone.addEventListener('click', (e) => {
    if (e.target.closest('#btn-generate-demo-pdf')) return;
    els.inputPdfFiles.click();
  });

  els.dropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      els.inputPdfFiles.click();
    }
  });

  els.dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    els.dropzone.classList.add('dragover');
  });

  els.dropzone.addEventListener('dragleave', () => {
    els.dropzone.classList.remove('dragover');
  });

  els.dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    els.dropzone.classList.remove('dragover');
    if (e.dataTransfer?.files?.length) {
      processPdfFiles(e.dataTransfer.files);
    }
  });

  els.inputPdfFiles.addEventListener('change', (e) => {
    if (e.target.files?.length) {
      processPdfFiles(e.target.files);
    }
    e.target.value = '';
  });

  // Demo simulated scanned PDF generator (tests real end-to-end PDF -> OMR pipeline!)
  els.btnGenerateDemoPdf.addEventListener('click', async (e) => {
    e.stopPropagation();
    const exam = getActiveExam();
    if (!exam) {
      showToast('Simpan paket ujian terlebih dahulu.', 'warning');
      return;
    }
    els.btnGenerateDemoPdf.disabled = true;
    try {
      setScanProgress(true, 'Membuat PDF scan simulasi (5 lembar siswa bertanda silang X)...', 8);
      // Force auto mode since simulated scan uses our fiducial template
      els.selectScanMode.value = 'auto';
      exam.scanMode = 'auto';
      syncScanSettingsUI();

      const { file, specs } = await generateSimulatedScanPdf(exam, 5);
      await processPdfFiles([file], specs);
    } catch (err) {
      setScanProgress(false);
      showToast(err.message || 'Gagal membuat PDF simulasi.', 'error');
    } finally {
      els.btnGenerateDemoPdf.disabled = false;
    }
  });

  // OMR Settings Controls
  els.selectScanMode.addEventListener('change', () => {
    const exam = getActiveExam();
    if (!exam) return;
    exam.scanMode = els.selectScanMode.value;
    syncScanSettingsUI();
    rescanLoadedPages(true);
  });

  els.rangeSensitivity.addEventListener('input', () => {
    const val = Number(els.rangeSensitivity.value);
    updateSensitivityLabel(val);
    const exam = getActiveExam();
    if (exam) {
      exam.sensitivity = val;
      rescanLoadedPages(true);
    }
  });

  // Flexible calibration controls (structure & smart toggles preserve 4 skewed corners!)
  const calStructureInputs = [
    els.calCols,
    els.calRowsPerCol,
    els.calOptionCount,
    els.calNumberingOrder,
    els.calNumCol,
    els.calColGap,
    els.calBoxScaleX,
    els.calBoxScaleY,
    els.calAutoSnap,
    els.calLetterFilter,
    els.calLockRect,
  ];
  calStructureInputs.forEach((inp) => {
    inp.addEventListener('change', () => {
      const exam = getActiveExam();
      if (!exam) return;
      exam.manualCalibration = readManualCalFromInputs(exam.manualCalibration, false);
      if (els.calLockRect.checked) {
        const c = exam.manualCalibration;
        c.corners = {
          tl: { x: c.leftPct, y: c.topPct },
          tr: { x: c.rightPct, y: c.topPct },
          bl: { x: c.leftPct, y: c.bottomPct },
          br: { x: c.rightPct, y: c.bottomPct },
        };
      }
      syncScanSettingsUI();
      rescanLoadedPages(true, false);
    });
  });

  // Numeric edge-bounds inputs shift the 4 corners smoothly
  const calBoundInputs = [els.calTop, els.calBottom, els.calLeft, els.calRight];
  calBoundInputs.forEach((inp) => {
    inp.addEventListener('change', () => {
      const exam = getActiveExam();
      if (!exam) return;
      exam.manualCalibration = readManualCalFromInputs(exam.manualCalibration, true);
      syncScanSettingsUI();
      rescanLoadedPages(true, false);
    });
  });

  els.btnSquareCorners.addEventListener('click', () => {
    const exam = getActiveExam();
    if (!exam) return;
    const c = normalizeManualCalibration(exam.manualCalibration, exam.numQuestions);
    c.corners = {
      tl: { x: c.leftPct, y: c.topPct },
      tr: { x: c.rightPct, y: c.topPct },
      bl: { x: c.leftPct, y: c.bottomPct },
      br: { x: c.rightPct, y: c.bottomPct },
    };
    exam.manualCalibration = c;
    syncScanSettingsUI();
    rescanLoadedPages(true, false);
    showToast('Keempat sudut bingkai diluruskan menjadi persegi.', 'info');
  });

  els.btnAutoDetectGrid.addEventListener('click', handleAutoDetectGrid);

  els.calPresetSelect.addEventListener('change', () => {
    handleApplyPresetSelection(els.calPresetSelect.value);
  });

  els.btnToggleSavePreset.addEventListener('click', () => {
    const show = els.calSavePresetRow.hidden;
    els.calSavePresetRow.hidden = !show;
    if (show) {
      const exam = getActiveExam();
      const cal = normalizeManualCalibration(exam?.manualCalibration, exam?.numQuestions || 20);
      const rLabel = cal.rowsPerCol > 0 ? cal.rowsPerCol : Math.ceil((exam?.numQuestions || 20) / cal.cols);
      els.inputCalPresetName.value = `LJK ${cal.cols}×${rLabel} Custom`;
      els.inputCalPresetName.focus();
      els.inputCalPresetName.select();
    }
  });

  els.btnConfirmSavePreset.addEventListener('click', handleSaveCustomPreset);
  els.btnCancelSavePreset.addEventListener('click', () => {
    els.calSavePresetRow.hidden = true;
    els.inputCalPresetName.value = '';
  });
  els.inputCalPresetName.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleSaveCustomPreset();
    } else if (e.key === 'Escape') {
      els.calSavePresetRow.hidden = true;
    }
  });

  els.btnDeleteCalPreset.addEventListener('click', handleDeleteCustomPreset);

  els.btnResetCal.addEventListener('click', () => {
    const exam = getActiveExam();
    if (!exam) return;
    exam.manualCalibration = getDefaultManualCalibration(exam.numQuestions);
    selectedPresetId = '';
    syncScanSettingsUI();
    rescanLoadedPages(true, false);
    showToast('Posisi kalibrasi dikembalikan ke default.', 'info');
  });

  els.btnRescanAll.addEventListener('click', () => rescanLoadedPages(false, true));
  els.btnGotoResults.addEventListener('click', () => switchTab('results'));

  els.btnPrevPage.addEventListener('click', () => {
    previewPageIdx = Math.max(0, previewPageIdx - 1);
    renderScanPreview();
  });
  els.btnNextPage.addEventListener('click', () => {
    const maxIdx = Math.max(0, getScannedStudentsOfActiveExam().length - 1);
    previewPageIdx = Math.min(maxIdx, previewPageIdx + 1);
    renderScanPreview();
  });

  setupCalibrationCanvasDrag();

  // TAB 3: Results & Student CRUD
  els.btnAddManualStudent.addEventListener('click', handleAddManualStudent);
  els.btnClearStudents.addEventListener('click', handleClearAllStudents);

  els.btnExportCsv.addEventListener('click', () => {
    const exam = getActiveExam();
    if (!exam || exam.students.length === 0) {
      showToast('Belum ada data siswa untuk diekspor.', 'warning');
      return;
    }
    const stats = computeClassStats(exam);
    const fileName = downloadExcelCsv(exam, stats);
    showToast(`Rekap Excel (CSV) diunduh: ${fileName}`, 'success');
  });

  els.btnExportReportPdf.addEventListener('click', async () => {
    const exam = getActiveExam();
    if (!exam || exam.students.length === 0) {
      showToast('Belum ada data siswa untuk dibuat laporan PDF.', 'warning');
      return;
    }
    els.btnExportReportPdf.disabled = true;
    try {
      const stats = computeClassStats(exam);
      const fileName = await downloadGradeReportPdf(exam, exam.students, stats);
      showToast(`Laporan Rekap PDF diunduh: ${fileName}`, 'success');
    } catch (err) {
      showToast(err.message || 'Gagal membuat laporan PDF.', 'error');
    } finally {
      els.btnExportReportPdf.disabled = false;
    }
  });

  els.inputSearchStudent.addEventListener('input', renderResultsTab);
  els.selectFilterStatus.addEventListener('change', renderResultsTab);
  els.selectSortStudents.addEventListener('change', renderResultsTab);

  els.studentsTbody.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const id = btn.dataset.id;
    if (btn.dataset.action === 'edit-student') {
      openStudentModal(id);
    } else if (btn.dataset.action === 'delete-student') {
      handleDeleteStudent(id);
    }
  });

  // Student Edit Modal events
  els.btnCloseStudentModal.addEventListener('click', closeStudentModal);
  els.btnModalCancelStudent.addEventListener('click', closeStudentModal);
  els.btnModalSaveStudent.addEventListener('click', handleSaveStudentModal);
  els.btnModalDeleteStudent.addEventListener('click', () => {
    if (modalStudentId) handleDeleteStudent(modalStudentId);
  });

  els.studentModal.addEventListener('click', (e) => {
    if (e.target === els.studentModal) closeStudentModal();
  });

  els.btnToggleOverlay.addEventListener('click', () => {
    modalShowOverlay = !modalShowOverlay;
    els.btnToggleOverlay.textContent = modalShowOverlay ? 'Sembunyikan Overlay' : 'Tampilkan Overlay';
    renderModalCanvas();
  });

  els.btnZoomIn.addEventListener('click', () => {
    modalZoom = Math.min(2.2, Number((modalZoom + 0.2).toFixed(2)));
    els.btnZoomReset.textContent = `${Math.round(modalZoom * 100)}%`;
    renderModalCanvas();
  });
  els.btnZoomOut.addEventListener('click', () => {
    modalZoom = Math.max(0.6, Number((modalZoom - 0.2).toFixed(2)));
    els.btnZoomReset.textContent = `${Math.round(modalZoom * 100)}%`;
    renderModalCanvas();
  });
  els.btnZoomReset.addEventListener('click', () => {
    modalZoom = 1.0;
    els.btnZoomReset.textContent = '100%';
    renderModalCanvas();
  });

  els.modalAnswersList.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-modal-qidx]');
    if (!btn) return;
    const idx = Number(btn.dataset.modalQidx);
    const opt = btn.dataset.modalOpt;
    modalAnswersDraft[idx] = modalAnswersDraft[idx] === opt ? '' : opt;
    renderModalAnswersAndScore();
    renderModalCanvas();
  });

  // Confirm Modal events
  els.btnConfirmClose.addEventListener('click', () => closeConfirm(false));
  els.btnConfirmCancel.addEventListener('click', () => closeConfirm(false));
  els.btnConfirmOk.addEventListener('click', () => closeConfirm(true));
  els.confirmModal.addEventListener('click', (e) => {
    if (e.target === els.confirmModal) closeConfirm(false);
  });

  // Escape key closes active modal
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!els.confirmModal.hidden) closeConfirm(false);
      else if (!els.studentModal.hidden) closeStudentModal();
    }
  });
}

// ============================================================================
// Authentication Gate & App Initialization
// ============================================================================

function showAuthError(msg) {
  if (!msg) {
    els.authErrorBox.hidden = true;
    els.authErrorBox.textContent = '';
    return;
  }
  els.authErrorBox.textContent = msg;
  els.authErrorBox.hidden = false;
}

function renderUserProfileHeader(user) {
  if (!user) {
    els.userProfileChip.hidden = true;
    return;
  }
  els.userProfileChip.hidden = false;
  els.userProfileName.textContent = user.name || 'Guru';
  els.userProfileEmail.textContent = user.email || '';
  els.userProfileChip.title = `${user.name || ''} (${user.email || ''})`;

  const initials = getUserInitials(user.name, user.email);
  els.userAvatarFallback.textContent = initials;

  if (user.picture) {
    els.userAvatarImg.src = user.picture;
    els.userAvatarImg.hidden = false;
    els.userAvatarFallback.hidden = true;
    els.userAvatarImg.onerror = () => {
      els.userAvatarImg.hidden = true;
      els.userAvatarFallback.hidden = false;
    };
  } else {
    els.userAvatarImg.hidden = true;
    els.userAvatarFallback.hidden = false;
  }
}

function enterAuthenticatedApp(user) {
  currentUser = user;
  appState = loadState(user);
  scanRuntimeCache.clear();
  previewPageIdx = 0;

  renderUserProfileHeader(user);
  els.authScreen.hidden = true;
  els.appShell.hidden = false;

  const active = getActiveExam();
  if (active) {
    loadExamIntoForm(active, true);
  } else {
    loadExamIntoForm(null, false);
  }
  switchTab('setup');
  renderAll();
  showToast(`Selamat datang, ${user.name}!`, 'success');
}

async function showLoginGate() {
  currentUser = null;
  scanRuntimeCache.clear();
  closeStudentModal();
  els.appShell.hidden = true;
  els.authScreen.hidden = false;
  els.userProfileChip.hidden = true;
  els.authSigninWrap.hidden = true;
  els.authSetupNotice.hidden = true;
  showAuthError('');
  els.authLoadingText.textContent = 'Menyiapkan tombol Login Google...';
  els.authLoading.hidden = false;

  if (els.authOriginCode) {
    els.authOriginCode.textContent = window.location.origin;
  }

  const config = await fetchAuthConfig();
  if (!config.configured) {
    els.authLoading.hidden = true;
    els.authSetupNotice.hidden = false;
    if (!config.apiAvailable) {
      showAuthError(
        'Server API autentikasi (/api/auth/config) belum aktif di lingkungan lokal ini. Jalankan melalui Vercel (https://temankoreksi.vercel.app) dengan GOOGLE_CLIENT_ID terpasang.'
      );
    }
    return;
  }

  try {
    els.authLoading.hidden = true;
    els.authSigninWrap.hidden = false;
    await mountGoogleSignInButton({
      clientId: config.clientId,
      containerEl: els.googleSigninButton,
      onBusyChange: (busy) => {
        els.authLoadingText.textContent = 'Memverifikasi akun Google Anda...';
        els.authLoading.hidden = !busy;
        els.authSigninWrap.hidden = busy;
      },
      onSuccess: (user) => {
        showAuthError('');
        enterAuthenticatedApp(user);
      },
      onError: (msg) => {
        showAuthError(msg);
      },
    });
  } catch (err) {
    els.authLoading.hidden = true;
    els.authSigninWrap.hidden = true;
    showAuthError(err?.message || 'Gagal menampilkan tombol Login Google.');
  }
}

async function handleLogout() {
  const ok = await openConfirm({
    title: 'Keluar dari Akun Google?',
    message: `Anda akan keluar dari akun ${currentUser?.email || 'Google Anda'}. Data kunci jawaban dan nilai yang sudah disimpan tetap aman di browser ini.`,
    okLabel: 'Keluar',
    danger: false,
  });
  if (!ok) return;

  await logoutGoogleSession();
  await showLoginGate();
}

async function init() {
  if (!eventsBound) {
    bindEvents();
    eventsBound = true;
  }

  els.appShell.hidden = true;
  els.authScreen.hidden = false;
  els.authLoading.hidden = false;
  els.authLoadingText.textContent = 'Memeriksa sesi login Google...';

  const session = await fetchSessionUser();
  if (session.authenticated && session.user) {
    enterAuthenticatedApp(session.user);
    return;
  }

  await showLoginGate();
}

init();
