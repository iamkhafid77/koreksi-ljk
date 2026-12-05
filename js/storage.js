/**
 * Persistent LocalStorage State & Grading Math for TeKo — Teman Koreksi
 */

import {
  MAX_STUDENTS,
  OPTIONS,
  getDefaultManualCalibration,
  normalizeManualCalibration,
} from './template-spec.js';

const STORAGE_KEY = 'teko_teman_koreksi_v1';
const LEGACY_STORAGE_KEY = 'koreksiljk_state_v1';

export function generateId(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function todayISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Compute score and breakdown for a student's answer array against an answer key.
 */
export function gradeAnswers(answers, answerKey, numQuestions) {
  const count = Math.max(1, Number(numQuestions) || answerKey.length || 1);
  let correct = 0;
  let wrong = 0;
  let blank = 0;
  let multiple = 0;

  for (let i = 0; i < count; i++) {
    const ans = answers[i] || '';
    const key = answerKey[i] || '';

    if (ans === 'MULTI') {
      multiple++;
    } else if (!ans) {
      blank++;
    } else if (key && ans === key) {
      correct++;
    } else {
      wrong++;
    }
  }

  const score = Number(((correct / count) * 100).toFixed(1));
  return { correct, wrong, blank, multiple, score };
}

/**
 * Recalculate grades for every student inside an exam (e.g. after editing answer key or question count).
 */
export function regradeExamStudents(exam) {
  if (!exam || !Array.isArray(exam.students)) return;
  const n = exam.numQuestions;
  for (const st of exam.students) {
    // Resize answers array cleanly if question count changed
    const normalized = Array.from({ length: n }, (_, i) => st.answers?.[i] || '');
    st.answers = normalized;
    const g = gradeAnswers(normalized, exam.answerKey, n);
    st.correct = g.correct;
    st.wrong = g.wrong;
    st.blank = g.blank;
    st.multiple = g.multiple;
    st.score = g.score;
  }
}

/**
 * Compute class-level KPI statistics.
 */
export function computeClassStats(exam) {
  const students = exam?.students || [];
  const kkm = Number(exam?.kkm ?? 75);
  const count = students.length;

  if (count === 0) {
    return {
      count: 0,
      avg: 0,
      min: null,
      max: null,
      passCount: 0,
      failCount: 0,
      passRate: 0,
      needReviewCount: 0,
    };
  }

  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  let passCount = 0;
  let needReviewCount = 0;

  for (const st of students) {
    sum += st.score;
    if (st.score < min) min = st.score;
    if (st.score > max) max = st.score;
    if (st.score >= kkm) passCount++;
    if (st.multiple > 0 || st.blank > 0) needReviewCount++;
  }

  return {
    count,
    avg: sum / count,
    min,
    max,
    passCount,
    failCount: count - passCount,
    passRate: Math.round((passCount / count) * 100),
    needReviewCount,
  };
}

/**
 * Compute per-question item analysis (percentage of students who answered each item correctly).
 */
export function computeItemAnalysis(exam) {
  const students = exam?.students || [];
  const n = exam?.numQuestions || 0;
  if (students.length === 0 || n === 0) return [];

  const result = [];
  for (let i = 0; i < n; i++) {
    const key = exam.answerKey?.[i] || '';
    let correctCount = 0;
    for (const st of students) {
      if (key && st.answers?.[i] === key) {
        correctCount++;
      }
    }
    const pct = Math.round((correctCount / students.length) * 100);
    result.push({
      number: i + 1,
      key: key || '-',
      correctCount,
      total: students.length,
      pct,
    });
  }
  return result;
}

/**
 * Create a helpful initial starter exam package so the user can explore right away.
 */
function createStarterExam(defaultTeacherName = '') {
  const sampleKey = [
    'A', 'C', 'B', 'D', 'E',
    'B', 'A', 'D', 'C', 'E',
    'C', 'E', 'A', 'B', 'D',
    'D', 'B', 'E', 'A', 'C',
  ];
  return {
    id: generateId('exam'),
    title: 'Penilaian Tengah Semester (Contoh)',
    teacher: defaultTeacherName || 'Budi Santoso, S.Pd.',
    subject: 'Matematika Wajib',
    className: 'XI IPA 1',
    date: todayISO(),
    numQuestions: 20,
    kkm: 75,
    answerKey: sampleKey,
    scanMode: 'auto',
    sensitivity: 0.09,
    manualCalibration: getDefaultManualCalibration(20),
    students: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

function getStorageKeyForUser(userSub) {
  if (!userSub) return STORAGE_KEY;
  const safeSub = String(userSub).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  return `teko_user_${safeSub}_v1`;
}

export function loadState(user = null) {
  const userKey = getStorageKeyForUser(user?.sub);
  try {
    let raw = localStorage.getItem(userKey);
    let migratedFromLegacy = false;
    if (!raw && user?.sub) {
      raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_STORAGE_KEY);
      if (raw) migratedFromLegacy = true;
    } else if (!raw) {
      raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_STORAGE_KEY);
    }

    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.exams) && parsed.exams.length > 0) {
        for (const exam of parsed.exams) {
          exam.numQuestions = Math.max(1, Math.min(50, Number(exam.numQuestions) || 20));
          exam.kkm = Math.max(0, Math.min(100, Number(exam.kkm ?? 75)));
          exam.answerKey = Array.from({ length: exam.numQuestions }, (_, i) => {
            const v = exam.answerKey?.[i];
            return OPTIONS.includes(v) ? v : '';
          });
          exam.manualCalibration = normalizeManualCalibration(exam.manualCalibration, exam.numQuestions);
          exam.students = Array.isArray(exam.students) ? exam.students.slice(0, MAX_STUDENTS) : [];
          regradeExamStudents(exam);
        }
        const activeExists = parsed.exams.some((e) => e.id === parsed.activeExamId);
        const customPresets = Array.isArray(parsed.customPresets)
          ? parsed.customPresets.filter((p) => p && p.id && p.name && p.config)
          : [];
        const loaded = {
          exams: parsed.exams,
          activeExamId: activeExists ? parsed.activeExamId : parsed.exams[0].id,
          customPresets,
        };
        if (migratedFromLegacy) {
          localStorage.setItem(userKey, JSON.stringify(loaded));
          localStorage.removeItem(STORAGE_KEY);
          localStorage.removeItem(LEGACY_STORAGE_KEY);
        }
        return loaded;
      }
    }
  } catch (err) {
    console.warn('Gagal membaca localStorage, menggunakan data awal:', err);
  }

  const starter = createStarterExam(user?.name || '');
  return {
    exams: [starter],
    activeExamId: starter.id,
    customPresets: [],
  };
}

