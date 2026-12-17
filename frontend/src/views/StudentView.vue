<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue';
import { apiFetch } from '../api';
import QuestionPlayer from '../components/QuestionPlayer.vue';
import '../styles/student.css';

const screen = ref('login'); // 'login' | 'playing' | 'finished'

// Форма входу
const studentName = ref('');
const studentClass = ref('');
const accessCode = ref('');
const loginError = ref('');
const starting = ref(false);

// Стан активного тесту
const testTitle = ref('');
const question = ref(null);
const step = ref(1);
const total = ref(1);
const tabSwitches = ref(0);
const submitting = ref(false);
const answerError = ref('');
const timeExpiredNotice = ref(false);
const escFinishedNotice = ref(false);

// Попередження на 5 секунд
const warningVisible = ref(false);
const warningText = ref('');
const warningSeconds = ref(5);
const showFullscreenBtn = ref(false);

// Таймер (у секундах, null — без обмеження часу)
const remainingSeconds = ref(null);
let timerInterval = null;
let autoSubmitting = false;
let wasFullscreenDuringPlay = false;

let graceTimeout = null;
let countdownTimer = null;
let blurCheckTimeout = null;
let violationSentForCurrentAlert = false;
let lastViolationAt = 0;
let armedByHotkeyAt = 0;

// Позиціонування шапки з таймером через VisualViewport (щоб не "їхала" при виїзді клавіатури)
const headerFixedStyle = ref({});
let vvScrollRaf = null;

// Власний стан фокусу (document.hasFocus() на мобільних ненадійний)
let windowFocused = true;
// Відстеження розміру вікна (спліт-екран, плаваючі вікна на Android / iPad)
let resizeTimeout = null;
let resizeWarningActive = false;
const viewportMax = {
  portrait: { w: 0, h: 0 },
  landscape: { w: 0, h: 0 }
};

// Активна взаємодія пальцем (перетягування відповідей тощо).
const INTERACTION_TAIL_MS = 1500;
const EDGE_GESTURE_ZONE_PX = 24;
let pointerDown = false;
let dragging = false;
let lastInteractionAt = 0;
let afterInteractionTimeout = null;

// Підсумок (підрахований на сервері)
const finalScore = ref(0);
const maxScore = ref(0);
const finalPercent = ref(null);
const finalGrade = ref(null);
const maxGrade = ref(null);

