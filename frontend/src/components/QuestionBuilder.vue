<script setup>
import { ref, watch } from 'vue';
import { apiFetch } from '../api';
import '../styles/builder.css';

const props = defineProps({
  editQuestion: {
    type: Object,
    default: null
  }
});

const emit = defineEmits(['add-question', 'save-question', 'cancel-edit']);

const questionType = ref('single');
const questionText = ref('');
const points = ref(1);
const errorMsg = ref('');

// Для single та multiple: масив варіантів і масив індексів правильних
const choiceItems = ref(['', '']);
const correctChoiceIndices = ref([0]);

// Для ordering: елементи в правильному порядку (від 1-го до останнього)
const orderItems = ref(['', '']);

// Для matching: пари { left, right }
const matchPairs = ref([
  { left: '', right: '' },
  { left: '', right: '' }
]);

// Для number
const numberVal = ref('');
const numberTol = ref(0);

// Для text
const textAnswers = ref(['']);
const caseSensitive = ref(false);

// Для hotspot
const hotspotAttachmentId = ref(null);
const hotspotImageUrl = ref('');
const hotspotFileName = ref('');
const hotspotUploading = ref(false);
const hotspotShape = ref('rect'); // 'rect' | 'circle' | 'polygon'
const hotspotArea = ref({
  x: 15,
  y: 15,
  width: 25,
  height: 20,
  cx: 30,
  cy: 30,
  rx: 12,
  ry: 12
});
const hotspotPolygon = ref([]); // [{ x, y }, ...] у відсотках 0..100
const isDrawingHotspot = ref(false);
const drawStart = ref(null);
const previewImgRef = ref(null);

let isHydratingFromProp = false;

watch(questionType, (newType) => {
  errorMsg.value = '';
  if (isHydratingFromProp) return;
  if (newType === 'single') {
    correctChoiceIndices.value = [correctChoiceIndices.value[0] ?? 0];
  }
});

function resetBuilder() {
  questionType.value = 'single';
  questionText.value = '';
  points.value = 1;
  choiceItems.value = ['', ''];
  correctChoiceIndices.value = [0];
  orderItems.value = ['', ''];
  matchPairs.value = [
    { left: '', right: '' },
    { left: '', right: '' }
  ];
  numberVal.value = '';
  numberTol.value = 0;
  textAnswers.value = [''];
  caseSensitive.value = false;
  hotspotAttachmentId.value = null;
  hotspotImageUrl.value = '';
  hotspotFileName.value = '';
  hotspotShape.value = 'rect';
  hotspotArea.value = {
    x: 15,
    y: 15,
    width: 25,
    height: 20,
    cx: 30,
    cy: 30,
    rx: 12,
    ry: 12
  };
  hotspotPolygon.value = [];
  isDrawingHotspot.value = false;
  drawStart.value = null;
  errorMsg.value = '';
}