/**
 * Persist exams metadata & student answers to localStorage (scoped per Google user).
 * Heavy scan canvas objects stay in runtime memory (`scanRuntimeCache`) so localStorage stays lean and reliable.
 */
export function saveState(state, user = null) {
  const userKey = getStorageKeyForUser(user?.sub);
  try {
    const cleanState = {
      activeExamId: state.activeExamId,
      customPresets: Array.isArray(state.customPresets) ? state.customPresets : [],
      exams: state.exams.map((exam) => ({
        ...exam,
        students: (exam.students || []).slice(0, MAX_STUDENTS).map((st) => ({
          id: st.id,
          absen: st.absen,
          name: st.name,
          sourceFile: st.sourceFile || '',
          sourcePage: st.sourcePage || 0,
          answers: st.answers || [],
          correct: st.correct || 0,
          wrong: st.wrong || 0,
          blank: st.blank || 0,
          multiple: st.multiple || 0,
          score: st.score || 0,
          editedManually: Boolean(st.editedManually),
        })),
      })),
    };
    localStorage.setItem(userKey, JSON.stringify(cleanState));
    return true;
  } catch (err) {
    console.error('Gagal menyimpan state ke localStorage:', err);
    return false;
  }
}

export function exportStateAsJsonBlob(state) {
  const payload = {
    app: 'TeKo - Teman Koreksi',
    version: 2,
    exportedAt: new Date().toISOString(),
    activeExamId: state.activeExamId,
    customPresets: Array.isArray(state.customPresets) ? state.customPresets : [],
    exams: state.exams.map((exam) => ({
      ...exam,
      students: (exam.students || []).map((st) => ({
        id: st.id,
        absen: st.absen,
        name: st.name,
        sourceFile: st.sourceFile || '',
        sourcePage: st.sourcePage || 0,
        answers: st.answers || [],
        correct: st.correct || 0,
        wrong: st.wrong || 0,
        blank: st.blank || 0,
        multiple: st.multiple || 0,
        score: st.score || 0,
        editedManually: Boolean(st.editedManually),
      })),
    })),
  };
  return new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
}