const isIosDevice = computed(() => {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return (
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
});

const isAndroidDevice = computed(() => {
  if (typeof navigator === 'undefined') return false;
  return /Android/i.test(navigator.userAgent || '');
});

const isMobileDevice = computed(() => isIosDevice.value || isAndroidDevice.value);

const formattedTime = computed(() => {
  if (remainingSeconds.value === null || remainingSeconds.value === undefined) return '';
  const totalSec = Math.max(0, Math.floor(remainingSeconds.value));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
});

function updateHeaderViewportPosition() {
  if (vvScrollRaf) {
    cancelAnimationFrame(vvScrollRaf);
    vvScrollRaf = null;
  }

  vvScrollRaf = requestAnimationFrame(() => {
    const vv = window.visualViewport;
    if (!vv) {
      headerFixedStyle.value = {
        top: '0px',
        left: '0px',
        right: '0px',
        width: '100%',
        transform: 'none'
      };
      return;
    }

    const topPx = Math.max(0, Math.round(vv.offsetTop));
    const leftPx = Math.max(0, Math.round(vv.offsetLeft));
    const widthPx = Math.round(vv.width);

    headerFixedStyle.value = {
      top: `${topPx}px`,
      left: `${leftPx}px`,
      right: 'auto',
      width: `${widthPx}px`,
      transform: 'translateZ(0)'
    };
  });
}

function handleInputBlurRestoreScroll() {
  if (!isMobileDevice.value || screen.value !== 'playing') return;
  setTimeout(() => {
    if (isTextInputFocused()) return;
    if (window.scrollY > 0 && window.scrollY < 160) {
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
    updateHeaderViewportPosition();
  }, 180);
}

function supportsFullscreen() {
  if (isIosDevice.value) return false;
  const el = document.documentElement;
  return Boolean(
    el &&
      (el.requestFullscreen ||
        el.webkitRequestFullscreen ||
        el.mozRequestFullScreen ||
        el.msRequestFullscreen)
  );
}

function getFullscreenElement() {
  return (
    document.fullscreenElement ||
    document.webkitFullscreenElement ||
    document.mozFullScreenElement ||
    document.msFullscreenElement ||
    null
  );
}

function clearBlurCheck() {
  if (blurCheckTimeout) {
    clearTimeout(blurCheckTimeout);
    blurCheckTimeout = null;
  }
}

function clearGraceTimers() {
  clearBlurCheck();
  if (graceTimeout) {
    clearTimeout(graceTimeout);
    graceTimeout = null;
  }
  if (countdownTimer) {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }
}

function hideWarning() {
  clearGraceTimers();
  warningVisible.value = false;
  warningText.value = '';
  warningSeconds.value = 5;
  showFullscreenBtn.value = false;
  violationSentForCurrentAlert = false;
  resizeWarningActive = false;
}

function currentOrientation() {
  return window.innerWidth >= window.innerHeight ? 'landscape' : 'portrait';
}

function captureViewport() {
  const m = viewportMax[currentOrientation()];
  m.w = Math.max(m.w, window.innerWidth);
  m.h = Math.max(m.h, window.innerHeight);
}

function isTextInputFocused() {
  const el = document.activeElement;
  return Boolean(
    el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)
  );
}

function isViewportShrunk() {
  if (!isMobileDevice.value) return false;
  if (wasFullscreenDuringPlay && supportsFullscreen()) return false;
  if (isTextInputFocused()) return false;
  const m = viewportMax[currentOrientation()];
  if (!m.w || !m.h) return false;
  return window.innerWidth < m.w * 0.85 || window.innerHeight < m.h * 0.75;
}

function handleViewportResize() {
  updateHeaderViewportPosition();
  if (!isMobileDevice.value) return;
  if (wasFullscreenDuringPlay && supportsFullscreen()) return;
  clearTimeout(resizeTimeout);
  resizeTimeout = setTimeout(() => {
    if (screen.value !== 'playing' || autoSubmitting) {
      if (screen.value !== 'playing') captureViewport();
      return;
    }

    if (isUserInteracting()) {
      scheduleAfterInteraction();
      return;
    }

    if (isViewportShrunk()) {
      triggerThreeSecondWarning(
        'Виявлено зміну розміру вікна (розділений екран або плаваюче вікно). Поверніть повний розмір протягом',
        false
      );
      resizeWarningActive = true;
      return;
    }

    if (!isTextInputFocused()) captureViewport();
    if (resizeWarningActive && warningVisible.value && windowFocused && !document.hidden) {
      hideWarning();
    }
  }, 300);
}

function sendCheatAlert(reason = 'focus_lost') {
  const now = Date.now();
  if (now - lastViolationAt < 800) return;
  lastViolationAt = now;

  tabSwitches.value += 1;

  fetch('/api/test/cheat-alert', {
    method: 'POST',
    credentials: 'include',
    keepalive: true,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason })
  }).catch(() => {});
}

function stopTimer() {
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
}

function toFiniteNumberOrNull(val) {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  return Number.isFinite(num) ? num : null;
}

