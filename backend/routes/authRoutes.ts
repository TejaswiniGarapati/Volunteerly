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
import {
  handleGmailOAuthCallback,
  renderGmailOAuthSetupPage,
  revealGmailRefreshTokenOnce,
  startGmailOAuthSetup,
} from '../controllers/gmailOAuthController.ts';
import {
  getMyComplianceStatus,
  submitComplianceUpdate,
} from '../controllers/complianceController.ts';
import {asyncHandler} from '../middleware/asyncHandler.ts';
import {
  requireAuthAllowPasswordChange,
  requireDatabaseReady,
} from '../middleware/auth.ts';
import {
  adminBootstrapLimiter,
  gmailOAuthSetupLimiter,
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
  uploadVerificationDocs.fields([
    {name: 'academicProof', maxCount: 2},
    {name: 'identityProof', maxCount: 1},
    {name: 'documents', maxCount: 5},
  ]),
  asyncHandler(registerStudent)
);

authRouter.post(
  '/register/ngo',
  registerNgoLimiter,
  requireDatabaseReady,
  uploadVerificationDocs.fields([
    {name: 'registrationProof', maxCount: 2},
    {name: 'identityProof', maxCount: 1},
    {name: 'signingAuthorityProof', maxCount: 1},
    {name: 'documents', maxCount: 5},
  ]),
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
authRouter.get('/compliance', requireAuthAllowPasswordChange, asyncHandler(getMyComplianceStatus));
authRouter.post(
  '/compliance/submit',
  requireAuthAllowPasswordChange,
  uploadVerificationDocs.fields([
    {name: 'academicProof', maxCount: 2},
    {name: 'registrationProof', maxCount: 2},
    {name: 'identityProof', maxCount: 1},
    {name: 'signingAuthorityProof', maxCount: 1},
  ]),
  asyncHandler(submitComplianceUpdate)
);
authRouter.post('/logout', logout);

// Temporary, secret-protected Gmail API OAuth setup flow for cloud (Render) authorization
authRouter.get(
  '/google/setup',
  gmailOAuthSetupLimiter,
  asyncHandler(renderGmailOAuthSetupPage)
);
authRouter.post(
  '/google/start',
  gmailOAuthSetupLimiter,
  asyncHandler(startGmailOAuthSetup)
);
authRouter.get(
  '/google/callback',
  gmailOAuthSetupLimiter,
  asyncHandler(handleGmailOAuthCallback)
);
authRouter.post(
  '/google/reveal',
  gmailOAuthSetupLimiter,
  asyncHandler(revealGmailRefreshTokenOnce)
);

export default authRouter;
