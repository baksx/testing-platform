module.exports = function gradeSingle(question, userAnswer) {
    const maxPoints = Number(question.points);
    const expectedIndex = Array.isArray(question.correct_answer)
        ? Number(question.correct_answer[0])
        : Number(question.correct_answer);

    const isCorrect = userAnswer !== null && userAnswer !== undefined && Number(userAnswer) === expectedIndex;
    return {
        isCorrect,
        awardedPoints: isCorrect ? maxPoints : 0
    };
};