function applyFinishedResult(data) {
  const source =
    data && typeof data === 'object'
      ? (data.result && typeof data.result === 'object'
          ? data.result
          : data.summary && typeof data.summary === 'object'
            ? data.summary
            : data)
      : {};

  const rawScore =
    toFiniteNumberOrNull(source.score) ??
    toFiniteNumberOrNull(source.totalScore) ??
    toFiniteNumberOrNull(data?.score) ??
    0;

  const rawMax =
    toFiniteNumberOrNull(source.maxScore) ??
    toFiniteNumberOrNull(source.max_score) ??
    toFiniteNumberOrNull(data?.maxScore) ??
    toFiniteNumberOrNull(data?.max_score) ??
    0;

  const rawPercent =
    toFiniteNumberOrNull(source.percent) ??
    toFiniteNumberOrNull(data?.percent) ??
    (rawMax > 0 ? Number(((rawScore / rawMax) * 100).toFixed(1)) : null);

  const rawGrade =
    toFiniteNumberOrNull(source.grade) ??
    toFiniteNumberOrNull(data?.grade);

  const rawMaxGrade =
    toFiniteNumberOrNull(source.maxGrade) ??
    toFiniteNumberOrNull(source.max_grade) ??
    toFiniteNumberOrNull(data?.maxGrade) ??
    toFiniteNumberOrNull(data?.max_grade) ??
    (rawGrade !== null ? 12 : null);

  const switches =
    toFiniteNumberOrNull(source.tabSwitches) ??
    toFiniteNumberOrNull(source.tab_switches) ??
    toFiniteNumberOrNull(data?.tabSwitches) ??
    toFiniteNumberOrNull(data?.tab_switches);

  finalScore.value = rawScore;
  maxScore.value = rawMax;
  finalPercent.value = rawPercent;
  finalGrade.value = rawGrade;
  maxGrade.value = rawMaxGrade;

  if (switches !== null) {
    tabSwitches.value = switches;
  }

  if (data?.timeExpired || source?.timeExpired) {
    timeExpiredNotice.value = true;
  }
}

function finishTestScreen(data) {
  stopTimer();
  hideWarning();
  wasFullscreenDuringPlay = false;
  applyFinishedResult(data);
  screen.value = 'finished';
}

async function finishTestAfterTimeout() {
  if (screen.value !== 'playing' || autoSubmitting) return;
  autoSubmitting = true;
  stopTimer();
  hideWarning();
  wasFullscreenDuringPlay = false;
  escFinishedNotice.value = true;
  submitting.value = true;
  answerError.value = '';

  try {
    const data = await apiFetch('/api/test/answer', {
      method: 'POST',
      body: JSON.stringify({ answer: null, abortedByEsc: true })
    });
    finishTestScreen(data);
  } catch (err) {
    answerError.value = err.message || 'Не вдалося завершити тест після виходу з повноекранного режиму';
  } finally {
    submitting.value = false;
    autoSubmitting = false;
  }
}

function triggerThreeSecondWarning(message, needFullscreen = false) {
  if (screen.value !== 'playing' || autoSubmitting) return;

  const canUseFs = Boolean(needFullscreen && supportsFullscreen());
  sendCheatAlert(canUseFs ? 'fullscreen_exit' : 'tab_or_focus_lost');

  if (warningVisible.value) {
    warningText.value = message;
    showFullscreenBtn.value = showFullscreenBtn.value || canUseFs;
    return;
  }

  warningVisible.value = true;
  warningText.value = message;
  showFullscreenBtn.value = canUseFs;
  violationSentForCurrentAlert = true;
  warningSeconds.value = 5;

  let left = 5;
  countdownTimer = setInterval(() => {
    left -= 1;
    warningSeconds.value = Math.max(0, left);
  }, 1000);

  graceTimeout = setTimeout(() => {
    clearGraceTimers();
    if (screen.value !== 'playing' || autoSubmitting) {
      hideWarning();
      return;
    }

    const stillLostFocus =
      document.hidden ||
      !document.hasFocus() ||
      (isMobileDevice.value && !windowFocused) ||
      isViewportShrunk();
    const stillOutOfFullscreen = canUseFs && !getFullscreenElement();

    if (stillLostFocus || stillOutOfFullscreen) {
      finishTestAfterTimeout();
      return;
    }

    hideWarning();
  }, 5000);
}

async function enterFullscreenMode() {
  const el = document.documentElement;
  if (!el || !supportsFullscreen()) return false;

  try {
    if (!getFullscreenElement()) {
      const req =
        el.requestFullscreen ||
        el.webkitRequestFullscreen ||
        el.mozRequestFullScreen ||
        el.msRequestFullscreen;
      await req.call(el);
    }
    if (getFullscreenElement()) {
      wasFullscreenDuringPlay = true;
      hideWarning();
      return true;
    }
  } catch (_) {}
  return false;
}

