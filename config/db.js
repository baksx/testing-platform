const mysql = require('mysql2/promise');
require('dotenv').config();

const isLocal = ['127.0.0.1', 'localhost', '::1'].includes(process.env.DB_HOST || '127.0.0.1');

const pool = mysql.createPool({
    host: process.env.DB_HOST || '127.0.0.1',
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    multipleStatements: true,
    waitForConnections: true,
    connectionLimit: 6,
    queueLimit: 0,
    allowPublicKeyRetrieval: isLocal
});

module.exports = pool;