<script setup>
import { ref, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { QUESTION_TYPE_LABELS, calcPercent } from '../../composables/useAdminFormatters';
import {
  formatAttemptAnswer,
  formatCorrectAnswer,
  getQuestionCellClass
} from '../../composables/useAttemptFormatters';

const props = defineProps({
  assignment: {
    type: Object,
    required: true
  },
  scaleName: {
    type: String,
    default: ''
  },
  results: {
    type: Array,
    default: () => []
  },
  selectedQuestionByAttempt: {
    type: Object,
    default: () => ({})
  },
  loading: {
    type: Boolean,
    default: false
  },
  page: {
    type: Number,
    default: 1
  },
  totalPages: {
    type: Number,
    default: 1
  },
  totalItems: {
    type: Number,
    default: 0
  }
});

const emit = defineEmits([
  'close',
  'toggle-question',
  'delete-attempt',
  'change-page'
]);

const printingAttempt = ref(null);

function getSelectedDetail(attempt) {
  const idx = props.selectedQuestionByAttempt[attempt.id];
  if (idx === null || idx === undefined || !Array.isArray(attempt.details)) return null;
  const item = attempt.details[idx];
  if (!item) return null;
  return { index: idx, item };
}

function getQuestionTypeLabel(item) {
  const rawType = item?.question_type ?? item?.questionType ?? '';
  return QUESTION_TYPE_LABELS[rawType] || rawType || 'Питання';
}

function getQuestionText(item) {
  return item?.question_text ?? item?.questionText ?? 'Без тексту запитання';
}

function getAwardedPoints(item) {
  return item?.awarded_points ?? item?.awardedPoints ?? 0;
}

function getMaxPoints(item) {
  return item?.max_points ?? item?.maxPoints ?? 0;
}

function formatDateTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return String(value);
  }
  return date.toLocaleString('uk-UA', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function getStartedAt(attempt) {
  return formatDateTime(
    attempt?.started_at ??
      attempt?.startedAt ??
      attempt?.created_at ??
      attempt?.createdAt
  );
}

function getFinishedAt(attempt) {
  return formatDateTime(
    attempt?.finished_at ??
      attempt?.finishedAt ??
      attempt?.completed_at ??
      attempt?.completedAt ??
      attempt?.submitted_at ??
      attempt?.submittedAt
  );
}

function handleAfterPrint() {
  printingAttempt.value = null;
}

async function printStudentAttempt(attempt) {
  printingAttempt.value = attempt;
  await nextTick();
  window.print();
}

onMounted(() => {
  window.addEventListener('afterprint', handleAfterPrint);
});

onBeforeUnmount(() => {
  window.removeEventListener('afterprint', handleAfterPrint);
});
</script>

<template>
  <section class="admin-card results-print-card">
    <div class="admin-card-head no-print">
      <div>
        <h3 class="admin-results-title">
          Результати: {{ assignment.test_title }}
          <span v-if="assignment.target_label">({{ assignment.target_label }})</span>
        </h3>
        <p class="admin-section-sub">
          Код доступу: <strong>{{ assignment.access_code }}</strong> · Шкала: <strong>{{ scaleName }}</strong>
        </p>
      </div>

      <button
        type="button"
        class="admin-btn admin-btn--secondary"
        @click="emit('close')"
      >
        Закрити результати
      </button>
    </div>

    <div v-if="loading" class="admin-loading no-print">
      Завантаження результатів учнів...
    </div>

    <div v-else-if="results.length === 0" class="admin-empty-box no-print">
      <p class="admin-empty-title">Ще немає завершених спроб</p>
      <p class="admin-empty-sub">Коли учні пройдуть тест за цим посиланням, їхні результати з'являться тут.</p>
    </div>

    <div v-else>
      <div class="admin-table-wrap no-print">
        <table class="admin-table results-table">
          <thead>
            <tr>
              <th>Учень / Клас</th>
              <th>Початок</th>
              <th>Завершення</th>
              <th>Бали</th>
              <th>%</th>
              <th>Оцінка</th>
              <th>Виходів з вкладки</th>
              <th>Запитання</th>
              <th>Дії</th>
            </tr>
          </thead>
          <tbody>
            <template v-for="att in results" :key="att.id">
              <tr>
                <td>
                  <strong>{{ att.student_name || 'Учень' }}</strong>
                  <div v-if="att.student_class" class="admin-muted-sm">{{ att.student_class }}</div>
                </td>
                <td class="results-dt-cell">{{ getStartedAt(att) }}</td>
                <td class="results-dt-cell">{{ getFinishedAt(att) }}</td>
                <td>{{ att.score }} / {{ att.max_score }}</td>
                <td>{{ calcPercent(att.score, att.max_score) }}</td>
                <td><strong>{{ att.grade }}</strong> / {{ att.maxGrade }}</td>
                <td>{{ att.tab_switches ?? 0 }}</td>
                <td>
                  <div v-if="Array.isArray(att.details) && att.details.length > 0" class="attempt-q-grid">
                    <button
                      v-for="(det, qIdx) in att.details"
                      :key="qIdx"
                      type="button"
                      class="attempt-q-cell"
                      :class="[
                        getQuestionCellClass(det),
                        { 'attempt-q-cell--selected': selectedQuestionByAttempt[att.id] === qIdx }
                      ]"
                      @click="emit('toggle-question', att.id, qIdx)"
                    >
                      {{ qIdx + 1 }}
                    </button>
                  </div>
                  <span v-else class="admin-muted-sm">—</span>
                </td>
                <td>
                  <div class="results-row-actions">
                    <button
                      type="button"
                      class="admin-icon-btn admin-icon-btn--print"
                      title="Друкувати детальний звіт учня"
                      aria-label="Друкувати детальний звіт учня"
                      @click="printStudentAttempt(att)"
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
                        <polyline points="6 9 6 2 18 2 18 9" />
                        <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
                        <rect x="6" y="14" width="12" height="8" />
                      </svg>
                    </button>

                    <button
                      v-if="att.status !== 'in_progress'"
                      type="button"
                      class="admin-icon-btn admin-icon-btn--danger"
                      title="Видалити спробу"
                      aria-label="Видалити спробу"
                      @click="emit('delete-attempt', att)"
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
                    <span v-else class="admin-status-badge--live" title="Спроба ще триває">
                      Триває
                    </span>
                  </div>
                </td>
              </tr>

              <tr v-if="getSelectedDetail(att)">
                <td colspan="9" class="attempt-detail-cell">
                  <div class="attempt-detail-box">
                    <div>
                      <strong>Запитання #{{ getSelectedDetail(att).index + 1 }}:</strong>
                      {{ getQuestionText(getSelectedDetail(att).item) }}
                      <span class="admin-type-badge">
                        {{ getQuestionTypeLabel(getSelectedDetail(att).item) }}
                      </span>
                    </div>
                    <div style="margin-top: 6px;">
                      <strong>Відповідь учня:</strong>
                      {{ formatAttemptAnswer(getSelectedDetail(att).item) }}
                    </div>
                    <div style="margin-top: 4px;">
                      <strong>Правильна відповідь:</strong>
                      {{ formatCorrectAnswer(getSelectedDetail(att).item) }}
                    </div>
                    <div style="margin-top: 4px;">
                      <strong>Бали за запитання:</strong>
                      {{ getAwardedPoints(getSelectedDetail(att).item) }} /
                      {{ getMaxPoints(getSelectedDetail(att).item) }}
                    </div>
                  </div>
                </td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>

      <div v-if="totalPages > 1" class="admin-pagination no-print">
        <span class="admin-pagination-info">
          Сторінка {{ page }} з {{ totalPages }} (усього спроб: {{ totalItems }})
        </span>
        <div class="admin-actions">
          <button
            type="button"
            :disabled="page <= 1 || loading"
            class="admin-btn admin-btn--secondary"
            @click="emit('change-page', page - 1)"
          >
            ← Попередня
          </button>
          <button
            type="button"
            :disabled="page >= totalPages || loading"
            class="admin-btn admin-btn--secondary"
            @click="emit('change-page', page + 1)"
          >
            Наступна →
          </button>
        </div>
      </div>
    </div>

    <!-- Детальний лист для друку обраного учня -->
    <div v-if="printingAttempt" class="student-print-sheet">
      <div class="student-print-header">
        <h2>Детальний звіт проходження тестування</h2>
        <div class="student-print-test-meta">
          <div><strong>Тест:</strong> {{ assignment.test_title }}</div>
          <div v-if="assignment.target_label"><strong>Клас / група:</strong> {{ assignment.target_label }}</div>
          <div><strong>Код доступу:</strong> {{ assignment.access_code }}</div>
          <div v-if="scaleName"><strong>Шкала оцінювання:</strong> {{ scaleName }}</div>
        </div>
      </div>

      <div class="student-print-summary-grid">
        <div><strong>Учень:</strong> {{ printingAttempt.student_name || 'Учень' }}</div>
        <div><strong>Клас учня:</strong> {{ printingAttempt.student_class || '—' }}</div>
        <div><strong>Початок:</strong> {{ getStartedAt(printingAttempt) }}</div>
        <div><strong>Завершення:</strong> {{ getFinishedAt(printingAttempt) }}</div>
        <div><strong>Бали:</strong> {{ printingAttempt.score }} / {{ printingAttempt.max_score }}</div>
        <div><strong>Відсоток:</strong> {{ calcPercent(printingAttempt.score, printingAttempt.max_score) }}</div>
        <div><strong>Оцінка:</strong> {{ printingAttempt.grade }} / {{ printingAttempt.maxGrade }}</div>
        <div><strong>Виходів з вкладки:</strong> {{ printingAttempt.tab_switches ?? 0 }}</div>
      </div>

      <div class="student-print-questions">
        <h3>Деталізація відповідей за запитаннями</h3>

        <div
          v-if="!Array.isArray(printingAttempt.details) || printingAttempt.details.length === 0"
          class="student-print-empty"
        >
          Детальна інформація по запитаннях відсутня.
        </div>

        <div v-else class="student-print-q-list">
          <div
            v-for="(item, qIdx) in printingAttempt.details"
            :key="qIdx"
            class="student-print-q-card"
          >
            <div class="student-print-q-head">
              <div>
                <strong>Запитання #{{ qIdx + 1 }}</strong>
                <span class="student-print-q-type">({{ getQuestionTypeLabel(item) }})</span>
              </div>
              <div class="student-print-q-pts">
                <strong>{{ getAwardedPoints(item) }} / {{ getMaxPoints(item) }}</strong> балів
              </div>
            </div>

            <div class="student-print-q-text">
              {{ getQuestionText(item) }}
            </div>

            <div class="student-print-q-answers">
              <div><strong>Відповідь учня:</strong> {{ formatAttemptAnswer(item) }}</div>
              <div><strong>Правильна відповідь:</strong> {{ formatCorrectAnswer(item) }}</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>
