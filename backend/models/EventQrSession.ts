import mongoose, {Schema, type Document} from 'mongoose';

export type QrSessionPurpose = 'check_in' | 'check_out';

export interface IEventQrSession extends Document {
  eventId: mongoose.Types.ObjectId;
  ngoUserId: mongoose.Types.ObjectId;
  issuedByUserId?: mongoose.Types.ObjectId | null;
  purpose: QrSessionPurpose;
  eventDayKey?: string;
  eventDayNumber?: number;
  eventTimezone?: string;
  tokenHash: string;
  nonce: string;
  validFrom: Date;
  expiresAt: Date;
  revokedAt?: Date | null;
  revokedByUserId?: mongoose.Types.ObjectId | null;
  revocationReason?: string;
  replacedSessionId?: mongoose.Types.ObjectId | null;
  usedCount: number;
  createdAt: Date;
  updatedAt: Date;
}

const eventQrSessionSchema = new Schema<IEventQrSession>(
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
    issuedByUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    purpose: {
      type: String,
      enum: ['check_in', 'check_out'],
      required: true,
    },
    eventDayKey: {
      type: String,
      trim: true,
      default: '',
      index: true,
    },
    eventDayNumber: {
      type: Number,
      default: 1,
      min: 1,
    },
    eventTimezone: {
      type: String,
      trim: true,
      default: 'Asia/Kolkata',
    },
    tokenHash: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    nonce: {
      type: String,
      required: true,
    },
    validFrom: {
      type: Date,
      required: true,
    },
    expiresAt: {
      type: Date,
      required: true,
      index: true,
    },
    revokedAt: {
      type: Date,
      default: null,
    },
    revokedByUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    revocationReason: {
      type: String,
      trim: true,
      maxlength: 300,
      default: '',
    },
    replacedSessionId: {
      type: Schema.Types.ObjectId,
      ref: 'EventQrSession',
      default: null,
    },
    usedCount: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
  {timestamps: true}
);

eventQrSessionSchema.index({eventId: 1, purpose: 1, createdAt: -1});
eventQrSessionSchema.index({eventId: 1, eventDayKey: 1, purpose: 1, createdAt: -1});
eventQrSessionSchema.index({eventDayKey: 1, createdAt: -1});

export const EventQrSession =
  (mongoose.models.EventQrSession as mongoose.Model<IEventQrSession>) ||
  mongoose.model<IEventQrSession>('EventQrSession', eventQrSessionSchema);