function hydrateFromQuestion(q) {
  isHydratingFromProp = true;
  try {
    resetBuilder();

    const type = q.questionType || q.question_type || 'single';
    questionType.value = type;
    questionText.value = q.questionText ?? q.question_text ?? '';
    points.value = Number(q.points) || 1;

    const payload = q.clientPayload ?? q.client_payload ?? {};
    const answer = q.correctAnswer ?? q.correct_answer ?? null;

    if (type === 'single' || type === 'multiple') {
      const opts = Array.isArray(payload?.options) && payload.options.length >= 2
        ? [...payload.options]
        : ['', ''];
      choiceItems.value = opts;

      const ansArr = Array.isArray(answer)
        ? answer.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n >= 0 && n < opts.length)
        : [];

      if (type === 'single') {
        correctChoiceIndices.value = [ansArr[0] ?? 0];
      } else {
        correctChoiceIndices.value = ansArr;
      }
    } else if (type === 'ordering') {
      const opts = Array.isArray(payload?.options) && payload.options.length >= 2
        ? [...payload.options]
        : ['', ''];
      if (Array.isArray(answer) && answer.length === opts.length) {
        const ordered = answer
          .map((idx) => opts[Number(idx)])
          .filter((v) => v !== undefined);
        orderItems.value = ordered.length === opts.length ? ordered : opts;
      } else {
        orderItems.value = opts;
      }
    } else if (type === 'matching') {
      const leftArr = Array.isArray(payload?.left) ? payload.left : [];
      const rightArr = Array.isArray(payload?.right) ? payload.right : [];
      const pairs = [];

      if (answer && typeof answer === 'object' && !Array.isArray(answer)) {
        for (let i = 0; i < leftArr.length; i++) {
          const rIdx = answer[String(i)] ?? answer[i];
          pairs.push({
            left: String(leftArr[i] ?? ''),
            right: String(rightArr[rIdx] ?? rightArr[i] ?? '')
          });
        }
      } else {
        const maxLen = Math.max(leftArr.length, rightArr.length, 2);
        for (let i = 0; i < maxLen; i++) {
          pairs.push({
            left: String(leftArr[i] ?? ''),
            right: String(rightArr[i] ?? '')
          });
        }
      }

      matchPairs.value = pairs.length >= 2 ? pairs : [
        { left: '', right: '' },
        { left: '', right: '' }
      ];
    } else if (type === 'number') {
      numberVal.value = answer?.value !== undefined && answer?.value !== null ? String(answer.value) : '';
      numberTol.value = answer?.tolerance !== undefined && answer?.tolerance !== null ? Number(answer.tolerance) : 0;
    } else if (type === 'text') {
      const acc = Array.isArray(answer?.accepted) && answer.accepted.length > 0
        ? [...answer.accepted]
        : [''];
      textAnswers.value = acc;
      caseSensitive.value = Boolean(answer?.caseSensitive);
    } else if (type === 'hotspot') {
      const attId = q.attachmentId ?? q.attachment_id ?? null;
      hotspotAttachmentId.value = attId;
      hotspotImageUrl.value = attId ? `/api/attachments/${attId}` : '';
      hotspotFileName.value = attId ? `Зображення #${attId}` : '';

      const shape = answer?.shape || 'rect';
      hotspotShape.value = shape;

      if (shape === 'polygon') {
        hotspotPolygon.value = Array.isArray(answer?.points) ? [...answer.points] : [];
      } else if (shape === 'circle') {
        hotspotArea.value = {
          ...hotspotArea.value,
          cx: Number(answer?.cx ?? 30),
          cy: Number(answer?.cy ?? 30),
          rx: Number(answer?.rx ?? 12),
          ry: Number(answer?.ry ?? 12)
        };
      } else {
        hotspotArea.value = {
          ...hotspotArea.value,
          x: Number(answer?.x ?? 15),
          y: Number(answer?.y ?? 15),
          width: Number(answer?.width ?? 25),
          height: Number(answer?.height ?? 20)
        };
      }
    }
  } finally {
    isHydratingFromProp = false;
  }
}

watch(
  () => props.editQuestion,
  (q) => {
    if (q) {
      hydrateFromQuestion(q);
    } else {
      resetBuilder();
    }
  },
  { immediate: true, deep: true }
);

// --- Робота з варіантами (single / multiple) ---
function addChoice() {
  choiceItems.value.push('');
}

function removeChoice(idx) {
  if (choiceItems.value.length <= 2) return;
  choiceItems.value.splice(idx, 1);
  correctChoiceIndices.value = correctChoiceIndices.value
    .filter((i) => i !== idx)
    .map((i) => (i > idx ? i - 1 : i));

  if (questionType.value === 'single' && correctChoiceIndices.value.length === 0) {
    correctChoiceIndices.value = [0];
  }
}

function selectSingleCorrect(idx) {
  correctChoiceIndices.value = [idx];
}

function toggleMultipleCorrect(idx) {
  const set = new Set(correctChoiceIndices.value);
  if (set.has(idx)) set.delete(idx);
  else set.add(idx);
  correctChoiceIndices.value = Array.from(set).sort((a, b) => a - b);
}

// --- Робота з ordering ---
function addOrderItem() {
  orderItems.value.push('');
}

function removeOrderItem(idx) {
  if (orderItems.value.length <= 2) return;
  orderItems.value.splice(idx, 1);
}

function moveOrderItem(idx, delta) {
  const target = idx + delta;
  if (target < 0 || target >= orderItems.value.length) return;
  const copy = [...orderItems.value];
  [copy[idx], copy[target]] = [copy[target], copy[idx]];
  orderItems.value = copy;
}

