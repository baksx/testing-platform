const express = require('express');
const { verifyTeacher, requireAdmin } = require('../middleware/auth');
const { upload } = require('../config/upload');
const adminController = require('../controllers/adminController');
const teacherController = require('../controllers/teacherController');
const createGradingScalesRouter = require('./gradingScales');
const pool = require('../config/db');

const router = express.Router();

router.post('/attachments', verifyTeacher, upload.single('image'), adminController.uploadAttachment);

// Шаблони тестів
router.get('/tests', verifyTeacher, adminController.listTests);
router.get('/tests/:id', verifyTeacher, adminController.getTestById);
router.post('/tests', verifyTeacher, adminController.createTest);
router.post('/tests/:id/duplicate', verifyTeacher, adminController.duplicateTest);
router.put('/tests/:id', verifyTeacher, adminController.updateTest);
router.delete('/tests/:id', verifyTeacher, adminController.deleteTest);

// Видачі / запуски тестів для класів або груп
router.get('/assignments', verifyTeacher, adminController.listAssignments);
router.post('/assignments', verifyTeacher, adminController.createAssignment);
router.patch('/assignments/:id', verifyTeacher, adminController.updateAssignment);
router.patch('/assignments/:id/toggle', verifyTeacher, adminController.toggleAssignment);
router.delete('/assignments/:id', verifyTeacher, adminController.deleteAssignment);
router.get('/assignments/:id/results', verifyTeacher, adminController.getAssignmentResults);

// Видалення завершеної спроби учня
router.delete('/attempts/:id', verifyTeacher, adminController.deleteAttempt);

// Шкали оцінювання (доступ до дефолтної + власних шкал учителя; адмін бачить і змінює всі)
router.use('/grading-scales', verifyTeacher, createGradingScalesRouter(pool));

// Керування вчителями (лише адміністратор)
router.get('/teachers', verifyTeacher, requireAdmin, teacherController.listTeachers);
router.post('/teachers', verifyTeacher, requireAdmin, teacherController.createTeacher);
router.patch('/teachers/:id', verifyTeacher, requireAdmin, teacherController.updateTeacher);
router.delete('/teachers/:id', verifyTeacher, requireAdmin, teacherController.deleteTeacher);

module.exports = router;