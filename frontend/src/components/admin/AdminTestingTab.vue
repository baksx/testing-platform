<script setup>
import { ref, computed, watch, onMounted } from 'vue';
import { apiFetch } from '../../api';
import {
  cloneDefaultScale,
  normalizeGradingScale,
  getGradeByPercent,
  getMaxGradeInScale
} from '../../composables/useGradingScales';
import {
  generateCodeString,
  buildStudentLink,
  getTodayDateStr,
  calcPercentValue,
  normalizeTimeLimitInput,
  useClipboardNotice
} from '../../composables/useAdminFormatters';
import AdminGradingScaleManager from './AdminGradingScaleManager.vue';
import AssignmentCreateForm from './AssignmentCreateForm.vue';
import ActiveAssignmentCard from './ActiveAssignmentCard.vue';
import AdminFinishedAssignments from './AdminFinishedAssignments.vue';
import AssignmentResultsPanel from './AssignmentResultsPanel.vue';

const props = defineProps({
  isAdmin: {
    type: Boolean,
    default: false
  },
  testOptions: {
    type: Array,
    default: () => []
  },
  initialTestId: {
    type: [Number, String, null],
    default: null
  },
  openCreateInitially: {
    type: Boolean,
    default: false
  }
});

const emit = defineEmits(['refresh-tests']);

const { copiedKey, copyToClipboard } = useClipboardNotice();

function formatStudentUrl(accessCode, targetLabel = '') {
  const cleanCode = String(accessCode || '').trim();
  if (!cleanCode) return '';

  const rawBase = buildStudentLink(cleanCode);
  try {
    const url = new URL(rawBase, window.location.origin);
    url.searchParams.set('code', cleanCode);
    const cleanLabel = String(targetLabel || '').trim();
    if (cleanLabel) {
      url.searchParams.set('class', cleanLabel);
    } else {
      url.searchParams.delete('class');
    }
    return url.toString();
  } catch (_) {
    const sep = rawBase.includes('?') ? '&' : '?';
    const cleanLabel = String(targetLabel || '').trim();
    return cleanLabel
      ? `${rawBase}${sep}class=${encodeURIComponent(cleanLabel)}`
      : rawBase;
  }
}

// Шкали оцінювання
const gradingScales = ref([]);
const showScaleManager = ref(false);

const defaultScaleItem = computed(() => {
  return (
    gradingScales.value.find((s) => Boolean(s.is_default)) ||
    gradingScales.value[0] || {
      id: null,
      name: 'Стандартна 12-бальна шкала',
      is_default: true,
      can_edit: props.isAdmin,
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

async function fetchScales() {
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
          can_edit: props.isAdmin,
          strict_100_percent: false,
          tiers: cloneDefaultScale()
        }
      ];
    }
  }
}

function handleScalesLoaded(scalesList) {
  if (Array.isArray(scalesList) && scalesList.length > 0) {
    gradingScales.value = scalesList;
    if (!launchScaleId.value) {
      launchScaleId.value = getDefaultScaleId();
    }
  }
}

function handleScaleSaved(savedId) {
  if (savedId) {
    launchScaleId.value = Number(savedId);
  }
}

function toggleScaleManager() {
  showScaleManager.value = !showScaleManager.value;
}

// Стан запуску та списку видач
const showCreateAssignmentForm = ref(false);
const assignments = ref([]);
const loadingAssignments = ref(false);
const assignPage = ref(1);
const assignLimit = ref(10);
const assignTotalPages = ref(1);
const assignTotalItems = ref(0);
const filterByTestId = ref('');

const activeAssignments = computed(() =>
  assignments.value.filter((item) => Boolean(item.is_active))
);

const finishedAssignments = computed(() =>
  assignments.value.filter((item) => !item.is_active)
);

// Форма створення нового запуску
const selectedTestIdForLaunch = ref('');
const launchTargetLabel = ref('');
const launchScheduledDate = ref(getTodayDateStr());
const launchAccessCode = ref('');
const launchTimeLimitMinutes = ref(null);
const launchMaxAttempts = ref(1);
const launchShuffleOptions = ref(false);
const launchStrict100Percent = ref(false);
const launchScaleId = ref('');

