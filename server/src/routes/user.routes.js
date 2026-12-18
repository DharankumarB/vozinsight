import { Router } from 'express';
import multer from 'multer';
import { getMyProfile, getMyProfilePhoto, updateMyProfile } from '../controllers/user.controller.js';
import { requireAuth } from '../middleware/auth.middleware.js';

const router = Router();
const profilePhotoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1, fields: 2, parts: 3, fieldSize: 1024 },
  fileFilter: (_request, file, callback) => {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype.toLowerCase())) {
      const error = new Error('Choose a JPG, PNG, or WebP profile photo.');
      error.statusCode = 415;
      callback(error);
      return;
    }
    callback(null, true);
  },
});

router.get('/me', requireAuth, getMyProfile);
router.get('/me/photo', requireAuth, getMyProfilePhoto);
router.patch('/me', requireAuth, profilePhotoUpload.single('photo'), updateMyProfile);

export default router;
