import {Router} from 'express';
import {
  listMyNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '../controllers/notificationController.ts';
import {asyncHandler} from '../middleware/asyncHandler.ts';
import {requireAuth} from '../middleware/auth.ts';

const notificationRouter = Router();

notificationRouter.use(requireAuth);

notificationRouter.get('/', asyncHandler(listMyNotifications));
notificationRouter.patch('/read-all', asyncHandler(markAllNotificationsRead));
notificationRouter.patch('/:notificationId/read', asyncHandler(markNotificationRead));

export default notificationRouter;
