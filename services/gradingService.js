const { runGrader } = require('../graders');

const DEFAULT_12_SCALE_TIERS = [
    { grade: 12, minPercent: 92 },
    { grade: 11, minPercent: 83 },
    { grade: 10, minPercent: 75 },
    { grade: 9, minPercent: 67 },
    { grade: 8, minPercent: 58 },
    { grade: 7, minPercent: 50 },
    { grade: 6, minPercent: 42 },
    { grade: 5, minPercent: 33 },
    { grade: 4, minPercent: 25 },
    { grade: 3, minPercent: 17 },
    { grade: 2, minPercent: 8 },
    { grade: 1, minPercent: 4 }
];

const DEFAULT_SCALE_NAME = 'Стандартна 12-бальна шкала';

function safeParseJson(val, fallback = null) {
    if (val === null || val === undefined) return fallback;
    if (typeof val === 'object') return val;
    if (typeof val === 'string') {
        try {
            return JSON.parse(val);
        } catch (_) {
            return fallback;
        }
    }
    return fallback;
}

function normalizeScaleTiers(rawTiers) {
    const parsed = safeParseJson(rawTiers, null);
    if (!Array.isArray(parsed) || parsed.length === 0) {
        return DEFAULT_12_SCALE_TIERS.map((t) => ({ ...t }));
    }

    const cleaned = parsed
        .map((row) => {
            const grade = Number(row?.grade ?? row?.score ?? row?.value);
            const minPercent = Number(
                row?.minPercent ?? row?.min_percent ?? row?.percent ?? row?.threshold
            );
            if (!Number.isFinite(grade) || !Number.isFinite(minPercent)) return null;
            return {
                grade,
                minPercent: Math.max(0, Math.min(100, Number(minPercent.toFixed(2))))
            };
        })
        .filter(Boolean);

    if (cleaned.length === 0) {
        return DEFAULT_12_SCALE_TIERS.map((t) => ({ ...t }));
    }

    return cleaned.sort((a, b) => b.grade - a.grade);
}

function calculateGradeFromTiers(percent, tiers) {
    const pct = Number(percent);
    if (!Number.isFinite(pct)) return 0;

    const sortedByThreshold = [...normalizeScaleTiers(tiers)].sort(
        (a, b) => b.minPercent - a.minPercent
    );

    for (const tier of sortedByThreshold) {
        if (pct >= tier.minPercent) {
            return tier.grade;
        }
    }

    return 0;
}

function getMaxGradeFromTiers(tiers) {
    const norm = normalizeScaleTiers(tiers);
    if (norm.length === 0) return 12;
    return Math.max(...norm.map((t) => Number(t.grade) || 0));
}

function extractIndexValue(val) {
    if (typeof val === 'number' && Number.isInteger(val) && val >= 0) return val;
    if (typeof val === 'string' && /^\d+$/.test(val.trim())) return Number(val.trim());
    if (Array.isArray(val) && val.length === 1) return extractIndexValue(val[0]);
    if (val && typeof val === 'object' && !Array.isArray(val)) {
        const keys = [
            'index',
            'optionIndex',
            'option_index',
            'answerIndex',
            'answer_index',
            'selectedIndex',
            'correctIndex',
            'correct_index',
            'value',
            'id'
        ];
        for (const k of keys) {
            if (Object.prototype.hasOwnProperty.call(val, k)) {
                const idx = extractIndexValue(val[k]);
                if (idx !== null) return idx;
            }
        }
    }
    return null;
}

function extractIndexList(val) {
    const parsed = safeParseJson(val, val);
    if (Array.isArray(parsed)) {
        return [
            ...new Set(
                parsed
                    .map((item) => extractIndexValue(item))
                    .filter((idx) => idx !== null)
            )
        ];
    }
    const single = extractIndexValue(parsed);
    return single !== null ? [single] : [];
}

function getCorrectIndicesFromQuestion(question, parsedCorrect) {
    const fromCorrect = extractIndexList(parsedCorrect);
    if (fromCorrect.length > 0) return fromCorrect;

    const payload = safeParseJson(question?.client_payload, null);
    if (Array.isArray(payload?.options)) {
        const indices = [];
        payload.options.forEach((opt, idx) => {
            if (opt && typeof opt === 'object' && (opt.isCorrect || opt.correct)) {
                indices.push(idx);
            }
        });
        if (indices.length > 0) return indices;
    }

    return [];
}

/**
 * Підрахунок балів для питання з кількома правильними відповідями ('multiple'):
 * - strict100Percent = true: лише 100% збіг (усі правильні та жодного зайвого)
 * - strict100Percent = false: Варіант А — max(0, (c_ok - w_err) / C) * maxPoints
 */
