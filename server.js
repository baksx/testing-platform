require('dotenv').config();
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');
const { ipKeyGenerator } = rateLimit;

const authRoutes = require('./routes/authRoutes');
const adminRoutes = require('./routes/adminRoutes');
const testRoutes = require('./routes/testRoutes');
const { getAttachment } = require('./controllers/adminController');

const app = express();
const publicDir = path.join(__dirname, 'public');

// Довіряємо першому reverse proxy (наприклад, Nginx / проксі хостингу)
app.set('trust proxy', 1);

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser(process.env.COOKIE_SECRET));

const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => {
        const ip = req.ip || req.socket?.remoteAddress;
        return ip ? ipKeyGenerator(ip) : 'unknown';
    }
});

app.use('/api/', apiLimiter);

app.get('/api/attachments/:id', getAttachment);
app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/test', testRoutes);

// Статика фронтенду (після /api/, щоб зайві запити не потрапляли під лімітер API)
app.use(express.static(publicDir));

// SPA fallback для чистих шляхів (наприклад /student?code=... або /admin)
app.get(/^\/(?!api(\/|$)).*/, (req, res, next) => {
    const indexPath = path.join(publicDir, 'index.html');
    res.sendFile(indexPath, (err) => {
        if (err) next(err);
    });
});

// Обробка помилок multer / маршрутів
app.use((err, req, res, next) => {
    if (err && err.message) {
        return res.status(400).json({ error: err.message });
    }
    return res.status(500).json({ error: 'Внутрішня помилка сервера' });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));