import os, zipfile

base = "test_assignments_patch"
os.makedirs(f"{base}/migrations", exist_ok=True)
os.makedirs(f"{base}/controllers", exist_ok=True)
os.makedirs(f"{base}/routes", exist_ok=True)
os.makedirs(f"{base}/frontend/src/views", exist_ok=True)
os.makedirs(f"{base}/frontend/src/styles", exist_ok=True)

migration_003 = """CREATE TABLE IF NOT EXISTS test_assignments (
    id INT AUTO_INCREMENT PRIMARY KEY,
    test_id INT NOT NULL,
    created_by INT NULL,
    target_label VARCHAR(100) NULL,
    access_code VARCHAR(32) UNIQUE NOT NULL,
    time_limit_minutes INT NULL DEFAULT NULL,
    max_attempts INT NOT NULL DEFAULT 1,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_assignments_test FOREIGN KEY (test_id) REFERENCES tests(id) ON DELETE CASCADE,
    CONSTRAINT fk_assignments_user FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
);

INSERT INTO test_assignments (
    test_id, created_by, target_label, access_code,
    time_limit_minutes, max_attempts, is_active, created_at
)
SELECT
    t.id,
    t.created_by,
    NULL,
    t.access_code,
    CASE WHEN t.time_limit_minutes > 0 THEN t.time_limit_minutes ELSE NULL END,
    COALESCE(t.max_attempts, 1),
    COALESCE(t.is_active, TRUE),
    t.created_at
FROM tests t
WHERE t.access_code IS NOT NULL
  AND t.access_code <> ''
  AND NOT EXISTS (
      SELECT 1 FROM test_assignments ta WHERE ta.access_code = t.access_code
  );

ALTER TABLE attempts
    ADD COLUMN assignment_id INT NULL AFTER test_id,
    ADD CONSTRAINT fk_attempts_assignment FOREIGN KEY (assignment_id) REFERENCES test_assignments(id) ON DELETE SET NULL;

UPDATE attempts a
JOIN tests t ON t.id = a.test_id
JOIN test_assignments ta ON ta.access_code = t.access_code
SET a.assignment_id = ta.id
WHERE a.assignment_id IS NULL;
"""

test_controller_js = """const crypto = require('crypto');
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

async function startTest(req, res) {
    const { accessCode, studentName, studentClass } = req.body || {};
    if (!accessCode || !studentName || !studentClass) {
        return res.status(400).json({ error: 'Заповніть ПІБ, клас та код тесту' });
    }

    const cleanCode = String(accessCode).trim().toUpperCase();

    // Спочатку шукаємо активну видачу (test_assignments); за потреби fallback на tests
    const [assignments] = await db.query(
        `SELECT ta.id AS assignment_id, ta.test_id, ta.target_label, ta.access_code,
                ta.time_limit_minutes, ta.max_attempts, ta.is_active AS assignment_active,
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
                    time_limit_minutes, max_attempts, is_active AS assignment_active,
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
                COALESCE(ta.time_limit_minutes, t.time_limit_minutes) AS effective_time_limit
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
            const finalScore = await evaluateAndSaveAttempt(conn, attempt, questions, saved);
            await conn.commit();
            res.clearCookie('active_session');
            return res.json({
                finished: true,
                timeExpired: true,
                score: finalScore,
                maxScore: Number(attempt.max_score)
            });
        } catch (err) {
            await conn.rollback();
            return res.status(500).json({ error: 'Помилка завершення тесту після спливу часу' });
        } finally {
            conn.release();
        }
    }

    const order = parseJson(attempt.question_order, []);
    if (attempt.current_index >= order.length) {
        return res.json({ finished: true, score: attempt.score, maxScore: attempt.max_score });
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
            clientPayload: parseJson(qRows[0].client_payload, {}),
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
                    COALESCE(ta.time_limit_minutes, t.time_limit_minutes) AS effective_time_limit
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

        const hasAnswerPayload = Boolean(
            req.body &&
            Object.prototype.hasOwnProperty.call(req.body, 'answer') &&
            req.body.answer !== null
        );
        if (!timing.isExpired && hasAnswerPayload && attempt.current_index < order.length) {
            const currentQId = order[attempt.current_index];
            saved[currentQId] = req.body.answer;
        }

        const nextIndex = attempt.current_index + 1;

        if (timing.isExpired || nextIndex >= order.length) {
            const [questions] = await conn.query('SELECT * FROM questions WHERE test_id = ?', [attempt.test_id]);
            const finalScore = await evaluateAndSaveAttempt(conn, attempt, questions, saved);
            await conn.commit();
            res.clearCookie('active_session');
            return res.json({
                finished: true,
                timeExpired: timing.isExpired,
                score: finalScore,
                maxScore: Number(attempt.max_score)
            });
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
"""

