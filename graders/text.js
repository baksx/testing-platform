module.exports = function gradeText(question, userAnswer) {
    const maxPoints = Number(question.points);
    if (userAnswer === null || userAnswer === undefined) {
        return { isCorrect: false, awardedPoints: 0 };
    }

    const cfg = question.correct_answer || {};
    const accepted = Array.isArray(cfg.accepted) ? cfg.accepted : [];
    const caseSensitive = Boolean(cfg.caseSensitive);

    const normalize = (str) => {
        const cleaned = String(str).trim().replace(/\s+/g, ' ');
        return caseSensitive ? cleaned : cleaned.toLowerCase();
    };

    const normalizedUser = normalize(userAnswer);
    if (!normalizedUser) {
        return { isCorrect: false, awardedPoints: 0 };
    }

    const isCorrect = accepted.some((item) => normalize(item) === normalizedUser);
    return {
        isCorrect,
        awardedPoints: isCorrect ? maxPoints : 0
    };
};