const creatingAssignment = ref(false);
const assignError = ref('');
const assignNotice = ref('');

// Редагування параметрів запуску
const editingAssignmentId = ref(null);
const editFormState = ref({
  targetLabel: '',
  scheduledDate: getTodayDateStr(),
  timeLimitMinutes: null,
  maxAttempts: 1,
  scaleId: '',
  shuffleOptions: false,
  strict100Percent: false
});
const savingAssignmentEdit = ref(false);

// Результати спроб
const selectedAssignment = ref(null);
const results = ref([]);
const selectedQuestionByAttempt = ref({});
const loadingResults = ref(false);
const resultsPage = ref(1);
const resultsLimit = ref(10);
const resultsTotalPages = ref(1);
const resultsTotalItems = ref(0);

const currentLaunchLink = computed(() =>
  formatStudentUrl(launchAccessCode.value, launchTargetLabel.value)
);

function generateLaunchCode() {
  launchAccessCode.value = generateCodeString(10);
}

function resetLaunchForm() {
  launchTargetLabel.value = '';
  launchScheduledDate.value = getTodayDateStr();
  launchTimeLimitMinutes.value = null;
  launchMaxAttempts.value = 1;
  launchShuffleOptions.value = false;
  launchStrict100Percent.value = false;
  launchScaleId.value = getDefaultScaleId();
  generateLaunchCode();
}

function enrichAttemptDisplay(attempt, assignmentItem) {
  const chosenScale =
    findScaleById(assignmentItem?.grading_scale_id) || defaultScaleItem.value;
  const tiers = normalizeGradingScale(chosenScale?.tiers ?? assignmentItem?.grading_scale);

  const score = Number(attempt.score) || 0;
  const maxScore = Number(attempt.max_score ?? attempt.maxScore) || 0;
  const pct =
    attempt.percent !== undefined && attempt.percent !== null
      ? Number(attempt.percent)
      : calcPercentValue(score, maxScore);

  const grade =
    attempt.grade !== undefined && attempt.grade !== null
      ? Number(attempt.grade)
      : getGradeByPercent(pct, tiers);

  const maxGrade =
    attempt.max_grade !== undefined && attempt.max_grade !== null
      ? Number(attempt.max_grade)
      : getMaxGradeInScale(tiers);

  return {
    ...attempt,
    score,
    max_score: maxScore,
    grade,
    maxGrade
  };
}

function toggleQuestionDetail(attemptId, qIndex) {
  const current = selectedQuestionByAttempt.value[attemptId];
  selectedQuestionByAttempt.value = {
    ...selectedQuestionByAttempt.value,
    [attemptId]: current === qIndex ? null : qIndex
  };
}

function ensureDefaultTestSelection() {
  if (!selectedTestIdForLaunch.value && props.testOptions.length > 0) {
    selectedTestIdForLaunch.value = props.testOptions[0].id;
  }
}

async function openNewAssignmentForm(overrideTestId = null, suggestedLabel = '') {
  assignError.value = '';
  await fetchScales();
  if (!launchAccessCode.value) generateLaunchCode();
  if (!launchScheduledDate.value) launchScheduledDate.value = getTodayDateStr();
  if (overrideTestId) {
    selectedTestIdForLaunch.value = overrideTestId;
  } else {
    ensureDefaultTestSelection();
  }
  if (suggestedLabel && !launchTargetLabel.value) {
    launchTargetLabel.value = suggestedLabel;
  }
  launchScaleId.value = getDefaultScaleId();
  showCreateAssignmentForm.value = true;
}

function closeNewAssignmentForm() {
  showCreateAssignmentForm.value = false;
  assignError.value = '';
}

