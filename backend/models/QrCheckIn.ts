import mongoose, {Schema, type Document} from 'mongoose';

export type QrCheckInStatus = 'checked_in' | 'checked_out' | 'confirmed';

export interface IQrCheckIn extends Document {
  eventId: mongoose.Types.ObjectId;
  studentUserId: mongoose.Types.ObjectId;
  eventDayKey?: string;
  eventDayNumber?: number;
  checkInSessionId: mongoose.Types.ObjectId;
  checkInAt: Date;
  checkOutSessionId?: mongoose.Types.ObjectId | null;
  checkOutAt?: Date | null;
  calculatedHours: number;
  status: QrCheckInStatus;
  attendanceId?: mongoose.Types.ObjectId | null;
  confirmedAt?: Date | null;
  confirmedByNgoId?: mongoose.Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const qrCheckInSchema = new Schema<IQrCheckIn>(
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
    checkInSessionId: {
      type: Schema.Types.ObjectId,
      ref: 'EventQrSession',
      required: true,
    },
    checkInAt: {
      type: Date,
      required: true,
    },
    checkOutSessionId: {
      type: Schema.Types.ObjectId,
      ref: 'EventQrSession',
      default: null,
    },
    checkOutAt: {
      type: Date,
      default: null,
    },
    calculatedHours: {
      type: Number,
      default: 0,
      min: 0,
      max: 24,
    },
    status: {
      type: String,
      enum: ['checked_in', 'checked_out', 'confirmed'],
      default: 'checked_in',
      index: true,
    },
    attendanceId: {
      type: Schema.Types.ObjectId,
      ref: 'Attendance',
      default: null,
    },
    confirmedAt: {
      type: Date,
      default: null,
    },
    confirmedByNgoId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  {timestamps: true}
);

qrCheckInSchema.index({eventId: 1, studentUserId: 1, eventDayKey: 1}, {unique: true});
qrCheckInSchema.index({eventId: 1, eventDayKey: 1, status: 1});

export const QrCheckIn =
  (mongoose.models.QrCheckIn as mongoose.Model<IQrCheckIn>) ||
  mongoose.model<IQrCheckIn>('QrCheckIn', qrCheckInSchema);