function evaluateMultipleChoice(question, parsedCorrect, rawUserAnswer, strict100Percent) {
    const maxPoints = Number(question.points) || 0;
    if (maxPoints <= 0) {
        return { awardedPoints: 0, isCorrect: false };
    }

    const submittedIndices = extractIndexList(rawUserAnswer);
    const correctIndices = getCorrectIndicesFromQuestion(question, parsedCorrect);
    const totalCorrect = correctIndices.length;

    if (totalCorrect === 0) {
        const isExact = submittedIndices.length === 0;
        return {
            awardedPoints: isExact ? maxPoints : 0,
            isCorrect: isExact
        };
    }

    const correctSet = new Set(correctIndices);
    let cOk = 0;
    let wErr = 0;

    for (const idx of submittedIndices) {
        if (correctSet.has(idx)) {
            cOk += 1;
        } else {
            wErr += 1;
        }
    }

    const isFullMatch = cOk === totalCorrect && wErr === 0;

    if (strict100Percent) {
        return {
            awardedPoints: isFullMatch ? Number(maxPoints.toFixed(2)) : 0,
            isCorrect: isFullMatch
        };
    }

    const ratio = Math.max(0, (cOk - wErr) / totalCorrect);
    const awardedPoints = Number((maxPoints * ratio).toFixed(2));

    return {
        awardedPoints,
        isCorrect: isFullMatch
    };
}

