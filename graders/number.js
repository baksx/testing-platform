module.exports = function gradeNumber(question, userAnswer) {
    const maxPoints = Number(question.points);
    if (userAnswer === null || userAnswer === undefined || String(userAnswer).trim() === '') {
        return { isCorrect: false, awardedPoints: 0 };
    }

    const parsed = parseFloat(String(userAnswer).replace(',', '.').trim());
    if (Number.isNaN(parsed)) {
        return { isCorrect: false, awardedPoints: 0 };
    }

    const { value, tolerance = 0 } = question.correct_answer || {};
    const target = Number(value);
    const tol = Math.abs(Number(tolerance));

    const isCorrect = Math.abs(parsed - target) <= tol;
    return {
        isCorrect,
        awardedPoints: isCorrect ? maxPoints : 0
    };
};