async function exitFullscreenMode() {
  try {
    wasFullscreenDuringPlay = false;
    const fsEl = getFullscreenElement();
    if (fsEl) {
      const exitFn =
        document.exitFullscreen ||
        document.webkitExitFullscreen ||
        document.mozCancelFullScreen ||
        document.msExitFullscreen;
      if (exitFn) {
        await exitFn.call(document);
      }
    }
  } catch (_) {}
}

function handleKeyDown(event) {
  if (screen.value !== 'playing') return;

  if (event.key === 'Escape' || event.code === 'Escape') {
    event.preventDefault();
    triggerThreeSecondWarning(
      'Натиснуто Esc. Поверніться у повноекранний режим протягом',
      wasFullscreenDuringPlay && supportsFullscreen()
    );
    return;
  }

  if (
    event.altKey ||
    event.metaKey ||
    event.ctrlKey ||
    event.key === 'Alt' ||
    event.key === 'Meta' ||
    event.key === 'OS' ||
    /^F\d{1,2}$/.test(event.key)
  ) {
    armedByHotkeyAt = Date.now();
  }
}

function handleFullscreenChange() {
  updateHeaderViewportPosition();
  if (getFullscreenElement()) {
    wasFullscreenDuringPlay = true;
    if (!document.hidden && document.hasFocus()) {
      hideWarning();
    }
    return;
  }

  if (screen.value === 'playing' && wasFullscreenDuringPlay && !autoSubmitting) {
    triggerThreeSecondWarning(
      'Ви вийшли з повноекранного режиму. Поверніться протягом',
      true
    );
  }
}

function handleVisibilityChange() {
  if (screen.value !== 'playing' || autoSubmitting) return;
  if (document.hidden) {
    triggerThreeSecondWarning(
      'Ви згорнули сторінку або перейшли в іншу вкладку / додаток. Поверніться протягом',
      wasFullscreenDuringPlay && supportsFullscreen()
    );
  } else if (!showFullscreenBtn.value || getFullscreenElement()) {
    hideWarning();
    updateHeaderViewportPosition();
  }
}

function markInteraction() {
  lastInteractionAt = Date.now();
}

function isUserInteracting() {
  const idle = Date.now() - lastInteractionAt;
  return (
    (pointerDown && idle < 30000) ||
    (dragging && idle < 8000) ||
    idle < INTERACTION_TAIL_MS
  );
}

function isSystemGestureZone(event) {
  const m = EDGE_GESTURE_ZONE_PX;
  return (
    event.clientX < m ||
    event.clientY < m ||
    event.clientX > window.innerWidth - m ||
    event.clientY > window.innerHeight - m
  );
}

function scheduleAfterInteraction() {
  if (!isMobileDevice.value) return;
  clearTimeout(afterInteractionTimeout);
  afterInteractionTimeout = setTimeout(() => {
    if (isUserInteracting()) {
      scheduleAfterInteraction();
    } else {
      handleViewportResize();
    }
  }, INTERACTION_TAIL_MS + 100);
}

function onPointerDown(event) {
  if (!isMobileDevice.value || screen.value !== 'playing') return;
  if (isSystemGestureZone(event)) return;
  pointerDown = true;
  markInteraction();
}

function onPointerMove() {
  if (pointerDown) markInteraction();
}

function onPointerUp() {
  if (!pointerDown) return;
  pointerDown = false;
  markInteraction();
  scheduleAfterInteraction();
}

function onPointerCancel() {
  pointerDown = false;
}

function onDragStart() {
  if (!isMobileDevice.value) return;
  dragging = true;
  markInteraction();
}

function onDragActivity() {
  if (dragging) markInteraction();
}

function onDragEnd() {
  if (!dragging) return;
  dragging = false;
  markInteraction();
  scheduleAfterInteraction();
}

const interactionListeners = [
  ['pointerdown', onPointerDown],
  ['pointermove', onPointerMove],
  ['pointerup', onPointerUp],
  ['pointercancel', onPointerCancel],
  ['dragstart', onDragStart],
  ['drag', onDragActivity],
  ['dragover', onDragActivity],
  ['dragend', onDragEnd],
  ['drop', onDragEnd]
];

