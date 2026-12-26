import mongoose, {Schema, type Document} from 'mongoose';

export type QrSessionPurpose = 'check_in' | 'check_out';

export interface IEventQrSession extends Document {
  eventId: mongoose.Types.ObjectId;
  ngoUserId: mongoose.Types.ObjectId;
  purpose: QrSessionPurpose;
  tokenHash: string;
  nonce: string;
  validFrom: Date;
  expiresAt: Date;
  revokedAt?: Date | null;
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
    purpose: {
      type: String,
      enum: ['check_in', 'check_out'],
      required: true,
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
    usedCount: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
  {timestamps: true}
);

eventQrSessionSchema.index({eventId: 1, purpose: 1, createdAt: -1});

export const EventQrSession =
  (mongoose.models.EventQrSession as mongoose.Model<IEventQrSession>) ||
  mongoose.model<IEventQrSession>('EventQrSession', eventQrSessionSchema);
