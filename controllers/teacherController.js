const bcrypt = require('bcryptjs');
const db = require('../config/db');

async function listTeachers(req, res) {
    const [rows] = await db.query(
        `SELECT u.id, u.username, u.full_name, u.role, u.created_at,
                COUNT(t.id) AS tests_count
         FROM users u
         LEFT JOIN tests t ON t.created_by = u.id
         WHERE u.role = 'teacher'
         GROUP BY u.id
         ORDER BY u.created_at DESC, u.id DESC`
    );

    return res.json({ items: rows });
}

async function createTeacher(req, res) {
    const { fullName, username, password } = req.body || {};
    const cleanFullName = String(fullName || '').trim();
    const cleanUsername = String(username || '').trim();
    const rawPassword = String(password || '');

    if (!cleanFullName || !cleanUsername || !rawPassword) {
        return res.status(400).json({ error: 'Заповніть ПІБ, логін та пароль вчителя' });
    }
    if (cleanUsername.length < 3 || cleanUsername.length > 50) {
        return res.status(400).json({ error: 'Логін має містити від 3 до 50 символів' });
    }
    if (rawPassword.length < 6) {
        return res.status(400).json({ error: 'Пароль має містити щонайменше 6 символів' });
    }

    try {
        const passwordHash = await bcrypt.hash(rawPassword, 10);
        const [result] = await db.query(
            "INSERT INTO users (username, password_hash, full_name, role) VALUES (?, ?, ?, 'teacher')",
            [cleanUsername, passwordHash, cleanFullName]
        );

        return res.status(201).json({
            id: result.insertId,
            username: cleanUsername,
            full_name: cleanFullName,
            role: 'teacher',
            tests_count: 0
        });
    } catch (err) {
        if (err.code === 'ER_DUP_ENTRY') {
            return res.status(409).json({ error: 'Користувач із таким логіном уже існує' });
        }
        return res.status(500).json({ error: 'Не вдалося створити акаунт вчителя' });
    }
}

async function updateTeacher(req, res) {
    const teacherId = Number(req.params.id);
    if (!Number.isInteger(teacherId) || teacherId <= 0) {
        return res.status(400).json({ error: 'Некоректний ID вчителя' });
    }

    const { fullName, username, password } = req.body || {};
    const cleanFullName = String(fullName || '').trim();
    const cleanUsername = String(username || '').trim();
    const rawPassword = String(password || '');

    if (!cleanFullName || !cleanUsername) {
        return res.status(400).json({ error: 'Заповніть ПІБ та логін вчителя' });
    }
    if (cleanUsername.length < 3 || cleanUsername.length > 50) {
        return res.status(400).json({ error: 'Логін має містити від 3 до 50 символів' });
    }
    if (rawPassword && rawPassword.length < 6) {
        return res.status(400).json({ error: 'Новий пароль має містити щонайменше 6 символів' });
    }

    const [existingRows] = await db.query(
        "SELECT id FROM users WHERE id = ? AND role = 'teacher'",
        [teacherId]
    );
    if (existingRows.length === 0) {
        return res.status(404).json({ error: 'Вчителя не знайдено' });
    }

    try {
        if (rawPassword) {
            const passwordHash = await bcrypt.hash(rawPassword, 10);
            await db.query(
                "UPDATE users SET full_name = ?, username = ?, password_hash = ? WHERE id = ? AND role = 'teacher'",
                [cleanFullName, cleanUsername, passwordHash, teacherId]
            );
        } else {
            await db.query(
                "UPDATE users SET full_name = ?, username = ? WHERE id = ? AND role = 'teacher'",
                [cleanFullName, cleanUsername, teacherId]
            );
        }

        const [updatedRows] = await db.query(
            `SELECT u.id, u.username, u.full_name, u.role, u.created_at,
                    COUNT(t.id) AS tests_count
             FROM users u
             LEFT JOIN tests t ON t.created_by = u.id
             WHERE u.id = ? AND u.role = 'teacher'
             GROUP BY u.id`,
            [teacherId]
        );

        return res.json(updatedRows[0]);
    } catch (err) {
        if (err.code === 'ER_DUP_ENTRY') {
            return res.status(409).json({ error: 'Користувач із таким логіном уже існує' });
        }
        return res.status(500).json({ error: 'Не вдалося оновити дані вчителя' });
    }
}

async function deleteTeacher(req, res) {
    const teacherId = Number(req.params.id);
    if (!Number.isInteger(teacherId) || teacherId <= 0) {
        return res.status(400).json({ error: 'Некоректний ID вчителя' });
    }

    const [result] = await db.query(
        "DELETE FROM users WHERE id = ? AND role = 'teacher'",
        [teacherId]
    );
    if (result.affectedRows === 0) {
        return res.status(404).json({ error: 'Вчителя не знайдено' });
    }

    return res.json({ ok: true });
}

module.exports = {
    listTeachers,
    createTeacher,
    updateTeacher,
    deleteTeacher
};