admin_controller_js = """const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const db = require('../config/db');

const rootDir = path.resolve(__dirname, '..');
const CODE_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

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

function normalizeTimeLimit(val) {
    if (val === '' || val === null || val === undefined) return null;
    const num = Number(val);
    if (!Number.isFinite(num) || num <= 0) return null;
    return Math.round(num);
}

function normalizeAccessCode(val) {
    const clean = String(val || '').trim().toUpperCase();
    if (clean) return clean;
    const bytes = crypto.randomBytes(10);
    let out = '';
    for (let i = 0; i < 10; i++) {
        out += CODE_CHARS[bytes[i] % CODE_CHARS.length];
    }
    return out;
}

function isAdmin(req) {
    return req.user && req.user.role === 'admin';
}

async function getAttachment(req, res) {
    const attachmentId = Number(req.params.id);
    if (!Number.isInteger(attachmentId) || attachmentId <= 0) {
        return res.status(400).send('Некоректний ID вкладення');
    }

    const [rows] = await db.query(
        'SELECT storage_path, mime_type FROM question_attachments WHERE id = ?',
        [attachmentId]
    );
    if (rows.length === 0) return res.status(404).send('Зображення не знайдено');

    const fullPath = path.resolve(rootDir, rows[0].storage_path);
    if (!fs.existsSync(fullPath)) return res.status(404).send('Файл відсутній');

    res.type(rows[0].mime_type);
    return res.sendFile(fullPath);
}

async function uploadAttachment(req, res) {
    if (!req.file) {
        return res.status(400).json({ error: 'Файл зображення не передано' });
    }

    const questionId = req.body.questionId ? Number(req.body.questionId) : null;
    const relPath = path.relative(rootDir, req.file.path).replace(/\\\\/g, '/');

    const [result] = await db.query(
        `INSERT INTO question_attachments (question_id, media_type, storage_path, mime_type, file_size)
         VALUES (?, 'image', ?, ?, ?)`,
        [questionId, relPath, req.file.mimetype, req.file.size]
    );

    return res.status(201).json({
        attachmentId: result.insertId,
        url: `/api/attachments/${result.insertId}`
    });
}

// --- ШАБЛОНИ ТЕСТІВ ---
async function listTests(req, res) {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 10));
    const offset = (page - 1) * limit;

    const whereSql = isAdmin(req) ? '' : 'WHERE t.created_by = ?';
    const countSql = isAdmin(req)
        ? 'SELECT COUNT(*) AS total FROM tests'
        : 'SELECT COUNT(*) AS total FROM tests WHERE created_by = ?';
    const filterParams = isAdmin(req) ? [] : [req.user.id];

    const [[{ total }]] = await db.query(countSql, filterParams);
    const totalPages = Math.max(1, Math.ceil(total / limit));

    const [rows] = await db.query(
        `SELECT t.id, t.title, t.description, t.created_by, t.created_at,
                u.full_name AS creator_name,
                COUNT(DISTINCT q.id) AS questions_count,
                COUNT(DISTINCT ta.id) AS assignments_count
         FROM tests t
         LEFT JOIN users u ON u.id = t.created_by
         LEFT JOIN questions q ON q.test_id = t.id
         LEFT JOIN test_assignments ta ON ta.test_id = t.id
         ${whereSql}
         GROUP BY t.id
         ORDER BY t.created_at DESC, t.id DESC
         LIMIT ? OFFSET ?`,
        [...filterParams, limit, offset]
    );

    return res.json({
        items: rows,
        pagination: { page, limit, total, totalPages }
    });
}

async function getTestById(req, res) {
    const testId = Number(req.params.id);
    if (!Number.isInteger(testId) || testId <= 0) {
        return res.status(400).json({ error: 'Некоректний ID тесту' });
    }

    const [tests] = await db.query('SELECT * FROM tests WHERE id = ?', [testId]);
    if (tests.length === 0) {
        return res.status(404).json({ error: 'Тест не знайдено' });
    }
    if (!isAdmin(req) && Number(tests[0].created_by) !== Number(req.user.id)) {
        return res.status(403).json({ error: 'Немає доступу до цього тесту' });
    }

    const [questions] = await db.query(
        'SELECT * FROM questions WHERE test_id = ? ORDER BY sort_order ASC, id ASC',
        [testId]
    );

    const [attachments] = await db.query(
        `SELECT qa.id, qa.question_id
         FROM question_attachments qa
         JOIN questions q ON q.id = qa.question_id
         WHERE q.test_id = ?`,
        [testId]
    );

    const attByQuestion = new Map();
    for (const a of attachments) {
        if (!attByQuestion.has(a.question_id)) attByQuestion.set(a.question_id, a.id);
    }

    return res.json({
        ...tests[0],
        questions: questions.map((q) => ({
            id: q.id,
            questionText: q.question_text,
            questionType: q.question_type,
            points: Number(q.points),
            clientPayload: parseJson(q.client_payload, null),
            correctAnswer: parseJson(q.correct_answer, null),
            attachmentId: attByQuestion.get(q.id) || null,
            sortOrder: q.sort_order
        }))
    });
}

async function createTest(req, res) {
    const { title, description, questions } = req.body || {};
    if (!title || !Array.isArray(questions) || questions.length === 0) {
        return res.status(400).json({ error: 'Вкажіть назву тесту та додайте хоча б одне запитання' });
    }

    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();

        const [testRes] = await conn.query(
            `INSERT INTO tests (title, description, created_by)
             VALUES (?, ?, ?)`,
            [
                String(title).trim(),
                String(description || '').trim(),
                req.user.id
            ]
        );
        const testId = testRes.insertId;

        for (let i = 0; i < questions.length; i++) {
            const q = questions[i];
            const [qRes] = await conn.query(
                `INSERT INTO questions (test_id, question_text, question_type, points, client_payload, correct_answer, sort_order)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [
                    testId,
                    String(q.questionText || '').trim(),
                    q.questionType,
                    Number(q.points) || 1,
                    q.clientPayload ? JSON.stringify(q.clientPayload) : null,
                    JSON.stringify(q.correctAnswer),
                    i + 1
                ]
            );

            if (q.attachmentId) {
                await conn.query(
                    'UPDATE question_attachments SET question_id = ? WHERE id = ?',
                    [qRes.insertId, Number(q.attachmentId)]
                );
            }
        }

        await conn.commit();
        return res.status(201).json({ testId });
    } catch (err) {
        await conn.rollback();
        return res.status(500).json({ error: 'Не вдалося зберегти тест' });
    } finally {
        conn.release();
    }
}

async function updateTest(req, res) {
    const testId = Number(req.params.id);
    const { title, description, questions } = req.body || {};

    if (!Number.isInteger(testId) || testId <= 0) {
        return res.status(400).json({ error: 'Некоректний ID тесту' });
    }
    if (!title || !Array.isArray(questions) || questions.length === 0) {
        return res.status(400).json({ error: 'Вкажіть назву тесту та додайте хоча б одне запитання' });
    }

    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();

        const [existing] = await conn.query('SELECT id, created_by FROM tests WHERE id = ?', [testId]);
        if (existing.length === 0) {
            await conn.rollback();
            return res.status(404).json({ error: 'Тест не знайдено' });
        }
        if (!isAdmin(req) && Number(existing[0].created_by) !== Number(req.user.id)) {
            await conn.rollback();
            return res.status(403).json({ error: 'Немає прав на редагування цього тесту' });
        }

        await conn.query(
            `UPDATE tests
             SET title = ?, description = ?
             WHERE id = ?`,
            [
                String(title).trim(),
                String(description || '').trim(),
                testId
            ]
        );

        const [currentQuestions] = await conn.query('SELECT id FROM questions WHERE test_id = ?', [testId]);
        const keptIds = new Set(
            questions.map((q) => Number(q.id)).filter((id) => Number.isInteger(id) && id > 0)
        );

        for (const row of currentQuestions) {
            if (!keptIds.has(row.id)) {
                const [[{ usedCount }]] = await conn.query(
                    'SELECT COUNT(*) AS usedCount FROM attempt_answers WHERE question_id = ?',
                    [row.id]
                );
                if (usedCount === 0) {
                    await conn.query('DELETE FROM questions WHERE id = ? AND test_id = ?', [row.id, testId]);
                }
            }
        }

        for (let i = 0; i < questions.length; i++) {
            const q = questions[i];
            const qId = Number(q.id);

            if (qId && keptIds.has(qId)) {
                await conn.query(
                    `UPDATE questions
                     SET question_text = ?, question_type = ?, points = ?, client_payload = ?, correct_answer = ?, sort_order = ?
                     WHERE id = ? AND test_id = ?`,
                    [
                        String(q.questionText || '').trim(),
                        q.questionType,
                        Number(q.points) || 1,
                        q.clientPayload ? JSON.stringify(q.clientPayload) : null,
                        JSON.stringify(q.correctAnswer),
                        i + 1,
                        qId,
                        testId
                    ]
                );
                if (q.attachmentId) {
                    await conn.query(
                        'UPDATE question_attachments SET question_id = ? WHERE id = ?',
                        [qId, Number(q.attachmentId)]
                    );
                }
            } else {
                const [qRes] = await conn.query(
                    `INSERT INTO questions (test_id, question_text, question_type, points, client_payload, correct_answer, sort_order)
                     VALUES (?, ?, ?, ?, ?, ?, ?)`,
                    [
                        testId,
                        String(q.questionText || '').trim(),
                        q.questionType,
                        Number(q.points) || 1,
                        q.clientPayload ? JSON.stringify(q.clientPayload) : null,
                        JSON.stringify(q.correctAnswer),
                        i + 1
                    ]
                );
                if (q.attachmentId) {
                    await conn.query(
                        'UPDATE question_attachments SET question_id = ? WHERE id = ?',
                        [qRes.insertId, Number(q.attachmentId)]
                    );
                }
            }
        }

        await conn.commit();
        return res.json({ ok: true, testId });
    } catch (err) {
        await conn.rollback();
        return res.status(500).json({ error: 'Не вдалося оновити тест' });
    } finally {
        conn.release();
    }
}

async function deleteTest(req, res) {
    const testId = Number(req.params.id);
    if (!Number.isInteger(testId) || testId <= 0) {
        return res.status(400).json({ error: 'Некоректний ID тесту' });
    }

    const [rows] = await db.query('SELECT id, created_by FROM tests WHERE id = ?', [testId]);
    if (rows.length === 0) {
        return res.status(404).json({ error: 'Тест не знайдено' });
    }
    if (!isAdmin(req) && Number(rows[0].created_by) !== Number(req.user.id)) {
        return res.status(403).json({ error: 'Немає прав на видалення цього тесту' });
    }

    await db.query('DELETE FROM tests WHERE id = ?', [testId]);
    return res.json({ ok: true });
}

// --- ВИДАЧІ / ЗАПУСКИ ТЕСТІВ ДЛЯ КЛАСІВ ---
async function listAssignments(req, res) {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 15));
    const offset = (page - 1) * limit;
    const filterTestId = req.query.testId ? Number(req.query.testId) : null;

    const conditions = [];
    const params = [];

    if (!isAdmin(req)) {
        conditions.push('ta.created_by = ?');
        params.push(req.user.id);
    }
    if (filterTestId && Number.isInteger(filterTestId) && filterTestId > 0) {
        conditions.push('ta.test_id = ?');
        params.push(filterTestId);
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const [[{ total }]] = await db.query(
        `SELECT COUNT(*) AS total FROM test_assignments ta ${whereSql}`,
        params
    );
    const totalPages = Math.max(1, Math.ceil(total / limit));

    const [rows] = await db.query(
        `SELECT ta.id, ta.test_id, ta.target_label, ta.access_code,
                ta.time_limit_minutes, ta.max_attempts, ta.is_active,
                ta.created_by, ta.created_at,
                t.title AS test_title,
                u.full_name AS creator_name,
                COUNT(DISTINCT q.id) AS questions_count,
                COUNT(DISTINCT a.id) AS attempts_count
         FROM test_assignments ta
         JOIN tests t ON t.id = ta.test_id
         LEFT JOIN users u ON u.id = ta.created_by
         LEFT JOIN questions q ON q.test_id = t.id
         LEFT JOIN attempts a ON a.assignment_id = ta.id
         ${whereSql}
         GROUP BY ta.id
         ORDER BY ta.created_at DESC, ta.id DESC
         LIMIT ? OFFSET ?`,
        [...params, limit, offset]
    );

    return res.json({
        items: rows,
        pagination: { page, limit, total, totalPages }
    });
}

async function createAssignment(req, res) {
    const { testId, targetLabel, accessCode, timeLimitMinutes, maxAttempts } = req.body || {};
    const parsedTestId = Number(testId);
    if (!Number.isInteger(parsedTestId) || parsedTestId <= 0) {
        return res.status(400).json({ error: 'Оберіть тест для запуску' });
    }

    const [testRows] = await db.query('SELECT id, created_by FROM tests WHERE id = ?', [parsedTestId]);
    if (testRows.length === 0) {
        return res.status(404).json({ error: 'Обраний тест не знайдено' });
    }
    if (!isAdmin(req) && Number(testRows[0].created_by) !== Number(req.user.id)) {
        return res.status(403).json({ error: 'Немає прав запускати цей тест' });
    }

    const cleanCode = normalizeAccessCode(accessCode);
    const cleanLabel = String(targetLabel || '').trim() || null;
    const cleanLimit = normalizeTimeLimit(timeLimitMinutes);
    const cleanAttempts = Math.max(1, Math.min(50, Number(maxAttempts) || 1));

    try {
        const [result] = await db.query(
            `INSERT INTO test_assignments
                (test_id, created_by, target_label, access_code, time_limit_minutes, max_attempts, is_active)
             VALUES (?, ?, ?, ?, ?, ?, TRUE)`,
            [parsedTestId, req.user.id, cleanLabel, cleanCode, cleanLimit, cleanAttempts]
        );

        return res.status(201).json({
            id: result.insertId,
            test_id: parsedTestId,
            target_label: cleanLabel,
            access_code: cleanCode,
            time_limit_minutes: cleanLimit,
            max_attempts: cleanAttempts,
            is_active: true
        });
    } catch (err) {
        if (err.code === 'ER_DUP_ENTRY') {
            return res.status(409).json({ error: 'Такий код доступу вже використовується. Згенеруйте новий.' });
        }
        return res.status(500).json({ error: 'Не вдалося створити видачу тесту' });
    }
}

async function updateAssignment(req, res) {
    const assignmentId = Number(req.params.id);
    if (!Number.isInteger(assignmentId) || assignmentId <= 0) {
        return res.status(400).json({ error: 'Некоректний ID видачі' });
    }

    const [rows] = await db.query('SELECT id, created_by FROM test_assignments WHERE id = ?', [assignmentId]);
    if (rows.length === 0) {
        return res.status(404).json({ error: 'Видачу не знайдено' });
    }
    if (!isAdmin(req) && Number(rows[0].created_by) !== Number(req.user.id)) {
        return res.status(403).json({ error: 'Немає прав на редагування цієї видачі' });
    }

    const { targetLabel, timeLimitMinutes, maxAttempts } = req.body || {};
    const cleanLabel = String(targetLabel || '').trim() || null;
    const cleanLimit = normalizeTimeLimit(timeLimitMinutes);
    const cleanAttempts = Math.max(1, Math.min(50, Number(maxAttempts) || 1));

    await db.query(
        `UPDATE test_assignments
         SET target_label = ?, time_limit_minutes = ?, max_attempts = ?
         WHERE id = ?`,
        [cleanLabel, cleanLimit, cleanAttempts, assignmentId]
    );

    return res.json({
        ok: true,
        id: assignmentId,
        target_label: cleanLabel,
        time_limit_minutes: cleanLimit,
        max_attempts: cleanAttempts
    });
}

async function toggleAssignment(req, res) {
    const assignmentId = Number(req.params.id);
    if (!Number.isInteger(assignmentId) || assignmentId <= 0) {
        return res.status(400).json({ error: 'Некоректний ID видачі' });
    }

    const [rows] = await db.query('SELECT id, created_by FROM test_assignments WHERE id = ?', [assignmentId]);
    if (rows.length === 0) {
        return res.status(404).json({ error: 'Видачу не знайдено' });
    }
    if (!isAdmin(req) && Number(rows[0].created_by) !== Number(req.user.id)) {
        return res.status(403).json({ error: 'Немає прав на зміну статусу цієї видачі' });
    }

    await db.query('UPDATE test_assignments SET is_active = NOT is_active WHERE id = ?', [assignmentId]);
    return res.json({ ok: true });
}

async function getAssignmentResults(req, res) {
    const assignmentId = Number(req.params.id);
    if (!Number.isInteger(assignmentId) || assignmentId <= 0) {
        return res.status(400).json({ error: 'Некоректний ID видачі' });
    }

    const [rows] = await db.query('SELECT id, created_by FROM test_assignments WHERE id = ?', [assignmentId]);
    if (rows.length === 0) {
        return res.status(404).json({ error: 'Видачу не знайдено' });
    }
    if (!isAdmin(req) && Number(rows[0].created_by) !== Number(req.user.id)) {
        return res.status(403).json({ error: 'Немає доступу до результатів цієї видачі' });
    }

    const [attempts] = await db.query(
        `SELECT id, student_name, student_class, score, max_score, tab_switches, status, started_at, completed_at
         FROM attempts
         WHERE assignment_id = ?
         ORDER BY id DESC`,
        [assignmentId]
    );

    const [answers] = await db.query(
        `SELECT aa.attempt_id, aa.question_id, q.question_text, q.question_type,
                aa.submitted_answer, aa.is_correct, aa.awarded_points, aa.max_points
         FROM attempt_answers aa
         JOIN attempts a ON a.id = aa.attempt_id
         JOIN questions q ON q.id = aa.question_id
         WHERE a.assignment_id = ?`,
        [assignmentId]
    );

    const grouped = new Map();
    for (const ans of answers) {
        if (!grouped.has(ans.attempt_id)) grouped.set(ans.attempt_id, []);
        grouped.get(ans.attempt_id).push(ans);
    }

    return res.json(attempts.map((att) => ({
        ...att,
        details: grouped.get(att.id) || []
    })));
}

module.exports = {
    getAttachment,
    uploadAttachment,
    listTests,
    getTestById,
    createTest,
    updateTest,
    deleteTest,
    listAssignments,
    createAssignment,
    updateAssignment,
    toggleAssignment,
    getAssignmentResults
};
"""

