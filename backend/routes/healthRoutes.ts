import {Router} from 'express';
import {triggerCronAutomationTick} from '../controllers/automationController.ts';
import {getHealthStatus} from '../controllers/healthController.ts';
import {asyncHandler} from '../middleware/asyncHandler.ts';
import {healthCheckLimiter} from '../middleware/rateLimit.ts';

const healthRouter = Router();

healthRouter.get('/', healthCheckLimiter, asyncHandler(getHealthStatus));
healthRouter.post(
  '/automation-tick',
  healthCheckLimiter,
  asyncHandler(triggerCronAutomationTick)
);

export default healthRouter;
