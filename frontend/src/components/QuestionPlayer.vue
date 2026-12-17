<script setup>
import { ref, computed, watch, onBeforeUnmount } from 'vue';
import HotspotCanvas from './HotspotCanvas.vue';
import '../styles/player.css';

const props = defineProps({
  question: { type: Object, required: true },
  step: { type: Number, required: true },
  total: { type: Number, required: true },
  tabSwitches: { type: Number, default: 0 },
  submitting: { type: Boolean, default: false }
});

const emit = defineEmits(['submit-answer']);
const answer = ref(null);

// Стан перетягування для ordering
const draggedPos = ref(null);
const dragOverPos = ref(null);

// Стан перетягування для matching:
// { source: 'pool', rightIdx } або { source: 'slot', fromLeftIdx, rightIdx }
const draggedMatch = ref(null);
const dragOverLeftIdx = ref(null);
const dragOverPool = ref(false);

// Стан pointer drag для телефонів та миші
const pointerDrag = ref(null);
const ghostState = ref(null);

// Автоскрол біля країв екрана під час перетягування
const AUTO_SCROLL_EDGE_PX = 72;
const AUTO_SCROLL_MAX_SPEED = 16;
let autoScrollRafId = null;
let autoScrollSpeed = 0;
let lastPointerCoords = { x: 0, y: 0 };

const typeNames = {
  single: 'Одна правильна відповідь',
  multiple: 'Декілька правильних відповідей',
  ordering: 'Впорядкування',
  matching: 'Співставлення',
  number: 'Число',
  text: 'Текст',
  hotspot: 'Вибір частини зображення'
};

const matchLeftItems = computed(() =>
  Array.isArray(props.question?.clientPayload?.left) ? props.question.clientPayload.left : []
);

const matchRightItems = computed(() =>
  Array.isArray(props.question?.clientPayload?.right) ? props.question.clientPayload.right : []
);

const usedRightIndices = computed(() => {
  const map = answer.value && typeof answer.value === 'object' ? answer.value : {};
  return new Set(
    Object.values(map)
      .map((v) => Number(v))
      .filter((n) => Number.isInteger(n) && n >= 0)
  );
});

const availableRightIndices = computed(() => {
  const used = usedRightIndices.value;
  return matchRightItems.value
    .map((_, idx) => idx)
    .filter((idx) => !used.has(idx));
});

function stopAutoScroll() {
  autoScrollSpeed = 0;
  if (autoScrollRafId !== null) {
    cancelAnimationFrame(autoScrollRafId);
    autoScrollRafId = null;
  }
}

// Під час перетягування блокуємо контекстне меню та виділення тексту (довге натискання на телефоні)
function preventDefaultEvent(event) {
  event.preventDefault();
}

function clearDragStates() {
  stopAutoScroll();
  draggedPos.value = null;
  dragOverPos.value = null;
  draggedMatch.value = null;
  dragOverLeftIdx.value = null;
  dragOverPool.value = false;
  pointerDrag.value = null;
  ghostState.value = null;
  window.removeEventListener('pointermove', handleWindowPointerMove);
  window.removeEventListener('pointerup', handleWindowPointerUp);
  window.removeEventListener('pointercancel', handleWindowPointerCancel);
  window.removeEventListener('contextmenu', preventDefaultEvent);
  window.removeEventListener('selectstart', preventDefaultEvent);
}

watch(
  () => props.question,
  (q) => {
    clearDragStates();
    if (!q) return;
    const opts = q.clientPayload?.options || [];
    if (q.questionType === 'multiple') {
      answer.value = [];
    } else if (q.questionType === 'ordering') {
      answer.value = opts.map((_, idx) => idx);
    } else if (q.questionType === 'matching') {
      answer.value = {};
    } else if (q.questionType === 'number' || q.questionType === 'text') {
      answer.value = '';
    } else {
      answer.value = null;
    }
  },
  { immediate: true }
);

onBeforeUnmount(() => {
  clearDragStates();
});

function toggleMultiple(idx) {
  const arr = Array.isArray(answer.value) ? [...answer.value] : [];
  const pos = arr.indexOf(idx);
  if (pos >= 0) arr.splice(pos, 1);
  else arr.push(idx);
  answer.value = arr;
}