function handleWindowBlur() {
  if (isMobileDevice.value && isUserInteracting()) {
    windowFocused = true;
    clearBlurCheck();
    return;
  }
  windowFocused = false;
  if (screen.value !== 'playing' || autoSubmitting) return;
  clearBlurCheck();

  const recentHotkey = Date.now() - armedByHotkeyAt < 2500;
  armedByHotkeyAt = 0;

  blurCheckTimeout = setTimeout(() => {
    if (screen.value !== 'playing' || autoSubmitting) return;
    if (isMobileDevice.value && isUserInteracting()) {
      windowFocused = true;
      return;
    }

    const lostFocus = document.hidden || !document.hasFocus();
    if (recentHotkey || lostFocus || (isMobileDevice.value && !windowFocused)) {
      triggerThreeSecondWarning(
        recentHotkey
          ? 'Виявлено гарячу клавішу або перехід до іншого додатка. Поверніться протягом'
          : 'Втрачено фокус вікна тесту. Поверніться протягом',
        wasFullscreenDuringPlay && supportsFullscreen()
      );
    }
  }, 120);
}

function handleWindowFocus() {
  windowFocused = true;
  if (screen.value !== 'playing' || autoSubmitting) return;
  clearBlurCheck();
  if (!document.hidden && (!showFullscreenBtn.value || getFullscreenElement())) {
    hideWarning();
    updateHeaderViewportPosition();
  }
}

function handlePageHide() {
  if (screen.value !== 'playing' || autoSubmitting) return;
  triggerThreeSecondWarning(
    'Зафіксовано вихід зі сторінки тесту. Поверніться протягом',
    false
  );
}

function handleFreeze() {
  if (screen.value !== 'playing' || autoSubmitting) return;
  triggerThreeSecondWarning(
    'Сторінку призупинено системою або переключено додаток. Поверніться протягом',
    false
  );
}

function mapAnswerToOriginalIndices(answerValue, currentQuestion) {
  if (!currentQuestion || answerValue === null || answerValue === undefined) {
    return answerValue;
  }

  const qType = currentQuestion.questionType;
  const optMap = Array.isArray(currentQuestion.optionIndexMap) ? currentQuestion.optionIndexMap : null;
  const rightMap = Array.isArray(currentQuestion.rightIndexMap) ? currentQuestion.rightIndexMap : null;

  if (optMap && (qType === 'single' || qType === 'multiple' || qType === 'ordering')) {
    if (typeof answerValue === 'number') {
      return optMap[answerValue] ?? answerValue;
    }
    if (Array.isArray(answerValue)) {
      return answerValue.map((idx) => (typeof idx === 'number' && optMap[idx] !== undefined ? optMap[idx] : idx));
    }
  }

  if (rightMap && qType === 'matching' && answerValue && typeof answerValue === 'object' && !Array.isArray(answerValue)) {
    const mapped = {};
    for (const [leftKey, rightIdx] of Object.entries(answerValue)) {
      mapped[leftKey] = typeof rightIdx === 'number' && rightMap[rightIdx] !== undefined
        ? rightMap[rightIdx]
        : rightIdx;
    }
    return mapped;
  }

  return answerValue;
}

async function handleTimeExpired() {
  if (screen.value !== 'playing' || autoSubmitting) return;
  autoSubmitting = true;
  stopTimer();
  hideWarning();
  remainingSeconds.value = 0;
  timeExpiredNotice.value = true;
  submitting.value = true;
  answerError.value = '';

  try {
    const data = await apiFetch('/api/test/answer', {
      method: 'POST',
      body: JSON.stringify({ answer: null, expired: true })
    });
    finishTestScreen(data);
  } catch (err) {
    answerError.value = err.message || 'Час вийшов, але виникла помилка під час завершення тесту';
  } finally {
    submitting.value = false;
    autoSubmitting = false;
  }
}

