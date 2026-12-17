import { ref } from 'vue';
import { parseStructuredValue } from './useGradingScales';

export const QUESTION_TYPE_LABELS = {
  single: 'Одна відповідь',
  multiple: 'Кілька відповідей',
  ordering: 'Послідовність',
  matching: 'Співставлення',
  number: 'Число',
  text: 'Текст',
  hotspot: 'Зображення'
};

const LATIN_CODE_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

export function generateCodeString(length = 10) {
  const randomBytes = new Uint32Array(length);
  window.crypto.getRandomValues(randomBytes);
  let code = '';
  for (let i = 0; i < length; i++) {
    code += LATIN_CODE_CHARS[randomBytes[i] % LATIN_CODE_CHARS.length];
  }
  return code;
}

export function buildStudentLink(code) {
  const clean = String(code || '').trim().toUpperCase();
  if (!clean) return '';
  return `${window.location.origin}/student?code=${encodeURIComponent(clean)}`;
}

export function getTodayDateStr() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatDateUa(dateStr) {
  if (!dateStr) return '—';
  const clean = String(dateStr).slice(0, 10);
  const parts = clean.split('-');
  if (parts.length !== 3) return clean;
  return `${parts[2]}.${parts[1]}.${parts[0]}`;
}

export function calcPercentValue(score, maxScore) {
  const s = Number(score);
  const m = Number(maxScore);
  if (!Number.isFinite(s) || !Number.isFinite(m) || m <= 0) return 0;
  return (s / m) * 100;
}

export function calcPercent(score, maxScore) {
  return `${calcPercentValue(score, maxScore).toFixed(1)}%`;
}

export function normalizeTimeLimitInput(val) {
  if (val === '' || val === null || val === undefined) return null;
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.round(num);
}

function extractTextFromItem(item, fallback) {
  if (typeof item === 'string' || typeof item === 'number') return String(item);
  if (item && typeof item === 'object') {
    return String(item.text ?? item.label ?? item.title ?? item.value ?? fallback);
  }
  return fallback;
}

function extractIndexValue(val) {
  if (typeof val === 'number' && Number.isInteger(val) && val >= 0) return val;
  if (typeof val === 'string' && /^\d+$/.test(val.trim())) return Number(val.trim());
  if (Array.isArray(val) && val.length === 1) return extractIndexValue(val[0]);
  if (val && typeof val === 'object' && !Array.isArray(val)) {
    const keys = [
      'index', 'optionIndex', 'option_index', 'answerIndex', 'answer_index',
      'selectedIndex', 'correctIndex', 'correct_index', 'value', 'id'
    ];
    for (const key of keys) {
      if (key in val) {
        const idx = extractIndexValue(val[key]);
        if (idx !== null) return idx;
      }
    }
  }
  return null;
}

function getOptionLabel(payload, idx) {
  const i = Number(idx);
  if (!Number.isInteger(i) || i < 0) return `Варіант ${Number(idx) + 1}`;
  if (payload && typeof payload === 'object') {
    if (Array.isArray(payload) && i < payload.length) {
      return extractTextFromItem(payload[i], `Варіант ${i + 1}`);
    }
    const arrayKeys = ['options', 'choices', 'variants', 'answers', 'items', 'optionTexts', 'option_texts', 'labels'];
    for (const key of arrayKeys) {
      const list = payload[key];
      if (Array.isArray(list) && i < list.length) {
        return extractTextFromItem(list[i], `Варіант ${i + 1}`);
      }
    }
  }
  return `Варіант ${i + 1}`;
}

function formatRawFallback(val) {
  if (val === null || val === undefined || val === '') return 'Відповідь не надано';
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (Array.isArray(val)) return val.map((x) => formatRawFallback(x)).join(', ');
  return JSON.stringify(val);
}

function formatMatchingValue(val, payload) {
  const parsed = parseStructuredValue(val);
  if (!parsed || typeof parsed !== 'object') return formatRawFallback(parsed);

  const leftList = payload?.left || payload?.premises || payload?.items || [];
  const rightList = payload?.right || payload?.matches || payload?.options || [];
  const entries = Array.isArray(parsed) ? parsed.map((rVal, lIdx) => [lIdx, rVal]) : Object.entries(parsed);

  if (entries.length === 0) return 'Відповідь не надано';

  return entries
    .map(([lKey, rKey]) => {
      const lIdx = Number(lKey);
      const leftText = Number.isInteger(lIdx) && leftList[lIdx] !== undefined
        ? extractTextFromItem(leftList[lIdx], `Елемент ${lIdx + 1}`)
        : String(lKey);
      const rIdx = Number(rKey);
      const rightText = Number.isInteger(rIdx) && rightList[rIdx] !== undefined
        ? extractTextFromItem(rightList[rIdx], `Варіант ${rIdx + 1}`)
        : String(rKey ?? '—');
      return `${leftText} → ${rightText}`;
    })
    .join('; ');
}

export function formatAnswerByType(rawVal, questionType, clientPayload) {
  const parsed = parseStructuredValue(rawVal);
  if (parsed === null || parsed === undefined || parsed === '') return 'Відповідь не надано';
  const payload = parseStructuredValue(clientPayload) || {};

  if (questionType === 'single') {
    const idx = extractIndexValue(parsed);
    return idx !== null ? getOptionLabel(payload, idx) : formatRawFallback(parsed);
  }
  if (questionType === 'multiple') {
    if (Array.isArray(parsed)) {
      if (!parsed.length) return 'Відповідь не надано';
      return parsed.map((item) => {
        const idx = extractIndexValue(item);
        return idx !== null ? getOptionLabel(payload, idx) : formatRawFallback(item);
      }).join(', ');
    }
    const singleIdx = extractIndexValue(parsed);
    return singleIdx !== null ? getOptionLabel(payload, singleIdx) : formatRawFallback(parsed);
  }
  if (questionType === 'ordering') {
    if (Array.isArray(parsed)) {
      if (!parsed.length) return 'Відповідь не надано';
      return parsed.map((item, pos) => {
        const idx = extractIndexValue(item);
        const text = idx !== null ? getOptionLabel(payload, idx) : formatRawFallback(item);
        return `${pos + 1}. ${text}`;
      }).join(' → ');
    }
    return formatRawFallback(parsed);
  }
  if (questionType === 'matching') return formatMatchingValue(parsed, payload);
  if (questionType === 'number' && parsed && typeof parsed === 'object' && 'value' in parsed) {
    const tol = Number(parsed.tolerance);
    return tol > 0 ? `${parsed.value} (±${tol})` : String(parsed.value);
  }
  if (questionType === 'text' && parsed && typeof parsed === 'object' && Array.isArray(parsed.accepted)) {
    return parsed.accepted.join(' / ');
  }
  if (questionType === 'hotspot' && parsed && typeof parsed === 'object' && ('x' in parsed || 'y' in parsed)) {
    const x = Number(parsed.x);
    const y = Number(parsed.y);
    if (Number.isFinite(x) && Number.isFinite(y)) return `Точка (${x.toFixed(1)}%, ${y.toFixed(1)}%)`;
  }
  return formatRawFallback(parsed);
}

export function useClipboardNotice() {
  const copiedKey = ref('');
  async function copyToClipboard(text, key) {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      copiedKey.value = key;
      setTimeout(() => {
        if (copiedKey.value === key) copiedKey.value = '';
      }, 2000);
    } catch (_) {}
  }
  return { copiedKey, copyToClipboard };
}