function applyOrderingDrop(fromPos, targetPos) {
  if (fromPos === null || targetPos === null || fromPos === targetPos || !Array.isArray(answer.value)) {
    return;
  }
  const arr = [...answer.value];
  const [movedItem] = arr.splice(fromPos, 1);
  arr.splice(targetPos, 0, movedItem);
  answer.value = arr;
}

function setMatch(leftIdx, rightVal) {
  const next = { ...(answer.value || {}) };
  if (rightVal === '' || rightVal === null || rightVal === undefined) {
    delete next[String(leftIdx)];
  } else {
    next[String(leftIdx)] = Number(rightVal);
  }
  answer.value = next;
}

function applyMatchingSlotDrop(dragInfo, targetLeftIdx) {
  if (!dragInfo || targetLeftIdx === null || targetLeftIdx === undefined) return;
  const next = { ...(answer.value || {}) };
  const targetKey = String(targetLeftIdx);
  const existingTargetRight = next[targetKey];

  if (dragInfo.source === 'pool') {
    next[targetKey] = dragInfo.rightIdx;
    answer.value = next;
    return;
  }

  if (dragInfo.source === 'slot') {
    const sourceKey = String(dragInfo.fromLeftIdx);
    if (sourceKey === targetKey) return;

    next[targetKey] = dragInfo.rightIdx;
    if (existingTargetRight !== undefined && existingTargetRight !== null && existingTargetRight !== '') {
      next[sourceKey] = Number(existingTargetRight);
    } else {
      delete next[sourceKey];
    }
    answer.value = next;
  }
}

function applyMatchingPoolDrop(dragInfo) {
  if (!dragInfo || dragInfo.source !== 'slot') return;
  const next = { ...(answer.value || {}) };
  delete next[String(dragInfo.fromLeftIdx)];
  answer.value = next;
}

function beginPointerDrag(payload, labelText, event) {
  if (props.submitting) return;
  if (event.pointerType === 'mouse' && event.button !== 0) return;
  if (event.target && event.target.closest('button')) return;

  // У списку впорядкування на touch тягнемо лише за «ручку» ⋮⋮, щоб решта рядка
  // лишалася для звичайного скролу сторінки
  if (
    payload?.kind === 'ordering' &&
    event.pointerType === 'touch' &&
    !(event.target && event.target.closest('.qp-drag-handle'))
  ) {
    return;
  }

  lastPointerCoords = { x: event.clientX, y: event.clientY };
  pointerDrag.value = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    active: false,
    payload,
    labelText
  };

  window.addEventListener('pointermove', handleWindowPointerMove, { passive: false });
  window.addEventListener('pointerup', handleWindowPointerUp);
  window.addEventListener('pointercancel', handleWindowPointerCancel);
  window.addEventListener('contextmenu', preventDefaultEvent);
  window.addEventListener('selectstart', preventDefaultEvent);
}

function updateTargetsAtPoint(clientX, clientY) {
  const els = document.elementsFromPoint(clientX, clientY);
  let foundOrderPos = null;
  let foundLeftIdx = null;
  let foundPool = false;

  for (const el of els) {
    if (foundOrderPos === null && el.dataset?.orderPos !== undefined) {
      foundOrderPos = Number(el.dataset.orderPos);
    }
    if (foundLeftIdx === null && el.dataset?.matchLeftIdx !== undefined) {
      foundLeftIdx = Number(el.dataset.matchLeftIdx);
    }
    if (!foundPool && el.dataset?.matchPool === 'true') {
      foundPool = true;
    }
  }

  if (pointerDrag.value?.payload?.kind === 'ordering') {
    dragOverPos.value = foundOrderPos;
  } else if (pointerDrag.value?.payload?.kind === 'matching') {
    if (foundLeftIdx !== null) {
      dragOverLeftIdx.value = foundLeftIdx;
      dragOverPool.value = false;
    } else if (foundPool) {
      dragOverLeftIdx.value = null;
      dragOverPool.value = true;
    } else {
      dragOverLeftIdx.value = null;
      dragOverPool.value = false;
    }
  }
}

