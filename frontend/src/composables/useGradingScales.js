import { ref, computed } from 'vue';
import { apiFetch } from '../api';

export const DEFAULT_GRADING_SCALE = [
  { grade: 12, minPercent: 92 },
  { grade: 11, minPercent: 83 },
  { grade: 10, minPercent: 75 },
  { grade: 9, minPercent: 67 },
  { grade: 8, minPercent: 58 },
  { grade: 7, minPercent: 50 },
  { grade: 6, minPercent: 42 },
  { grade: 5, minPercent: 33 },
  { grade: 4, minPercent: 25 },
  { grade: 3, minPercent: 17 },
  { grade: 2, minPercent: 8 },
  { grade: 1, minPercent: 4 }
];

export function cloneDefaultScale() {
  return DEFAULT_GRADING_SCALE.map((row) => ({ ...row }));
}

export function parseStructuredValue(val) {
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (
      (trimmed.startsWith('[') && trimmed.endsWith(']')) ||
      (trimmed.startsWith('{') && trimmed.endsWith('}'))
    ) {
      try {
        return JSON.parse(trimmed);
      } catch (_) {
        return val;
      }
    }
  }
  return val;
}

export function normalizeGradingScale(rawScale) {
  const source = parseStructuredValue(rawScale);
  if (!Array.isArray(source) || source.length === 0) {
    return cloneDefaultScale();
  }
  const normalized = source
    .map((row) => {
      const gradeVal = Number(row?.grade ?? row?.score ?? row?.value);
      const minPctVal = Number(row?.minPercent ?? row?.min_percent ?? row?.percent ?? row?.threshold);
      if (!Number.isFinite(gradeVal) || !Number.isFinite(minPctVal)) return null;
      return {
        grade: gradeVal,
        minPercent: Math.max(0, Math.min(100, minPctVal))
      };
    })
    .filter(Boolean);

  if (normalized.length === 0) return cloneDefaultScale();
  return normalized.sort((a, b) => b.grade - a.grade);
}

export function getGradeByPercent(pct, scale) {
  const numericPct = Number(pct);
  if (!Number.isFinite(numericPct)) return 0;
  const sorted = [...normalizeGradingScale(scale)].sort((a, b) => b.minPercent - a.minPercent);
  for (const tier of sorted) {
    if (numericPct >= tier.minPercent) {
      return tier.grade;
    }
  }
  return 0;
}

export function getMaxGradeInScale(scale) {
  const sorted = normalizeGradingScale(scale);
  if (sorted.length === 0) return 12;
  return Math.max(...sorted.map((x) => Number(x.grade) || 0));
}