async function applyLaunchPresetForTest(payload) {
  const testId = typeof payload === 'object' && payload !== null ? payload.testId : payload;
  const suggestedLabel =
    typeof payload === 'object' && payload !== null ? (payload.suggestedLabel || '') : '';

  selectedAssignment.value = null;
  selectedQuestionByAttempt.value = {};
  showCreateAssignmentForm.value = true;
  assignError.value = '';
  assignNotice.value = '';
  await fetchScales();
  selectedTestIdForLaunch.value = testId;
  resetLaunchForm();
  launchTargetLabel.value = suggestedLabel;
  emit('refresh-tests');
  await loadAssignments(1);
}

async function loadAssignments(targetPage = assignPage.value) {
  loadingAssignments.value = true;
  try {
    const query = new URLSearchParams({
      page: String(targetPage),
      limit: String(assignLimit.value)
    });
    if (filterByTestId.value) {
      query.set('testId', String(filterByTestId.value));
    }
    const data = await apiFetch(`/api/admin/assignments?${query.toString()}`);
    const rawItems = data.items || [];
    assignments.value = rawItems.map((item) => ({
      ...item,
      strict_100_percent: Boolean(item.strict_100_percent ?? item.strictOnlyFullMatch),
      grading_scale_id: item.grading_scale_id ?? getDefaultScaleId()
    }));
    assignPage.value = data.pagination?.page ?? targetPage;
    assignTotalPages.value = data.pagination?.totalPages ?? 1;
    assignTotalItems.value = data.pagination?.total ?? assignments.value.length;
  } finally {
    loadingAssignments.value = false;
  }
}

async function handleCreateAssignment() {
  assignError.value = '';
  assignNotice.value = '';

  if (!selectedTestIdForLaunch.value) {
    assignError.value = 'Оберіть тест із каталогу.';
    return;
  }
  if (!launchAccessCode.value.trim()) {
    generateLaunchCode();
  }

  creatingAssignment.value = true;
  try {
    const chosenScaleId = launchScaleId.value ? Number(launchScaleId.value) : null;
    await apiFetch('/api/admin/assignments', {
      method: 'POST',
      body: JSON.stringify({
        testId: Number(selectedTestIdForLaunch.value),
        targetLabel: launchTargetLabel.value.trim(),
        scheduledDate: launchScheduledDate.value || getTodayDateStr(),
        accessCode: launchAccessCode.value.trim().toUpperCase(),
        timeLimitMinutes: normalizeTimeLimitInput(launchTimeLimitMinutes.value),
        maxAttempts: Number(launchMaxAttempts.value) || 1,
        shuffleOptions: Boolean(launchShuffleOptions.value),
        strictOnlyFullMatch: Boolean(launchStrict100Percent.value),
        strict_100_percent: Boolean(launchStrict100Percent.value),
        gradingScaleId: chosenScaleId,
        grading_scale_id: chosenScaleId
      })
    });

    assignNotice.value = 'Нове посилання та параметри тестування створено.';
    resetLaunchForm();
    showCreateAssignmentForm.value = false;
    await loadAssignments(1);
    emit('refresh-tests');
  } catch (err) {
    assignError.value = err.message || 'Не вдалося створити запуск тестування';
  } finally {
    creatingAssignment.value = false;
  }
}

function startEditingAssignment(item) {
  assignError.value = '';
  assignNotice.value = '';
  editingAssignmentId.value = item.id;
  editFormState.value = {
    targetLabel: item.target_label || '',
    scheduledDate: item.scheduled_date
      ? String(item.scheduled_date).slice(0, 10)
      : getTodayDateStr(),
    timeLimitMinutes: item.time_limit_minutes ?? null,
    maxAttempts: item.max_attempts ?? 1,
    scaleId: item.grading_scale_id ?? getDefaultScaleId(),
    shuffleOptions: Boolean(item.shuffle_options),
    strict100Percent: Boolean(item.strict_100_percent ?? item.strictOnlyFullMatch)
  };
}

function cancelEditingAssignment() {
  editingAssignmentId.value = null;
}

