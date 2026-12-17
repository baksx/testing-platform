const path = require('path');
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

function getTodayDateString() {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

function normalizeScheduledDate(val) {
    if (!val) return getTodayDateString();
    const raw = String(val).trim();
    const match = raw.match(/^(\d{4}-\d{2}-\d{2})/);
    if (!match) return getTodayDateString();
    return match[1];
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
    return Boolean(req.user && req.user.role === 'admin');
}

function resolveSafeAttachmentPath(storagePath) {
    if (!storagePath || typeof storagePath !== 'string') return null;
    const resolved = path.resolve(rootDir, storagePath);
    const relative = path.relative(rootDir, resolved);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
        return null;
    }
    return resolved;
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

    const fullPath = resolveSafeAttachmentPath(rows[0].storage_path);
    if (!fullPath || !fs.existsSync(fullPath)) return res.status(404).send('Файл відсутній');

    res.type(rows[0].mime_type);
    return res.sendFile(fullPath);
}

async function uploadAttachment(req, res) {
    if (!req.file) {
        return res.status(400).json({ error: 'Файл зображення не передано' });
    }

    const questionId = req.body.questionId ? Number(req.body.questionId) : null;
    const relPath = path.relative(rootDir, req.file.path).replace(/\\/g, '/');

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

async function listTests(req, res) {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    const offset = (page - 1) * limit;

    const conditions = [];
    const filterParams = [];

    if (!isAdmin(req)) {
        const userId = req.user?.id;
        if (!userId) {
            return res.status(401).json({ error: 'Необхідна авторизація' });
        }
        conditions.push('t.created_by = ?');
        filterParams.push(userId);
    }

    if (req.query.classFolder !== undefined && req.query.classFolder !== '__ALL__') {
        const cf = String(req.query.classFolder).trim();
        if (!cf || cf === '__NONE__') {
            conditions.push("(t.class_folder IS NULL OR TRIM(t.class_folder) = '')");
        } else {
            conditions.push('t.class_folder = ?');
            filterParams.push(cf);
        }
    }

    if (req.query.topicFolder !== undefined && req.query.topicFolder !== '__ALL__') {
        const tf = String(req.query.topicFolder).trim();
        if (!tf || tf === '__NONE__') {
            conditions.push("(t.topic_folder IS NULL OR TRIM(t.topic_folder) = '')");
        } else {
            conditions.push('t.topic_folder = ?');
            filterParams.push(tf);
        }
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const countSql = `SELECT COUNT(*) AS total FROM tests t ${whereSql}`;

    const [[{ total }]] = await db.query(countSql, filterParams);
    const totalPages = Math.max(1, Math.ceil(total / limit));

    const [rows] = await db.query(
        `SELECT t.id, t.title, t.description, t.class_folder, t.topic_folder,
                t.created_by, t.created_at,
                u.full_name AS creator_name,
                COUNT(DISTINCT q.id) AS questions_count,
                COUNT(DISTINCT ta.id) AS assignments_count
         FROM tests t
         LEFT JOIN users u ON u.id = t.created_by
         LEFT JOIN questions q ON q.test_id = t.id
         LEFT JOIN test_assignments ta ON ta.test_id = t.id
         ${whereSql}
         GROUP BY t.id
         ORDER BY COALESCE(NULLIF(TRIM(t.class_folder), ''), 'ЯЯЯ') ASC,
                  COALESCE(NULLIF(TRIM(t.topic_folder), ''), 'ЯЯЯ') ASC,
                  t.created_at DESC, t.id DESC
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
    const { title, description, classFolder, class_folder, topicFolder, topic_folder, questions } = req.body || {};
    if (!title || !Array.isArray(questions) || questions.length === 0) {
        return res.status(400).json({ error: 'Вкажіть назву тесту та додайте хоча б одне запитання' });
    }

    const cleanClassFolder = String(classFolder ?? class_folder ?? '').trim() || null;
    const cleanTopicFolder = String(topicFolder ?? topic_folder ?? '').trim() || null;

    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();

        const [testRes] = await conn.query(
            `INSERT INTO tests (title, description, class_folder, topic_folder, created_by)
             VALUES (?, ?, ?, ?, ?)`,
            [
                String(title).trim(),
                String(description || '').trim(),
                cleanClassFolder,
                cleanTopicFolder,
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
        console.error('createTest error:', err);
        await conn.rollback();
        return res.status(500).json({ error: 'Не вдалося зберегти тест' });
    } finally {
        conn.release();
    }
}

async function updateTest(req, res) {
    const testId = Number(req.params.id);
    const { title, description, classFolder, class_folder, topicFolder, topic_folder, questions } = req.body || {};

    if (!Number.isInteger(testId) || testId <= 0) {
        return res.status(400).json({ error: 'Некоректний ID тесту' });
    }
    if (!title || !Array.isArray(questions) || questions.length === 0) {
        return res.status(400).json({ error: 'Вкажіть назву тесту та додайте хоча б одне запитання' });
    }

    const hasClassField = classFolder !== undefined || class_folder !== undefined;
    const hasTopicField = topicFolder !== undefined || topic_folder !== undefined;
    const cleanClassFolder = String(classFolder ?? class_folder ?? '').trim() || null;
    const cleanTopicFolder = String(topicFolder ?? topic_folder ?? '').trim() || null;

    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();

        const [existing] = await conn.query(
            'SELECT id, created_by, class_folder, topic_folder FROM tests WHERE id = ?',
            [testId]
        );
        if (existing.length === 0) {
            await conn.rollback();
            return res.status(404).json({ error: 'Тест не знайдено' });
        }
        if (!isAdmin(req) && Number(existing[0].created_by) !== Number(req.user.id)) {
            await conn.rollback();
            return res.status(403).json({ error: 'Немає прав на редагування цього тесту' });
        }

        const nextClassFolder = hasClassField ? cleanClassFolder : existing[0].class_folder;
        const nextTopicFolder = hasTopicField ? cleanTopicFolder : existing[0].topic_folder;

        await conn.query(
            `UPDATE tests
             SET title = ?, description = ?, class_folder = ?, topic_folder = ?
             WHERE id = ?`,
            [
                String(title).trim(),
                String(description || '').trim(),
                nextClassFolder,
                nextTopicFolder,
                testId
            ]
        );

        const [currentQuestions] = await conn.query(
            'SELECT id, question_text, sort_order FROM questions WHERE test_id = ? ORDER BY sort_order ASC, id ASC',
            [testId]
        );
        const keptIds = new Set(
            questions.map((q) => Number(q.id)).filter((id) => Number.isInteger(id) && id > 0)
        );

        const blockedQuestions = [];
        const toDeleteIds = [];

        for (let idx = 0; idx < currentQuestions.length; idx++) {
            const row = currentQuestions[idx];
            if (!keptIds.has(row.id)) {
                const [[{ usedCount }]] = await conn.query(
                    'SELECT COUNT(*) AS usedCount FROM attempt_answers WHERE question_id = ?',
                    [row.id]
                );
                if (usedCount > 0) {
                    const rawText = String(row.question_text || '').trim();
                    const shortText = rawText.slice(0, 60);
                    blockedQuestions.push(`#${idx + 1} («${shortText}${rawText.length > 60 ? '...' : ''}»)`);
                } else {
                    toDeleteIds.push(row.id);
                }
            }
        }

        if (blockedQuestions.length > 0) {
            await conn.rollback();
            return res.status(409).json({
                error: `Неможливо видалити запитання, оскільки воно вже використане в тесті (є відповіді учнів): ${blockedQuestions.join(', ')}. Видаліть закриті запуски/спроби або скопіюйте тест для редагування.`
            });
        }

        for (const delId of toDeleteIds) {
            await conn.query('DELETE FROM questions WHERE id = ? AND test_id = ?', [delId, testId]);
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
        console.error('updateTest error:', err);
        await conn.rollback();
        return res.status(500).json({ error: 'Не вдалося оновити тест' });
    } finally {
        conn.release();
    }
}

