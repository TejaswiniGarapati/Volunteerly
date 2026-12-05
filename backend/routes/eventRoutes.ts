import {Router} from 'express';
import {
  discoverEvents,
  getPublishedEventDetail,
  registerForEvent,
} from '../controllers/eventController.ts';
import {asyncHandler} from '../middleware/asyncHandler.ts';
import {requireAuth, requireRole} from '../middleware/auth.ts';

const eventRouter = Router();

eventRouter.use(requireAuth);

eventRouter.get('/', asyncHandler(discoverEvents));
eventRouter.get('/:eventId', asyncHandler(getPublishedEventDetail));
eventRouter.post(
  '/:eventId/register',
  requireRole('student'),
  asyncHandler(registerForEvent)
);

export default eventRouter;