function syncTimer(nextRemainingSeconds) {
  stopTimer();
  if (typeof nextRemainingSeconds !== 'number' || Number.isNaN(nextRemainingSeconds)) {
    remainingSeconds.value = null;
    return;
  }

  const clamped = Math.max(0, Math.floor(nextRemainingSeconds));
  remainingSeconds.value = clamped;

  if (clamped <= 0) {
    handleTimeExpired();
    return;
  }

  timerInterval = setInterval(() => {
    if (screen.value !== 'playing') {
      stopTimer();
      return;
    }
    if ((remainingSeconds.value ?? 0) <= 1) {
      remainingSeconds.value = 0;
      stopTimer();
      handleTimeExpired();
    } else {
      remainingSeconds.value -= 1;
    }
  }, 1000);
}

function getUrlParams() {
  const hash = window.location.hash || '';
  const qIdx = hash.indexOf('?');
  const hashParams = qIdx !== -1 ? new URLSearchParams(hash.slice(qIdx + 1)) : new URLSearchParams();
  const searchParams = new URLSearchParams(window.location.search);

  return { hashParams, searchParams };
}

function getParamFromUrl(names) {
  const { hashParams, searchParams } = getUrlParams();
  for (const name of names) {
    const fromHash = hashParams.get(name);
    if (fromHash && fromHash.trim()) return fromHash.trim();

    const fromQuery = searchParams.get(name);
    if (fromQuery && fromQuery.trim()) return fromQuery.trim();
  }
  return '';
}

function getCodeFromUrl() {
  const rawCode = getParamFromUrl(['code']);
  return rawCode ? rawCode.toUpperCase() : '';
}

function getClassFromUrl() {
  return getParamFromUrl(['class', 'targetLabel', 'label']);
}

function applyParamsFromUrl({ overwriteClassIfEmpty = true } = {}) {
  const urlCode = getCodeFromUrl();
  if (urlCode) {
    accessCode.value = urlCode;
  }

  const urlClass = getClassFromUrl();
  if (urlClass && (overwriteClassIfEmpty || !studentClass.value.trim())) {
    studentClass.value = urlClass;
  }
}

async function loadQuestion() {
  answerError.value = '';
  const data = await apiFetch('/api/test/question');

  if (data.finished) {
    finishTestScreen(data);
    return;
  }

  if (data.testTitle) {
    testTitle.value = data.testTitle;
  }
  question.value = data.question;
  step.value = Number(data.step ?? 1);
  total.value = Number(data.total ?? 1);
  tabSwitches.value = Number(data.tabSwitches ?? 0);
  syncTimer(data.remainingSeconds);
  updateHeaderViewportPosition();
}

async function startTest() {
  loginError.value = '';
  timeExpiredNotice.value = false;
  escFinishedNotice.value = false;
  hideWarning();
  finalPercent.value = null;
  finalGrade.value = null;
  maxGrade.value = null;
  autoSubmitting = false;
  wasFullscreenDuringPlay = false;
  starting.value = true;

  await enterFullscreenMode();

  try {
    const data = await apiFetch('/api/test/start', {
      method: 'POST',
      body: JSON.stringify({
        studentName: studentName.value,
        studentClass: studentClass.value,
        accessCode: accessCode.value
      })
    });
    testTitle.value = data.title || 'Тест';
    screen.value = 'playing';
    captureViewport();
    updateHeaderViewportPosition();
    wasFullscreenDuringPlay = Boolean(getFullscreenElement());
    if (typeof data.remainingSeconds === 'number') {
      syncTimer(data.remainingSeconds);
    }
    await loadQuestion();
  } catch (err) {
    await exitFullscreenMode();
    loginError.value = err.message || 'Не вдалося розпочати тест';
  } finally {
    starting.value = false;
  }
}

async function handleSubmitAnswer(answerValue) {
  if (autoSubmitting) return;
  answerError.value = '';
  submitting.value = true;
  try {
    const normalizedAnswer = mapAnswerToOriginalIndices(answerValue, question.value);
    const data = await apiFetch('/api/test/answer', {
      method: 'POST',
      body: JSON.stringify({ answer: normalizedAnswer })
    });

    if (data.finished) {
      finishTestScreen(data);
    } else {
      await loadQuestion();
    }
  } catch (err) {
    answerError.value = err.message || 'Помилка збереження відповіді';
  } finally {
    submitting.value = false;
  }
}

