import {Router} from 'express';
import type {RateLimitRequestHandler} from 'express-rate-limit';
import {verifyPublicCertificate} from '../controllers/certificateController.ts';
import {asyncHandler} from '../middleware/asyncHandler.ts';
import {requireDatabaseReady} from '../middleware/auth.ts';
import {certificateVerifyLimiter} from '../middleware/rateLimit.ts';

export function createCertificateRouter(options?: {
  verifyLimiter?: RateLimitRequestHandler;
}) {
  const router = Router();
  const verifyLimiter = options?.verifyLimiter ?? certificateVerifyLimiter;

  router.get('/verify', verifyLimiter, (_req, res) => {
    res.status(400).json({
      success: false,
      error: 'Certificate code is required.',
    });
  });

  router.get(
    '/verify/:certificateCode',
    verifyLimiter,
    requireDatabaseReady,
    asyncHandler(verifyPublicCertificate)
  );

  return router;
}

export default createCertificateRouter();
