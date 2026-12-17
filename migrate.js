const fs = require('fs');
const path = require('path');
const db = require('./config/db');

async function runMigrations() {
    const migrationsDir = path.join(__dirname, 'migrations');

    // Гарантуємо наявність таблиці міграцій навіть при першому запуску
    await db.query(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
            id INT AUTO_INCREMENT PRIMARY KEY,
            filename VARCHAR(255) UNIQUE NOT NULL,
            applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    `);

    const [appliedRows] = await db.query('SELECT filename FROM schema_migrations');
    const appliedSet = new Set(appliedRows.map(r => r.filename));

    const files = fs.readdirSync(migrationsDir)
        .filter(f => f.endsWith('.sql'))
        .sort();

    for (const file of files) {
        if (appliedSet.has(file)) continue;

        const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
        const conn = await db.getConnection();
        try {
            await conn.beginTransaction();
            await conn.query(sql);
            await conn.query('INSERT INTO schema_migrations (filename) VALUES (?)', [file]);
            await conn.commit();
            console.log(`Applied migration: ${file}`);
        } catch (err) {
            await conn.rollback();
            console.error(`Failed migration: ${file}`, err);
            process.exit(1);
        } finally {
            conn.release();
        }
    }

    process.exit(0);
}

runMigrations();