<script setup>
import { watch, onMounted } from 'vue';
import {
  useGradingScales
} from '../../composables/useGradingScales';

const props = defineProps({
  isAdmin: {
    type: Boolean,
    default: false
  },
  selectedScaleId: {
    type: [Number, String, null],
    default: ''
  }
});

const emit = defineEmits(['scale-saved', 'scales-loaded']);

const isAdminRef = {
  get value() {
    return props.isAdmin;
  }
};

const {
  gradingScales,
  loadingScales,
  editingScaleId,
  scaleName,
  scaleStrict100,
  scaleSetDefault,
  scaleTiers,
  savingScale,
  scaleError,
  scaleNotice,
  canUserEditScale,
  formatScaleSummary,
  startNewScale,
  startEditScale,
  addScaleTierRow,
  removeScaleTierRow,
  resetScaleTiersToDefault,
  loadGradingScales,
  handleSaveGradingScale
} = useGradingScales(isAdminRef, (savedId) => {
  emit('scale-saved', savedId);
  emit('scales-loaded', gradingScales.value);
});

watch(
  () => props.selectedScaleId,
  (newId) => {
    if (!newId) return;
    const found = gradingScales.value.find((s) => Number(s.id) === Number(newId));
    if (found && canUserEditScale(found)) {
      startEditScale(found);
    }
  }
);

async function refreshAndEmit() {
  await loadGradingScales();
  emit('scales-loaded', gradingScales.value);
}

defineExpose({
  loadGradingScales: refreshAndEmit,
  startNewScale,
  startEditScale
});

onMounted(async () => {
  await refreshAndEmit();
  if (props.selectedScaleId) {
    const found = gradingScales.value.find((s) => Number(s.id) === Number(props.selectedScaleId));
    if (found && canUserEditScale(found)) {
      startEditScale(found);
    }
  }
});
</script>

<template>
  <div class="admin-scale-manager">
    <div class="admin-card-head">
      <div>
        <h3 class="admin-results-title">Керування шкалами оцінювання</h3>
        <p class="admin-section-sub">
          Налаштуйте власні шкали переведення відсотків у бали або відредагуйте існуючу шкалу.
        </p>
      </div>

      <button
        type="button"
        class="admin-btn admin-btn--secondary"
        @click="startNewScale"
      >
        + Нова шкала
      </button>
    </div>

    <p v-if="scaleNotice" class="admin-notice">{{ scaleNotice }}</p>
    <p v-if="scaleError" class="admin-error">{{ scaleError }}</p>

    <div v-if="loadingScales" class="admin-loading">
      Завантаження шкал оцінювання...
    </div>

    <div v-else-if="gradingScales.length > 0" class="admin-scale-list">
      <div
        v-for="scale in gradingScales"
        :key="scale.id ?? 'default-scale'"
        class="admin-scale-item"
        :class="{ 'admin-scale-item--editing': Number(editingScaleId) === Number(scale.id) }"
      >
        <div class="admin-scale-info">
          <div class="admin-test-title-row">
            <span class="admin-test-title">{{ scale.name }}</span>
            <span v-if="scale.is_default" class="admin-code-pill">За замовчуванням</span>
            <span v-if="scale.strict_100_percent" class="admin-type-badge">Лише 100%</span>
          </div>
          <div class="admin-test-meta">
            <span>{{ formatScaleSummary(scale) }}</span>
          </div>
        </div>

        <button
          v-if="canUserEditScale(scale)"
          type="button"
          class="admin-btn admin-btn--secondary"
          @click="startEditScale(scale)"
        >
          Редагувати
        </button>
      </div>
    </div>

    <div class="admin-scale-editor">
      <div class="admin-scale-editor__head">
        <h4 class="admin-results-title">
          {{ editingScaleId ? `Редагування шкали #${editingScaleId}` : 'Створення нової шкали' }}
        </h4>
        <span class="admin-muted-sm">Рівнів: {{ scaleTiers.length }}</span>
      </div>

      <div class="admin-form-stack">
        <div class="admin-scale-name-wrap">
          <label class="admin-label">Назва шкали</label>
          <input
            v-model="scaleName"
            type="text"
            placeholder="Напр. 12-бальна шкала для контрольної"
            class="admin-input"
          />
        </div>

        <div class="admin-scale-options">
          <label class="admin-checkbox-label">
            <input v-model="scaleStrict100" type="checkbox" />
            <span>Зараховувати максимальний бал лише при 100%</span>
          </label>

          <label v-if="isAdmin" class="admin-checkbox-label">
            <input v-model="scaleSetDefault" type="checkbox" />
            <span>Зробити шкалою за замовчуванням</span>
          </label>
        </div>

        <div class="admin-scale-tiers-box">
          <div class="admin-scale-tiers-head">
            <div>
              <label class="admin-label" style="margin-bottom: 0;">
                Рівні шкали (бал та мінімальний відсоток)
              </label>
              <div class="admin-muted-sm">
                Учень отримує вказаний бал, якщо набрав не менше ніж «Мін. %».
              </div>
            </div>

            <div class="admin-actions">
              <button
                type="button"
                class="admin-btn admin-btn--secondary"
                @click="addScaleTierRow"
              >
                + Додати рядок
              </button>
              <button
                type="button"
                class="admin-btn admin-btn--secondary"
                @click="resetScaleTiersToDefault"
              >
                Скинути до стандартної
              </button>
            </div>
          </div>

          <div v-if="scaleTiers.length === 0" class="admin-empty-box">
            <p class="admin-empty-title">Рівнів шкали ще немає</p>
            <p class="admin-empty-sub">Натисніть «+ Додати рядок» або «Скинути до стандартної».</p>
          </div>

          <div v-else class="admin-scale-tiers">
            <div
              v-for="(tier, idx) in scaleTiers"
              :key="`tier-${idx}`"
              class="admin-scale-tier-row"
            >
              <span class="admin-scale-tier-idx">#{{ idx + 1 }}</span>

              <div class="admin-scale-tier-field">
                <label class="admin-label">Бал</label>
                <input
                  v-model.number="tier.grade"
                  type="number"
                  step="0.5"
                  class="admin-input admin-input--compact"
                />
              </div>

              <div class="admin-scale-tier-field">
                <label class="admin-label">Мін. %</label>
                <input
                  v-model.number="tier.minPercent"
                  type="number"
                  min="0"
                  max="100"
                  step="0.5"
                  class="admin-input admin-input--compact"
                />
              </div>

              <button
                type="button"
                class="admin-icon-btn admin-icon-btn--danger admin-scale-tier-del"
                title="Видалити рівень"
                aria-label="Видалити рівень"
                @click="removeScaleTierRow(idx)"
              >
                <svg
                  class="admin-icon-svg"
                  viewBox="0 0 24 24"
                  width="16"
                  height="16"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <polyline points="3 6 5 6 21 6" />
                  <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                  <path d="M10 11v6" />
                  <path d="M14 11v6" />
                  <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
                </svg>
              </button>
            </div>
          </div>
        </div>

        <div class="admin-scale-editor__footer">
          <button
            type="button"
            :disabled="savingScale"
            class="admin-btn admin-btn--primary"
            @click="handleSaveGradingScale"
          >
            {{ savingScale ? 'Збереження...' : (editingScaleId ? 'Зберегти зміни шкали' : 'Зберегти шкалу') }}
          </button>

          <button
            v-if="editingScaleId"
            type="button"
            class="admin-btn admin-btn--secondary"
            @click="startNewScale"
          >
            Скасувати редагування
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