// --- Робота з matching ---
function addMatchPair() {
  matchPairs.value.push({ left: '', right: '' });
}

function removeMatchPair(idx) {
  if (matchPairs.value.length <= 2) return;
  matchPairs.value.splice(idx, 1);
}

// --- Робота з text ---
function addTextAnswer() {
  textAnswers.value.push('');
}

function removeTextAnswer(idx) {
  if (textAnswers.value.length <= 1) return;
  textAnswers.value.splice(idx, 1);
}

// --- Робота з hotspot ---
async function onHotspotUpload(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  errorMsg.value = '';
  hotspotFileName.value = file.name;
  hotspotUploading.value = true;
  try {
    const fd = new FormData();
    fd.append('image', file);
    const data = await apiFetch('/api/admin/attachments', {
      method: 'POST',
      body: fd
    });
    hotspotAttachmentId.value = data.attachmentId;
    hotspotImageUrl.value = data.url;
  } catch (err) {
    errorMsg.value = err.message || 'Помилка завантаження зображення';
  } finally {
    hotspotUploading.value = false;
  }
}

function getRelativePercent(clientX, clientY) {
  if (!previewImgRef.value) return null;
  const rect = previewImgRef.value.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;

  const px = ((clientX - rect.left) / rect.width) * 100;
  const py = ((clientY - rect.top) / rect.height) * 100;

  return {
    x: Number(Math.max(0, Math.min(100, px)).toFixed(1)),
    y: Number(Math.max(0, Math.min(100, py)).toFixed(1))
  };
}

