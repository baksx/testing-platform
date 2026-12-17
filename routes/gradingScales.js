const express = require('express');
const { listGradingScales, saveGradingScale } = require('../services/gradingService');

function createGradingScalesRouter(pool) {
    const router = express.Router();

    // Отримати список доступних шкал (дефолтна + власні шкали користувача, для адміна — усі)
    router.get('/', async (req, res) => {
        const conn = await pool.getConnection();
        try {
            const items = await listGradingScales(conn, req.user);
            res.json({ items });
        } catch (err) {
            const status = err.statusCode || 500;
            res.status(status).json({ error: err.message || 'Помилка отримання шкал оцінювання' });
        } finally {
            conn.release();
        }
    });

    // Створити нову шкалу оцінювання
    router.post('/', async (req, res) => {
        const conn = await pool.getConnection();
        try {
            const body = req.body || {};
            const saved = await saveGradingScale(conn, {
                id: null,
                name: body.name,
                tiers: body.tiers,
                strict100Percent: Boolean(body.strict100Percent ?? body.strict_100_percent),
                setAsDefault: Boolean(body.setAsDefault ?? body.set_as_default),
                user: req.user
            });
            res.status(201).json(saved);
        } catch (err) {
            const status = err.statusCode || 400;
            res.status(status).json({ error: err.message || 'Не вдалося зберегти шкалу оцінювання' });
        } finally {
            conn.release();
        }
    });

    // Оновити існуючу шкалу оцінювання
    router.patch('/:id', async (req, res) => {
        const conn = await pool.getConnection();
        try {
            const scaleId = Number(req.params.id);
            if (!Number.isInteger(scaleId) || scaleId <= 0) {
                return res.status(400).json({ error: 'Некоректний ідентифікатор шкали' });
            }

            const body = req.body || {};
            const saved = await saveGradingScale(conn, {
                id: scaleId,
                name: body.name,
                tiers: body.tiers,
                strict100Percent: Boolean(body.strict100Percent ?? body.strict_100_percent),
                setAsDefault: Boolean(body.setAsDefault ?? body.set_as_default),
                user: req.user
            });
            res.json(saved);
        } catch (err) {
            const status = err.statusCode || 400;
            res.status(status).json({ error: err.message || 'Не вдалося оновити шкалу оцінювання' });
        } finally {
            conn.release();
        }
    });

    return router;
}

module.exports = createGradingScalesRouter;