import mongoose, {Schema, type Document, type Model} from 'mongoose';
import {
  INVITATION_SOURCES,
  INVITATION_STATUSES,
  type InvitationSource,
  type InvitationStatus,
} from '../utils/engagementConstants.ts';

export interface IMatchBreakdown {
  categoryScore: number;
  skillsScore: number;
  locationScore: number;
  modeScore: number;
  scheduleScore: number;
  historyAdjustment: number;
}

export interface IEventInvitation extends Document {
  eventId: mongoose.Types.ObjectId;
  studentUserId: mongoose.Types.ObjectId;
  ngoUserId: mongoose.Types.ObjectId;
  matchScore: number;
  matchBreakdown: IMatchBreakdown;
  matchReasons: string[];
  status: InvitationStatus;
  round: number;
  source: InvitationSource;
  reminderAllowed: boolean;
  reminderSentAt?: Date | null;
  invitedAt: Date;
  respondedAt?: Date | null;
  expiresAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const matchBreakdownSchema = new Schema<IMatchBreakdown>(
  {
    categoryScore: {type: Number, default: 0, min: 0, max: 100},
    skillsScore: {type: Number, default: 0, min: 0, max: 100},
    locationScore: {type: Number, default: 0, min: 0, max: 100},
    modeScore: {type: Number, default: 0, min: 0, max: 100},
    scheduleScore: {type: Number, default: 0, min: 0, max: 100},
    historyAdjustment: {type: Number, default: 0, min: -20, max: 20},
  },
  {_id: false}
);

const eventInvitationSchema = new Schema<IEventInvitation>(
  {
    eventId: {
      type: Schema.Types.ObjectId,
      ref: 'Event',
      required: true,
      index: true,
    },
    studentUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    ngoUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    matchScore: {
      type: Number,
      required: true,
      min: 0,
      max: 100,
    },
    matchBreakdown: {
      type: matchBreakdownSchema,
      default: () => ({
        categoryScore: 0,
        skillsScore: 0,
        locationScore: 0,
        modeScore: 0,
        scheduleScore: 0,
        historyAdjustment: 0,
      }),
    },
    matchReasons: {
      type: [String],
      default: [],
      validate: {
        validator: (items: string[]) => Array.isArray(items) && items.length <= 12,
        message: 'matchReasons cannot exceed 12 items.',
      },
    },
    status: {
      type: String,
      enum: INVITATION_STATUSES,
      default: 'unanswered',
      index: true,
    },
    round: {
      type: Number,
      default: 1,
      min: 1,
      max: 100,
    },
    source: {
      type: String,
      enum: INVITATION_SOURCES,
      default: 'auto_publish',
    },
    reminderAllowed: {
      type: Boolean,
      default: false,
    },
    reminderSentAt: {
      type: Date,
      default: null,
    },
    invitedAt: {
      type: Date,
      default: Date.now,
    },
    respondedAt: {
      type: Date,
      default: null,
    },
    expiresAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

eventInvitationSchema.pre('validate', function () {
  if (this.expiresAt && this.invitedAt && this.expiresAt.getTime() < this.invitedAt.getTime()) {
    this.invalidate('expiresAt', 'Invitation expiresAt cannot be earlier than invitedAt.');
  }
});

// Prevent duplicate invitations for the same student and event
eventInvitationSchema.index({eventId: 1, studentUserId: 1}, {unique: true});
eventInvitationSchema.index({studentUserId: 1, status: 1, invitedAt: -1});
eventInvitationSchema.index({eventId: 1, status: 1});
eventInvitationSchema.index({ngoUserId: 1, eventId: 1, status: 1});

export const EventInvitation: Model<IEventInvitation> =
  mongoose.models.EventInvitation ||
  mongoose.model<IEventInvitation>('EventInvitation', eventInvitationSchema);
