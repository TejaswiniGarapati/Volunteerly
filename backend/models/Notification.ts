import mongoose, {Schema, type Document, type Model} from 'mongoose';
import {
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_PRIORITIES,
  type NotificationCategory,
  type NotificationPriority,
} from '../utils/engagementConstants.ts';

export type NotificationType =
  | 'verification'
  | 'event'
  | 'task'
  | 'attendance'
  | 'credit'
  | 'certificate'
  | 'invitation'
  | 'event_update'
  | 'waitlist'
  | 'reminder'
  | 'safety'
  | 'shortage'
  | 'nearby'
  | 'feedback'
  | 'impact_report'
  | 'compliance'
  | 'urgent';

export interface INotification extends Document {
  recipientUserId: mongoose.Types.ObjectId;
  title: string;
  message: string;
  type: NotificationType;
  priority: NotificationPriority;
  category: NotificationCategory;
  isRead: boolean;
  emailSent: boolean;
  emailError?: string | null;
  relatedEntityId?: string | null;
  eventId?: mongoose.Types.ObjectId | null;
  deepLink?: string | null;
  dedupeKey?: string | null;
  metadata?: Record<string, unknown>;
  createdAt: Date;
}

const notificationSchema = new Schema<INotification>(
  {
    recipientUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
    message: {
      type: String,
      required: true,
      trim: true,
      maxlength: 1200,
    },
    type: {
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
        'safety',
        'shortage',
        'nearby',
        'feedback',
        'impact_report',
        'compliance',
        'urgent',
      ],
      required: true,
    },
    priority: {
      type: String,
      enum: NOTIFICATION_PRIORITIES,
      default: 'normal',
    },
    category: {
      type: String,
      enum: NOTIFICATION_CATEGORIES,
      default: 'transactional',
    },
    isRead: {
      type: Boolean,
      default: false,
      index: true,
    },
    emailSent: {
      type: Boolean,
      default: false,
    },
    emailError: {
      type: String,
      default: null,
    },
    relatedEntityId: {
      type: String,
      default: null,
    },
    eventId: {
      type: Schema.Types.ObjectId,
      ref: 'Event',
      default: null,
      index: true,
    },
    deepLink: {
      type: String,
      default: null,
      trim: true,
      maxlength: 300,
    },
    dedupeKey: {
      type: String,
      default: null,
      trim: true,
      maxlength: 180,
    },
    metadata: {
      type: Schema.Types.Mixed,
      default: {},
    },
  },
  {
    timestamps: {createdAt: true, updatedAt: false},
  }
);

notificationSchema.index({recipientUserId: 1, createdAt: -1});
notificationSchema.index({recipientUserId: 1, isRead: 1, createdAt: -1});
notificationSchema.index(
  {recipientUserId: 1, dedupeKey: 1},
  {
    unique: true,
    partialFilterExpression: {dedupeKey: {$type: 'string'}},
  }
);

export const Notification: Model<INotification> =
  mongoose.models.Notification ||
  mongoose.model<INotification>('Notification', notificationSchema);
