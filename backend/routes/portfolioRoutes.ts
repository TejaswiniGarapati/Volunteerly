import {Router} from 'express';
import {getPublicStudentPortfolio} from '../controllers/expansionController.ts';
import {asyncHandler} from '../middleware/asyncHandler.ts';
import {requireDatabaseReady} from '../middleware/auth.ts';
import {certificateVerifyLimiter} from '../middleware/rateLimit.ts';

const portfolioRouter = Router();

portfolioRouter.get(
  '/:slug',
  certificateVerifyLimiter,
  requireDatabaseReady,
  asyncHandler(getPublicStudentPortfolio)
);

export default portfolioRouter;
