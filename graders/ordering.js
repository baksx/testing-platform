module.exports = function gradeOrdering(question, userAnswer) {
    const maxPoints = Number(question.points);
    const expected = Array.isArray(question.correct_answer)
        ? question.correct_answer.map(Number)
        : [];

    if (!Array.isArray(userAnswer) || expected.length === 0 || userAnswer.length !== expected.length) {
        return { isCorrect: false, awardedPoints: 0 };
    }

    const isCorrect = userAnswer.every((val, idx) => Number(val) === expected[idx]);
    return {
        isCorrect,
        awardedPoints: isCorrect ? maxPoints : 0
    };
};