function handleHashChange() {
  applyParamsFromUrl({ overwriteClassIfEmpty: true });
}

async function resetToLogin() {
  stopTimer();
  hideWarning();
  await exitFullscreenMode();
  remainingSeconds.value = null;
  timeExpiredNotice.value = false;
  escFinishedNotice.value = false;
  finalScore.value = 0;
  maxScore.value = 0;
  finalPercent.value = null;
  finalGrade.value = null;
  maxGrade.value = null;
  autoSubmitting = false;
  screen.value = 'login';
  question.value = null;
  answerError.value = '';
  loginError.value = '';
  accessCode.value = '';
  applyParamsFromUrl({ overwriteClassIfEmpty: true });
}

onMounted(async () => {
  captureViewport();
  updateHeaderViewportPosition();
  applyParamsFromUrl({ overwriteClassIfEmpty: true });
  window.addEventListener('hashchange', handleHashChange);
  window.addEventListener('keydown', handleKeyDown);
  window.addEventListener('blur', handleWindowBlur);
  window.addEventListener('focus', handleWindowFocus);
  window.addEventListener('pagehide', handlePageHide);
  window.addEventListener('freeze', handleFreeze);
  window.addEventListener('resize', handleViewportResize);
  window.addEventListener('orientationchange', handleViewportResize);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', updateHeaderViewportPosition);
    window.visualViewport.addEventListener('scroll', updateHeaderViewportPosition);
  }
  document.addEventListener('focusout', handleInputBlurRestoreScroll);
  interactionListeners.forEach(([name, handler]) =>
    document.addEventListener(name, handler, { capture: true, passive: true })
  );
  document.documentElement.style.overscrollBehaviorY = 'contain';
  document.body.style.overscrollBehaviorY = 'contain';
  document.addEventListener('fullscreenchange', handleFullscreenChange);
  document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
  document.addEventListener('visibilitychange', handleVisibilityChange);

  try {
    const data = await apiFetch('/api/test/question');
    if (data.finished) {
      finishTestScreen(data);
    } else if (data.question) {
      if (data.testTitle) testTitle.value = data.testTitle;
      screen.value = 'playing';
      captureViewport();
      updateHeaderViewportPosition();
      wasFullscreenDuringPlay = Boolean(getFullscreenElement());
      question.value = data.question;
      step.value = Number(data.step ?? 1);
      total.value = Number(data.total ?? 1);
      tabSwitches.value = Number(data.tabSwitches ?? 0);
      syncTimer(data.remainingSeconds);
    }
  } catch (_) {}
});

onBeforeUnmount(() => {
  clearTimeout(resizeTimeout);
  clearTimeout(afterInteractionTimeout);
  if (vvScrollRaf) {
    cancelAnimationFrame(vvScrollRaf);
    vvScrollRaf = null;
  }
  stopTimer();
  hideWarning();
  window.removeEventListener('hashchange', handleHashChange);
  window.removeEventListener('keydown', handleKeyDown);
  window.removeEventListener('blur', handleWindowBlur);
  window.removeEventListener('focus', handleWindowFocus);
  window.removeEventListener('pagehide', handlePageHide);
  window.removeEventListener('freeze', handleFreeze);
  window.removeEventListener('resize', handleViewportResize);
  window.removeEventListener('orientationchange', handleViewportResize);
  if (window.visualViewport) {
    window.visualViewport.removeEventListener('resize', updateHeaderViewportPosition);
    window.visualViewport.removeEventListener('scroll', updateHeaderViewportPosition);
  }
  document.removeEventListener('focusout', handleInputBlurRestoreScroll);
  interactionListeners.forEach(([name, handler]) =>
    document.removeEventListener(name, handler, { capture: true })
  );
  document.documentElement.style.overscrollBehaviorY = '';
  document.body.style.overscrollBehaviorY = '';
  document.removeEventListener('fullscreenchange', handleFullscreenChange);
  document.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
  document.removeEventListener('visibilitychange', handleVisibilityChange);
});
</script>

