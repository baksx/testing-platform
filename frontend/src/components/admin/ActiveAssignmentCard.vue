<script setup>
import { ref, computed, watch, onBeforeUnmount } from 'vue';
import QRCode from 'qrcode';
import { formatDateUa } from '../../composables/useAdminFormatters';

const props = defineProps({
  assignment: {
    type: Object,
    required: true
  },
  isAdmin: {
    type: Boolean,
    default: false
  },
  studentBaseUrl: {
    type: String,
    default: () => `${window.location.origin}/student`
  },
  gradingScales: {
    type: Array,
    default: () => []
  },
  getScaleNameById: {
    type: Function,
    default: null
  },
  isEditing: {
    type: Boolean,
    default: false
  },
  savingEdit: {
    type: Boolean,
    default: false
  },
  editForm: {
    type: Object,
    default: () => ({
      targetLabel: '',
      scheduledDate: '',
      timeLimitMinutes: null,
      maxAttempts: 1,
      scaleId: '',
      shuffleOptions: false,
      strict100Percent: false
    })
  }
});

const emit = defineEmits([
  'open-results',
  'toggle-assignment',
  'start-edit',
  'cancel-edit',
  'save-edit'
]);

const copied = ref(false);
const showQr = ref(false);
const qrDataUrl = ref('');
const qrError = ref('');
let copyTimer = null;

const localEdit = ref({
  targetLabel: '',
  scheduledDate: '',
  timeLimitMinutes: null,
  maxAttempts: 1,
  scaleId: '',
  shuffleOptions: false,
  strict100Percent: false
});

watch(
  () => [props.isEditing, props.editForm],
  () => {
    if (props.isEditing) {
      localEdit.value = {
        targetLabel: props.editForm?.targetLabel ?? '',
        scheduledDate: props.editForm?.scheduledDate ?? '',
        timeLimitMinutes: props.editForm?.timeLimitMinutes ?? null,
        maxAttempts: props.editForm?.maxAttempts ?? 1,
        scaleId: props.editForm?.scaleId ?? '',
        shuffleOptions: Boolean(props.editForm?.shuffleOptions),
        strict100Percent: Boolean(props.editForm?.strict100Percent)
      };
    }
  },
  { immediate: true, deep: true }
);

const studentLink = computed(() => {
  const code = String(props.assignment?.access_code || '').trim();
  if (!code) return '';

  const url = new URL(props.studentBaseUrl, window.location.origin);
  url.searchParams.set('code', code);

  const targetClass = String(props.assignment?.target_label || '').trim();
  if (targetClass) {
    url.searchParams.set('class', targetClass);
  } else {
    url.searchParams.delete('class');
  }

  return url.toString();
});

const scaleLabel = computed(() => {
  if (typeof props.getScaleNameById === 'function') {
    return props.getScaleNameById(props.assignment?.grading_scale_id);
  }
  return props.assignment?.grading_scale_name || '';
});

async function generateQr() {
  qrError.value = '';
  if (!studentLink.value) {
    qrDataUrl.value = '';
    return;
  }
  try {
    qrDataUrl.value = await QRCode.toDataURL(studentLink.value, {
      width: 220,
      margin: 2,
      errorCorrectionLevel: 'M'
    });
  } catch (_) {
    qrError.value = 'Не вдалося згенерувати QR-код';
    qrDataUrl.value = '';
  }
}

async function toggleQr() {
  if (!showQr.value) {
    showQr.value = true;
    await generateQr();
  } else {
    showQr.value = false;
  }
}

watch(studentLink, () => {
  if (showQr.value) {
    generateQr();
  }
});

async function copyLink() {
  if (!studentLink.value) return;
  try {
    await navigator.clipboard.writeText(studentLink.value);
    copied.value = true;
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      copied.value = false;
    }, 2000);
  } catch (_) {
    const input = document.createElement('input');
    input.value = studentLink.value;
    document.body.appendChild(input);
    input.select();
    document.execCommand('copy');
    document.body.removeChild(input);
    copied.value = true;
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      copied.value = false;
    }, 2000);
  }
}

function downloadQr() {
  if (!qrDataUrl.value) return;
  const a = document.createElement('a');
  a.href = qrDataUrl.value;
  a.download = `qr-${props.assignment.access_code || 'test'}.png`;
  a.click();
}

function submitEdit() {
  emit('save-edit', props.assignment.id, { ...localEdit.value });
}

onBeforeUnmount(() => {
  clearTimeout(copyTimer);
});
</script>

