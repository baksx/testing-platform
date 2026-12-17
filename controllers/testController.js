const crypto = require('crypto');
const db = require('../config/db');
const { evaluateAndSaveAttempt } = require('../services/gradingService');
const { getAttemptTiming } = require('../services/attemptTimingService');

function parseJson(val, fallback) {
    if (val === null || val === undefined) return fallback;
    if (typeof val === 'string') {
        try {
            return JSON.parse(val);
        } catch (_) {
            return fallback;
        }
    }
    return val;
}

function shuffleArray(arr) {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
        const j = crypto.randomInt(0, i + 1);
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
}

function buildShuffledPayload(rawPayload, questionType, shouldShuffle) {
    const payload = rawPayload && typeof rawPayload === 'object' ? { ...rawPayload } : {};
    if (!shouldShuffle) {
        return {
            clientPayload: payload,
            optionIndexMap: null,
            rightIndexMap: null
        };
    }

    if (
        (questionType === 'single' || questionType === 'multiple' || questionType === 'ordering') &&
        Array.isArray(payload.options) &&
        payload.options.length > 1
    ) {
        const indexed = payload.options.map((opt, origIdx) => ({ opt, origIdx }));
        const shuffled = shuffleArray(indexed);
        return {
            clientPayload: {
                ...payload,
                options: shuffled.map((x) => x.opt)
            },
            optionIndexMap: shuffled.map((x) => x.origIdx),
            rightIndexMap: null
        };
    }

    if (
        questionType === 'matching' &&
        Array.isArray(payload.right) &&
        payload.right.length > 1
    ) {
        const indexedRight = payload.right.map((item, origIdx) => ({ item, origIdx }));
        const shuffledRight = shuffleArray(indexedRight);
        return {
            clientPayload: {
                ...payload,
                right: shuffledRight.map((x) => x.item)
            },
            optionIndexMap: null,
            rightIndexMap: shuffledRight.map((x) => x.origIdx)
        };
    }

    return {
        clientPayload: payload,
        optionIndexMap: null,
        rightIndexMap: null
    };
}

function buildFinishedResponse(evalResult, attempt, timeExpired = false, abortedByEsc = false) {
    const isObj = evalResult && typeof evalResult === 'object';
    const score = isObj ? Number(evalResult.score ?? 0) : Number(evalResult ?? 0);
    const maxScore = isObj && evalResult.maxScore !== undefined
        ? Number(evalResult.maxScore)
        : Number(attempt.max_score ?? 0);
    const percent = isObj && evalResult.percent !== undefined
        ? Number(evalResult.percent)
        : (maxScore > 0 ? Number(((score / maxScore) * 100).toFixed(1)) : 0);
    const grade = isObj && evalResult.grade !== undefined ? evalResult.grade : null;
    const maxGrade = isObj && evalResult.maxGrade !== undefined ? evalResult.maxGrade : null;

    return {
        finished: true,
        timeExpired: Boolean(timeExpired),
        abortedByEsc: Boolean(abortedByEsc),
        score,
        maxScore,
        percent,
        grade,
        maxGrade,
        tabSwitches: Number(attempt.tab_switches ?? 0)
    };
}

