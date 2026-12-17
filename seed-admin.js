require('dotenv').config();
const bcrypt = require('bcryptjs');
const db = require('./config/db');

async function seedAdmin() {
    const username = process.env.ADMIN_USERNAME;
    const plainPassword = process.env.ADMIN_PASSWORD;
    const fullName = process.env.ADMIN_FULL_NAME;

    if (!username || !plainPassword || !fullName) {
        console.error('Вкажіть ADMIN_USERNAME, ADMIN_PASSWORD та ADMIN_FULL_NAME у .env.');
        process.exit(1);
    }

    if (plainPassword.length < 8) {
        console.error('Пароль адміністратора має містити щонайменше 8 символів.');
        process.exit(1);
    }

    const conn = await db.getConnection();
    try {
        const [existing] = await conn.query(
            'SELECT id, username, role FROM users WHERE username = ?',
            [username]
        );

        if (existing.length > 0) {
            if (existing[0].role !== 'admin') {
                await conn.query("UPDATE users SET role = 'admin' WHERE id = ?", [existing[0].id]);
                console.log(`Оновлено роль користувача "${username}" (id=${existing[0].id}) на admin.`);
            } else {
                console.log(`Адміністратор "${username}" уже існує (id=${existing[0].id}). Пропускаємо.`);
            }
            return;
        }

        const passwordHash = await bcrypt.hash(plainPassword, 10);
        const [result] = await conn.query(
            "INSERT INTO users (username, password_hash, full_name, role) VALUES (?, ?, ?, 'admin')",
            [username, passwordHash, fullName]
        );

        console.log(`Створено адміністратора "${username}" (id=${result.insertId}).`);
    } catch (err) {
        console.error('Помилка під час створення адміністратора:', err);
        process.exitCode = 1;
    } finally {
        conn.release();
        await db.end();
    }
}

seedAdmin();