async function handleSaveAssignmentEdit(assignmentId, formPayload) {
  assignError.value = '';
  assignNotice.value = '';
  savingAssignmentEdit.value = true;
  try {
    const cleanLabel = String(formPayload?.targetLabel || '').trim();
    const cleanDate = formPayload?.scheduledDate || getTodayDateStr();
    const cleanLimit = normalizeTimeLimitInput(formPayload?.timeLimitMinutes);
    const cleanMaxAttempts = Number(formPayload?.maxAttempts) || 1;
    const cleanShuffle = Boolean(formPayload?.shuffleOptions);
    const cleanStrict = Boolean(formPayload?.strict100Percent);
    const chosenScaleId = formPayload?.scaleId ? Number(formPayload.scaleId) : null;

    await apiFetch(`/api/admin/assignments/${assignmentId}`, {
      method: 'PATCH',
      body: JSON.stringify({
        targetLabel: cleanLabel,
        scheduledDate: cleanDate,
        timeLimitMinutes: cleanLimit,
        maxAttempts: cleanMaxAttempts,
        shuffleOptions: cleanShuffle,
        strictOnlyFullMatch: cleanStrict,
        strict_100_percent: cleanStrict,
        gradingScaleId: chosenScaleId,
        grading_scale_id: chosenScaleId
      })
    });
    cancelEditingAssignment();
    assignNotice.value = 'Параметри запуску оновлено.';
    await loadAssignments(assignPage.value);
    if (selectedAssignment.value && Number(selectedAssignment.value.id) === Number(assignmentId)) {
      selectedAssignment.value = {
        ...selectedAssignment.value,
        target_label: cleanLabel,
        scheduled_date: cleanDate,
        time_limit_minutes: cleanLimit,
        max_attempts: cleanMaxAttempts,
        shuffle_options: cleanShuffle,
        strict_100_percent: cleanStrict,
        grading_scale_id: chosenScaleId
      };
      await viewResults(selectedAssignment.value, resultsPage.value);
    }
  } catch (err) {
    assignError.value = err.message || 'Не вдалося оновити параметри запуску';
  } finally {
    savingAssignmentEdit.value = false;
  }
}

async function handleToggleAssignment(item) {
  assignError.value = '';
  assignNotice.value = '';
  try {
    await apiFetch(`/api/admin/assignments/${item.id}/toggle`, { method: 'PATCH' });
    assignNotice.value = item.is_active
      ? 'Прийом відповідей завершено.'
      : 'Запуск тестування знову відкрито.';
    await loadAssignments(assignPage.value);
  } catch (err) {
    assignError.value = err.message || 'Не вдалося змінити статус видачі';
  }
}

async function handleDeleteAssignment(item) {
  assignError.value = '';
  assignNotice.value = '';
  if (!window.confirm(`Видалити закритий запуск тесту «${item.test_title}» (код ${item.access_code}) разом з усіма його результатами?`)) {
    return;
  }
  try {
    await apiFetch(`/api/admin/assignments/${item.id}`, { method: 'DELETE' });
    if (selectedAssignment.value && Number(selectedAssignment.value.id) === Number(item.id)) {
      closeResultsPanel();
    }
    assignNotice.value = 'Закритий запуск та його результати видалено.';
    await loadAssignments(assignPage.value);
    emit('refresh-tests');
  } catch (err) {
    assignError.value = err.message || 'Не вдалося видалити закритий запуск';
  }
}

async function handleDeleteAttempt(attempt) {
  assignError.value = '';
  assignNotice.value = '';
  if (!window.confirm(`Видалити завершену спробу учня «${attempt.student_name || 'Учень'}»?`)) {
    return;
  }
  try {
    await apiFetch(`/api/admin/attempts/${attempt.id}`, { method: 'DELETE' });
    assignNotice.value = 'Спробу учня видалено.';
    if (selectedAssignment.value) {
      await viewResults(selectedAssignment.value, resultsPage.value);
      await loadAssignments(assignPage.value);
    }
  } catch (err) {
    assignError.value = err.message || 'Не вдалося видалити спробу';
  }
}