admin_routes_js = """const express = require('express');
const { verifyTeacher, requireAdmin } = require('../middleware/auth');
const { upload } = require('../config/upload');
const adminController = require('../controllers/adminController');
const teacherController = require('../controllers/teacherController');

const router = express.Router();

router.post('/attachments', verifyTeacher, upload.single('image'), adminController.uploadAttachment);

// Шаблони тестів
router.get('/tests', verifyTeacher, adminController.listTests);
router.get('/tests/:id', verifyTeacher, adminController.getTestById);
router.post('/tests', verifyTeacher, adminController.createTest);
router.put('/tests/:id', verifyTeacher, adminController.updateTest);
router.delete('/tests/:id', verifyTeacher, adminController.deleteTest);

// Видачі / запуски тестів для класів або груп
router.get('/assignments', verifyTeacher, adminController.listAssignments);
router.post('/assignments', verifyTeacher, adminController.createAssignment);
router.patch('/assignments/:id', verifyTeacher, adminController.updateAssignment);
router.patch('/assignments/:id/toggle', verifyTeacher, adminController.toggleAssignment);
router.get('/assignments/:id/results', verifyTeacher, adminController.getAssignmentResults);

// Керування вчителями (лише адміністратор)
router.get('/teachers', verifyTeacher, requireAdmin, teacherController.listTeachers);
router.post('/teachers', verifyTeacher, requireAdmin, teacherController.createTeacher);
router.delete('/teachers/:id', verifyTeacher, requireAdmin, teacherController.deleteTeacher);

module.exports = router;
"""

