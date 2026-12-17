const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');

const uploadDir = path.resolve(__dirname, '..', 'uploads', 'questions');
fs.mkdirSync(uploadDir, { recursive: true });

const extMap = {
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp'
};

const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, uploadDir),
    filename: (req, file, cb) => {
        const ext = extMap[file.mimetype] || '.img';
        cb(null, `${crypto.randomBytes(16).toString('hex')}${ext}`);
    }
});

const upload = multer({
    storage,
    limits: { fileSize: 2 * 1024 * 1024 }, // До 2 МБ — ощадливо для shared-хостингу
    fileFilter: (req, file, cb) => {
        if (!extMap[file.mimetype]) {
            return cb(new Error('Дозволені лише зображення JPG, PNG або WEBP'));
        }
        cb(null, true);
    }
});

module.exports = { upload };