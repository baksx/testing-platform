const express = require('express');
const { verifyTeacher } = require('../middleware/auth');
const authController = require('../controllers/authController');

const router = express.Router();

router.post('/login', authController.login);
router.get('/me', verifyTeacher, authController.me);
router.post('/logout', authController.logout);

module.exports = router;