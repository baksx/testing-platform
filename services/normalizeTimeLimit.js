function normalizeTimeLimit(val) {
    if (val === '' || val === null || val === undefined) return null;
    const num = Number(val);
    if (!Number.isFinite(num) || num <= 0) return null;
    return Math.round(num);
}