import { ref, onMounted, onBeforeUnmount } from 'vue';

export function useExamFocusGuard({
  isExamActive,
  gracePeriodMs = 5000,
  onViolation
}) {
  const showWarning = ref(false);
  const warningReason = ref(''); // 'fullscreen' | 'blur'
  const secondsLeft = ref(Math.ceil(gracePeriodMs / 1000));
  const isFullscreen = ref(Boolean(document.fullscreenElement));

  let graceTimer = null;
  let countdownInterval = null;
  let violationRecordedForCurrentEvent = false;

  function clearTimers() {
    if (graceTimer) {
      clearTimeout(graceTimer);
      graceTimer = null;
    }
    if (countdownInterval) {
      clearInterval(countdownInterval);
      countdownInterval = null;
    }
  }

  function resetWarningState() {
    clearTimers();
    showWarning.value = false;
    warningReason.value = '';
    violationRecordedForCurrentEvent = false;
  }

  async function enterFullscreen() {
    try {
      const el = document.documentElement;
      if (!document.fullscreenElement && el.requestFullscreen) {
        await el.requestFullscreen();
      }
      isFullscreen.value = Boolean(document.fullscreenElement);
      if (isFullscreen.value && !document.hidden && warningReason.value === 'fullscreen') {
        resetWarningState();
      }
    } catch (_) {
      // На частині мобільних браузерів Fullscreen API може бути обмежений
    }
  }

  function startGracePeriod(reason) {
    if (!isExamActive?.value) return;

    // Якщо 5-секундний відлік уже йде, не перезапускаємо його вдруге
    if (showWarning.value) return;

    warningReason.value = reason;
    violationRecordedForCurrentEvent = false;
    showWarning.value = true;

    const deadline = Date.now() + gracePeriodMs;
    secondsLeft.value = Math.max(1, Math.ceil((deadline - Date.now()) / 1000));

    countdownInterval = setInterval(() => {
      const rem = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      secondsLeft.value = rem;
    }, 200);

    graceTimer = setTimeout(() => {
      if (!isExamActive?.value) {
        resetWarningState();
        return;
      }

      const stillOutsideFullscreen =
        warningReason.value === 'fullscreen' && !document.fullscreenElement;
      const stillHiddenOrBlurred =
        warningReason.value === 'blur' && (document.hidden || !document.hasFocus());

      if ((stillOutsideFullscreen || stillHiddenOrBlurred) && !violationRecordedForCurrentEvent) {
        violationRecordedForCurrentEvent = true;
        onViolation?.({
          reason: warningReason.value,
          timestamp: new Date().toISOString()
        });
      }
    }, gracePeriodMs);
  }

  function handleFullscreenChange() {
    const nowFs = Boolean(document.fullscreenElement);
    isFullscreen.value = nowFs;

    if (!isExamActive?.value) return;

    if (!nowFs) {
      startGracePeriod('fullscreen');
    } else if (!document.hidden && warningReason.value === 'fullscreen') {
      resetWarningState();
    }
  }

  function handleVisibilityChange() {
    if (!isExamActive?.value) return;

    if (document.hidden) {
      startGracePeriod('blur');
    } else if (warningReason.value === 'blur' && (!warningReason.value || document.fullscreenElement || !document.documentElement.requestFullscreen)) {
      // Якщо учень повернувся до 5 секунд і не було вимоги fullscreen — ховаємо попередження
      if (!violationRecordedForCurrentEvent) {
        resetWarningState();
      }
    }
  }

  function handleWindowBlur() {
    if (!isExamActive?.value) return;
    // Невелика затримка, щоб ігнорувати випадкові кліки поза межами вікна/системні діалоги
    setTimeout(() => {
      if (isExamActive?.value && (!document.hasFocus() || document.hidden)) {
        startGracePeriod('blur');
      }
    }, 150);
  }

  function handlePageHide() {
    if (!isExamActive?.value) return;
    startGracePeriod('blur');
  }

  onMounted(() => {
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('pagehide', handlePageHide);
  });

  onBeforeUnmount(() => {
    clearTimers();
    document.removeEventListener('fullscreenchange', handleFullscreenChange);
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    window.removeEventListener('blur', handleWindowBlur);
    window.removeEventListener('pagehide', handlePageHide);
  });

  return {
    showWarning,
    warningReason,
    secondsLeft,
    isFullscreen,
    enterFullscreen,
    resetWarningState
  };
}