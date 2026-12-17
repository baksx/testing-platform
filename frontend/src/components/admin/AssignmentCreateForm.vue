<script setup>
defineProps({
  testOptions: {
    type: Array,
    default: () => []
  },
  gradingScales: {
    type: Array,
    default: () => []
  },
  selectedTestId: {
    type: [Number, String],
    default: ''
  },
  targetLabel: {
    type: String,
    default: ''
  },
  scheduledDate: {
    type: String,
    default: ''
  },
  timeLimitMinutes: {
    type: [Number, String, null],
    default: null
  },
  maxAttempts: {
    type: Number,
    default: 1
  },
  scaleId: {
    type: [Number, String],
    default: ''
  },
  accessCode: {
    type: String,
    default: ''
  },
  shuffleOptions: {
    type: Boolean,
    default: false
  },
  strict100Percent: {
    type: Boolean,
    default: false
  },
  launchLink: {
    type: String,
    default: ''
  },
  copiedKey: {
    type: String,
    default: ''
  },
  creating: {
    type: Boolean,
    default: false
  }
});

const emit = defineEmits([
  'update:selectedTestId',
  'update:targetLabel',
  'update:scheduledDate',
  'update:timeLimitMinutes',
  'update:maxAttempts',
  'update:scaleId',
  'update:accessCode',
  'update:shuffleOptions',
  'update:strict100Percent',
  'generate-code',
  'copy-link',
  'submit',
  'cancel'
]);
</script>

<template>
  <div class="admin-launch-panel">
    <div class="admin-grid-main">
      <div>
        <label class="admin-label">Тест із каталогу</label>
        <select
          :value="selectedTestId"
          class="admin-select"
          @change="emit('update:selectedTestId', $event.target.value)"
        >
          <option value="" disabled>Оберіть тест</option>
          <option v-for="opt in testOptions" :key="opt.id" :value="opt.id">
            {{ opt.title }} ({{ opt.questions_count }} зап.)
          </option>
        </select>
      </div>

      <div>
        <label class="admin-label">Клас або група</label>
        <input
          :value="targetLabel"
          type="text"
          placeholder="Напр. 8-Б клас або Підгрупа 1"
          class="admin-input"
          @input="emit('update:targetLabel', $event.target.value)"
        />
      </div>

      <div>
        <label class="admin-label">Дата проведення</label>
        <input
          :value="scheduledDate"
          type="date"
          class="admin-input"
          @input="emit('update:scheduledDate', $event.target.value)"
        />
      </div>
    </div>

    <div class="admin-grid-options">
      <div>
        <label class="admin-label">Ліміт часу (хв, порожньо = без ліміту)</label>
        <input
          :value="timeLimitMinutes"
          type="number"
          min="1"
          placeholder="Без ліміту"
          class="admin-input"
          @input="emit('update:timeLimitMinutes', $event.target.value)"
        />
      </div>

      <div>
        <label class="admin-label">Максимум спроб</label>
        <input
          :value="maxAttempts"
          type="number"
          min="1"
          max="20"
          class="admin-input"
          @input="emit('update:maxAttempts', Number($event.target.value) || 1)"
        />
      </div>

      <div>
        <label class="admin-label">Шкала оцінювання</label>
        <select
          :value="scaleId"
          class="admin-select"
          @change="emit('update:scaleId', $event.target.value)"
        >
          <option
            v-for="sc in gradingScales"
            :key="sc.id ?? 'default'"
            :value="sc.id ?? ''"
          >
            {{ sc.name }}{{ sc.is_default ? ' (за замовчуванням)' : '' }}
          </option>
        </select>
      </div>

      <div>
        <label class="admin-label">Код доступу</label>
        <div class="admin-code-row">
          <input
            :value="accessCode"
            type="text"
            maxlength="16"
            class="admin-input admin-input--code"
            @input="emit('update:accessCode', $event.target.value)"
          />
          <button
            type="button"
            class="admin-btn admin-btn--secondary"
            @click="emit('generate-code')"
          >
            Оновити
          </button>
        </div>
      </div>
    </div>

    <div class="admin-launch-flags">
      <label class="admin-checkbox-label">
        <input
          :checked="shuffleOptions"
          type="checkbox"
          @change="emit('update:shuffleOptions', $event.target.checked)"
        />
        <span>Перемішувати варіанти відповідей</span>
      </label>

      <label class="admin-checkbox-label">
        <input
          :checked="strict100Percent"
          type="checkbox"
          @change="emit('update:strict100Percent', $event.target.checked)"
        />
        <span>Зараховувати бал за питання лише при 100% збігу</span>
      </label>
    </div>

    <div v-if="launchLink" class="admin-link-preview">
      <span class="admin-link-label">Посилання для проходження тесту учнями:</span>
      <code class="admin-link-code">{{ launchLink }}</code>
      <button
        type="button"
        class="admin-btn admin-btn--secondary"
        @click="emit('copy-link', launchLink, 'new-launch-link')"
      >
        {{ copiedKey === 'new-launch-link' ? 'Скопійовано!' : 'Копіювати посилання' }}
      </button>
    </div>

    <div class="admin-actions">
      <button
        type="button"
        :disabled="creating"
        class="admin-btn admin-btn--primary"
        @click="emit('submit')"
      >
        {{ creating ? 'Створення...' : 'Створити видачу тесту' }}
      </button>
      <button
        type="button"
        class="admin-btn admin-btn--secondary"
        @click="emit('cancel')"
      >
        Скасувати
      </button>
    </div>
  </div>
</template>