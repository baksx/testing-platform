const jwt = require('jsonwebtoken');
const db = require('../config/db');

async function verifyTeacher(req, res, next) {
    const token = req.cookies && req.cookies.teacher_jwt;
    if (!token) {
        return res.status(401).json({ error: 'Необхідна авторизація вчителя' });
    }

    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        const [rows] = await db.query(
            'SELECT id, username, full_name, role FROM users WHERE id = ?',
            [decoded.id]
        );
        if (!rows[0]) {
            res.clearCookie('teacher_jwt');
            return res.status(401).json({ error: 'Користувача не знайдено' });
        }

        req.user = {
            id: rows[0].id,
            username: rows[0].username,
            name: rows[0].full_name,
            role: rows[0].role || 'teacher'
        };
        next();
    } catch (err) {
        res.clearCookie('teacher_jwt');
        return res.status(401).json({ error: 'Сесія недійсна або вичерпана' });
    }
}

function requireAdmin(req, res, next) {
    if (!req.user || req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Доступ дозволено лише адміністратору' });
    }
    next();
}

module.exports = { verifyTeacher, requireAdmin };