async function viewResults(assignmentItem, targetPage = 1) {
  showCreateAssignmentForm.value = false;
  showScaleManager.value = false;
  editingAssignmentId.value = null;
  selectedAssignment.value = assignmentItem;
  selectedQuestionByAttempt.value = {};
  resultsPage.value = targetPage;
  loadingResults.value = true;
  try {
    const data = await apiFetch(
      `/api/admin/assignments/${assignmentItem.id}/results?page=${targetPage}&limit=${resultsLimit.value}`
    );
    const rawItems = data.items || [];
    results.value = rawItems.map((attempt) => enrichAttemptDisplay(attempt, assignmentItem));
    resultsPage.value = data.pagination?.page ?? targetPage;
    resultsTotalPages.value = data.pagination?.totalPages ?? 1;
    resultsTotalItems.value = data.pagination?.total ?? results.value.length;
  } finally {
    loadingResults.value = false;
  }
}

function closeResultsPanel() {
  selectedAssignment.value = null;
  selectedQuestionByAttempt.value = {};
}

watch(
  () => props.testOptions,
  () => {
    ensureDefaultTestSelection();
  },
  { immediate: true }
);

defineExpose({
  openNewAssignmentForm,
  applyLaunchPresetForTest,
  loadAssignments,
  closeResultsPanel
});

onMounted(async () => {
  assignError.value = '';
  assignNotice.value = '';
  showCreateAssignmentForm.value = Boolean(props.openCreateInitially);
  if (!launchAccessCode.value) generateLaunchCode();
  if (!launchScheduledDate.value) launchScheduledDate.value = getTodayDateStr();
  await fetchScales();
  launchScaleId.value = getDefaultScaleId();
  ensureDefaultTestSelection();
  if (props.initialTestId) {
    selectedTestIdForLaunch.value = props.initialTestId;
    showCreateAssignmentForm.value = true;
  }
  await loadAssignments(1);
});
</script>

