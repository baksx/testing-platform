const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('../config/db');

const isProd = process.env.NODE_ENV === 'production';

async function login(req, res) {
    const { username, password } = req.body || {};
    const [rows] = await db.query(
        'SELECT * FROM users WHERE username = ?',
        [String(username || '').trim()]
    );
    const user = rows[0];

    if (!user || !(await bcrypt.compare(String(password || ''), user.password_hash))) {
        return res.status(401).json({ error: 'Невірний логін або пароль' });
    }

    const role = user.role || 'teacher';
    const token = jwt.sign(
        { id: user.id, name: user.full_name, role },
        process.env.JWT_SECRET,
        { expiresIn: '8h' }
    );

    res.cookie('teacher_jwt', token, {
        httpOnly: true,
        secure: isProd,
        sameSite: 'strict',
        maxAge: 8 * 60 * 60 * 1000
    });

    return res.json({
        fullName: user.full_name,
        username: user.username,
        role
    });
}

function me(req, res) {
    return res.json({
        fullName: req.user.name,
        username: req.user.username,
        role: req.user.role || 'teacher'
    });
}

function logout(req, res) {
    res.clearCookie('teacher_jwt');
    return res.json({ ok: true });
}

module.exports = { login, me, logout };
