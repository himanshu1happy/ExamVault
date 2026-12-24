const express = require('express');
const router = express.Router();
const { upload } = require('../middleware/upload');
const { protect, admin } = require('../middleware/authMiddleware');

const {
    getPapers,
    getPaperById,
    downloadPaper,
    getSaveStatus,
    toggleSavedPaper,
    likePaper,
    dislikePaper,
    uploadPaper,
    deletePaper,
    addComment,
    getComments,
    replyToComment,
    deleteComment,
    reindexPaper,
    getPaperIndexStatus,
    editPaperDetails,
    replaceSolutionPdf,
    getCloudinaryUploadSignature
} = require('../controllers/paperController');

const uploadPaperFiles = upload.fields([
    { name: 'paperFile', maxCount: 1 },
    { name: 'solutionFile', maxCount: 1 },
    { name: 'thumbnail', maxCount: 1 }
]);

const handlePaperUpload = (req, res, next) => {
    if (!req.is('multipart/form-data')) {
        return next();
    }
    uploadPaperFiles(req, res, (error) => {
        if (!error) {
            return next();
        }

        console.error('Multer upload error:', error.code, error.message);
        const statusCode = error.code === 'LIMIT_FILE_SIZE' ? 400 : 400;
        const message = error.code === 'LIMIT_FILE_SIZE'
            ? 'PDF must be under 10 MB'
            : (error.message || 'File upload failed. Only PDFs up to 10MB and images up to 3MB are allowed.');
        return res.status(statusCode).json({
            success: false,
            message
        });
    });
};

const handleSolutionReplaceUpload = (req, res, next) => {
    if (!req.is('multipart/form-data')) {
        return next();
    }
    upload.single('solutionFile')(req, res, (error) => {
        if (!error) {
            return next();
        }
        console.error('Multer solution replace error:', error.code, error.message);
        const message = error.code === 'LIMIT_FILE_SIZE'
            ? 'PDF must be under 10 MB'
            : (error.message || 'Solution upload failed.');
        return res.status(400).json({ success: false, message });
    });
};

// Admin signature route for large direct Cloudinary uploads (must precede /:id)
router.post('/upload-signature', protect, admin, getCloudinaryUploadSignature);
router.post('/upload', protect, admin, handlePaperUpload, uploadPaper);

// Standard Routes
router.get('/', getPapers);
router.get('/:id', getPaperById);
router.post('/:id/download', downloadPaper);
router.post('/:id/like', protect, likePaper);
router.post('/:id/dislike', protect, dislikePaper);
router.get('/:id/save', protect, getSaveStatus);
router.post('/:id/save', protect, toggleSavedPaper);
router.delete('/:id', protect, admin, deletePaper);

// --- COMMENTS ROUTES ---
router.get('/:id/comments', getComments);
router.get('/:id/comment', getComments);

router.post('/:id/comments', protect, addComment);
router.post('/:id/comment', protect, addComment);

router.post('/:id/comments/:commentId/replies', protect, admin, replyToComment);
router.delete('/:id/comments/:commentId', protect, admin, deleteComment);

// Admin-only upload & RAG indexing management
router.patch('/:id', protect, admin, editPaperDetails);
router.post('/:id/reindex', protect, admin, reindexPaper);
router.get('/:id/index-status', protect, admin, getPaperIndexStatus);
router.post('/:id/replace-solution', protect, admin, handleSolutionReplaceUpload, replaceSolutionPdf);

module.exports = router;