<template>
  <template v-if="!selectedAssignment">
    <section class="admin-card">
      <div class="admin-card-head">
        <div>
          <h2 class="admin-section-title">Запуск тестування для класів або груп</h2>
          <p class="admin-section-sub">
            Оберіть тест, вкажіть клас або групу, за потреби задайте ліміт часу, спроб, перемішування та шкалу оцінювання.
          </p>
        </div>

        <div class="admin-actions">
          <button
            type="button"
            class="admin-btn admin-btn--secondary"
            @click="toggleScaleManager"
          >
            {{ showScaleManager ? 'Сховати шкали оцінювання' : 'Шкали оцінювання' }}
          </button>

          <button
            type="button"
            class="admin-btn admin-btn--create"
            @click="showCreateAssignmentForm ? closeNewAssignmentForm() : openNewAssignmentForm()"
          >
            {{ showCreateAssignmentForm ? 'Закрити форму запуску' : '+ Створити запуск тестування' }}
          </button>
        </div>
      </div>

      <p v-if="assignNotice" class="admin-notice">{{ assignNotice }}</p>
      <p v-if="assignError" class="admin-error">{{ assignError }}</p>

      <AdminGradingScaleManager
        v-if="showScaleManager"
        :is-admin="isAdmin"
        :selected-scale-id="launchScaleId"
        @scales-loaded="handleScalesLoaded"
        @scale-saved="handleScaleSaved"
      />

      <AssignmentCreateForm
        v-if="showCreateAssignmentForm"
        v-model:selected-test-id="selectedTestIdForLaunch"
        v-model:target-label="launchTargetLabel"
        v-model:scheduled-date="launchScheduledDate"
        v-model:time-limit-minutes="launchTimeLimitMinutes"
        v-model:max-attempts="launchMaxAttempts"
        v-model:scale-id="launchScaleId"
        v-model:access-code="launchAccessCode"
        v-model:shuffle-options="launchShuffleOptions"
        v-model:strict100-percent="launchStrict100Percent"
        :test-options="testOptions"
        :grading-scales="gradingScales"
        :launch-link="currentLaunchLink"
        :copied-key="copiedKey"
        :creating="creatingAssignment"
        @generate-code="generateLaunchCode"
        @copy-link="copyToClipboard"
        @submit="handleCreateAssignment"
        @cancel="closeNewAssignmentForm"
      />
    </section>

    <section class="admin-card">
      <div class="admin-card-head">
        <div>
          <h2 class="admin-section-title">Активні та завершені запуски тестування</h2>
          <p class="admin-section-sub">
            Усього запусків: {{ assignTotalItems }}
          </p>
        </div>

        <div class="admin-filter-group">
          <label class="admin-label" style="margin-bottom: 0;">Фільтр за тестом:</label>
          <select
            v-model="filterByTestId"
            class="admin-select"
            style="min-width: 220px;"
            @change="loadAssignments(1)"
          >
            <option value="">Усі тести</option>
            <option v-for="opt in testOptions" :key="opt.id" :value="opt.id">
              {{ opt.title }}
            </option>
          </select>
        </div>
      </div>

      <div v-if="loadingAssignments" class="admin-loading">
        Завантаження запусків тестування...
      </div>

      <div v-else-if="assignments.length === 0" class="admin-empty-box">
        <p class="admin-empty-title">Запусків тестування ще немає</p>
        <p class="admin-empty-sub">Натисніть «+ Створити запуск тестування», щоб згенерувати код і посилання для класу.</p>
      </div>

      <template v-else>
        <div v-if="activeAssignments.length > 0" class="assignments-group assignments-group--active">
          <h3 class="admin-results-title assignments-group__title assignments-group__title--active">
            <span class="assignments-group__dot assignments-group__dot--active" />
            Активні запуски ({{ activeAssignments.length }})
          </h3>
          <div class="admin-test-list">
            <ActiveAssignmentCard
              v-for="item in activeAssignments"
              :key="item.id"
              :assignment="item"
              :is-admin="isAdmin"
              :grading-scales="gradingScales"
              :get-scale-name-by-id="getScaleNameById"
              :is-editing="editingAssignmentId === item.id"
              :saving-edit="savingAssignmentEdit"
              :edit-form="editFormState"
              @open-results="viewResults"
              @start-edit="startEditingAssignment"
              @cancel-edit="cancelEditingAssignment"
              @save-edit="handleSaveAssignmentEdit"
              @toggle-assignment="handleToggleAssignment"
            />
          </div>
        </div>

        <div v-if="finishedAssignments.length > 0" class="assignments-group assignments-group--finished">
          <div class="assignments-group__header">
            <span class="assignments-group__dot assignments-group__dot--finished" />
            <span class="assignments-group__badge">Завершені тестування</span>
          </div>
          <AdminFinishedAssignments
            :items="finishedAssignments"
            :is-admin="isAdmin"
            :get-scale-name-by-id="getScaleNameById"
            @view-results="viewResults"
            @reopen-assignment="handleToggleAssignment"
            @delete-assignment="handleDeleteAssignment"
          />
        </div>

        <div v-if="assignTotalPages > 1" class="admin-pagination">
          <span class="admin-pagination-info">
            Сторінка {{ assignPage }} з {{ assignTotalPages }}
          </span>
          <div class="admin-actions">
            <button
              type="button"
              :disabled="assignPage <= 1 || loadingAssignments"
              class="admin-btn admin-btn--secondary"
              @click="loadAssignments(assignPage - 1)"
            >
              ← Попередня
            </button>
            <button
              type="button"
              :disabled="assignPage >= assignTotalPages || loadingAssignments"
              class="admin-btn admin-btn--secondary"
              @click="loadAssignments(assignPage + 1)"
            >
              Наступна →
            </button>
          </div>
        </div>
      </template>
    </section>
  </template>

  <AssignmentResultsPanel
    v-if="selectedAssignment"
    :assignment="selectedAssignment"
    :scale-name="getScaleNameById(selectedAssignment.grading_scale_id)"
    :results="results"
    :selected-question-by-attempt="selectedQuestionByAttempt"
    :loading="loadingResults"
    :page="resultsPage"
    :total-pages="resultsTotalPages"
    :total-items="resultsTotalItems"
    @close="closeResultsPanel"
    @toggle-question="toggleQuestionDetail"
    @delete-attempt="handleDeleteAttempt"
    @change-page="(nextPage) => viewResults(selectedAssignment, nextPage)"
  />
</template>
