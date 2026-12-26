import mongoose, {Schema, type Document, type Model} from 'mongoose';
import {
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_LOG_CHANNELS,
  NOTIFICATION_LOG_STATUSES,
  NOTIFICATION_PRIORITIES,
  type NotificationCategory,
  type NotificationLogChannel,
  type NotificationLogStatus,
  type NotificationPriority,
} from '../utils/engagementConstants.ts';
import type {NotificationType} from './Notification.ts';

export interface INotificationLog extends Document {
  notificationId?: mongoose.Types.ObjectId | null;
  recipientUserId: mongoose.Types.ObjectId;
  eventId?: mongoose.Types.ObjectId | null;
  channel: NotificationLogChannel;
  category: NotificationCategory;
  priority: NotificationPriority;
  notificationType: NotificationType;
  subject: string;
  bodyText: string;
  bodyHtml: string;
  deepLink?: string | null;
  status: NotificationLogStatus;
  attempts: number;
  maxAttempts: number;
  nextAttemptAt?: Date | null;
  lockedAt?: Date | null;
  lastError?: string | null;
  providerMessageId?: string | null;
  dedupeKey?: string | null;
  sentAt?: Date | null;
  digestForDate?: string | null;
  metadata?: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

const notificationLogSchema = new Schema<INotificationLog>(
  {
    notificationId: {
      type: Schema.Types.ObjectId,
      ref: 'Notification',
      default: null,
    },
    recipientUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    eventId: {
      type: Schema.Types.ObjectId,
      ref: 'Event',
      default: null,
      index: true,
    },
    channel: {
      type: String,
      enum: NOTIFICATION_LOG_CHANNELS,
      required: true,
    },
    category: {
      type: String,
      enum: NOTIFICATION_CATEGORIES,
      default: 'transactional',
    },
    priority: {
      type: String,
      enum: NOTIFICATION_PRIORITIES,
      default: 'normal',
    },
    notificationType: {
      type: String,
      enum: [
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
      ],
      required: true,
    },
    subject: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
    bodyText: {
      type: String,
      default: '',
      maxlength: 4000,
    },
    bodyHtml: {
      type: String,
      default: '',
      maxlength: 16000,
    },
    deepLink: {
      type: String,
      default: null,
      trim: true,
      maxlength: 300,
    },
    status: {
      type: String,
      enum: NOTIFICATION_LOG_STATUSES,
      default: 'pending',
      index: true,
    },
    attempts: {
      type: Number,
      default: 0,
      min: 0,
    },
    maxAttempts: {
      type: Number,
      default: 3,
      min: 1,
      max: 10,
    },
    nextAttemptAt: {
      type: Date,
      default: Date.now,
    },
    lockedAt: {
      type: Date,
      default: null,
    },
    lastError: {
      type: String,
      default: null,
      maxlength: 1000,
    },
    providerMessageId: {
      type: String,
      default: null,
      maxlength: 200,
    },
    dedupeKey: {
      type: String,
      default: null,
      trim: true,
      maxlength: 180,
    },
    sentAt: {
      type: Date,
      default: null,
    },
    digestForDate: {
      type: String,
      default: null,
      trim: true,
      maxlength: 20,
    },
    metadata: {
      type: Schema.Types.Mixed,
      default: {},
    },
  },
  {
    timestamps: true,
  }
);

notificationLogSchema.index({status: 1, nextAttemptAt: 1, channel: 1});
notificationLogSchema.index({recipientUserId: 1, createdAt: -1});
notificationLogSchema.index({eventId: 1, status: 1});
notificationLogSchema.index({createdAt: -1});
notificationLogSchema.index(
  {recipientUserId: 1, channel: 1, dedupeKey: 1},
  {
    unique: true,
    partialFilterExpression: {dedupeKey: {$type: 'string'}},
  }
);

export const NotificationLog: Model<INotificationLog> =
  mongoose.models.NotificationLog ||
  mongoose.model<INotificationLog>('NotificationLog', notificationLogSchema);
