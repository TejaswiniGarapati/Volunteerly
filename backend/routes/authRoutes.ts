import {Router} from 'express';
import {
  bootstrapAdmin,
  changePassword,
  getBootstrapStatus,
  getMe,
  login,
  logout,
  registerNgo,
  registerStudent,
  resubmitDocuments,
} from '../controllers/authController.ts';
import {asyncHandler} from '../middleware/asyncHandler.ts';
import {
  requireAuthAllowPasswordChange,
  requireDatabaseReady,
} from '../middleware/auth.ts';
import {
  adminBootstrapLimiter,
  loginLimiter,
  registerNgoLimiter,
  registerStudentLimiter,
  resubmitDocsLimiter,
} from '../middleware/rateLimit.ts';
import {uploadVerificationDocs} from '../middleware/upload.ts';

const authRouter = Router();

authRouter.get(
  '/bootstrap-status',
  requireDatabaseReady,
  asyncHandler(getBootstrapStatus)
);
authRouter.post(
  '/admin-bootstrap',
  adminBootstrapLimiter,
  requireDatabaseReady,
  asyncHandler(bootstrapAdmin)
);

authRouter.post(
  '/register/student',
  registerStudentLimiter,
  requireDatabaseReady,
  uploadVerificationDocs.array('documents', 5),
  asyncHandler(registerStudent)
);

authRouter.post(
  '/register/ngo',
  registerNgoLimiter,
  requireDatabaseReady,
  uploadVerificationDocs.array('documents', 5),
  asyncHandler(registerNgo)
);

authRouter.post(
  '/resubmit-documents',
  resubmitDocsLimiter,
  requireDatabaseReady,
  uploadVerificationDocs.array('documents', 5),
  asyncHandler(resubmitDocuments)
);

authRouter.post('/login', loginLimiter, requireDatabaseReady, asyncHandler(login));
authRouter.post(
  '/change-password',
  requireAuthAllowPasswordChange,
  asyncHandler(changePassword)
);
authRouter.get('/me', requireAuthAllowPasswordChange, asyncHandler(getMe));
authRouter.post('/logout', logout);

export default authRouter;