async function startTest(req, res) {
    const { accessCode, studentName, studentClass } = req.body || {};
    if (!accessCode || !studentName || !studentClass) {
        return res.status(400).json({ error: 'Заповніть ПІБ, клас та код тесту' });
    }

    const cleanCode = String(accessCode).trim().toUpperCase();

    const [assignments] = await db.query(
        `SELECT ta.id AS assignment_id, ta.test_id, ta.target_label, ta.access_code,
                ta.time_limit_minutes, ta.max_attempts, ta.shuffle_options, ta.is_active AS assignment_active,
                t.title, t.description, t.is_active AS test_active
         FROM test_assignments ta
         JOIN tests t ON t.id = ta.test_id
         WHERE ta.access_code = ?`,
        [cleanCode]
    );

    let launch = assignments[0] || null;
    if (!launch) {
        const [legacyTests] = await db.query(
            `SELECT NULL AS assignment_id, id AS test_id, NULL AS target_label, access_code,
                    time_limit_minutes, max_attempts, 0 AS shuffle_options, is_active AS assignment_active,
                    title, description, is_active AS test_active
             FROM tests
             WHERE access_code = ?`,
            [cleanCode]
        );
        launch = legacyTests[0] || null;
    }

    if (!launch || !launch.assignment_active || !launch.test_active) {
        return res.status(404).json({ error: 'Тест не знайдено або він закритий' });
    }

    let history = {};
    try {
        history = req.signedCookies.test_history ? JSON.parse(req.signedCookies.test_history) : {};
    } catch (_) {
        history = {};
    }

    const historyKey = launch.assignment_id
        ? `assign_${launch.assignment_id}`
        : `test_${launch.test_id}`;
    const usedAttempts = Number(history[historyKey] || 0);
    const maxAttempts = Number(launch.max_attempts || 1);

    if (usedAttempts >= maxAttempts) {
        return res.status(403).json({ error: `Вичерпано ліміт спроб (${maxAttempts}) для цього тесту` });
    }

    const [qRows] = await db.query(
        'SELECT id, points FROM questions WHERE test_id = ? ORDER BY sort_order ASC, id ASC',
        [launch.test_id]
    );
    if (qRows.length === 0) return res.status(400).json({ error: 'У тесті ще немає питань' });

    const shuffledIds = qRows.map((q) => q.id).sort(() => Math.random() - 0.5);
    const maxScore = qRows.reduce((sum, q) => sum + Number(q.points), 0);
    const sessionToken = crypto.randomBytes(32).toString('hex');

    const [insertRes] = await db.query(
        `INSERT INTO attempts (session_token, test_id, assignment_id, student_name, student_class, question_order, saved_answers, max_score)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
            sessionToken,
            launch.test_id,
            launch.assignment_id,
            String(studentName).trim(),
            String(studentClass).trim(),
            JSON.stringify(shuffledIds),
            JSON.stringify({}),
            maxScore
        ]
    );

    const [createdRows] = await db.query(
        'SELECT started_at FROM attempts WHERE id = ?',
        [insertRes.insertId]
    );
    const startedAt = createdRows[0]?.started_at || new Date();
    const timing = getAttemptTiming({ started_at: startedAt }, launch);

    history[historyKey] = usedAttempts + 1;
    res.cookie('test_history', JSON.stringify(history), {
        httpOnly: true,
        signed: true,
        sameSite: 'strict',
        maxAge: 30 * 24 * 60 * 60 * 1000
    });

    res.cookie('active_session', sessionToken, {
        httpOnly: true,
        signed: true,
        sameSite: 'strict',
        maxAge: (Number(launch.time_limit_minutes) || 180) * 60 * 1000
    });

    return res.json({
        title: launch.title,
        description: launch.description,
        targetLabel: launch.target_label || null,
        shuffleOptions: Boolean(launch.shuffle_options),
        totalQuestions: shuffledIds.length,
        timeLimitMinutes: launch.time_limit_minutes,
        startedAt,
        remainingSeconds: timing.remainingSeconds,
        expiresAt: timing.expiresAt
    });
}

async function getCurrentQuestion(req, res) {
    const token = req.signedCookies.active_session;
    if (!token) return res.status(401).json({ error: 'Немає активної сесії тесту' });

    const [rows] = await db.query(
        `SELECT a.*,
                t.title AS test_title,
                COALESCE(ta.time_limit_minutes, t.time_limit_minutes) AS effective_time_limit,
                COALESCE(ta.shuffle_options, 0) AS shuffle_options,
                ta.grading_scale_id,
                ta.strict_100_percent
         FROM attempts a
         JOIN tests t ON t.id = a.test_id
         LEFT JOIN test_assignments ta ON ta.id = a.assignment_id
         WHERE a.session_token = ?`,
        [token]
    );
    const attempt = rows[0];
    if (!attempt || attempt.status !== 'in_progress') {
        return res.status(403).json({ error: 'Сесія тесту завершена' });
    }

    const timing = getAttemptTiming(attempt, { time_limit_minutes: attempt.effective_time_limit });
    if (timing.isExpired) {
        const conn = await db.getConnection();
        try {
            await conn.beginTransaction();
            const saved = parseJson(attempt.saved_answers, {});
            const [questions] = await conn.query('SELECT * FROM questions WHERE test_id = ?', [attempt.test_id]);
            const assignmentCtx = {
                grading_scale_id: attempt.grading_scale_id,
                strict_100_percent: attempt.strict_100_percent
            };
            const evalResult = await evaluateAndSaveAttempt(conn, attempt, questions, saved, assignmentCtx);
            await conn.commit();
            res.clearCookie('active_session');
            return res.json(buildFinishedResponse(evalResult, attempt, true, false));
        } catch (err) {
            await conn.rollback();
            return res.status(500).json({ error: 'Помилка завершення тесту після спливу часу' });
        } finally {
            conn.release();
        }
    }

    const order = parseJson(attempt.question_order, []);
    if (attempt.current_index >= order.length) {
        return res.json({
            finished: true,
            score: Number(attempt.score ?? 0),
            maxScore: Number(attempt.max_score ?? 0),
            percent: attempt.percent !== null && attempt.percent !== undefined ? Number(attempt.percent) : null,
            grade: attempt.grade !== null && attempt.grade !== undefined ? Number(attempt.grade) : null,
            maxGrade: attempt.max_grade !== null && attempt.max_grade !== undefined ? Number(attempt.max_grade) : null,
            tabSwitches: Number(attempt.tab_switches ?? 0)
        });
    }

    const qId = order[attempt.current_index];
    const [qRows] = await db.query(
        'SELECT id, question_text, question_type, points, client_payload FROM questions WHERE id = ?',
        [qId]
    );
    if (!qRows[0]) {
        return res.status(404).json({ error: 'Запитання не знайдено' });
    }

    const [attRows] = await db.query(
        'SELECT id, mime_type FROM question_attachments WHERE question_id = ? ORDER BY id ASC LIMIT 1',
        [qId]
    );

    const shouldShuffleOptions = Boolean(attempt.shuffle_options);
    const rawPayload = parseJson(qRows[0].client_payload, {});
    const prepared = buildShuffledPayload(rawPayload, qRows[0].question_type, shouldShuffleOptions);

    return res.json({
        finished: false,
        testTitle: attempt.test_title,
        step: attempt.current_index + 1,
        total: order.length,
        tabSwitches: attempt.tab_switches,
        timeLimitMinutes: attempt.effective_time_limit,
        remainingSeconds: timing.remainingSeconds,
        expiresAt: timing.expiresAt,
        question: {
            id: qRows[0].id,
            questionText: qRows[0].question_text,
            questionType: qRows[0].question_type,
            points: Number(qRows[0].points),
            clientPayload: prepared.clientPayload,
            optionIndexMap: prepared.optionIndexMap,
            rightIndexMap: prepared.rightIndexMap,
            attachmentUrl: attRows[0] ? `/api/attachments/${attRows[0].id}` : null
        }
    });
}

async function submitAnswer(req, res) {
    const token = req.signedCookies.active_session;
    if (!token) return res.status(401).json({ error: 'Немає активної сесії тесту' });

    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();

        const [rows] = await conn.query(
            `SELECT a.*,
                    COALESCE(ta.time_limit_minutes, t.time_limit_minutes) AS effective_time_limit,
                    ta.grading_scale_id,
                    ta.strict_100_percent
             FROM attempts a
             JOIN tests t ON t.id = a.test_id
             LEFT JOIN test_assignments ta ON ta.id = a.assignment_id
             WHERE a.session_token = ? AND a.status = 'in_progress' FOR UPDATE`,
            [token]
        );
        const attempt = rows[0];
        if (!attempt) {
            await conn.rollback();
            return res.status(403).json({ error: 'Сесія вже завершена' });
        }

        const timing = getAttemptTiming(attempt, { time_limit_minutes: attempt.effective_time_limit });
        const order = parseJson(attempt.question_order, []);
        const saved = parseJson(attempt.saved_answers, {});
        const abortedByEsc = Boolean(req.body && req.body.abortedByEsc);

        const hasAnswerPayload = Boolean(
            !abortedByEsc &&
            req.body &&
            Object.prototype.hasOwnProperty.call(req.body, 'answer') &&
            req.body.answer !== null
        );
        if (!timing.isExpired && hasAnswerPayload && attempt.current_index < order.length) {
            const currentQId = order[attempt.current_index];
            saved[currentQId] = req.body.answer;
        }

        const nextIndex = attempt.current_index + 1;

        if (timing.isExpired || abortedByEsc || nextIndex >= order.length) {
            const [questions] = await conn.query('SELECT * FROM questions WHERE test_id = ?', [attempt.test_id]);
            const assignmentCtx = {
                grading_scale_id: attempt.grading_scale_id,
                strict_100_percent: attempt.strict_100_percent
            };
            const evalResult = await evaluateAndSaveAttempt(conn, attempt, questions, saved, assignmentCtx);
            await conn.commit();
            res.clearCookie('active_session');
            return res.json(buildFinishedResponse(evalResult, attempt, timing.isExpired, abortedByEsc));
        }

        await conn.query(
            'UPDATE attempts SET saved_answers = ?, current_index = ? WHERE id = ?',
            [JSON.stringify(saved), nextIndex, attempt.id]
        );
        await conn.commit();
        return res.json({
            finished: false,
            nextStep: nextIndex + 1,
            remainingSeconds: timing.remainingSeconds
        });
    } catch (err) {
        await conn.rollback();
        return res.status(500).json({ error: 'Помилка збереження відповіді' });
    } finally {
        conn.release();
    }
}

async function recordCheatAlert(req, res) {
    const token = req.signedCookies.active_session;
    if (token) {
        await db.query(
            'UPDATE attempts SET tab_switches = tab_switches + 1 WHERE session_token = ?',
            [token]
        );
    }
    return res.sendStatus(204);
}

module.exports = {
    startTest,
    getCurrentQuestion,
    submitAnswer,
    recordCheatAlert
};