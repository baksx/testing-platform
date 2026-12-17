module.exports = function gradeMatching(question, userAnswer) {
    const maxPoints = Number(question.points);
    const expectedMap = question.correct_answer || {};
    const keys = Object.keys(expectedMap);

    if (!userAnswer || typeof userAnswer !== 'object' || keys.length === 0) {
        return { isCorrect: false, awardedPoints: 0 };
    }

    let matched = 0;
    for (const key of keys) {
        if (Number(userAnswer[key]) === Number(expectedMap[key])) {
            matched += 1;
        }
    }

    const isCorrect = matched === keys.length;
    const awardedPoints = Number(((matched / keys.length) * maxPoints).toFixed(2));
    return { isCorrect, awardedPoints };
};