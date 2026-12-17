function getAttemptTiming(attempt, test) {
    const limitMinutes = Number(test?.time_limit_minutes);
    if (!limitMinutes || limitMinutes <= 0) {
        return {
            hasTimeLimit: false,
            limitMinutes: null,
            isExpired: false,
            remainingSeconds: null,
            expiresAt: null
        };
    }

    const startedMs = new Date(attempt.started_at).getTime();
    const expiresMs = startedMs + limitMinutes * 60 * 1000;
    const nowMs = Date.now();
    const remainingSeconds = Math.max(0, Math.floor((expiresMs - nowMs) / 1000));

    return {
        hasTimeLimit: true,
        limitMinutes,
        isExpired: nowMs >= expiresMs,
        remainingSeconds,
        expiresAt: new Date(expiresMs).toISOString()
    };
}

module.exports = { getAttemptTiming };