async function ensureGradingScalesTable(conn) {
    await conn.query(`
        CREATE TABLE IF NOT EXISTS grading_scales (
            id INT AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(120) NOT NULL,
            is_default BOOLEAN NOT NULL DEFAULT FALSE,
            strict_100_percent BOOLEAN NOT NULL DEFAULT FALSE,
            tiers_json LONGTEXT NOT NULL,
            created_by INT NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
}

async function ensureDefaultGradingScale(conn) {
    await ensureGradingScalesTable(conn);

    const [defaultRows] = await conn.query(
        `SELECT * FROM grading_scales WHERE is_default = 1 ORDER BY id ASC LIMIT 1`
    );

    if (defaultRows && defaultRows.length > 0) {
        const row = defaultRows[0];
        return {
            ...row,
            is_default: Boolean(row.is_default),
            strict_100_percent: Boolean(row.strict_100_percent),
            tiers: normalizeScaleTiers(row.tiers_json)
        };
    }

    const [namedRows] = await conn.query(
        `SELECT * FROM grading_scales WHERE name = ? ORDER BY id ASC LIMIT 1`,
        [DEFAULT_SCALE_NAME]
    );

    if (namedRows && namedRows.length > 0) {
        await conn.query(`UPDATE grading_scales SET is_default = 1 WHERE id = ?`, [
            namedRows[0].id
        ]);
        const row = namedRows[0];
        return {
            ...row,
            is_default: true,
            strict_100_percent: Boolean(row.strict_100_percent),
            tiers: normalizeScaleTiers(row.tiers_json)
        };
    }

    const tiersJson = JSON.stringify(DEFAULT_12_SCALE_TIERS);
    const [insertRes] = await conn.query(
        `INSERT INTO grading_scales (name, is_default, strict_100_percent, tiers_json)
         VALUES (?, 1, 0, ?)`,
        [DEFAULT_SCALE_NAME, tiersJson]
    );

    const [createdRows] = await conn.query(
        `SELECT * FROM grading_scales WHERE id = ? LIMIT 1`,
        [insertRes.insertId]
    );

    const row = createdRows[0];
    return {
        ...row,
        is_default: true,
        strict_100_percent: Boolean(row.strict_100_percent),
        tiers: normalizeScaleTiers(row.tiers_json)
    };
}

/**
 * Повертає шкали, доступні користувачу:
 * - дефолтні шкали (is_default = 1) — доступні всім (лише для читання вчителям)
 * - власні шкали користувача (created_by = userId)
 * - адміністратор бачить усі шкали
 */
async function listGradingScales(conn, user = null) {
    const defaultScale = await ensureDefaultGradingScale(conn);
    const isAdmin = user && user.role === 'admin';
    const userId = user && user.id ? Number(user.id) : null;

    let rows;
    if (isAdmin || !userId) {
        const [allRows] = await conn.query(
            `SELECT * FROM grading_scales ORDER BY is_default DESC, id ASC`
        );
        rows = allRows;
    } else {
        const [userRows] = await conn.query(
            `SELECT * FROM grading_scales
             WHERE is_default = 1 OR created_by = ?
             ORDER BY is_default DESC, id ASC`,
            [userId]
        );
        rows = userRows;
    }

    return (rows || []).map((row) => {
        const isDefault = Boolean(row.is_default) || row.id === defaultScale.id;
        const isOwner = Boolean(userId && row.created_by && Number(row.created_by) === userId);
        const canEdit = Boolean(isAdmin || (!isDefault && isOwner));
        return {
            id: row.id,
            name: row.name,
            is_default: isDefault,
            strict_100_percent: Boolean(row.strict_100_percent),
            tiers: normalizeScaleTiers(row.tiers_json),
            created_by: row.created_by,
            can_edit: canEdit,
            created_at: row.created_at
        };
    });
}

async function getGradingScaleById(conn, scaleId) {
    await ensureGradingScalesTable(conn);
    if (!scaleId) return null;

    const [rows] = await conn.query(
        `SELECT * FROM grading_scales WHERE id = ? LIMIT 1`,
        [Number(scaleId)]
    );

    if (!rows || rows.length === 0) return null;
    const row = rows[0];
    return {
        id: row.id,
        name: row.name,
        is_default: Boolean(row.is_default),
        strict_100_percent: Boolean(row.strict_100_percent),
        tiers: normalizeScaleTiers(row.tiers_json),
        created_by: row.created_by,
        created_at: row.created_at
    };
}

/**
 * Створення або оновлення шкали з перевіркою прав:
 * - дефолтну шкалу (is_default = 1) може змінювати лише admin;
 * - чужу шкалу може змінювати лише admin;
 * - вчитель може змінювати лише власну не-дефолтну шкалу та не може призначати нову дефолтну шкалу.
 */
async function saveGradingScale(
    conn,
    {
        id = null,
        name,
        tiers,
        strict100Percent = false,
        setAsDefault = false,
        user = null,
        createdBy = null
    }
) {
    await ensureGradingScalesTable(conn);
    const isAdmin = Boolean(user && user.role === 'admin');
    const actorId = user && user.id ? Number(user.id) : (createdBy ? Number(createdBy) : null);

    const cleanName = String(name || '').trim();
    if (!cleanName) {
        const err = new Error('Вкажіть назву шкали оцінювання.');
        err.statusCode = 400;
        throw err;
    }

    const normalizedTiers = normalizeScaleTiers(tiers);
    const tiersJson = JSON.stringify(normalizedTiers);
    const strictFlag = strict100Percent ? 1 : 0;

    if (setAsDefault && !isAdmin) {
        const err = new Error('Змінювати шкалу за замовчуванням може лише адміністратор.');
        err.statusCode = 403;
        throw err;
    }

    let targetId = id ? Number(id) : null;

    if (targetId) {
        const existing = await getGradingScaleById(conn, targetId);
        if (!existing) {
            const err = new Error('Шкалу оцінювання не знайдено.');
            err.statusCode = 404;
            throw err;
        }

        if (existing.is_default && !isAdmin) {
            const err = new Error('Дефолтну шкалу оцінювання заборонено змінювати.');
            err.statusCode = 403;
            throw err;
        }

        const isOwner = Boolean(actorId && existing.created_by && Number(existing.created_by) === actorId);
        if (!isAdmin && !isOwner) {
            const err = new Error('Немає прав на редагування чужої шкали оцінювання.');
            err.statusCode = 403;
            throw err;
        }

        if (setAsDefault && isAdmin) {
            await conn.query(`UPDATE grading_scales SET is_default = 0`);
        }

        await conn.query(
            `UPDATE grading_scales
             SET name = ?, strict_100_percent = ?, tiers_json = ?, is_default = CASE WHEN ? = 1 THEN 1 ELSE is_default END
             WHERE id = ?`,
            [cleanName, strictFlag, tiersJson, setAsDefault && isAdmin ? 1 : 0, targetId]
        );
    } else {
        if (setAsDefault && isAdmin) {
            await conn.query(`UPDATE grading_scales SET is_default = 0`);
        }

        const [ins] = await conn.query(
            `INSERT INTO grading_scales (name, is_default, strict_100_percent, tiers_json, created_by)
             VALUES (?, ?, ?, ?, ?)`,
            [cleanName, setAsDefault && isAdmin ? 1 : 0, strictFlag, tiersJson, actorId]
        );
        targetId = ins.insertId;
    }

    await ensureDefaultGradingScale(conn);
    return getGradingScaleById(conn, targetId);
}

async function resolveGradingContext(conn, assignment = null) {
    const defaultScale = await ensureDefaultGradingScale(conn);

    let scaleRecord = null;
    if (assignment?.grading_scale_id) {
        scaleRecord = await getGradingScaleById(conn, assignment.grading_scale_id);
    }

    const tiers = assignment?.grading_scale
        ? normalizeScaleTiers(assignment.grading_scale)
        : scaleRecord
            ? scaleRecord.tiers
            : defaultScale.tiers;

    const strict100Percent =
        assignment?.strict_100_percent !== undefined && assignment?.strict_100_percent !== null
            ? Boolean(assignment.strict_100_percent)
            : assignment?.strictOnlyFullMatch !== undefined &&
                assignment?.strictOnlyFullMatch !== null
                ? Boolean(assignment.strictOnlyFullMatch)
                : scaleRecord
                    ? Boolean(scaleRecord.strict_100_percent)
                    : Boolean(defaultScale.strict_100_percent);

    return {
        scaleId: scaleRecord ? scaleRecord.id : defaultScale.id,
        tiers,
        strict100Percent
    };
}

async function evaluateAndSaveAttempt(conn, attempt, questions, savedAnswers, assignment = null) {
    let totalScore = 0;
    let totalMaxScore = 0;

    const answersMap =
        savedAnswers && typeof savedAnswers === 'object' && !Array.isArray(savedAnswers)
            ? savedAnswers
            : {};

    const { tiers, strict100Percent } = await resolveGradingContext(conn, assignment);

    const insertAnswerSql = `
        INSERT INTO attempt_answers
            (attempt_id, question_id, submitted_answer, is_correct, awarded_points, max_points)
        VALUES (?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
            submitted_answer = VALUES(submitted_answer),
            is_correct = VALUES(is_correct),
            awarded_points = VALUES(awarded_points),
            max_points = VALUES(max_points)
    `;

    for (const q of questions) {
        const parsedCorrect = safeParseJson(q.correct_answer, null);

        const questionWithParsedAnswer = {
            ...q,
            correct_answer: parsedCorrect
        };

        const rawUserAnswer = Object.prototype.hasOwnProperty.call(answersMap, q.id)
            ? answersMap[q.id]
            : null;

        let isCorrect = false;
        let awardedPoints = 0;

        if (q.question_type === 'multiple') {
            const evalRes = evaluateMultipleChoice(
                questionWithParsedAnswer,
                parsedCorrect,
                rawUserAnswer,
                strict100Percent
            );
            isCorrect = evalRes.isCorrect;
            awardedPoints = evalRes.awardedPoints;
        } else {
            const graded = runGrader(questionWithParsedAnswer, rawUserAnswer);
            isCorrect = Boolean(graded?.isCorrect);
            awardedPoints = Number(graded?.awardedPoints) || 0;
        }

        const maxPoints = Number(q.points) || 0;
        const safeAwarded = Math.max(0, Number(awardedPoints.toFixed(2)) || 0);

        totalScore += safeAwarded;
        totalMaxScore += maxPoints;

        await conn.query(insertAnswerSql, [
            attempt.id,
            q.id,
            rawUserAnswer !== null ? JSON.stringify(rawUserAnswer) : null,
            isCorrect ? 1 : 0,
            safeAwarded,
            maxPoints
        ]);
    }

    const roundedTotal = Number(totalScore.toFixed(2));
    const roundedMaxScore = Number(totalMaxScore.toFixed(2));
    const percent =
        roundedMaxScore > 0
            ? Number(((roundedTotal / roundedMaxScore) * 100).toFixed(1))
            : 0;
    const grade = calculateGradeFromTiers(percent, tiers);
    const maxGrade = getMaxGradeFromTiers(tiers);

    try {
        await conn.query(
            `UPDATE attempts
             SET saved_answers = ?, score = ?, max_score = ?, percent = ?, grade = ?, max_grade = ?, status = 'completed', completed_at = NOW()
             WHERE id = ?`,
            [
                JSON.stringify(answersMap),
                roundedTotal,
                roundedMaxScore,
                percent,
                grade,
                maxGrade,
                attempt.id
            ]
        );
    } catch (err) {
        if (err && err.code === 'ER_BAD_FIELD_ERROR') {
            await conn.query(
                `UPDATE attempts
                 SET saved_answers = ?, score = ?, status = 'completed', completed_at = NOW()
                 WHERE id = ?`,
                [JSON.stringify(answersMap), roundedTotal, attempt.id]
            );
        } else {
            throw err;
        }
    }

    return {
        score: roundedTotal,
        maxScore: roundedMaxScore,
        percent,
        grade,
        maxGrade
    };
}

module.exports = {
    DEFAULT_12_SCALE_TIERS,
    normalizeScaleTiers,
    calculateGradeFromTiers,
    getMaxGradeFromTiers,
    evaluateMultipleChoice,
    ensureDefaultGradingScale,
    listGradingScales,
    getGradingScaleById,
    saveGradingScale,
    evaluateAndSaveAttempt
};