function distancePct(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function onHotspotPointerDown(e) {
  if (!hotspotImageUrl.value) return;
  const pt = getRelativePercent(e.clientX, e.clientY);
  if (!pt) return;

  isDrawingHotspot.value = true;
  drawStart.value = pt;
  e.currentTarget.setPointerCapture?.(e.pointerId);

  if (hotspotShape.value === 'rect') {
    hotspotArea.value = { ...hotspotArea.value, x: pt.x, y: pt.y, width: 1, height: 1 };
  } else if (hotspotShape.value === 'circle') {
    hotspotArea.value = { ...hotspotArea.value, cx: pt.x, cy: pt.y, rx: 1, ry: 1 };
  } else {
    hotspotPolygon.value = [pt];
  }
}

function onHotspotPointerMove(e) {
  if (!isDrawingHotspot.value || !drawStart.value) return;
  const pt = getRelativePercent(e.clientX, e.clientY);
  if (!pt) return;

  const start = drawStart.value;
  if (hotspotShape.value === 'rect') {
    const x = Number(Math.min(start.x, pt.x).toFixed(1));
    const y = Number(Math.min(start.y, pt.y).toFixed(1));
    const width = Number(Math.max(1, Math.min(100 - x, Math.abs(pt.x - start.x))).toFixed(1));
    const height = Number(Math.max(1, Math.min(100 - y, Math.abs(pt.y - start.y))).toFixed(1));
    hotspotArea.value = { ...hotspotArea.value, x, y, width, height };
  } else if (hotspotShape.value === 'circle') {
    const cx = start.x;
    const cy = start.y;
    const rx = Number(Math.max(1, Math.min(cx, 100 - cx, Math.abs(pt.x - cx))).toFixed(1));
    const ry = Number(Math.max(1, Math.min(cy, 100 - cy, Math.abs(pt.y - cy))).toFixed(1));
    hotspotArea.value = { ...hotspotArea.value, cx, cy, rx, ry };
  } else {
    const pts = hotspotPolygon.value;
    const last = pts[pts.length - 1];
    if (!last || distancePct(last, pt) >= 1.2) {
      hotspotPolygon.value = [...pts, pt];
    }
  }
}

function onHotspotPointerUp(e) {
  if (!isDrawingHotspot.value) return;
  isDrawingHotspot.value = false;
  drawStart.value = null;
  if (e.currentTarget?.hasPointerCapture?.(e.pointerId)) {
    e.currentTarget.releasePointerCapture(e.pointerId);
  }
}

function clearHotspotPolygon() {
  hotspotPolygon.value = [];
}

function handleCancelEdit() {
  resetBuilder();
  emit('cancel-edit');
}

function handleSaveQuestion() {
  errorMsg.value = '';
  const text = questionText.value.trim();
  if (!text) {
    errorMsg.value = 'Введіть текст запитання.';
    return;
  }

  let clientPayload = null;
  let correctAnswer = null;
  let attachmentId = null;

  if (questionType.value === 'single') {
    const cleaned = choiceItems.value.map((s) => s.trim());
    if (cleaned.length < 2 || cleaned.some((s) => !s)) {
      errorMsg.value = 'Заповніть усі варіанти відповіді (мінімум 2).';
      return;
    }
    const chosen = correctChoiceIndices.value[0];
    if (chosen === undefined || chosen < 0 || chosen >= cleaned.length) {
      errorMsg.value = 'Позначте правильну відповідь.';
      return;
    }
    clientPayload = { options: cleaned };
    correctAnswer = [chosen];
  } else if (questionType.value === 'multiple') {
    const cleaned = choiceItems.value.map((s) => s.trim());
    if (cleaned.length < 2 || cleaned.some((s) => !s)) {
      errorMsg.value = 'Заповніть усі варіанти відповіді (мінімум 2).';
      return;
    }
    const validIndices = correctChoiceIndices.value.filter((i) => i >= 0 && i < cleaned.length);
    if (validIndices.length === 0) {
      errorMsg.value = 'Позначте хоча б одну правильну відповідь.';
      return;
    }
    clientPayload = { options: cleaned };
    correctAnswer = validIndices;
  } else if (questionType.value === 'ordering') {
    const cleaned = orderItems.value.map((s) => s.trim());
    if (cleaned.length < 2 || cleaned.some((s) => !s)) {
      errorMsg.value = 'Заповніть усі елементи послідовності (мінімум 2).';
      return;
    }
    clientPayload = { options: cleaned };
    correctAnswer = cleaned.map((_, idx) => idx);
  } else if (questionType.value === 'matching') {
    const validPairs = matchPairs.value.filter((p) => p.left.trim() && p.right.trim());
    if (validPairs.length < 2) {
      errorMsg.value = 'Заповніть щонайменше 2 пари для співставлення.';
      return;
    }
    const left = validPairs.map((p) => p.left.trim());
    const right = validPairs.map((p) => p.right.trim());
    const mapObj = {};
    validPairs.forEach((_, idx) => {
      mapObj[String(idx)] = idx;
    });
    clientPayload = { left, right };
    correctAnswer = mapObj;
  } else if (questionType.value === 'number') {
    if (String(numberVal.value).trim() === '' || Number.isNaN(Number(numberVal.value))) {
      errorMsg.value = 'Введіть коректне правильне число.';
      return;
    }
    correctAnswer = {
      value: Number(numberVal.value),
      tolerance: Math.abs(Number(numberTol.value) || 0)
    };
  } else if (questionType.value === 'text') {
    const accepted = textAnswers.value.map((s) => s.trim()).filter(Boolean);
    if (accepted.length === 0) {
      errorMsg.value = 'Вкажіть хоча б одну правильну текстову відповідь.';
      return;
    }
    correctAnswer = {
      accepted,
      caseSensitive: caseSensitive.value
    };
  } else if (questionType.value === 'hotspot') {
    if (!hotspotAttachmentId.value) {
      errorMsg.value = 'Завантажте зображення для вибору області.';
      return;
    }
    attachmentId = hotspotAttachmentId.value;
    if (hotspotShape.value === 'polygon') {
      if (hotspotPolygon.value.length < 3) {
        errorMsg.value = 'Намалюйте область від руки (потрібно щонайменше 3 точки).';
        return;
      }
      correctAnswer = {
        shape: 'polygon',
        points: hotspotPolygon.value
      };
    } else if (hotspotShape.value === 'circle') {
      correctAnswer = {
        shape: 'circle',
        cx: Number(hotspotArea.value.cx) || 0,
        cy: Number(hotspotArea.value.cy) || 0,
        rx: Number(hotspotArea.value.rx) || 5,
        ry: Number(hotspotArea.value.ry) || 5
      };
    } else {
      correctAnswer = {
        shape: 'rect',
        x: Number(hotspotArea.value.x) || 0,
        y: Number(hotspotArea.value.y) || 0,
        width: Number(hotspotArea.value.width) || 20,
        height: Number(hotspotArea.value.height) || 20
      };
    }
  }

  const questionData = {
    id: props.editQuestion?.id || null,
    questionText: text,
    questionType: questionType.value,
    points: Number(points.value) || 1,
    clientPayload,
    correctAnswer,
    attachmentId
  };

  if (props.editQuestion) {
    emit('save-question', questionData);
  } else {
    emit('add-question', questionData);
  }

  resetBuilder();
}
</script>

<template>
  <div class="qb-card">
    <!-- Верхній рядок: тип питання та бали -->
    <div class="qb-header">
      <div class="qb-header-left">
        <span class="qb-tag">{{ props.editQuestion ? 'Редагування запитання' : 'Нове запитання' }}</span>
        <select v-model="questionType" class="qb-select">
          <option value="single">З однією правильною відповіддю</option>
          <option value="multiple">З кількома правильними відповідями</option>
          <option value="ordering">Впорядкування послідовності</option>
          <option value="matching">Співставлення пар</option>
          <option value="number">Числове значення</option>
          <option value="text">Текстова відповідь</option>
          <option value="hotspot">Вибір частини зображення</option>
        </select>
      </div>

      <label class="qb-points-label">
        <span>Балів за питання:</span>
        <input
          v-model="points"
          type="number"
          min="0.25"
          step="0.25"
          class="qb-points-input"
        />
      </label>
    </div>

    <!-- Текст запитання -->
    <div class="qb-field-group">
      <label class="qb-label">Запитання:</label>
      <textarea
        v-model="questionText"
        rows="3"
        placeholder="Введіть текст запитання..."
        class="qb-question-textarea"
      />
    </div>

    <!-- SINGLE / MULTIPLE -->
    <div v-if="questionType === 'single' || questionType === 'multiple'" class="qb-section">
      <div class="qb-label">Варіанти відповідей:</div>

      <div
        v-for="(item, idx) in choiceItems"
        :key="idx"
        class="qb-choice-card"
        :class="{ 'qb-choice-card--correct': correctChoiceIndices.includes(idx) }"
      >
        <div class="qb-choice-top">
          <label
            class="qb-check-label"
            :class="{ 'qb-check-label--active': correctChoiceIndices.includes(idx) }"
          >
            <input
              v-if="questionType === 'single'"
              type="radio"
              name="singleCorrectRadio"
              :checked="correctChoiceIndices[0] === idx"
              class="qb-check-input"
              @change="selectSingleCorrect(idx)"
            />
            <input
              v-else
              type="checkbox"
              :checked="correctChoiceIndices.includes(idx)"
              class="qb-check-input"
              @change="toggleMultipleCorrect(idx)"
            />
            <span>
              {{ correctChoiceIndices.includes(idx) ? 'Правильна відповідь' : 'Позначити як правильну' }}
            </span>
          </label>

          <button
            v-if="choiceItems.length > 2"
            type="button"
            class="qb-remove-btn"
            title="Видалити варіант"
            @click="removeChoice(idx)"
          >
            ✕
          </button>
        </div>

        <input
          v-model="choiceItems[idx]"
          type="text"
          :placeholder="`Варіант ${idx + 1}`"
          class="qb-input"
        />
      </div>

      <button type="button" class="qb-add-btn" @click="addChoice">
        + Додати варіант відповіді
      </button>
    </div>

    <!-- ORDERING -->
    <div v-else-if="questionType === 'ordering'" class="qb-section">
      <div class="qb-label">
        Розташуйте елементи у <span class="qb-hint-highlight">правильному порядку</span> (1, 2, 3...):
      </div>

      <div v-for="(item, idx) in orderItems" :key="idx" class="qb-order-row">
        <span class="qb-order-badge">{{ idx + 1 }}</span>

        <input
          v-model="orderItems[idx]"
          type="text"
          :placeholder="`Крок ${idx + 1}`"
          class="qb-input qb-input--grow"
        />

        <button
          type="button"
          :disabled="idx === 0"
          class="qb-move-btn"
          @click="moveOrderItem(idx, -1)"
        >
          ↑
        </button>
        <button
          type="button"
          :disabled="idx === orderItems.length - 1"
          class="qb-move-btn"
          @click="moveOrderItem(idx, 1)"
        >
          ↓
        </button>
        <button
          v-if="orderItems.length > 2"
          type="button"
          class="qb-remove-btn"
          @click="removeOrderItem(idx)"
        >
          ✕
        </button>
      </div>

      <button type="button" class="qb-add-btn" @click="addOrderItem">
        + Додати крок
      </button>
    </div>

    <!-- MATCHING -->
    <div v-else-if="questionType === 'matching'" class="qb-section">
      <div class="qb-label">
        Правильні пари співставлення (ліва частина ↔ права частина):
      </div>

      <div v-for="(pair, idx) in matchPairs" :key="idx" class="qb-match-row">
        <input
          v-model="pair.left"
          type="text"
          :placeholder="`Лівий елемент ${idx + 1}`"
          class="qb-input"
        />
        <span class="qb-match-arrow">↔</span>
        <input
          v-model="pair.right"
          type="text"
          :placeholder="`Відповідь ${idx + 1}`"
          class="qb-input"
        />
        <button
          v-if="matchPairs.length > 2"
          type="button"
          class="qb-remove-btn"
          @click="removeMatchPair(idx)"
        >
          ✕
        </button>
      </div>

      <button type="button" class="qb-add-btn" @click="addMatchPair">
        + Додати пару
      </button>
    </div>

    <!-- NUMBER -->
    <div v-else-if="questionType === 'number'" class="qb-grid-two">
      <div>
        <label class="qb-sublabel">Правильне число</label>
        <input
          v-model="numberVal"
          type="number"
          step="any"
          placeholder="Напр. 42"
          class="qb-input"
        />
      </div>
      <div>
        <label class="qb-sublabel">Допустима похибка (±)</label>
        <input
          v-model="numberTol"
          type="number"
          step="any"
          min="0"
          placeholder="0"
          class="qb-input"
        />
      </div>
    </div>

    <!-- TEXT -->
    <div v-else-if="questionType === 'text'" class="qb-section">
      <div class="qb-text-head">
        <span class="qb-label">Зараховані текстові відповіді:</span>
        <label class="qb-case-label">
          <input v-model="caseSensitive" type="checkbox" />
          <span>Враховувати регістр</span>
        </label>
      </div>

      <div v-for="(ans, idx) in textAnswers" :key="idx" class="qb-text-row">
        <input
          v-model="textAnswers[idx]"
          type="text"
          placeholder="Допустимий варіант відповіді"
          class="qb-input qb-input--grow"
        />
        <button
          v-if="textAnswers.length > 1"
          type="button"
          class="qb-remove-btn"
          @click="removeTextAnswer(idx)"
        >
          ✕
        </button>
      </div>

      <button type="button" class="qb-add-btn" @click="addTextAnswer">
        + Додати синонім / варіант
      </button>
    </div>

    <!-- HOTSPOT -->
    <div v-else-if="questionType === 'hotspot'" class="qb-section">
      <div>
        <label class="qb-sublabel">
          Зображення (JPG, PNG, WEBP, до 2 МБ)
        </label>
        <div class="qb-file-row">
          <input
            id="qb-hotspot-file"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            class="qb-file-input--hidden"
            @change="onHotspotUpload"
          />
          <label for="qb-hotspot-file" class="qb-file-btn">
            📁 Вибрати файл
          </label>
          <span class="qb-file-name">
            {{ hotspotFileName || 'Файл не вибрано' }}
          </span>
        </div>
        <p v-if="hotspotUploading" class="qb-uploading">Завантаження...</p>
      </div>

      <div v-if="hotspotImageUrl" class="qb-hotspot-box">
        <div class="qb-hotspot-toolbar">
          <div class="qb-shape-switch">
            <button
              type="button"
              class="qb-shape-btn"
              :class="{ 'qb-shape-btn--active': hotspotShape === 'rect' }"
              @click="hotspotShape = 'rect'"
            >
              ▭ Прямокутник
            </button>
            <button
              type="button"
              class="qb-shape-btn"
              :class="{ 'qb-shape-btn--active': hotspotShape === 'circle' }"
              @click="hotspotShape = 'circle'"
            >
              ◯ Коло
            </button>
            <button
              type="button"
              class="qb-shape-btn"
              :class="{ 'qb-shape-btn--active': hotspotShape === 'polygon' }"
              @click="hotspotShape = 'polygon'"
            >
              ✎ Довільна (від руки)
            </button>
          </div>
          <p class="qb-hotspot-tip">
            Затисніть ліву кнопку миші та проведіть по зображенню, щоб задати область.
          </p>
        </div>

        <div
          class="qb-hotspot-canvas"
          @pointerdown="onHotspotPointerDown"
          @pointermove="onHotspotPointerMove"
          @pointerup="onHotspotPointerUp"
          @pointercancel="onHotspotPointerUp"
        >
          <img
            ref="previewImgRef"
            :src="hotspotImageUrl"
            alt="Зона правильної відповіді"
            class="qb-hotspot-img"
            draggable="false"
          />

          <div
            v-if="hotspotShape === 'rect'"
            class="qb-hotspot-rect"
            :style="{
              left: `${hotspotArea.x}%`,
              top: `${hotspotArea.y}%`,
              width: `${hotspotArea.width}%`,
              height: `${hotspotArea.height}%`
            }"
          />
          <div
            v-else-if="hotspotShape === 'circle'"
            class="qb-hotspot-rect qb-hotspot-rect--circle"
            :style="{
              left: `${hotspotArea.cx - hotspotArea.rx}%`,
              top: `${hotspotArea.cy - hotspotArea.ry}%`,
              width: `${hotspotArea.rx * 2}%`,
              height: `${hotspotArea.ry * 2}%`
            }"
          />
          <svg
            v-else-if="hotspotPolygon.length > 0"
            class="qb-hotspot-svg"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
          >
            <polygon
              class="qb-poly-shape"
              :points="hotspotPolygon.map((p) => `${p.x},${p.y}`).join(' ')"
            />
          </svg>
        </div>

        <div v-if="hotspotShape === 'rect'" class="qb-hotspot-coords">
          <label class="qb-coord-label">
            X (%)
            <input v-model="hotspotArea.x" type="number" step="0.5" min="0" max="100" class="qb-coord-input" />
          </label>
          <label class="qb-coord-label">
            Y (%)
            <input v-model="hotspotArea.y" type="number" step="0.5" min="0" max="100" class="qb-coord-input" />
          </label>
          <label class="qb-coord-label">
            Ширина (%)
            <input v-model="hotspotArea.width" type="number" step="0.5" min="1" max="100" class="qb-coord-input" />
          </label>
          <label class="qb-coord-label">
            Висота (%)
            <input v-model="hotspotArea.height" type="number" step="0.5" min="1" max="100" class="qb-coord-input" />
          </label>
        </div>

        <div v-else-if="hotspotShape === 'circle'" class="qb-hotspot-coords">
          <label class="qb-coord-label">
            Центр X (%)
            <input v-model="hotspotArea.cx" type="number" step="0.5" min="0" max="100" class="qb-coord-input" />
          </label>
          <label class="qb-coord-label">
            Центр Y (%)
            <input v-model="hotspotArea.cy" type="number" step="0.5" min="0" max="100" class="qb-coord-input" />
          </label>
          <label class="qb-coord-label">
            Радіус X (%)
            <input v-model="hotspotArea.rx" type="number" step="0.5" min="1" max="50" class="qb-coord-input" />
          </label>
          <label class="qb-coord-label">
            Радіус Y (%)
            <input v-model="hotspotArea.ry" type="number" step="0.5" min="1" max="50" class="qb-coord-input" />
          </label>
        </div>

        <div v-else class="qb-hotspot-actions">
          <span>Точок у контурі: {{ hotspotPolygon.length }}</span>
          <button
            v-if="hotspotPolygon.length > 0"
            type="button"
            class="qb-clear-poly-btn"
            @click="clearHotspotPolygon"
          >
            Очистити контур
          </button>
        </div>
      </div>
    </div>

    <p v-if="errorMsg" class="qb-error">{{ errorMsg }}</p>

    <div class="qb-footer">
      <button
        v-if="props.editQuestion"
        type="button"
        class="admin-btn admin-btn--secondary"
        @click="handleCancelEdit"
      >
        Скасувати редагування
      </button>
      <button type="button" class="qb-submit-btn" @click="handleSaveQuestion">
        {{ props.editQuestion ? 'Зберегти запитання' : 'Додати запитання до тесту' }}
      </button>
    </div>
  </div>
</template>