function stepAutoScroll() {
  if (!pointerDrag.value?.active || autoScrollSpeed === 0) {
    autoScrollRafId = null;
    return;
  }

  window.scrollBy(0, autoScrollSpeed);
  updateTargetsAtPoint(lastPointerCoords.x, lastPointerCoords.y);
  autoScrollRafId = requestAnimationFrame(stepAutoScroll);
}

function updateAutoScroll(clientY) {
  const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 0;
  if (viewportHeight <= 0) {
    stopAutoScroll();
    return;
  }

  let nextSpeed = 0;

  if (clientY < AUTO_SCROLL_EDGE_PX) {
    const ratio = Math.min(1, (AUTO_SCROLL_EDGE_PX - clientY) / AUTO_SCROLL_EDGE_PX);
    nextSpeed = -Math.max(3, Math.round(ratio * AUTO_SCROLL_MAX_SPEED));
  } else if (clientY > viewportHeight - AUTO_SCROLL_EDGE_PX) {
    const ratio = Math.min(1, (clientY - (viewportHeight - AUTO_SCROLL_EDGE_PX)) / AUTO_SCROLL_EDGE_PX);
    nextSpeed = Math.max(3, Math.round(ratio * AUTO_SCROLL_MAX_SPEED));
  }

  autoScrollSpeed = nextSpeed;

  if (autoScrollSpeed !== 0 && autoScrollRafId === null) {
    autoScrollRafId = requestAnimationFrame(stepAutoScroll);
  } else if (autoScrollSpeed === 0) {
    stopAutoScroll();
  }
}

function handleWindowPointerMove(event) {
  const state = pointerDrag.value;
  if (!state || event.pointerId !== state.pointerId) return;

  const dx = event.clientX - state.startX;
  const dy = event.clientY - state.startY;

  if (!state.active && Math.hypot(dx, dy) < 6) {
    return;
  }

  if (!state.active) {
    state.active = true;
    if (state.payload.kind === 'ordering') {
      draggedPos.value = state.payload.fromPos;
    } else if (state.payload.kind === 'matching') {
      draggedMatch.value = state.payload.matchInfo;
    }
  }

  event.preventDefault();
  lastPointerCoords = { x: event.clientX, y: event.clientY };

  ghostState.value = {
    text: state.labelText,
    x: event.clientX,
    y: event.clientY
  };

  updateTargetsAtPoint(event.clientX, event.clientY);
  updateAutoScroll(event.clientY);
}

function handleWindowPointerUp(event) {
  const state = pointerDrag.value;
  if (!state || event.pointerId !== state.pointerId) return;

  if (state.active) {
    updateTargetsAtPoint(event.clientX, event.clientY);

    if (state.payload.kind === 'ordering') {
      applyOrderingDrop(state.payload.fromPos, dragOverPos.value);
    } else if (state.payload.kind === 'matching') {
      if (dragOverLeftIdx.value !== null) {
        applyMatchingSlotDrop(state.payload.matchInfo, dragOverLeftIdx.value);
      } else if (dragOverPool.value) {
        applyMatchingPoolDrop(state.payload.matchInfo);
      }
    }
  }

  clearDragStates();
}

function handleWindowPointerCancel(event) {
  const state = pointerDrag.value;
  if (!state || event.pointerId !== state.pointerId) return;
  clearDragStates();
}

function formatPointsLabel(pts) {
  const num = Number(pts);
  if (!Number.isFinite(num)) return '';
  const clean = Number.isInteger(num) ? String(num) : String(num);
  return `${clean} ${num === 1 ? 'бал' : 'бали'}`;
}
</script>

