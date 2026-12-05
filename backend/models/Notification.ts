import mongoose, {Schema, type Document, type Model} from 'mongoose';

export type NotificationType =
  | 'verification'
  | 'event'
  | 'task'
  | 'attendance'
  | 'credit'
  | 'certificate';

export interface INotification extends Document {
  recipientUserId: mongoose.Types.ObjectId;
  title: string;
  message: string;
  type: NotificationType;
  isRead: boolean;
  emailSent: boolean;
  emailError?: string | null;
  relatedEntityId?: string | null;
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
      enum: ['verification', 'event', 'task', 'attendance', 'credit', 'certificate'],
      required: true,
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
  },
  {
    timestamps: {createdAt: true, updatedAt: false},
  }
);

notificationSchema.index({recipientUserId: 1, createdAt: -1});

export const Notification: Model<INotification> =
  mongoose.models.Notification ||
  mongoose.model<INotification>('Notification', notificationSchema);
