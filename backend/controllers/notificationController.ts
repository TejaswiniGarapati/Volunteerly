import type {Response} from 'express';
import mongoose from 'mongoose';
import type {AuthenticatedRequest} from '../middleware/auth.ts';
import {Notification, type NotificationType} from '../models/Notification.ts';
import {optionalPlainString} from '../utils/sanitize.ts';

import {StudentPreference} from '../models/StudentPreference.ts';

const ALLOWED_NOTIFICATION_TYPES = new Set<NotificationType>([
  'verification',
  'event',
  'task',
  'attendance',
  'credit',
  'certificate',
  'invitation',
  'event_update',
  'waitlist',
  'reminder',
  'safety',
  'shortage',
  'nearby',
  'feedback',
  'urgent',
]);

function parseNotificationPagination(query: Record<string, unknown>): {
  page: number;
  limit: number;
  skip: number;
} {
  const rawPage = Number(query.page ?? 1);
  const rawLimit = Number(query.limit ?? 15);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
  const limit =
    Number.isFinite(rawLimit) && rawLimit >= 1
      ? Math.min(50, Math.floor(rawLimit))
      : 15;
  return {page, limit, skip: (page - 1) * limit};
}

export async function listMyNotifications(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const {page, limit, skip} = parseNotificationPagination(
    req.query as Record<string, unknown>
  );
  const unreadOnlyRaw = optionalPlainString(req.query?.unreadOnly).toLowerCase();
  const typeParam = optionalPlainString(req.query?.type);

  const filter: Record<string, unknown> = {recipientUserId: user._id};

  if (unreadOnlyRaw === 'true' || unreadOnlyRaw === '1') {
    filter.isRead = false;
  }

  if (typeParam) {
    if (!ALLOWED_NOTIFICATION_TYPES.has(typeParam as NotificationType)) {
      res.status(400).json({
        success: false,
        error:
          'Invalid notification type filter. Use verification, event, task, attendance, credit, certificate, invitation, event_update, waitlist, reminder, safety, shortage, nearby, feedback, or urgent.',
      });
      return;
    }
    filter.type = typeParam;
  }

  const [total, unreadCount, notifications] = await Promise.all([
    Notification.countDocuments(filter),
    Notification.countDocuments({recipientUserId: user._id, isRead: false}),
    Notification.find(filter)
      .sort({createdAt: -1})
      .skip(skip)
      .limit(limit)
      .lean(),
  ]);

  res.status(200).json({
    success: true,
    notifications,
    unreadCount,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  });
}

export async function markNotificationRead(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const {notificationId} = req.params;

  if (!mongoose.isValidObjectId(notificationId)) {
    res.status(400).json({
      success: false,
      error: 'Invalid notification ID.',
    });
    return;
  }

  const notification = await Notification.findById(notificationId);
  if (!notification) {
    res.status(404).json({
      success: false,
      error: 'Notification not found.',
    });
    return;
  }

  if (String(notification.recipientUserId) !== String(user._id)) {
    res.status(403).json({
      success: false,
      error: 'Forbidden: you can only mark your own notifications as read.',
    });
    return;
  }

  if (!notification.isRead) {
    notification.isRead = true;
    await notification.save();
  }

  const unreadCount = await Notification.countDocuments({
    recipientUserId: user._id,
    isRead: false,
  });

  res.status(200).json({
    success: true,
    message: 'Notification marked as read.',
    notification,
    unreadCount,
  });
}

export async function markAllNotificationsRead(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;

  const updateRes = await Notification.updateMany(
    {recipientUserId: user._id, isRead: false},
    {$set: {isRead: true}}
  );

  const modifiedCount =
    typeof updateRes?.modifiedCount === 'number' ? updateRes.modifiedCount : 0;

  res.status(200).json({
    success: true,
    message:
      modifiedCount > 0
        ? `Marked ${modifiedCount} notification(s) as read.`
        : 'All notifications are already marked as read.',
    modifiedCount,
    unreadCount: 0,
  });
}

