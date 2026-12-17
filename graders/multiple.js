module.exports = function gradeMultiple(question, userAnswer) {
    const maxPoints = Number(question.points);
    const expected = Array.isArray(question.correct_answer)
        ? [...new Set(question.correct_answer.map(Number))].sort((a, b) => a - b)
        : [];

    if (!Array.isArray(userAnswer) || expected.length === 0) {
        return { isCorrect: false, awardedPoints: 0 };
    }

    const actual = [...new Set(userAnswer.map(Number))].sort((a, b) => a - b);
    const isCorrect =
        actual.length === expected.length &&
        actual.every((val, idx) => val === expected[idx]);

    return {
        isCorrect,
        awardedPoints: isCorrect ? maxPoints : 0
    };
};