<template>
  <!-- Екран входу -->
  <section v-if="screen === 'login'" class="student-login-card">
    <div>
      <h1 class="student-login-title">Вхід до тесту</h1>
      <p class="student-login-sub">
        Введіть свої дані та код доступу, який надав учитель.
      </p>
      <p v-if="isIosDevice" class="student-muted-sm" style="margin-top: 8px;">
        На iPhone / iPad повноекранний режим не підтримується браузером, але переходи між вкладками та згортання екрана фіксуються.
      </p>
    </div>

    <div class="student-grid-two">
      <div>
        <label class="student-label">Прізвище та ім'я</label>
        <input
          v-model="studentName"
          type="text"
          placeholder="Коваленко Олена"
          class="student-input"
        />
      </div>
      <div>
        <label class="student-label">Клас</label>
        <input
          v-model="studentClass"
          type="text"
          placeholder="9-Б"
          class="student-input"
        />
      </div>
    </div>

    <div>
      <label class="student-label">Код тесту</label>
      <input
        v-model="accessCode"
        type="text"
        maxlength="10"
        placeholder="K7M9P2X4RQ"
        class="student-input student-input--code"
        @keyup.enter="startTest"
      />
    </div>

    <p v-if="loginError" class="student-error">
      {{ loginError }}
    </p>

    <button
      type="button"
      :disabled="starting"
      class="student-btn student-btn--primary"
      @click="startTest"
    >
      {{ starting ? 'Завантаження...' : 'Розпочати тест' }}
    </button>
  </section>

  <!-- Екран проходження -->
  <section v-else-if="screen === 'playing'" class="student-playing-shell">
    <div v-if="warningVisible" class="student-error student-guard-alert" role="alert">
      <p class="student-guard-text">
        {{ warningText }} <strong>{{ warningSeconds }} сек</strong>.
      </p>
      <button
        v-if="showFullscreenBtn"
        type="button"
        class="student-btn student-btn--primary student-guard-btn"
        @click="enterFullscreenMode"
      >
        Повернутися в повноекранний режим
      </button>
    </div>

    <div class="student-test-header" :style="headerFixedStyle">
      <div class="student-test-header-inner">
        <div class="student-test-header-left">
          <div
            v-if="remainingSeconds !== null"
            class="student-timer"
            :class="{ 'student-timer--warning': remainingSeconds <= 60 }"
          >
            <span aria-hidden="true">⏱</span>
            <span>{{ formattedTime }}</span>
          </div>
        </div>

        <div v-if="testTitle">
          <span class="student-test-title">{{ testTitle }}</span>
        </div>
      </div>
    </div>

    <QuestionPlayer
      v-if="question"
      :question="question"
      :step="step"
      :total="total"
      :tab-switches="tabSwitches"
      :submitting="submitting"
      @submit-answer="handleSubmitAnswer"
    />

    <p v-if="answerError" class="student-error">
      {{ answerError }}
    </p>
  </section>

  <!-- Екран завершення -->
  <section v-else class="student-finished-card">
    <h2 class="student-finished-title">Тест завершено!</h2>
    <p v-if="escFinishedNotice" class="student-error">
      Тест завершено достроково через порушення умов проходження або вихід зі сторінки.
    </p>
    <p v-if="timeExpiredNotice" class="student-error">
      Час на проходження тесту вичерпано. Результат підраховано за збереженими відповідями.
    </p>
    <p class="student-score-text">
      Ваш результат:
      <span class="student-score-value">{{ finalScore }}</span>
      з {{ maxScore }} балів
      <template v-if="finalPercent !== null">
        ({{ finalPercent }}%)
      </template>
    </p>
    <p v-if="finalGrade !== null" class="student-score-text">
      Оцінка:
      <span class="student-score-value">{{ finalGrade }}</span>
      <template v-if="maxGrade !== null">
        з {{ maxGrade }}
      </template>
    </p>
    <p class="student-tabs-note">
      Зафіксовано виходів зі вкладки: {{ tabSwitches }}
    </p>
    <div class="student-finished-actions">
      <button
        type="button"
        class="student-btn student-btn--dark"
        @click="resetToLogin"
      >
        Повернутися до входу
      </button>
    </div>
  </section>
</template>