export async function savePushSubscription(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const endpoint = optionalPlainString(req.body?.endpoint);
  if (!endpoint || !endpoint.startsWith('https://')) {
    res.status(400).json({
      success: false,
      error: 'A valid HTTPS push subscription endpoint is required.',
    });
    return;
  }
  const p256dh = optionalPlainString(req.body?.keys?.p256dh).slice(0, 500);
  const auth = optionalPlainString(req.body?.keys?.auth).slice(0, 200);

  await StudentPreference.findOneAndUpdate(
    {studentUserId: user._id},
    {
      $set: {
        pushSubscription: {
          endpoint: endpoint.slice(0, 1000),
          keys: {p256dh, auth},
          updatedAt: new Date(),
        },
        'notificationPreferences.pushEnabled': true,
      },
    },
    {upsert: true, new: true}
  );

  res.status(200).json({
    success: true,
    message: 'Browser push notification subscription saved.',
    pushEnabled: true,
  });
}

export async function removePushSubscription(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  await StudentPreference.findOneAndUpdate(
    {studentUserId: user._id},
    {
      $set: {
        pushSubscription: null,
        'notificationPreferences.pushEnabled': false,
      },
    }
  );

  res.status(200).json({
    success: true,
    message: 'Browser push notification subscription removed.',
    pushEnabled: false,
  });
}

export async function getMyNotificationPreferences(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const pref = await StudentPreference.findOne({studentUserId: user._id})
    .select('notificationPreferences pushSubscription homeCity homeArea homePincode maxTravelDistanceKm')
    .lean();

  res.status(200).json({
    success: true,
    preferences: pref?.notificationPreferences || {
      frequency: 'immediate',
      pausePromotional: false,
      emailEnabled: true,
      pushEnabled: false,
      nearbyEventsEnabled: true,
      nearbyRadiusKm: 25,
      mutedCategories: [],
    },
    hasPushSubscription: Boolean(pref?.pushSubscription?.endpoint),
  });
}

export async function updateMyNotificationPreferences(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const patch: Record<string, unknown> = {};

  if (typeof req.body?.pushEnabled === 'boolean') {
    patch['notificationPreferences.pushEnabled'] = req.body.pushEnabled;
  }
  if (typeof req.body?.emailEnabled === 'boolean') {
    patch['notificationPreferences.emailEnabled'] = req.body.emailEnabled;
  }
  if (typeof req.body?.nearbyEventsEnabled === 'boolean') {
    patch['notificationPreferences.nearbyEventsEnabled'] = req.body.nearbyEventsEnabled;
  }
  if (typeof req.body?.pausePromotional === 'boolean') {
    patch['notificationPreferences.pausePromotional'] = req.body.pausePromotional;
  }
  if (req.body?.nearbyRadiusKm !== undefined) {
    const num = Number(req.body.nearbyRadiusKm);
    if (!Number.isFinite(num) || num < 1 || num > 500) {
      res.status(400).json({
        success: false,
        error: 'nearbyRadiusKm must be between 1 and 500.',
      });
      return;
    }
    patch['notificationPreferences.nearbyRadiusKm'] = Math.round(num);
  }
  if (Array.isArray(req.body?.mutedCategories)) {
    patch['notificationPreferences.mutedCategories'] = req.body.mutedCategories
      .map((c: unknown) => String(c || '').trim().toLowerCase())
      .filter((c: string) => ALLOWED_NOTIFICATION_TYPES.has(c as NotificationType))
      .slice(0, 15);
  }

  const updated = await StudentPreference.findOneAndUpdate(
    {studentUserId: user._id},
    {$set: patch},
    {upsert: true, new: true}
  )
    .select('notificationPreferences pushSubscription')
    .lean();

  res.status(200).json({
    success: true,
    message: 'Notification preferences updated.',
    preferences: updated?.notificationPreferences || {},
    hasPushSubscription: Boolean(updated?.pushSubscription?.endpoint),
  });
}

