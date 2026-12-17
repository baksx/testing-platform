import { formatAnswerByType } from './useAdminFormatters';

export function parseMaybeJson(value) {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed) return value;
  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    try {
      return JSON.parse(trimmed);
    } catch (_) {
      return value;
    }
  }
  return value;
}

export function resolveDetailPayload(detail) {
  if (!detail || typeof detail !== 'object') return {};
  const raw =
    detail.client_payload ??
    detail.clientPayload ??
    detail.payload ??
    detail.question_payload ??
    detail.questionPayload ??
    null;
  const parsed = parseMaybeJson(raw);
  const base = parsed && typeof parsed === 'object' ? { ...parsed } : {};

  if (!Array.isArray(base.options) && Array.isArray(detail.options)) {
    base.options = detail.options;
  }
  if (!Array.isArray(base.left) && Array.isArray(detail.left)) {
    base.left = detail.left;
  }
  if (!Array.isArray(base.right) && Array.isArray(detail.right)) {
    base.right = detail.right;
  }
  return base;
}

export function resolveStudentAnswerValue(detail) {
  if (!detail || typeof detail !== 'object') return null;
  const candidates = [
    detail.submitted_answer,
    detail.submittedAnswer,
    detail.student_answer,
    detail.studentAnswer,
    detail.user_answer,
    detail.userAnswer,
    detail.answer_json,
    detail.answerJson,
    detail.answer
  ];
  for (const val of candidates) {
    if (val !== undefined && val !== null) {
      return parseMaybeJson(val);
    }
  }
  return null;
}

export function resolveCorrectAnswerValue(detail) {
  if (!detail || typeof detail !== 'object') return null;
  const raw = detail.correct_answer ?? detail.correctAnswer ?? null;
  if (raw === undefined || raw === null) return null;
  return parseMaybeJson(raw);
}

export function formatStructuredAnswer(answer, qType, payload) {
  if (answer === null || answer === undefined || answer === '') {
    return '';
  }

  if (qType === 'matching' && answer && typeof answer === 'object' && !Array.isArray(answer)) {
    const leftArr = Array.isArray(payload.left) ? payload.left : [];
    const rightArr = Array.isArray(payload.right) ? payload.right : [];
    const entries = Object.entries(answer);
    if (entries.length > 0) {
      return entries
        .map(([lIdx, rIdx]) => {
          const leftLabel = leftArr[Number(lIdx)] ?? `Елемент ${Number(lIdx) + 1}`;
          const rightLabel =
            rIdx === null || rIdx === undefined || rIdx === ''
              ? '—'
              : (rightArr[Number(rIdx)] ?? `Варіант ${Number(rIdx) + 1}`);
          return `${leftLabel} → ${rightLabel}`;
        })
        .join('; ');
    }
  }

  if (Array.isArray(answer)) {
    if (answer.length === 0) return '';
    const opts = Array.isArray(payload.options) ? payload.options : null;
    if (opts && qType === 'ordering') {
      return answer.map((idx, pos) => `${pos + 1}. ${opts[Number(idx)] ?? idx}`).join(' | ');
    }
    if (opts && (qType === 'single' || qType === 'multiple')) {
      return answer.map((idx) => opts[Number(idx)] ?? idx).join(', ');
    }
    return answer.join(', ');
  }

  if (typeof answer === 'object') {
    if (qType === 'number') {
      const valStr = answer.value !== undefined && answer.value !== null ? String(answer.value) : '';
      const tol = Number(answer.tolerance) || 0;
      return tol > 0 ? `${valStr} (±${tol})` : valStr;
    }
    if (qType === 'text' && Array.isArray(answer.accepted)) {
      const list = answer.accepted.join(' / ');
      return answer.caseSensitive ? `${list} (з урахуванням регістру)` : list;
    }
    if (qType === 'hotspot') {
      if (answer.shape === 'polygon' || Array.isArray(answer.points)) {
        const ptsCount = Array.isArray(answer.points) ? answer.points.length : 0;
        return `Довільна область (${ptsCount} точок)`;
      }
      if (answer.shape === 'circle') {
        return `Коло (центр ${answer.cx}%, ${answer.cy}%, радіуси ${answer.rx}% × ${answer.ry}%)`;
      }
      if (answer.x !== undefined && answer.y !== undefined && answer.width !== undefined && answer.height !== undefined) {
        return `Прямокутник (${answer.x}%, ${answer.y}%, ${answer.width}% × ${answer.height}%)`;
      }
      if (answer.x !== undefined && answer.y !== undefined) {
        return `Точка (${answer.x}%, ${answer.y}%)`;
      }
    }
    return JSON.stringify(answer);
  }

  return String(answer);
}

export function formatAttemptAnswer(detail) {
  if (!detail) return 'Відповідь не надано';

  const qType = detail.question_type ?? detail.questionType ?? '';
  const payload = resolveDetailPayload(detail);
  const answer = resolveStudentAnswerValue(detail);

  const primary = formatAnswerByType(answer, qType, payload);
  const cleanPrimary = String(primary ?? '').trim();
  const isEmptyLabel =
    !cleanPrimary ||
    cleanPrimary === '—' ||
    cleanPrimary.toLowerCase() === 'відповідь не надано' ||
    cleanPrimary.toLowerCase() === 'не надано';

  if (!isEmptyLabel) {
    return cleanPrimary;
  }

  const structured = formatStructuredAnswer(answer, qType, payload);
  return structured || 'Відповідь не надано';
}

export function formatCorrectAnswer(detail) {
  if (!detail) return '—';

  const qType = detail.question_type ?? detail.questionType ?? '';
  const payload = resolveDetailPayload(detail);
  const correct = resolveCorrectAnswerValue(detail);

  if (correct === null || correct === undefined || correct === '') {
    return '—';
  }

  if (qType !== 'number' && qType !== 'text' && qType !== 'hotspot') {
    const primary = formatAnswerByType(correct, qType, payload);
    const cleanPrimary = String(primary ?? '').trim();
    const isEmptyLabel =
      !cleanPrimary ||
      cleanPrimary === '—' ||
      cleanPrimary.toLowerCase() === 'відповідь не надано' ||
      cleanPrimary.toLowerCase() === 'не надано';

    if (!isEmptyLabel) {
      return cleanPrimary;
    }
  }

  const structured = formatStructuredAnswer(correct, qType, payload);
  return structured || '—';
}

export function getQuestionCellClass(detail) {
  const awarded = Number(detail.awarded_points ?? detail.awardedPoints);
  const maxPts = Number(detail.max_points ?? detail.maxPoints);
  if (detail.is_correct || detail.isCorrect || (Number.isFinite(maxPts) && maxPts > 0 && awarded >= maxPts)) {
    return 'attempt-q-cell--ok';
  }
  if (Number.isFinite(awarded) && awarded > 0) {
    return 'attempt-q-cell--partial';
  }
  return 'attempt-q-cell--no';
}