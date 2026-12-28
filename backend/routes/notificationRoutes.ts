import {Router} from 'express';
import {
  getMyNotificationPreferences,
  listMyNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  removePushSubscription,
  savePushSubscription,
  updateMyNotificationPreferences,
} from '../controllers/notificationController.ts';
import {asyncHandler} from '../middleware/asyncHandler.ts';
import {requireAuth} from '../middleware/auth.ts';

const notificationRouter = Router();

notificationRouter.use(requireAuth);

notificationRouter.get('/', asyncHandler(listMyNotifications));
notificationRouter.get('/preferences', asyncHandler(getMyNotificationPreferences));
notificationRouter.patch('/preferences', asyncHandler(updateMyNotificationPreferences));
notificationRouter.post('/push-subscription', asyncHandler(savePushSubscription));
notificationRouter.delete('/push-subscription', asyncHandler(removePushSubscription));
notificationRouter.patch('/read-all', asyncHandler(markAllNotificationsRead));
notificationRouter.patch('/:notificationId/read', asyncHandler(markNotificationRead));

export default notificationRouter;