export function useGradingScales(isAdminRef, onAfterSaveScale) {
  const gradingScales = ref([]);
  const loadingScales = ref(false);
  const showScaleManager = ref(false);
  const editingScaleId = ref(null);
  const scaleName = ref('');
  const scaleStrict100 = ref(false);
  const scaleSetDefault = ref(false);
  const scaleTiers = ref(cloneDefaultScale());
  const savingScale = ref(false);
  const scaleError = ref('');
  const scaleNotice = ref('');

  const defaultScaleItem = computed(() => {
    return (
      gradingScales.value.find((s) => Boolean(s.is_default)) ||
      gradingScales.value[0] || {
        id: null,
        name: 'Стандартна 12-бальна шкала',
        is_default: true,
        can_edit: isAdminRef.value,
        strict_100_percent: false,
        tiers: cloneDefaultScale()
      }
    );
  });

  function getDefaultScaleId() {
    return defaultScaleItem.value?.id ? Number(defaultScaleItem.value.id) : '';
  }

  function findScaleById(scaleId) {
    if (!scaleId) return null;
    return gradingScales.value.find((s) => Number(s.id) === Number(scaleId)) || null;
  }

  function getScaleNameById(scaleId) {
    const found = findScaleById(scaleId);
    if (found) return found.name;
    return defaultScaleItem.value?.name || 'Стандартна 12-бальна шкала';
  }

  function canUserEditScale(scale) {
    if (!scale || !scale.id) return false;
    if (isAdminRef.value) return true;
    if (scale.is_default) return false;
    if (scale.can_edit !== undefined) return Boolean(scale.can_edit);
    return true;
  }

  function formatScaleSummary(scale) {
    const tiers = normalizeGradingScale(scale?.tiers ?? scale?.tiers_json);
    if (!tiers.length) return '';
    return (
      tiers
        .slice(0, 4)
        .map((t) => `${t.grade}б≥${t.minPercent}%`)
        .join(', ') + (tiers.length > 4 ? ', ...' : '')
    );
  }

  function startNewScale() {
    scaleError.value = '';
    scaleNotice.value = '';
    editingScaleId.value = null;
    scaleName.value = '';
    scaleStrict100.value = false;
    scaleSetDefault.value = false;
    scaleTiers.value = cloneDefaultScale();
  }

  function startEditScale(scale) {
    if (!canUserEditScale(scale)) {
      scaleError.value = 'Ви можете редагувати лише власні шкали оцінювання. Дефолтну шкалу змінювати заборонено.';
      return;
    }
    scaleError.value = '';
    scaleNotice.value = '';
    editingScaleId.value = scale.id;
    scaleName.value = scale.name || '';
    scaleStrict100.value = Boolean(scale.strict_100_percent);
    scaleSetDefault.value = Boolean(scale.is_default) && isAdminRef.value;
    scaleTiers.value = normalizeGradingScale(scale.tiers ?? scale.tiers_json);
  }

  function addScaleTierRow() {
    const current = scaleTiers.value;
    const lowestGrade =
      current.length > 0 ? Math.max(0, Number(current[current.length - 1].grade) - 1) : 1;
    const lowestPct =
      current.length > 0 ? Math.max(0, Number(current[current.length - 1].minPercent) - 5) : 0;
    scaleTiers.value = [...current, { grade: lowestGrade, minPercent: lowestPct }];
  }

  function removeScaleTierRow(idx) {
    scaleTiers.value = scaleTiers.value.filter((_, i) => i !== idx);
  }

  function resetScaleTiersToDefault() {
    scaleTiers.value = cloneDefaultScale();
  }

  async function loadGradingScales() {
    loadingScales.value = true;
    try {
      const data = await apiFetch('/api/admin/grading-scales');
      const items = Array.isArray(data) ? data : (data.items || []);
      gradingScales.value = items.map((s) => ({
        ...s,
        is_default: Boolean(s.is_default),
        strict_100_percent: Boolean(s.strict_100_percent),
        tiers: normalizeGradingScale(s.tiers ?? s.tiers_json)
      }));
    } catch (_) {
      if (gradingScales.value.length === 0) {
        gradingScales.value = [
          {
            id: null,
            name: 'Стандартна 12-бальна шкала',
            is_default: true,
            can_edit: isAdminRef.value,
            strict_100_percent: false,
            tiers: cloneDefaultScale()
          }
        ];
      }
    } finally {
      loadingScales.value = false;
    }
  }

  async function handleSaveGradingScale() {
    scaleError.value = '';
    scaleNotice.value = '';

    if (!scaleName.value.trim()) {
      scaleError.value = 'Вкажіть назву шкали оцінювання.';
      return;
    }
    if (!Array.isArray(scaleTiers.value) || scaleTiers.value.length === 0) {
      scaleError.value = 'Додайте хоча б один рядок шкали.';
      return;
    }

    const effectiveSetDefault = isAdminRef.value ? Boolean(scaleSetDefault.value) : false;

    savingScale.value = true;
    try {
      const payload = {
        name: scaleName.value.trim(),
        tiers: normalizeGradingScale(scaleTiers.value),
        strict100Percent: Boolean(scaleStrict100.value),
        strict_100_percent: Boolean(scaleStrict100.value),
        setAsDefault: effectiveSetDefault,
        set_as_default: effectiveSetDefault
      };

      const saved = editingScaleId.value
        ? await apiFetch(`/api/admin/grading-scales/${editingScaleId.value}`, {
            method: 'PATCH',
            body: JSON.stringify({ id: editingScaleId.value, ...payload })
          })
        : await apiFetch('/api/admin/grading-scales', {
            method: 'POST',
            body: JSON.stringify(payload)
          });

      await loadGradingScales();
      const targetId = saved?.id ?? editingScaleId.value ?? '';
      if (typeof onAfterSaveScale === 'function' && targetId) {
        onAfterSaveScale(targetId);
      }

      scaleNotice.value = editingScaleId.value
        ? 'Шкалу оновлено та збережено в базі.'
        : 'Нову шкалу збережено в базі.';
      startNewScale();
    } catch (err) {
      scaleError.value = err.message || 'Не вдалося зберегти шкалу оцінювання';
    } finally {
      savingScale.value = false;
    }
  }

  return {
    gradingScales,
    loadingScales,
    showScaleManager,
    editingScaleId,
    scaleName,
    scaleStrict100,
    scaleSetDefault,
    scaleTiers,
    savingScale,
    scaleError,
    scaleNotice,
    defaultScaleItem,
    getDefaultScaleId,
    findScaleById,
    getScaleNameById,
    canUserEditScale,
    formatScaleSummary,
    startNewScale,
    startEditScale,
    addScaleTierRow,
    removeScaleTierRow,
    resetScaleTiersToDefault,
    loadGradingScales,
    handleSaveGradingScale
  };
}