const express = require('express');
const testController = require('../controllers/testController');

const router = express.Router();

router.post('/start', testController.startTest);
router.get('/question', testController.getCurrentQuestion);
router.post('/answer', testController.submitAnswer);
router.post('/cheat-alert', testController.recordCheatAlert);

module.exports = router;