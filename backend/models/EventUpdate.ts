import mongoose, {Schema, type Document, type Model} from 'mongoose';
import {
  EVENT_UPDATE_CHANGE_TYPES,
  type EventUpdateChangeType,
} from '../utils/engagementConstants.ts';

export interface IEventUpdate extends Document {
  eventId: mongoose.Types.ObjectId;
  ngoUserId: mongoose.Types.ObjectId;
  changeType: EventUpdateChangeType;
  summary: string;
  previousValues: Record<string, unknown>;
  newValues: Record<string, unknown>;
  affectedCount: number;
  notifiedCount: number;
  createdAt: Date;
}

const eventUpdateSchema = new Schema<IEventUpdate>(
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
    changeType: {
      type: String,
      enum: EVENT_UPDATE_CHANGE_TYPES,
      required: true,
      index: true,
    },
    summary: {
      type: String,
      required: true,
      trim: true,
      minlength: [3, 'Event update summary must be at least 3 characters.'],
      maxlength: [500, 'Event update summary cannot exceed 500 characters.'],
    },
    previousValues: {
      type: Schema.Types.Mixed,
      default: {},
    },
    newValues: {
      type: Schema.Types.Mixed,
      default: {},
    },
    affectedCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    notifiedCount: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
  {
    timestamps: {createdAt: true, updatedAt: false},
  }
);

eventUpdateSchema.index({eventId: 1, createdAt: -1});
eventUpdateSchema.index({ngoUserId: 1, createdAt: -1});
eventUpdateSchema.index({changeType: 1, createdAt: -1});

export const EventUpdate: Model<IEventUpdate> =
  mongoose.models.EventUpdate ||
  mongoose.model<IEventUpdate>('EventUpdate', eventUpdateSchema);
