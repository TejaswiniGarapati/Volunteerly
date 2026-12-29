import mongoose, {Schema, type Document} from 'mongoose';

export type FeedbackModerationStatus =
  | 'pending_moderation'
  | 'published'
  | 'flagged'
  | 'hidden'
  | 'rejected';

export interface IFeedbackModerationHistoryEntry {
  fromStatus: FeedbackModerationStatus;
  toStatus: FeedbackModerationStatus;
  note: string;
  actorUserId?: mongoose.Types.ObjectId | null;
  actorPlatformId?: string | null;
  moderatedAt: Date;
}

export interface IEventFeedback extends Document {
  eventId: mongoose.Types.ObjectId;
  ngoUserId: mongoose.Types.ObjectId;
  studentUserId: mongoose.Types.ObjectId;
  organizationRating: number;
  managementRating: number;
  communicationRating: number;
  safetyRating: number;
  overallRating: number;
  comment: string;
  moderationStatus: FeedbackModerationStatus;
  moderationNote?: string;
  moderatedByUserId?: mongoose.Types.ObjectId | null;
  moderatedAt?: Date | null;
  moderationHistory: IFeedbackModerationHistoryEntry[];
  createdAt: Date;
  updatedAt: Date;
}

const moderationHistorySchema = new Schema<IFeedbackModerationHistoryEntry>(
  {
    fromStatus: {
      type: String,
      enum: ['pending_moderation', 'published', 'flagged', 'hidden', 'rejected'],
      required: true,
    },
    toStatus: {
      type: String,
      enum: ['pending_moderation', 'published', 'flagged', 'hidden', 'rejected'],
      required: true,
    },
    note: {type: String, default: '', maxlength: 400, trim: true},
    actorUserId: {type: Schema.Types.ObjectId, ref: 'User', default: null},
    actorPlatformId: {type: String, default: null, trim: true},
    moderatedAt: {type: Date, default: Date.now},
  },
  {_id: false}
);

const eventFeedbackSchema = new Schema<IEventFeedback>(
  {
    eventId: {
      type: Schema.Types.ObjectId,
      ref: 'Event',
      required: true,
      index: true,
    },
    ngoUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    studentUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    organizationRating: {type: Number, required: true, min: 1, max: 5},
    managementRating: {type: Number, required: true, min: 1, max: 5},
    communicationRating: {type: Number, required: true, min: 1, max: 5},
    safetyRating: {type: Number, required: true, min: 1, max: 5},
    overallRating: {type: Number, required: true, min: 1, max: 5},
    comment: {type: String, default: '', maxlength: 1000, trim: true},
    moderationStatus: {
      type: String,
      enum: ['pending_moderation', 'published', 'flagged', 'hidden', 'rejected'],
      default: 'published',
      index: true,
    },
    moderationNote: {type: String, default: '', maxlength: 400, trim: true},
    moderatedByUserId: {type: Schema.Types.ObjectId, ref: 'User', default: null},
    moderatedAt: {type: Date, default: null},
    moderationHistory: {type: [moderationHistorySchema], default: []},
  },
  {timestamps: true}
);

eventFeedbackSchema.index({eventId: 1, studentUserId: 1}, {unique: true});

export const EventFeedback =
  (mongoose.models.EventFeedback as mongoose.Model<IEventFeedback>) ||
  mongoose.model<IEventFeedback>('EventFeedback', eventFeedbackSchema);
