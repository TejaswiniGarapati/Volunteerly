import {Router} from 'express';
import {getHealthStatus} from '../controllers/healthController.ts';
import {asyncHandler} from '../middleware/asyncHandler.ts';
import {healthCheckLimiter} from '../middleware/rateLimit.ts';

const healthRouter = Router();

healthRouter.get('/', healthCheckLimiter, asyncHandler(getHealthStatus));

export default healthRouter;