<template>
  <div class="qp-card">
    <div class="qp-body">
      <div class="qp-meta-bar">
        <span v-if="tabSwitches > 0" class="qp-tab-warning">
          Виходів зі вкладки: {{ tabSwitches }}
        </span>
        <span class="qp-points-label">
          <span class="qp-help-circle" aria-hidden="true">?</span>
          {{ formatPointsLabel(question.points) }}
        </span>
        <span class="qp-meta-dot">·</span>
        <span class="qp-progress-label">{{ step }} / {{ total }}</span>
      </div>

      <div>
        <span class="qp-type-badge">
          {{ typeNames[question.questionType] || question.questionType }}
        </span>
        <h2 class="qp-title">{{ question.questionText }}</h2>
      </div>

      <img
        v-if="question.attachmentUrl && question.questionType !== 'hotspot'"
        :src="question.attachmentUrl"
        alt="Ілюстрація до питання"
        class="qp-illustration"
      />

      <!-- single -->
      <div v-if="question.questionType === 'single'" class="qp-options-list">
        <label
          v-for="(opt, idx) in question.clientPayload?.options || []"
          :key="idx"
          class="qp-option-label"
          :class="{ 'qp-option-label--selected': answer === idx }"
        >
          <input
            type="radio"
            class="qp-choice-input"
            :name="`q-${question.id}`"
            :value="idx"
            v-model="answer"
          />
          <span class="qp-choice-indicator" aria-hidden="true">
            <svg viewBox="0 0 16 16" class="qp-choice-icon">
              <path d="M3.5 8.5L6.5 11.5L12.5 4.5" />
            </svg>
          </span>
          <span class="qp-option-text">{{ opt }}</span>
        </label>
      </div>

      <!-- multiple -->
      <div v-else-if="question.questionType === 'multiple'" class="qp-options-list">
        <label
          v-for="(opt, idx) in question.clientPayload?.options || []"
          :key="idx"
          class="qp-option-label"
          :class="{ 'qp-option-label--selected': (answer || []).includes(idx) }"
        >
          <input
            type="checkbox"
            class="qp-choice-input"
            :checked="(answer || []).includes(idx)"
            @change="toggleMultiple(idx)"
          />
          <span
            class="qp-choice-indicator qp-choice-indicator--checkbox"
            aria-hidden="true"
          >
            <svg viewBox="0 0 16 16" class="qp-choice-icon">
              <path d="M3.5 8.5L6.5 11.5L12.5 4.5" />
            </svg>
          </span>
          <span class="qp-option-text">{{ opt }}</span>
        </label>
      </div>

      <!-- ordering -->
      <div v-else-if="question.questionType === 'ordering'" class="qp-options-list">
        <div
          v-for="(origIdx, pos) in answer || []"
          :key="origIdx"
          :data-order-pos="pos"
          class="qp-order-row qp-order-row--draggable"
          :class="{
            'qp-order-row--dragging': draggedPos === pos,
            'qp-order-row--drag-over': dragOverPos === pos && draggedPos !== null && draggedPos !== pos
          }"
          @pointerdown="
            beginPointerDrag(
              { kind: 'ordering', fromPos: pos },
              question.clientPayload?.options?.[origIdx] || '',
              $event
            )
          "
        >
          <div class="qp-order-main">
            <span class="qp-drag-handle" title="Перетягніть" aria-hidden="true">
              ⋮⋮
            </span>
            <span class="qp-order-text">
              <strong>{{ pos + 1 }}.</strong> {{ question.clientPayload?.options?.[origIdx] }}
            </span>
          </div>
        </div>
      </div>

      <!-- matching -->
      <div v-else-if="question.questionType === 'matching'" class="qp-match-dnd">
        <div class="qp-match-list">
          <div
            v-for="(leftText, lIdx) in matchLeftItems"
            :key="lIdx"
            class="qp-match-row"
          >
            <div class="qp-match-left">{{ leftText }}</div>

            <div
              :data-match-left-idx="lIdx"
              class="qp-match-dropzone"
              :class="{
                'qp-match-dropzone--over': dragOverLeftIdx === lIdx,
                'qp-match-dropzone--filled': answer?.[String(lIdx)] !== undefined && answer?.[String(lIdx)] !== null && answer?.[String(lIdx)] !== ''
              }"
            >
              <template
                v-if="answer?.[String(lIdx)] !== undefined && answer?.[String(lIdx)] !== null && answer?.[String(lIdx)] !== ''"
              >
                <div
                  class="qp-match-chip qp-match-chip--assigned"
                  @pointerdown="
                    beginPointerDrag(
                      {
                        kind: 'matching',
                        matchInfo: {
                          source: 'slot',
                          fromLeftIdx: lIdx,
                          rightIdx: Number(answer[String(lIdx)])
                        }
                      },
                      matchRightItems[Number(answer[String(lIdx)])] || '',
                      $event
                    )
                  "
                >
                  <span class="qp-drag-handle" aria-hidden="true">⋮⋮</span>
                  <span class="qp-match-chip-text">
                    {{ matchRightItems[Number(answer[String(lIdx)])] }}
                  </span>
                  <button
                    type="button"
                    class="qp-match-clear-btn"
                    title="Прибрати відповідність"
                    :disabled="submitting"
                    @pointerdown.stop
                    @click.stop="setMatch(lIdx, '')"
                  >
                    ×
                  </button>
                </div>
              </template>
              <span v-else class="qp-match-placeholder">
                Перетягніть відповідність сюди
              </span>
            </div>
          </div>
        </div>

        <div
          data-match-pool="true"
          class="qp-match-pool"
          :class="{ 'qp-match-pool--over': dragOverPool }"
        >
          <div class="qp-match-pool-title">Варіанти для перетягування:</div>
          <div v-if="availableRightIndices.length > 0" class="qp-match-pool-items">
            <div
              v-for="rIdx in availableRightIndices"
              :key="rIdx"
              class="qp-match-chip"
              :class="{
                'qp-match-chip--dragging': draggedMatch?.source === 'pool' && draggedMatch?.rightIdx === rIdx
              }"
              @pointerdown="
                beginPointerDrag(
                  {
                    kind: 'matching',
                    matchInfo: { source: 'pool', rightIdx: Number(rIdx) }
                  },
                  matchRightItems[rIdx] || '',
                  $event
                )
              "
            >
              <span class="qp-drag-handle" aria-hidden="true">⋮⋮</span>
              <span class="qp-match-chip-text">{{ matchRightItems[rIdx] }}</span>
            </div>
          </div>
          <div v-else class="qp-match-pool-empty">
            Усі варіанти розподілено. Перетягніть картку назад сюди, щоб повернути.
          </div>
        </div>
      </div>

      <!-- number -->
      <div v-else-if="question.questionType === 'number'">
        <input
          type="text"
          v-model="answer"
          placeholder="Введіть число (наприклад, 12.5 або 12,5)"
          class="qp-input"
        />
      </div>

      <!-- text -->
      <div v-else-if="question.questionType === 'text'">
        <input
          type="text"
          v-model="answer"
          placeholder="Введіть текстову відповідь"
          class="qp-input"
        />
      </div>

      <!-- hotspot -->
      <div v-else-if="question.questionType === 'hotspot'">
        <HotspotCanvas
          v-if="question.attachmentUrl"
          :image-url="question.attachmentUrl"
          v-model="answer"
        />
        <p v-else class="qp-missing-img">Зображення для цього питання відсутнє.</p>
      </div>
    </div>

    <div class="qp-footer">
      <button
        type="button"
        :disabled="submitting"
        class="qp-submit-btn"
        @click="emit('submit-answer', answer)"
      >
        <span class="qp-submit-main">
          {{ submitting ? 'Збереження...' : 'Зберегти' }}
        </span>
        <span class="qp-submit-sub">
          {{ step === total ? 'і завершити тест' : 'і перейти далі' }}
        </span>
      </button>
    </div>

    <!-- Плаваюча картка під час перетягування пальцем або мишкою -->
    <Teleport to="body">
      <div
        v-if="ghostState"
        class="qp-drag-ghost"
        :style="{
          transform: `translate3d(${ghostState.x}px, ${ghostState.y}px, 0) translate(-50%, -50%)`
        }"
      >
        <span class="qp-drag-handle" aria-hidden="true">⋮⋮</span>
        <span>{{ ghostState.text }}</span>
      </div>
    </Teleport>
  </div>
</template>

<style>
/* Перетягування пальцем: браузер не повинен забирати жест собі (скрол, pull-to-refresh,
   виділення тексту, контекстне меню). Інакше приходить pointercancel, а сторінка
   на мобільному може втратити фокус, що тест сприймає як вихід. */
.qp-match-chip,
.qp-order-row .qp-drag-handle {
  touch-action: none;
  -webkit-user-select: none;
  user-select: none;
  -webkit-touch-callout: none;
  -webkit-tap-highlight-color: transparent;
}

.qp-order-row .qp-drag-handle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 44px;
  min-height: 44px;
}

.qp-drag-ghost {
  pointer-events: none;
  touch-action: none;
  -webkit-user-select: none;
  user-select: none;
}
</style>