admin_view_vue = """<script setup>
import { ref, computed, onMounted } from 'vue';
import { apiFetch } from '../api';
import QuestionBuilder from '../components/QuestionBuilder.vue';
import '../styles/admin.css';

// Авторизація
const isAuthenticated = ref(false);
const checkingSession = ref(true);
const userName = ref('');
const userRole = ref('teacher'); // 'admin' | 'teacher'
const username = ref('');
const password = ref('');
const loginError = ref('');
const loggingIn = ref(false);

const isAdmin = computed(() => userRole.value === 'admin');

// Головні вкладки: 'tests' | 'testing' | 'teachers'
const activeTab = ref('tests');

// --- ВКЛАДКА «ТЕСТИ» (шаблони тестів і запитання) ---
// 'list' | 'editor'
const testMode = ref('list');
const editingTestId = ref(null);
const loadingTestForEdit = ref(false);

const title = ref('');
const description = ref('');
const draftQuestions = ref([]);
const editingQuestionIdx = ref(null);
const savingTest = ref(false);
const editorError = ref('');
const listNotice = ref('');

const tests = ref([]);
const loadingTests = ref(false);
const testPage = ref(1);
const testLimit = ref(8);
const testTotalPages = ref(1);
const testTotalItems = ref(0);

// Усі доступні тести для випадаючого списку у вкладці «Тестування»
const allTestOptions = ref([]);

// --- ВКЛАДКА «ТЕСТУВАННЯ» (видачі / посилання / параметри / результати по класах) ---
const assignments = ref([]);
const loadingAssignments = ref(false);
const assignPage = ref(1);
const assignLimit = ref(10);
const assignTotalPages = ref(1);
const assignTotalItems = ref(0);
const filterByTestId = ref('');

const selectedTestIdForLaunch = ref('');
const launchTargetLabel = ref('');
const launchAccessCode = ref('');
const launchTimeLimitMinutes = ref(null);
const launchMaxAttempts = ref(1);
const creatingAssignment = ref(false);
const assignError = ref('');
const assignNotice = ref('');
const copiedKey = ref('');

// Редагування параметрів існуючої видачі
const editingAssignmentId = ref(null);
const editAssignLabel = ref('');
const editAssignTimeLimit = ref(null);
const editAssignMaxAttempts = ref(1);
const savingAssignmentEdit = ref(false);

// Результати конкретної видачі
const selectedAssignmentId = ref(null);
const results = ref([]);
const loadingResults = ref(false);

// --- ВКЛАДКА «ВЧИТЕЛІ» (лише для адміністратора) ---
const teachers = ref([]);
const loadingTeachers = ref(false);
const newTeacherName = ref('');
const newTeacherUsername = ref('');
const newTeacherPassword = ref('');
const creatingTeacher = ref(false);
const teacherError = ref('');
const teacherNotice = ref('');

const typeLabels = {
  single: 'Одна відповідь',
  multiple: 'Кілька відповідей',
  ordering: 'Послідовність',
  matching: 'Співставлення',
  number: 'Число',
  text: 'Текст',
  hotspot: 'Зображення'
};

const latinCodeChars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

function generateCodeString() {
  const length = 10;
  const randomBytes = new Uint32Array(length);
  window.crypto.getRandomValues(randomBytes);

  let code = '';
  for (let i = 0; i < length; i++) {
    code += latinCodeChars[randomBytes[i] % latinCodeChars.length];
  }
  return code;
}

function generateLaunchCode() {
  launchAccessCode.value = generateCodeString();
}

function buildStudentLink(code) {
  const clean = String(code || '').trim().toUpperCase();
  if (!clean) return '';
  return `${window.location.origin}/student?code=${encodeURIComponent(clean)}`;
}

const currentLaunchLink = computed(() => buildStudentLink(launchAccessCode.value));

const editingQuestionDraft = computed(() => {
  if (editingQuestionIdx.value === null) return null;
  return draftQuestions.value[editingQuestionIdx.value] || null;
});

function normalizeTimeLimitInput(val) {
  if (val === '' || val === null || val === undefined) return null;
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.round(num);
}

async function copyToClipboard(text, key) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    copiedKey.value = key;
    setTimeout(() => {
      if (copiedKey.value === key) copiedKey.value = '';
    }, 2000);
  } catch (_) {
    // Ігноруємо, якщо буфер обміну заблоковано
  }
}

async function checkSession() {
  checkingSession.value = true;
  try {
    const me = await apiFetch('/api/auth/me');
    isAuthenticated.value = true;
    userName.value = me.fullName || 'Користувач';
    userRole.value = me.role || 'teacher';
    activeTab.value = 'tests';
    testMode.value = 'list';
    await loadTests(1);
    await loadTestOptions();
  } catch (_) {
    isAuthenticated.value = false;
  } finally {
    checkingSession.value = false;
  }
}

async function handleLogin() {
  loginError.value = '';
  loggingIn.value = true;
  try {
    const data = await apiFetch('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        username: username.value,
        password: password.value
      })
    });
    isAuthenticated.value = true;
    userName.value = data.fullName || 'Користувач';
    userRole.value = data.role || 'teacher';
    username.value = '';
    password.value = '';
    activeTab.value = 'tests';
    testMode.value = 'list';
    await loadTests(1);
    await loadTestOptions();
  } catch (err) {
    loginError.value = err.message || 'Помилка входу';
  } finally {
    loggingIn.value = false;
  }
}

async function handleLogout() {
  try {
    await apiFetch('/api/auth/logout', { method: 'POST' });
  } finally {
    isAuthenticated.value = false;
    userRole.value = 'teacher';
    activeTab.value = 'tests';
    tests.value = [];
    allTestOptions.value = [];
    assignments.value = [];
    teachers.value = [];
    results.value = [];
    selectedAssignmentId.value = null;
    testMode.value = 'list';
  }
}

async function switchTab(tab) {
  if (tab === 'teachers' && !isAdmin.value) return;
  activeTab.value = tab;

  if (tab === 'tests') {
    await loadTests(testPage.value);
  } else if (tab === 'testing') {
    assignError.value = '';
    assignNotice.value = '';
    if (!launchAccessCode.value) generateLaunchCode();
    await loadTestOptions();
    if (!selectedTestIdForLaunch.value && allTestOptions.value.length > 0) {
      selectedTestIdForLaunch.value = allTestOptions.value[0].id;
    }
    await loadAssignments(1);
  } else if (tab === 'teachers') {
    teacherError.value = '';
    teacherNotice.value = '';
    await loadTeachers();
  }
}

// --- МЕТОДИ ВКЛАДКИ «ТЕСТИ» ---
async function loadTests(targetPage = testPage.value) {
  loadingTests.value = true;
  try {
    const data = await apiFetch(`/api/admin/tests?page=${targetPage}&limit=${testLimit.value}`);
    tests.value = data.items || [];
    testPage.value = data.pagination?.page ?? targetPage;
    testTotalPages.value = data.pagination?.totalPages ?? 1;
    testTotalItems.value = data.pagination?.total ?? tests.value.length;
  } finally {
    loadingTests.value = false;
  }
}

async function loadTestOptions() {
  try {
    const data = await apiFetch('/api/admin/tests?page=1&limit=100');
    allTestOptions.value = data.items || [];
  } catch (_) {
    allTestOptions.value = [];
  }
}

function openCreateTestEditor() {
  activeTab.value = 'tests';
  listNotice.value = '';
  editorError.value = '';
  editingTestId.value = null;
  editingQuestionIdx.value = null;
  title.value = '';
  description.value = '';
  draftQuestions.value = [];
  testMode.value = 'editor';
}

async function openEditTestEditor(testId) {
  listNotice.value = '';
  editorError.value = '';
  editingQuestionIdx.value = null;
  loadingTestForEdit.value = true;
  try {
    const testData = await apiFetch(`/api/admin/tests/${testId}`);
    editingTestId.value = testData.id;
    title.value = testData.title || '';
    description.value = testData.description || '';
    draftQuestions.value = Array.isArray(testData.questions) ? testData.questions : [];
    testMode.value = 'editor';
  } catch (err) {
    listNotice.value = err.message || 'Не вдалося завантажити тест для редагування';
  } finally {
    loadingTestForEdit.value = false;
  }
}

function backToTestList() {
  testMode.value = 'list';
  editingTestId.value = null;
  editingQuestionIdx.value = null;
  editorError.value = '';
}

function startEditingQuestion(idx) {
  editorError.value = '';
  editingQuestionIdx.value = idx;
}

function cancelEditingQuestion() {
  editingQuestionIdx.value = null;
}

function handleSaveDraftQuestion(question) {
  editorError.value = '';
  if (editingQuestionIdx.value !== null && draftQuestions.value[editingQuestionIdx.value]) {
    const existing = draftQuestions.value[editingQuestionIdx.value];
    draftQuestions.value[editingQuestionIdx.value] = {
      ...question,
      id: existing.id || question.id || null
    };
    editingQuestionIdx.value = null;
  } else {
    draftQuestions.value.push(question);
  }
}

function removeDraftQuestion(idx) {
  if (editingQuestionIdx.value === idx) {
    editingQuestionIdx.value = null;
  } else if (editingQuestionIdx.value !== null && editingQuestionIdx.value > idx) {
    editingQuestionIdx.value -= 1;
  }
  draftQuestions.value.splice(idx, 1);
}

async function saveTestTemplate() {
  editorError.value = '';

  if (!title.value.trim()) {
    editorError.value = 'Вкажіть назву тесту.';
    return;
  }
  if (draftQuestions.value.length === 0) {
    editorError.value = 'Додайте хоча б одне запитання до тесту.';
    return;
  }

  savingTest.value = true;
  try {
    const payload = {
      title: title.value,
      description: description.value,
      questions: draftQuestions.value
    };

    if (editingTestId.value) {
      await apiFetch(`/api/admin/tests/${editingTestId.value}`, {
        method: 'PUT',
        body: JSON.stringify(payload)
      });
      listNotice.value = 'Зміни до тесту збережено.';
    } else {
      await apiFetch('/api/admin/tests', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      listNotice.value = 'Новий тест створено. Тепер ви можете запустити його для класів у вкладці «Тестування».';
    }

    testMode.value = 'list';
    editingTestId.value = null;
    editingQuestionIdx.value = null;
    await loadTests(testPage.value);
    await loadTestOptions();
  } catch (err) {
    editorError.value = err.message || 'Не вдалося зберегти тест';
  } finally {
    savingTest.value = false;
  }
}

async function handleDeleteTest(testItem) {
  listNotice.value = '';
  if (!window.confirm(`Видалити тест «${testItem.title}» та всі його видачі?`)) {
    return;
  }
  try {
    await apiFetch(`/api/admin/tests/${testItem.id}`, { method: 'DELETE' });
    listNotice.value = 'Тест видалено.';
    await loadTests(testPage.value);
    await loadTestOptions();
  } catch (err) {
    listNotice.value = err.message || 'Не вдалося видалити тест';
  }
}

async function goToLaunchForTest(testId) {
  activeTab.value = 'testing';
  assignError.value = '';
  assignNotice.value = '';
  selectedTestIdForLaunch.value = testId;
  launchTargetLabel.value = '';
  launchTimeLimitMinutes.value = null;
  launchMaxAttempts.value = 1;
  generateLaunchCode();
  await loadTestOptions();
  await loadAssignments(1);
}

// --- МЕТОДИ ВКЛАДКИ «ТЕСТУВАННЯ» ---
async function loadAssignments(targetPage = assignPage.value) {
  loadingAssignments.value = true;
  try {
    const query = new URLSearchParams({
      page: String(targetPage),
      limit: String(assignLimit.value)
    });
    if (filterByTestId.value) {
      query.set('testId', String(filterByTestId.value));
    }
    const data = await apiFetch(`/api/admin/assignments?${query.toString()}`);
    assignments.value = data.items || [];
    assignPage.value = data.pagination?.page ?? targetPage;
    assignTotalPages.value = data.pagination?.totalPages ?? 1;
    assignTotalItems.value = data.pagination?.total ?? assignments.value.length;
  } finally {
    loadingAssignments.value = false;
  }
}

async function handleCreateAssignment() {
  assignError.value = '';
  assignNotice.value = '';

  if (!selectedTestIdForLaunch.value) {
    assignError.value = 'Оберіть тест із каталогу.';
    return;
  }
  if (!launchAccessCode.value.trim()) {
    generateLaunchCode();
  }

  creatingAssignment.value = true;
  try {
    await apiFetch('/api/admin/assignments', {
      method: 'POST',
      body: JSON.stringify({
        testId: Number(selectedTestIdForLaunch.value),
        targetLabel: launchTargetLabel.value.trim(),
        accessCode: launchAccessCode.value.trim().toUpperCase(),
        timeLimitMinutes: normalizeTimeLimitInput(launchTimeLimitMinutes.value),
        maxAttempts: Number(launchMaxAttempts.value) || 1
      })
    });

    assignNotice.value = 'Нове посилання та параметри тестування створено.';
    launchTargetLabel.value = '';
    generateLaunchCode();
    await loadAssignments(1);
  } catch (err) {
    assignError.value = err.message || 'Не вдалося створити запуск тестування';
  } finally {
    creatingAssignment.value = false;
  }
}

function startEditingAssignment(item) {
  editingAssignmentId.value = item.id;
  editAssignLabel.value = item.target_label || '';
  editAssignTimeLimit.value =
    item.time_limit_minutes && Number(item.time_limit_minutes) > 0
      ? Number(item.time_limit_minutes)
      : null;
  editAssignMaxAttempts.value = Number(item.max_attempts || 1);
}

function cancelEditingAssignment() {
  editingAssignmentId.value = null;
}

async function handleSaveAssignmentEdit(assignmentId) {
  assignError.value = '';
  assignNotice.value = '';
  savingAssignmentEdit.value = true;
  try {
    await apiFetch(`/api/admin/assignments/${assignmentId}`, {
      method: 'PATCH',
      body: JSON.stringify({
        targetLabel: editAssignLabel.value.trim(),
        timeLimitMinutes: normalizeTimeLimitInput(editAssignTimeLimit.value),
        maxAttempts: Number(editAssignMaxAttempts.value) || 1
      })
    });
    editingAssignmentId.value = null;
    assignNotice.value = 'Параметри видачі оновлено.';
    await loadAssignments(assignPage.value);
  } catch (err) {
    assignError.value = err.message || 'Не вдалося оновити параметри видачі';
  } finally {
    savingAssignmentEdit.value = false;
  }
}

async function toggleAssignmentActive(assignmentId) {
  await apiFetch(`/api/admin/assignments/${assignmentId}/toggle`, { method: 'PATCH' });
  await loadAssignments(assignPage.value);
}

async function openAssignmentResults(assignmentId) {
  selectedAssignmentId.value = assignmentId;
  loadingResults.value = true;
  try {
    results.value = await apiFetch(`/api/admin/assignments/${assignmentId}/results`);
  } finally {
    loadingResults.value = false;
  }
}

// --- МЕТОДИ ВКЛАДКИ «ВЧИТЕЛІ» ---
async function loadTeachers() {
  loadingTeachers.value = true;
  try {
    const data = await apiFetch('/api/admin/teachers');
    teachers.value = data.items || [];
  } catch (err) {
    teacherError.value = err.message || 'Не вдалося завантажити список вчителів';
  } finally {
    loadingTeachers.value = false;
  }
}

async function handleCreateTeacher() {
  teacherError.value = '';
  teacherNotice.value = '';

  if (!newTeacherName.value.trim() || !newTeacherUsername.value.trim() || !newTeacherPassword.value) {
    teacherError.value = 'Заповніть ПІБ, логін та пароль для нового вчителя.';
    return;
  }

  creatingTeacher.value = true;
  try {
    await apiFetch('/api/admin/teachers', {
      method: 'POST',
      body: JSON.stringify({
        fullName: newTeacherName.value.trim(),
        username: newTeacherUsername.value.trim(),
        password: newTeacherPassword.value
      })
    });
    newTeacherName.value = '';
    newTeacherUsername.value = '';
    newTeacherPassword.value = '';
    teacherNotice.value = 'Акаунт вчителя створено.';
    await loadTeachers();
  } catch (err) {
    teacherError.value = err.message || 'Помилка створення акаунту вчителя';
  } finally {
    creatingTeacher.value = false;
  }
}

async function handleDeleteTeacher(teacher) {
  teacherError.value = '';
  teacherNotice.value = '';
  if (!window.confirm(`Видалити вчителя «${teacher.full_name}» (${teacher.username})?`)) {
    return;
  }

  try {
    await apiFetch(`/api/admin/teachers/${teacher.id}`, { method: 'DELETE' });
    teacherNotice.value = 'Акаунт вчителя видалено.';
    await loadTeachers();
  } catch (err) {
    teacherError.value = err.message || 'Не вдалося видалити акаунт вчителя';
  }
}

onMounted(checkSession);
</script>

<template>
  <div v-if="checkingSession" class="admin-loading">
    Перевірка сесії...
  </div>

  <!-- Вхід у систему -->
  <section v-else-if="!isAuthenticated" class="admin-login-card">
    <div class="admin-login-header">
      <span class="admin-badge">Панель керування</span>
      <h1 class="admin-login-title">Вхід у систему</h1>
    </div>

    <div class="admin-form-stack">
      <div>
        <label class="admin-label">Логін</label>
        <input
          v-model="username"
          type="text"
          class="admin-input"
          @keyup.enter="handleLogin"
        />
      </div>

      <div>
        <label class="admin-label">Пароль</label>
        <input
          v-model="password"
          type="password"
          class="admin-input"
          @keyup.enter="handleLogin"
        />
      </div>
    </div>

    <p v-if="loginError" class="admin-error">{{ loginError }}</p>

    <button
      type="button"
      :disabled="loggingIn"
      class="admin-btn admin-btn--primary admin-btn--full"
      @click="handleLogin"
    >
      {{ loggingIn ? 'Вхід...' : 'Увійти' }}
    </button>
  </section>

  <!-- Робочий простір -->
  <div v-else class="admin-shell">
    <!-- Шапка кабінету -->
    <div class="admin-topbar">
      <div class="admin-user">
        <div class="admin-avatar">
          {{ userName.charAt(0).toUpperCase() }}
        </div>
        <div>
          <div class="admin-user-name-row">
            <span class="admin-user-name">{{ userName }}</span>
            <span
              class="admin-role-pill"
              :class="isAdmin ? 'admin-role-pill--admin' : 'admin-role-pill--teacher'"
            >
              {{ isAdmin ? 'Адміністратор' : 'Учитель' }}
            </span>
          </div>
          <div class="admin-user-sub">
            {{ isAdmin
              ? 'Керування тестами, запусками для класів та вчителями'
              : 'Ваші тести, запуски для класів і результати учнів' }}
          </div>
        </div>
      </div>

      <div class="admin-actions">
        <button
          v-if="activeTab === 'tests' && testMode === 'list'"
          type="button"
          class="admin-btn admin-btn--create"
          @click="openCreateTestEditor"
        >
          + Створити тест
        </button>
        <button
          v-else-if="activeTab === 'tests' && testMode === 'editor'"
          type="button"
          class="admin-btn admin-btn--secondary"
          @click="backToTestList"
        >
          ← До списку тестів
        </button>
        <button
          type="button"
          class="admin-btn admin-btn--logout"
          @click="handleLogout"
        >
          Вийти
        </button>
      </div>
    </div>

    <!-- Головні вкладки: Тести | Тестування | Вчителі -->
    <div class="admin-tabs-bar">
      <button
        type="button"
        class="admin-tab-btn"
        :class="{ 'admin-tab-btn--active': activeTab === 'tests' }"
        @click="switchTab('tests')"
      >
        Тести
      </button>
      <button
        type="button"
        class="admin-tab-btn"
        :class="{ 'admin-tab-btn--active': activeTab === 'testing' }"
        @click="switchTab('testing')"
      >
        Тестування
      </button>
      <button
        v-if="isAdmin"
        type="button"
        class="admin-tab-btn"
        :class="{ 'admin-tab-btn--active': activeTab === 'teachers' }"
        @click="switchTab('teachers')"
      >
        Вчителі
      </button>
    </div>

    <!-- ВКЛАДКА 1: ТЕСТИ (ШАБЛОНИ І ЗАПИТАННЯ) -->
    <template v-if="activeTab === 'tests'">
      <template v-if="testMode === 'list'">
        <section class="admin-card">
          <div class="admin-card-head">
            <div>
              <h2 class="admin-section-title">
                {{ isAdmin ? 'Каталог тестів' : 'Мої тести' }}
              </h2>
              <p class="admin-section-sub">
                Один тест можна запускати для кількох класів із окремими посиланнями та результатами.
              </p>
            </div>
            <span v-if="loadingTestForEdit" class="admin-status-note">
              Відкриття тесту...
            </span>
          </div>

          <p v-if="listNotice" class="admin-notice">
            {{ listNotice }}
          </p>

          <div v-if="loadingTests" class="admin-loading">
            Завантаження тестів...
          </div>

          <div v-else-if="tests.length === 0" class="admin-empty-box">
            <p class="admin-empty-title">Тестів ще немає</p>
            <p class="admin-empty-sub">Натисніть «+ Створити тест», щоб створити тест і додати запитання.</p>
          </div>

          <div v-else class="admin-test-list">
            <div v-for="t in tests" :key="t.id" class="admin-test-item">
              <div class="admin-test-info">
                <div class="admin-test-title-row">
                  <span class="admin-test-title">{{ t.title }}</span>
                  <span class="admin-code-pill">Запусків: {{ t.assignments_count }}</span>
                </div>

                <div class="admin-test-meta">
                  <span>Запитань: <strong>{{ t.questions_count }}</strong></span>
                  <span v-if="t.description">{{ t.description }}</span>
                  <span v-if="isAdmin && t.creator_name">Автор: <strong>{{ t.creator_name }}</strong></span>
                </div>
              </div>

              <div class="admin-actions">
                <button
                  type="button"
                  class="admin-btn admin-btn--create"
                  @click="goToLaunchForTest(t.id)"
                >
                  Запустити для класу
                </button>
                <button
                  type="button"
                  class="admin-btn admin-btn--secondary"
                  @click="openEditTestEditor(t.id)"
                >
                  Редагувати
                </button>
                <button
                  type="button"
                  class="admin-btn admin-btn--danger-text"
                  @click="handleDeleteTest(t)"
                >
                  Видалити
                </button>
              </div>
            </div>
          </div>

          <div v-if="testTotalPages > 1" class="admin-pagination">
            <span class="admin-pagination-info">
              Сторінка {{ testPage }} з {{ testTotalPages }}
            </span>
            <div class="admin-actions">
              <button
                type="button"
                :disabled="testPage <= 1 || loadingTests"
                class="admin-btn admin-btn--secondary"
                @click="loadTests(testPage - 1)"
              >
                ← Попередня
              </button>
              <button
                type="button"
                :disabled="testPage >= testTotalPages || loadingTests"
                class="admin-btn admin-btn--secondary"
                @click="loadTests(testPage + 1)"
              >
                Наступна →
              </button>
            </div>
          </div>
        </section>
      </template>

      <!-- Редактор тесту та запитань -->
      <section v-else class="admin-shell">
        <div class="admin-card">
          <div class="admin-card-head">
            <div>
              <span class="admin-badge">
                {{ editingTestId ? 'Редагування тесту' : 'Новий тест' }}
              </span>
              <h2 class="admin-section-title admin-section-sub">
                {{ editingTestId ? `Редагування тесту #${editingTestId}` : 'Назва та опис тесту' }}
              </h2>
            </div>
          </div>

          <div class="admin-form-stack">
            <div>
              <label class="admin-label">Назва тесту</label>
              <input
                v-model="title"
                type="text"
                placeholder="Напр. Контрольна робота з інформатики"
                class="admin-input"
              />
            </div>

            <div>
              <label class="admin-label">Опис або інструкція для учнів</label>
              <textarea
                v-model="description"
                rows="2"
                placeholder="Короткий опис роботи..."
                class="admin-textarea"
              />
            </div>
          </div>
        </div>

        <!-- Список запитань тесту з можливістю редагування та видалення -->
        <div v-if="draftQuestions.length > 0" class="admin-card">
          <h3 class="admin-results-title">
            Запитання у тесті ({{ draftQuestions.length }})
          </h3>

          <div class="admin-test-list">
            <div
              v-for="(q, idx) in draftQuestions"
              :key="q.id || `draft-${idx}`"
              class="admin-draft-row"
            >
              <div class="admin-draft-left">
                <span class="admin-draft-num">{{ idx + 1 }}</span>
                <span class="admin-type-badge">
                  {{ typeLabels[q.questionType] || q.questionType }}
                </span>
                <span class="admin-draft-title">{{ q.questionText }}</span>
                <span class="admin-draft-points">({{ q.points }} б.)</span>
              </div>

              <div class="admin-actions">
                <button
                  type="button"
                  class="admin-btn admin-btn--secondary"
                  @click="startEditingQuestion(idx)"
                >
                  Редагувати
                </button>
                <button
                  type="button"
                  class="admin-btn admin-btn--danger-text"
                  @click="removeDraftQuestion(idx)"
                >
                  Видалити
                </button>
              </div>
            </div>
          </div>
        </div>

        <!-- Конструктор додавання / редагування запитання -->
        <QuestionBuilder
          :edit-question="editingQuestionDraft"
          @save-question="handleSaveDraftQuestion"
          @add-question="handleSaveDraftQuestion"
          @cancel-edit="cancelEditingQuestion"
        />

        <p v-if="editorError" class="admin-error">{{ editorError }}</p>

        <div class="admin-footer-bar">
          <button
            type="button"
            class="admin-btn admin-btn--secondary"
            @click="backToTestList"
          >
            Скасувати
          </button>

          <button
            type="button"
            :disabled="savingTest"
            class="admin-btn admin-btn--primary"
            @click="saveTestTemplate"
          >
            {{ savingTest ? 'Збереження...' : (editingTestId ? 'Зберегти зміни' : 'Зберегти тест') }}
          </button>
        </div>
      </section>
    </template>

    <!-- ВКЛАДКА 2: ТЕСТУВАННЯ (ПОСИЛАННЯ, ПАРАМЕТРИ, РЕЗУЛЬТАТИ ПО КЛАСАХ) -->
    <template v-else-if="activeTab === 'testing'">
      <section class="admin-card">
        <div class="admin-card-head">
          <div>
            <h2 class="admin-section-title">Створити посилання та налаштувати параметри</h2>
            <p class="admin-section-sub">
              Оберіть тест, вкажіть клас або групу (наприклад, 8-А, 8-Б), ліміт часу та кількість спроб.
            </p>
          </div>
        </div>

        <p v-if="assignNotice" class="admin-notice">{{ assignNotice }}</p>
        <p v-if="assignError" class="admin-error">{{ assignError }}</p>

        <div class="admin-grid-main">
          <div>
            <label class="admin-label">Тест</label>
            <select v-model="selectedTestIdForLaunch" class="admin-input">
              <option value="" disabled>Оберіть тест...</option>
              <option v-for="item in allTestOptions" :key="item.id" :value="item.id">
                {{ item.title }} ({{ item.questions_count }} пит.)
              </option>
            </select>
          </div>

          <div>
            <label class="admin-label">Клас / група / потік</label>
            <input
              v-model="launchTargetLabel"
              type="text"
              placeholder="Напр. 8-А або Підгрупа 1"
              class="admin-input"
            />
          </div>

          <div>
            <label class="admin-label">Обмеження часу (хв, порожньо — без ліміту)</label>
            <input
              v-model.number="launchTimeLimitMinutes"
              type="number"
              min="1"
              max="600"
              step="1"
              placeholder="Без ліміту"
              class="admin-input"
            />
          </div>
        </div>

        <div class="admin-grid-main">
          <div>
            <label class="admin-label">Макс. спроб</label>
            <input
              v-model.number="launchMaxAttempts"
              type="number"
              min="1"
              class="admin-input"
            />
          </div>

          <div>
            <label class="admin-label">Код доступу</label>
            <div class="admin-inline-group">
              <input
                v-model="launchAccessCode"
                type="text"
                maxlength="10"
                class="admin-input admin-input--code admin-inline-grow"
              />
              <button
                type="button"
                class="admin-btn admin-btn--secondary"
                @click="generateLaunchCode"
              >
                Згенерувати
              </button>
            </div>
          </div>

          <div>
            <label class="admin-label">Посилання для учнів</label>
            <div class="admin-inline-group">
              <input
                :value="currentLaunchLink"
                type="text"
                readonly
                class="admin-input admin-input--readonly admin-inline-grow"
              />
              <button
                type="button"
                :disabled="!currentLaunchLink"
                class="admin-btn admin-btn--soft"
                @click="copyToClipboard(currentLaunchLink, 'new-launch')"
              >
                {{ copiedKey === 'new-launch' ? '✓ Скопійовано' : 'Копіювати' }}
              </button>
            </div>
          </div>
        </div>

        <div class="admin-actions">
          <button
            type="button"
            :disabled="creatingAssignment || allTestOptions.length === 0"
            class="admin-btn admin-btn--create"
            @click="handleCreateAssignment"
          >
            {{ creatingAssignment ? 'Створення...' : '+ Створити запуск тестування' }}
          </button>
        </div>
      </section>

      <!-- Список створених видач / запусків -->
      <section class="admin-card">
        <div class="admin-card-head">
          <div>
            <h2 class="admin-section-title">Активні та завершені запуски</h2>
            <p class="admin-section-sub">Запусків знайдено: {{ assignTotalItems }}</p>
          </div>

          <div class="admin-inline-group">
            <select
              v-model="filterByTestId"
              class="admin-input"
              @change="loadAssignments(1)"
            >
              <option value="">Усі тести</option>
              <option v-for="item in allTestOptions" :key="item.id" :value="item.id">
                {{ item.title }}
              </option>
            </select>
          </div>
        </div>

        <div v-if="loadingAssignments" class="admin-loading">
          Завантаження запусків...
        </div>

        <div v-else-if="assignments.length === 0" class="admin-empty-box">
          <p class="admin-empty-title">Запусків тестування ще немає</p>
          <p class="admin-empty-sub">Створіть запуск вище, щоб отримати посилання для конкретного класу.</p>
        </div>

        <div v-else class="admin-test-list">
          <div v-for="a in assignments" :key="a.id" class="admin-test-item">
            <div class="admin-test-info" style="flex: 1 1 360px;">
              <div class="admin-test-title-row">
                <span class="admin-test-title">{{ a.test_title }}</span>
                <span v-if="a.target_label" class="admin-code-pill">{{ a.target_label }}</span>
                <span class="admin-code-pill">{{ a.access_code }}</span>
                <span
                  class="admin-state-pill"
                  :class="a.is_active ? 'admin-state-pill--active' : 'admin-state-pill--inactive'"
                >
                  {{ a.is_active ? 'Активний' : 'Закритий' }}
                </span>
              </div>

              <div class="admin-test-meta">
                <span>Спроб учнів: <strong>{{ a.attempts_count }}</strong></span>
                <span>Макс. спроб: <strong>{{ a.max_attempts }}</strong></span>
                <span v-if="a.time_limit_minutes">Час: <strong>{{ a.time_limit_minutes }} хв</strong></span>
                <span v-else>Час: <strong>Без ліміту</strong></span>
                <span v-if="isAdmin && a.creator_name">Автор: <strong>{{ a.creator_name }}</strong></span>
              </div>

              <!-- Форма швидкого редагування параметрів видачі -->
              <div v-if="editingAssignmentId === a.id" class="admin-inline-edit-box">
                <div class="admin-grid-main">
                  <div>
                    <label class="admin-label">Клас / група</label>
                    <input v-model="editAssignLabel" type="text" class="admin-input" />
                  </div>
                  <div>
                    <label class="admin-label">Час (хв, порожньо — без ліміту)</label>
                    <input v-model.number="editAssignTimeLimit" type="number" min="1" max="600" class="admin-input" />
                  </div>
                  <div>
                    <label class="admin-label">Макс. спроб</label>
                    <input v-model.number="editAssignMaxAttempts" type="number" min="1" class="admin-input" />
                  </div>
                </div>
                <div class="admin-actions">
                  <button
                    type="button"
                    :disabled="savingAssignmentEdit"
                    class="admin-btn admin-btn--primary"
                    @click="handleSaveAssignmentEdit(a.id)"
                  >
                    {{ savingAssignmentEdit ? 'Збереження...' : 'Зберегти параметри' }}
                  </button>
                  <button
                    type="button"
                    class="admin-btn admin-btn--secondary"
                    @click="cancelEditingAssignment"
                  >
                    Скасувати
                  </button>
                </div>
              </div>
            </div>

            <div class="admin-actions">
              <button
                type="button"
                class="admin-btn admin-btn--secondary"
                @click="copyToClipboard(buildStudentLink(a.access_code), `assign-${a.id}`)"
              >
                {{ copiedKey === `assign-${a.id}` ? '✓ Скопійовано' : 'Посилання' }}
              </button>
              <button
                type="button"
                class="admin-btn admin-btn--secondary"
                @click="startEditingAssignment(a)"
              >
                Параметри
              </button>
              <button
                type="button"
                class="admin-btn admin-btn--soft"
                @click="openAssignmentResults(a.id)"
              >
                Результати
              </button>
              <button
                type="button"
                class="admin-btn admin-btn--secondary"
                @click="toggleAssignmentActive(a.id)"
              >
                {{ a.is_active ? 'Закрити' : 'Відкрити' }}
              </button>
            </div>
          </div>
        </div>

        <div v-if="assignTotalPages > 1" class="admin-pagination">
          <span class="admin-pagination-info">
            Сторінка {{ assignPage }} з {{ assignTotalPages }}
          </span>
          <div class="admin-actions">
            <button
              type="button"
              :disabled="assignPage <= 1 || loadingAssignments"
              class="admin-btn admin-btn--secondary"
              @click="loadAssignments(assignPage - 1)"
            >
              ← Попередня
            </button>
            <button
              type="button"
              :disabled="assignPage >= assignTotalPages || loadingAssignments"
              class="admin-btn admin-btn--secondary"
              @click="loadAssignments(assignPage + 1)"
            >
              Наступна →
            </button>
          </div>
        </div>

        <!-- Результати вибраного запуску / класу -->
        <div v-if="selectedAssignmentId" class="admin-results-section">
          <div class="admin-results-head">
            <h3 class="admin-results-title">Результати запуску #{{ selectedAssignmentId }}</h3>
            <button
              type="button"
              class="admin-btn admin-btn--danger-text"
              @click="selectedAssignmentId = null"
            >
              Згорнути ✕
            </button>
          </div>

          <div v-if="loadingResults" class="admin-status-note">Завантаження результатів...</div>
          <div v-else-if="results.length === 0" class="admin-empty-box">
            <p class="admin-empty-sub">Поки що жоден учень не проходив цей запуск тесту.</p>
          </div>

          <div v-else class="admin-test-list">
            <div v-for="r in results" :key="r.id" class="admin-result-card">
              <div class="admin-result-top">
                <div>
                  <span class="admin-student-name">{{ r.student_name }}</span>
                  <span class="admin-student-class">{{ r.student_class }}</span>
                  <span class="admin-tab-alerts">
                    Виходів зі вкладки: {{ r.tab_switches }}
                  </span>
                </div>
                <div class="admin-score-badge">
                  {{ r.score }} / {{ r.max_score }} б.
                </div>
              </div>

              <div class="admin-result-details">
                <div v-for="d in r.details || []" :key="d.question_id" class="admin-detail-row">
                  <span>
                    <strong>• {{ d.question_text }}</strong>
                    <span class="admin-detail-answer">({{ JSON.stringify(d.submitted_answer) }})</span>
                  </span>
                  <span
                    class="admin-detail-points"
                    :class="d.is_correct ? 'admin-detail-points--ok' : 'admin-detail-points--no'"
                  >
                    {{ d.awarded_points }} / {{ d.max_points }}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>
    </template>

    <!-- ВКЛАДКА 3: ВЧИТЕЛІ (ЛИШЕ ДЛЯ АДМІНІСТРАТОРА) -->
    <template v-else-if="activeTab === 'teachers' && isAdmin">
      <section class="admin-card">
        <div class="admin-card-head">
          <div>
            <h2 class="admin-section-title">Додати вчителя</h2>
            <p class="admin-section-sub">
              Створений вчитель матиме доступ лише до власних тестів, запусків і результатів.
            </p>
          </div>
        </div>

        <p v-if="teacherNotice" class="admin-notice">{{ teacherNotice }}</p>
        <p v-if="teacherError" class="admin-error">{{ teacherError }}</p>

        <div class="admin-grid-main">
          <div>
            <label class="admin-label">Прізвище та ім'я</label>
            <input
              v-model="newTeacherName"
              type="text"
              placeholder="Напр. Іваненко Марія"
              class="admin-input"
            />
          </div>

          <div>
            <label class="admin-label">Логін</label>
            <input
              v-model="newTeacherUsername"
              type="text"
              placeholder="ivanenko_m"
              class="admin-input"
            />
          </div>

          <div>
            <label class="admin-label">Пароль (мін. 6 символів)</label>
            <input
              v-model="newTeacherPassword"
              type="password"
              placeholder="••••••••"
              class="admin-input"
              @keyup.enter="handleCreateTeacher"
            />
          </div>
        </div>

        <div class="admin-actions">
          <button
            type="button"
            :disabled="creatingTeacher"
            class="admin-btn admin-btn--create"
            @click="handleCreateTeacher"
          >
            {{ creatingTeacher ? 'Створення...' : '+ Додати вчителя' }}
          </button>
        </div>
      </section>

      <section class="admin-card">
        <div class="admin-card-head">
          <div>
            <h2 class="admin-section-title">Список вчителів</h2>
            <p class="admin-section-sub">Акаунтів учителів: {{ teachers.length }}</p>
          </div>
        </div>

        <div v-if="loadingTeachers" class="admin-loading">
          Завантаження списку вчителів...
        </div>

        <div v-else-if="teachers.length === 0" class="admin-empty-box">
          <p class="admin-empty-title">Вчителів ще не додано</p>
          <p class="admin-empty-sub">Заповніть форму вище, щоб створити перший акаунт вчителя.</p>
        </div>

        <div v-else class="admin-test-list">
          <div v-for="tch in teachers" :key="tch.id" class="admin-test-item">
            <div class="admin-test-info">
              <div class="admin-test-title-row">
                <span class="admin-test-title">{{ tch.full_name }}</span>
                <span class="admin-code-pill">{{ tch.username }}</span>
              </div>
              <div class="admin-test-meta">
                <span>Створено тестів: <strong>{{ tch.tests_count }}</strong></span>
              </div>
            </div>

            <div class="admin-actions">
              <button
                type="button"
                class="admin-btn admin-btn--logout"
                @click="handleDeleteTeacher(tch)"
              >
                Видалити
              </button>
            </div>
          </div>
        </div>
      </section>
    </template>
  </div>
</template>
"""

