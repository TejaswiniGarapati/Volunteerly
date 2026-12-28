import mongoose, {Schema, type Document, type Model} from 'mongoose';

export type AttendanceStatus = 'present' | 'absent' | 'excused';
export type AttendanceVerificationStatus = 'marked' | 'verified';

export interface IAttendanceDailyRecord {
  eventDayKey: string;
  eventDayNumber: number;
  hoursServed: number;
  status: AttendanceStatus;
  checkInAt?: Date | null;
  checkOutAt?: Date | null;
  qrSessionId?: mongoose.Types.ObjectId | null;
  verifiedAt?: Date | null;
}

export interface IAttendance extends Document {
  eventId: mongoose.Types.ObjectId;
  studentUserId: mongoose.Types.ObjectId;
  markedByNgoId: mongoose.Types.ObjectId;
  status: AttendanceStatus;
  hoursServed: number;
  notes: string;
  markedAt: Date;
  verificationStatus: AttendanceVerificationStatus;
  verifiedByNgoId?: mongoose.Types.ObjectId | null;
  verifiedAt?: Date | null;
  verificationNotes?: string;
  checkInMethod?: 'manual' | 'qr';
  checkInAt?: Date | null;
  checkOutAt?: Date | null;
  qrSessionId?: mongoose.Types.ObjectId | null;
  dailyRecords?: IAttendanceDailyRecord[];
  attendedDaysCount?: number;
  lastEventDayKey?: string;
  createdAt: Date;
  updatedAt: Date;
}

const attendanceDailyRecordSchema = new Schema<IAttendanceDailyRecord>(
  {
    eventDayKey: {type: String, required: true, trim: true},
    eventDayNumber: {type: Number, required: true, min: 1},
    hoursServed: {type: Number, required: true, min: 0, max: 24, default: 0},
    status: {
      type: String,
      enum: ['present', 'absent', 'excused'],
      default: 'present',
    },
    checkInAt: {type: Date, default: null},
    checkOutAt: {type: Date, default: null},
    qrSessionId: {type: Schema.Types.ObjectId, ref: 'EventQrSession', default: null},
    verifiedAt: {type: Date, default: null},
  },
  {_id: false}
);

const attendanceSchema = new Schema<IAttendance>(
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
    markedByNgoId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    status: {
      type: String,
      enum: ['present', 'absent', 'excused'],
      required: true,
    },
    hoursServed: {
      type: Number,
      required: true,
      min: 0,
      max: 200,
      default: 0,
    },
    notes: {
      type: String,
      default: '',
      trim: true,
      maxlength: 500,
    },
    markedAt: {
      type: Date,
      default: Date.now,
    },
    verificationStatus: {
      type: String,
      enum: ['marked', 'verified'],
      default: 'marked',
      index: true,
    },
    verifiedByNgoId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    verifiedAt: {
      type: Date,
      default: null,
    },
    verificationNotes: {
      type: String,
      default: '',
      trim: true,
      maxlength: 500,
    },
    checkInMethod: {
      type: String,
      enum: ['manual', 'qr'],
      default: 'manual',
    },
    checkInAt: {
      type: Date,
      default: null,
    },
    checkOutAt: {
      type: Date,
      default: null,
    },
    qrSessionId: {
      type: Schema.Types.ObjectId,
      ref: 'EventQrSession',
      default: null,
    },
    dailyRecords: {
      type: [attendanceDailyRecordSchema],
      default: [],
    },
    attendedDaysCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    lastEventDayKey: {
      type: String,
      trim: true,
      default: '',
    },
  },
  {
    timestamps: true,
  }
);

attendanceSchema.pre('validate', function () {
  if (this.status === 'present') {
    if (!Number.isFinite(this.hoursServed) || this.hoursServed <= 0) {
      this.invalidate(
        'hoursServed',
        'Present attendance requires hoursServed greater than 0.'
      );
    }
  } else if (typeof this.hoursServed === 'number' && this.hoursServed > 0) {
    this.invalidate(
      'hoursServed',
      'hoursServed must be 0 when attendance status is absent or excused.'
    );
  }

  if (this.verificationStatus === 'verified' && !this.verifiedAt) {
    this.verifiedAt = new Date();
  }
});

attendanceSchema.index({eventId: 1, studentUserId: 1}, {unique: true});

export const Attendance: Model<IAttendance> =
  mongoose.models.Attendance ||
  mongoose.model<IAttendance>('Attendance', attendanceSchema);