async function duplicateTest(req, res) {
    const testId = Number(req.params.id);
    if (!Number.isInteger(testId) || testId <= 0) {
        return res.status(400).json({ error: 'Некоректний ID тесту' });
    }

    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();

        const [tests] = await conn.query('SELECT * FROM tests WHERE id = ?', [testId]);
        if (tests.length === 0) {
            await conn.rollback();
            return res.status(404).json({ error: 'Тест не знайдено' });
        }
        if (!isAdmin(req) && Number(tests[0].created_by) !== Number(req.user.id)) {
            await conn.rollback();
            return res.status(403).json({ error: 'Немає прав на копіювання цього тесту' });
        }

        const sourceTest = tests[0];
        const newTitle = `${sourceTest.title} (копія)`;

        const [insertTestRes] = await conn.query(
            `INSERT INTO tests (title, description, class_folder, topic_folder, created_by)
             VALUES (?, ?, ?, ?, ?)`,
            [
                newTitle,
                sourceTest.description || '',
                sourceTest.class_folder || null,
                sourceTest.topic_folder || null,
                req.user.id
            ]
        );
        const newTestId = insertTestRes.insertId;

        const [questions] = await conn.query(
            'SELECT * FROM questions WHERE test_id = ? ORDER BY sort_order ASC, id ASC',
            [testId]
        );

        for (let i = 0; i < questions.length; i++) {
            const q = questions[i];
            const [qRes] = await conn.query(
                `INSERT INTO questions (test_id, question_text, question_type, points, client_payload, correct_answer, sort_order)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [
                    newTestId,
                    q.question_text,
                    q.question_type,
                    Number(q.points) || 1,
                    q.client_payload
                        ? (typeof q.client_payload === 'string' ? q.client_payload : JSON.stringify(q.client_payload))
                        : null,
                    typeof q.correct_answer === 'string' ? q.correct_answer : JSON.stringify(q.correct_answer),
                    i + 1
                ]
            );

            const [atts] = await conn.query(
                'SELECT media_type, storage_path, mime_type, file_size FROM question_attachments WHERE question_id = ?',
                [q.id]
            );
            for (const att of atts) {
                await conn.query(
                    `INSERT INTO question_attachments (question_id, media_type, storage_path, mime_type, file_size)
                     VALUES (?, ?, ?, ?, ?)`,
                    [qRes.insertId, att.media_type, att.storage_path, att.mime_type, att.file_size]
                );
            }
        }

        await conn.commit();
        return res.status(201).json({ testId: newTestId, title: newTitle });
    } catch (err) {
        console.error('duplicateTest error:', err);
        await conn.rollback();
        return res.status(500).json({ error: 'Не вдалося скопіювати тест' });
    } finally {
        conn.release();
    }
}

async function deleteTest(req, res) {
    const testId = Number(req.params.id);
    if (!Number.isInteger(testId) || testId <= 0) {
        return res.status(400).json({ error: 'Некоректний ID тесту' });
    }

    const conn = await db.getConnection();
    let candidatePaths = [];

    try {
        await conn.beginTransaction();

        const [rows] = await conn.query('SELECT id, created_by FROM tests WHERE id = ?', [testId]);
        if (rows.length === 0) {
            await conn.rollback();
            return res.status(404).json({ error: 'Тест не знайдено' });
        }
        if (!isAdmin(req) && Number(rows[0].created_by) !== Number(req.user.id)) {
            await conn.rollback();
            return res.status(403).json({ error: 'Немає прав на видалення цього тесту' });
        }

        const [attachments] = await conn.query(
            `SELECT qa.id, qa.storage_path
             FROM question_attachments qa
             JOIN questions q ON q.id = qa.question_id
             WHERE q.test_id = ?`,
            [testId]
        );
        candidatePaths = attachments.map((a) => a.storage_path).filter(Boolean);

        await conn.query('DELETE FROM tests WHERE id = ?', [testId]);
        await conn.commit();
    } catch (err) {
        console.error('deleteTest error:', err);
        await conn.rollback();
        return res.status(500).json({ error: 'Не вдалося видалити тест' });
    } finally {
        conn.release();
    }

    const uniquePaths = [...new Set(candidatePaths)];
    for (const relPath of uniquePaths) {
        try {
            const [[{ refCount }]] = await db.query(
                'SELECT COUNT(*) AS refCount FROM question_attachments WHERE storage_path = ?',
                [relPath]
            );
            if (Number(refCount) === 0) {
                const fullPath = resolveSafeAttachmentPath(relPath);
                if (fullPath && fs.existsSync(fullPath)) {
                    await fs.promises.unlink(fullPath);
                }
            }
        } catch (fileErr) {
            console.error('deleteTest attachment cleanup error:', fileErr);
        }
    }

    return res.json({ ok: true });
}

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
        `SELECT ta.id, ta.test_id, ta.target_label,
                DATE_FORMAT(COALESCE(ta.scheduled_date, DATE(ta.created_at)), '%Y-%m-%d') AS scheduled_date,
                ta.access_code, ta.time_limit_minutes, ta.max_attempts, ta.shuffle_options, ta.is_active,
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
         ORDER BY ta.scheduled_date DESC, ta.id DESC
         LIMIT ? OFFSET ?`,
        [...params, limit, offset]
    );

    return res.json({
        items: rows,
        pagination: { page, limit, total, totalPages }
    });
}

async function createAssignment(req, res) {
    const { testId, targetLabel, scheduledDate, accessCode, timeLimitMinutes, maxAttempts, shuffleOptions } = req.body || {};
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
    const cleanDate = normalizeScheduledDate(scheduledDate);
    const cleanLimit = normalizeTimeLimit(timeLimitMinutes);
    const cleanAttempts = Math.max(1, Math.min(50, Number(maxAttempts) || 1));
    const cleanShuffle = shuffleOptions ? 1 : 0;

    try {
        const [result] = await db.query(
            `INSERT INTO test_assignments
                (test_id, created_by, target_label, scheduled_date, access_code, time_limit_minutes, max_attempts, shuffle_options, is_active)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, TRUE)`,
            [parsedTestId, req.user.id, cleanLabel, cleanDate, cleanCode, cleanLimit, cleanAttempts, cleanShuffle]
        );

        return res.status(201).json({
            id: result.insertId,
            test_id: parsedTestId,
            target_label: cleanLabel,
            scheduled_date: cleanDate,
            access_code: cleanCode,
            time_limit_minutes: cleanLimit,
            max_attempts: cleanAttempts,
            shuffle_options: Boolean(cleanShuffle),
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

    const [rows] = await db.query('SELECT id, created_by, shuffle_options FROM test_assignments WHERE id = ?', [assignmentId]);
    if (rows.length === 0) {
        return res.status(404).json({ error: 'Видачу не знайдено' });
    }
    if (!isAdmin(req) && Number(rows[0].created_by) !== Number(req.user.id)) {
        return res.status(403).json({ error: 'Немає прав на редагування цієї видачі' });
    }

    const { targetLabel, scheduledDate, timeLimitMinutes, maxAttempts, shuffleOptions } = req.body || {};
    const cleanLabel = String(targetLabel || '').trim() || null;
    const cleanDate = normalizeScheduledDate(scheduledDate);
    const cleanLimit = normalizeTimeLimit(timeLimitMinutes);
    const cleanAttempts = Math.max(1, Math.min(50, Number(maxAttempts) || 1));
    const cleanShuffle =
        shuffleOptions !== undefined ? (shuffleOptions ? 1 : 0) : (rows[0].shuffle_options ? 1 : 0);

    await db.query(
        `UPDATE test_assignments
         SET target_label = ?, scheduled_date = ?, time_limit_minutes = ?, max_attempts = ?, shuffle_options = ?
         WHERE id = ?`,
        [cleanLabel, cleanDate, cleanLimit, cleanAttempts, cleanShuffle, assignmentId]
    );

    return res.json({
        ok: true,
        id: assignmentId,
        target_label: cleanLabel,
        scheduled_date: cleanDate,
        time_limit_minutes: cleanLimit,
        max_attempts: cleanAttempts,
        shuffle_options: Boolean(cleanShuffle)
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

async function deleteAssignment(req, res) {
    const assignmentId = Number(req.params.id);
    if (!Number.isInteger(assignmentId) || assignmentId <= 0) {
        return res.status(400).json({ error: 'Некоректний ID видачі' });
    }

    const [rows] = await db.query(
        'SELECT id, created_by, is_active FROM test_assignments WHERE id = ?',
        [assignmentId]
    );
    if (rows.length === 0) {
        return res.status(404).json({ error: 'Видачу не знайдено' });
    }
    if (!isAdmin(req) && Number(rows[0].created_by) !== Number(req.user.id)) {
        return res.status(403).json({ error: 'Немає прав на видалення цієї видачі' });
    }
    if (rows[0].is_active) {
        return res.status(400).json({ error: 'Спочатку завершіть прийом відповідей для цього запуску, а потім видаляйте його.' });
    }

    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();
        await conn.query(
            `DELETE aa FROM attempt_answers aa
             JOIN attempts a ON a.id = aa.attempt_id
             WHERE a.assignment_id = ?`,
            [assignmentId]
        );
        await conn.query('DELETE FROM attempts WHERE assignment_id = ?', [assignmentId]);
        await conn.query('DELETE FROM test_assignments WHERE id = ?', [assignmentId]);
        await conn.commit();
        return res.json({ ok: true });
    } catch (err) {
        console.error('deleteAssignment error:', err);
        await conn.rollback();
        return res.status(500).json({ error: 'Не вдалося видалити закритий запуск тестування' });
    } finally {
        conn.release();
    }
}

async function deleteAttempt(req, res) {
    const attemptId = Number(req.params.id);
    if (!Number.isInteger(attemptId) || attemptId <= 0) {
        return res.status(400).json({ error: 'Некоректний ID спроби' });
    }

    const [rows] = await db.query(
        `SELECT a.id, a.status, ta.created_by AS assign_owner, t.created_by AS test_owner
         FROM attempts a
         JOIN tests t ON t.id = a.test_id
         LEFT JOIN test_assignments ta ON ta.id = a.assignment_id
         WHERE a.id = ?`,
        [attemptId]
    );
    if (rows.length === 0) {
        return res.status(404).json({ error: 'Спробу не знайдено' });
    }

    const ownerId = rows[0].assign_owner ?? rows[0].test_owner;
    if (!isAdmin(req) && Number(ownerId) !== Number(req.user.id)) {
        return res.status(403).json({ error: 'Немає прав на видалення цієї спроби' });
    }
    if (rows[0].status === 'in_progress') {
        return res.status(400).json({ error: 'Неможливо видалити активну спробу, яка ще триває.' });
    }

    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();
        await conn.query('DELETE FROM attempt_answers WHERE attempt_id = ?', [attemptId]);
        const [result] = await conn.query('DELETE FROM attempts WHERE id = ?', [attemptId]);
        await conn.commit();
        if (result.affectedRows === 0) {
            return res.status(404).json({ error: 'Спробу не знайдено' });
        }
        return res.json({ ok: true });
    } catch (err) {
        console.error('deleteAttempt error:', err);
        await conn.rollback();
        return res.status(500).json({ error: 'Не вдалося видалити спробу' });
    } finally {
        conn.release();
    }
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

    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 10));
    const offset = (page - 1) * limit;

    const [[{ total }]] = await db.query(
        'SELECT COUNT(*) AS total FROM attempts WHERE assignment_id = ?',
        [assignmentId]
    );
    const totalPages = Math.max(1, Math.ceil(total / limit));

    const [attempts] = await db.query(
        `SELECT id, student_name, student_class, score, max_score, tab_switches, status, started_at, completed_at
         FROM attempts
         WHERE assignment_id = ?
         ORDER BY id DESC
         LIMIT ? OFFSET ?`,
        [assignmentId, limit, offset]
    );

    let detailsByAttempt = new Map();
    if (attempts.length > 0) {
        const attemptIds = attempts.map((a) => a.id);
        const placeholders = attemptIds.map(() => '?').join(', ');
        const [answers] = await db.query(
            `SELECT aa.attempt_id, aa.question_id, q.question_text, q.question_type,
                    q.client_payload, q.correct_answer,
                    aa.submitted_answer, aa.is_correct, aa.awarded_points, aa.max_points
             FROM attempt_answers aa
             JOIN attempts a ON a.id = aa.attempt_id
             JOIN questions q ON q.id = aa.question_id
             WHERE aa.attempt_id IN (${placeholders})
             ORDER BY q.sort_order ASC, q.id ASC`,
            attemptIds
        );

        for (const ans of answers) {
            if (!detailsByAttempt.has(ans.attempt_id)) detailsByAttempt.set(ans.attempt_id, []);
            detailsByAttempt.get(ans.attempt_id).push({
                attempt_id: ans.attempt_id,
                question_id: ans.question_id,
                question_text: ans.question_text,
                question_type: ans.question_type,
                client_payload: parseJson(ans.client_payload, {}),
                correct_answer: parseJson(ans.correct_answer, null),
                submitted_answer: parseJson(ans.submitted_answer, ans.submitted_answer),
                is_correct: ans.is_correct,
                awarded_points: ans.awarded_points,
                max_points: ans.max_points
            });
        }
    }

    return res.json({
        items: attempts.map((att) => ({
            ...att,
            details: detailsByAttempt.get(att.id) || []
        })),
        pagination: { page, limit, total, totalPages }
    });
}

module.exports = {
    getAttachment,
    uploadAttachment,
    listTests,
    getTestById,
    createTest,
    updateTest,
    duplicateTest,
    deleteTest,
    listAssignments,
    createAssignment,
    updateAssignment,
    toggleAssignment,
    deleteAssignment,
    deleteAttempt,
    getAssignmentResults
};