admin_roles_css = """
.admin-user-name-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.admin-role-pill {
  font-size: 12px;
  font-weight: 700;
  padding: 2px 10px;
  border-radius: 9999px;
}

.admin-role-pill--admin {
  background: #fef3c7;
  color: #92400e;
}

.admin-role-pill--teacher {
  background: #e0e7ff;
  color: #3730a3;
}

.admin-tabs-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  background: #ffffff;
  border: 1px solid #e2e8f0;
  border-radius: 14px;
  padding: 8px;
}

.admin-tab-btn {
  border: 1px solid transparent;
  background: transparent;
  color: #475569;
  font-size: 14px;
  font-weight: 600;
  padding: 8px 16px;
  border-radius: 10px;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.admin-tab-btn:hover {
  background: #f8fafc;
  color: #0f172a;
}

.admin-tab-btn--active {
  background: #4f46e5;
  color: #ffffff;
}

.admin-tab-btn--active:hover {
  background: #4338ca;
  color: #ffffff;
}

.admin-inline-edit-box {
  margin-top: 12px;
  padding: 14px;
  background: #ffffff;
  border: 1px solid #cbd5e1;
  border-radius: 12px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
"""

files_map = {
    f"{base}/migrations/003_test_assignments.sql": migration_003,
    f"{base}/controllers/testController.js": test_controller_js,
    f"{base}/controllers/adminController.js": admin_controller_js,
    f"{base}/routes/adminRoutes.js": admin_routes_js,
    f"{base}/frontend/src/views/AdminView.vue": admin_view_vue,
    f"{base}/frontend/src/styles/admin_roles.css": admin_roles_css,
}

for path_str, content in files_map.items():
    with open(path_str, "w", encoding="utf-8") as f:
        f.write(content)

zip_name = "tests_and_assignments_split.zip"
with zipfile.ZipFile(zip_name, "w", zipfile.ZIP_DEFLATED) as zf:
    for path_str in files_map.keys():
        zf.write(path_str, arcname=os.path.relpath(path_str, base))

print("Generated:", zip_name)