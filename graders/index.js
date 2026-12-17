const gradeSingle = require('./single');
const gradeMultiple = require('./multiple');
const gradeOrdering = require('./ordering');
const gradeMatching = require('./matching');
const gradeNumber = require('./number');
const gradeText = require('./text');
const gradeHotspot = require('./hotspot');

const graders = {
    single: gradeSingle,
    multiple: gradeMultiple,
    ordering: gradeOrdering,
    matching: gradeMatching,
    number: gradeNumber,
    text: gradeText,
    hotspot: gradeHotspot
};

function runGrader(question, userAnswer) {
    const grader = graders[question.question_type];
    if (!grader) {
        return { isCorrect: false, awardedPoints: 0 };
    }
    return grader(question, userAnswer);
}

module.exports = { runGrader };