<template>
  <div class="assignment-card assignment-card--active">
    <div class="assignment-card__top">
      <div class="assignment-card__header">
        <div class="assignment-card__title-row">
          <h3 class="assignment-card__title">{{ assignment.test_title }}</h3>
          <span v-if="assignment.target_label" class="admin-type-badge">
            {{ assignment.target_label }}
          </span>
          <span class="admin-code-pill">
            Код: {{ assignment.access_code }}
          </span>
        </div>

        <div class="assignment-card__meta">
          <span>Дата: <strong>{{ formatDateUa(assignment.scheduled_date) }}</strong></span>
          <span>Спроб: <strong>{{ assignment.attempts_count ?? 0 }}</strong></span>
          <span>
            Ліміт:
            <strong>
              {{ assignment.time_limit_minutes ? `${assignment.time_limit_minutes} хв` : 'без ліміту' }}
            </strong>
          </span>
          <span>Макс. спроб: <strong>{{ assignment.max_attempts ?? 1 }}</strong></span>
          <span v-if="scaleLabel">
            Шкала: <strong>{{ scaleLabel }}</strong>
          </span>
          <span v-if="assignment.shuffle_options">Перемішування варіантів</span>
          <span v-if="assignment.strict_100_percent">Лише 100% збіг</span>
          <span v-if="isAdmin && assignment.creator_name">
            Автор: <strong>{{ assignment.creator_name }}</strong>
          </span>
        </div>
      </div>

      <div class="assignment-card__actions">
        <button
          type="button"
          class="admin-btn admin-btn--primary"
          @click="emit('open-results', assignment, 1)"
        >
          Результати ({{ assignment.attempts_count ?? 0 }})
        </button>
        <button
          type="button"
          class="admin-btn admin-btn--secondary"
          @click="emit('start-edit', assignment)"
        >
          Налаштування
        </button>
        <button
          type="button"
          class="admin-btn admin-btn--danger-text"
          @click="emit('toggle-assignment', assignment)"
        >
          Завершити
        </button>
      </div>
    </div>

    <div class="assignment-link-box">
      <div class="assignment-link-label">
        Посилання для проходження тесту учнями:
      </div>

      <div class="assignment-link-controls">
        <a
          :href="studentLink"
          target="_blank"
          rel="noopener noreferrer"
          class="assignment-link-url"
        >
          {{ studentLink }}
        </a>

        <div class="admin-actions">
          <button
            type="button"
            class="admin-btn admin-btn--secondary"
            @click="copyLink"
          >
            {{ copied ? 'Скопійовано ✓' : 'Копіювати' }}
          </button>

          <button
            type="button"
            class="admin-btn admin-btn--secondary"
            @click="toggleQr"
          >
            {{ showQr ? 'Сховати QR-код' : 'QR-код' }}
          </button>
        </div>
      </div>

      <div v-if="showQr" class="assignment-qr-panel">
        <p v-if="qrError" class="admin-error">{{ qrError }}</p>
        <template v-else-if="qrDataUrl">
          <img
            :src="qrDataUrl"
            :alt="`QR-код для коду ${assignment.access_code}`"
            class="assignment-qr-img"
          />
          <div class="assignment-qr-meta">
            <div class="assignment-qr-caption">
              Відскануйте камерою телефону, щоб відкрити тест із кодом
              <strong>{{ assignment.access_code }}</strong>
              <template v-if="assignment.target_label">
                (клас/група: <strong>{{ assignment.target_label }}</strong>)
              </template>.
            </div>
            <button
              type="button"
              class="admin-btn admin-btn--secondary"
              @click="downloadQr"
            >
              Завантажити PNG
            </button>
          </div>
        </template>
      </div>
    </div>

    <div v-if="isEditing" class="admin-inline-edit-box assignment-edit-panel">
      <div class="assignment-edit-row-top">
        <div class="assignment-edit-field">
          <label class="admin-label">Клас або група</label>
          <input v-model="localEdit.targetLabel" type="text" class="admin-input" />
        </div>
        <div class="assignment-edit-field">
          <label class="admin-label">Дата проведення</label>
          <input v-model="localEdit.scheduledDate" type="date" class="admin-input" />
        </div>
        <div class="assignment-edit-field">
          <label class="admin-label">Ліміт часу (хв)</label>
          <input
            v-model="localEdit.timeLimitMinutes"
            type="number"
            min="1"
            placeholder="Без ліміту"
            class="admin-input"
          />
        </div>
        <div class="assignment-edit-field">
          <label class="admin-label">Максимум спроб</label>
          <input
            v-model.number="localEdit.maxAttempts"
            type="number"
            min="1"
            max="20"
            class="admin-input"
          />
        </div>
      </div>

      <div class="assignment-edit-row-bottom">
        <div class="assignment-edit-field assignment-edit-field--scale">
          <label class="admin-label">Шкала оцінювання</label>
          <select v-model="localEdit.scaleId" class="admin-select">
            <option
              v-for="sc in gradingScales"
              :key="sc.id ?? 'default'"
              :value="sc.id ?? ''"
            >
              {{ sc.name }}{{ sc.is_default ? ' (за замовчуванням)' : '' }}
            </option>
          </select>
        </div>

        <div class="assignment-edit-flags">
          <label class="admin-checkbox-label">
            <input v-model="localEdit.shuffleOptions" type="checkbox" />
            <span>Перемішувати варіанти</span>
          </label>
          <label class="admin-checkbox-label">
            <input v-model="localEdit.strict100Percent" type="checkbox" />
            <span>Лише 100% збіг</span>
          </label>
        </div>
      </div>

      <div class="assignment-edit-actions">
        <button
          type="button"
          :disabled="savingEdit"
          class="admin-btn admin-btn--primary"
          @click="submitEdit"
        >
          {{ savingEdit ? 'Збереження...' : 'Зберегти параметри' }}
        </button>
        <button
          type="button"
          class="admin-btn admin-btn--secondary"
          @click="emit('cancel-edit')"
        >
          Скасувати
        </button>
      </div>
    </div>
  </div>
</template>
