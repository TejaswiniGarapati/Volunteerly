import mongoose, {Schema, type Document, type Model} from 'mongoose';
import {
  DECLINE_REASONS,
  INVITATION_RESPONSE_OPTIONS,
  type DeclineReason,
  type InvitationResponseOption,
} from '../utils/engagementConstants.ts';

export interface IEventResponseHistoryEntry {
  response: InvitationResponseOption;
  declineReason: DeclineReason | '';
  declineNote: string;
  reminderRequested: boolean;
  changedAt: Date;
}

export interface IEventResponse extends Document {
  invitationId: mongoose.Types.ObjectId;
  eventId: mongoose.Types.ObjectId;
  studentUserId: mongoose.Types.ObjectId;
  response: InvitationResponseOption;
  declineReason: DeclineReason | '';
  declineNote: string;
  reminderRequested: boolean;
  respondedAt: Date;
  history: IEventResponseHistoryEntry[];
  createdAt: Date;
  updatedAt: Date;
}

const responseHistoryEntrySchema = new Schema<IEventResponseHistoryEntry>(
  {
    response: {
      type: String,
      enum: INVITATION_RESPONSE_OPTIONS,
      required: true,
    },
    declineReason: {
      type: String,
      enum: [...DECLINE_REASONS, ''],
      default: '',
    },
    declineNote: {
      type: String,
      default: '',
      trim: true,
      maxlength: 500,
    },
    reminderRequested: {
      type: Boolean,
      default: false,
    },
    changedAt: {
      type: Date,
      default: Date.now,
    },
  },
  {_id: false}
);

/**
 * Stores student YES / NO / MAYBE invitation responses.
 * Intentionally decoupled from Registration: a YES response NEVER creates or confirms a seat.
 */
const eventResponseSchema = new Schema<IEventResponse>(
  {
    invitationId: {
      type: Schema.Types.ObjectId,
      ref: 'EventInvitation',
      required: true,
    },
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
    response: {
      type: String,
      enum: INVITATION_RESPONSE_OPTIONS,
      required: true,
      index: true,
    },
    declineReason: {
      type: String,
      enum: [...DECLINE_REASONS, ''],
      default: '',
    },
    declineNote: {
      type: String,
      default: '',
      trim: true,
      maxlength: 500,
    },
    reminderRequested: {
      type: Boolean,
      default: false,
    },
    respondedAt: {
      type: Date,
      default: Date.now,
    },
    history: {
      type: [responseHistoryEntrySchema],
      default: [],
    },
  },
  {
    timestamps: true,
  }
);

eventResponseSchema.pre('validate', function () {
  if (this.response !== 'no') {
    if (this.declineReason) {
      this.invalidate(
        'declineReason',
        'declineReason is only allowed when response is no.'
      );
    }
    this.declineNote = '';
  }

  if (this.response !== 'maybe' && this.reminderRequested) {
    this.invalidate(
      'reminderRequested',
      'reminderRequested is only allowed when response is maybe.'
    );
  }
});

// Prevent duplicate responses per invitation or per (event, student)
eventResponseSchema.index({invitationId: 1}, {unique: true});
eventResponseSchema.index({eventId: 1, studentUserId: 1}, {unique: true});
eventResponseSchema.index({eventId: 1, response: 1});
eventResponseSchema.index({eventId: 1, declineReason: 1});
eventResponseSchema.index({studentUserId: 1, respondedAt: -1});

export const EventResponse: Model<IEventResponse> =
  mongoose.models.EventResponse ||
  mongoose.model<IEventResponse>('EventResponse', eventResponseSchema);
