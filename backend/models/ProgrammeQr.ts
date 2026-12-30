import mongoose, {Schema, type Document, type Model} from 'mongoose';

export type ProgrammeQrPurpose = 'check_in' | 'check_out';

export interface IProgrammeQrSession extends Document {
  programmeId: mongoose.Types.ObjectId;
  programmeSessionId: mongoose.Types.ObjectId;
  ngoUserId: mongoose.Types.ObjectId;
  issuedByUserId: mongoose.Types.ObjectId;
  purpose: ProgrammeQrPurpose;
  sessionDateKey: string;
  timezone: string;
  tokenHash: string;
  nonce: string;
  validFrom: Date;
  expiresAt: Date;
  revokedAt?: Date | null;
  revokedByUserId?: mongoose.Types.ObjectId | null;
  revocationReason: string;
  usedCount: number;
  createdAt: Date;
  updatedAt: Date;
}

const programmeQrSessionSchema = new Schema<IProgrammeQrSession>(
  {
    programmeId: {
      type: Schema.Types.ObjectId,
      ref: 'CommunityProgramme',
      required: true,
      index: true,
    },
    programmeSessionId: {
      type: Schema.Types.ObjectId,
      ref: 'ProgrammeSession',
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
      required: true,
    },
    purpose: {
      type: String,
      enum: ['check_in', 'check_out'],
      required: true,
    },
    sessionDateKey: {type: String, required: true, trim: true},
    timezone: {type: String, default: 'Asia/Kolkata', trim: true},
    tokenHash: {type: String, required: true, unique: true, index: true},
    nonce: {type: String, required: true},
    validFrom: {type: Date, required: true},
    expiresAt: {type: Date, required: true, index: true},
    revokedAt: {type: Date, default: null},
    revokedByUserId: {type: Schema.Types.ObjectId, ref: 'User', default: null},
    revocationReason: {type: String, default: '', trim: true, maxlength: 300},
    usedCount: {type: Number, default: 0, min: 0},
  },
  {timestamps: true}
);

programmeQrSessionSchema.index({programmeSessionId: 1, purpose: 1, createdAt: -1});

export const ProgrammeQrSession: Model<IProgrammeQrSession> =
  mongoose.models.ProgrammeQrSession ||
  mongoose.model<IProgrammeQrSession>('ProgrammeQrSession', programmeQrSessionSchema);

export type ProgrammeQrCheckInStatus = 'checked_in' | 'checked_out' | 'confirmed';

export interface IProgrammeQrCheckIn extends Document {
  programmeId: mongoose.Types.ObjectId;
  programmeSessionId: mongoose.Types.ObjectId;
  studentUserId: mongoose.Types.ObjectId;
  studentPlatformId?: string | null;
  sessionDateKey: string;
  checkInSessionId: mongoose.Types.ObjectId;
  checkInAt: Date;
  checkOutSessionId?: mongoose.Types.ObjectId | null;
  checkOutAt?: Date | null;
  calculatedHours: number;
  hoursAppliedToTotals: boolean;
  status: ProgrammeQrCheckInStatus;
  flaggedIrregularity?: string;
  confirmedAt?: Date | null;
  confirmedByNgoId?: mongoose.Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const programmeQrCheckInSchema = new Schema<IProgrammeQrCheckIn>(
  {
    programmeId: {
      type: Schema.Types.ObjectId,
      ref: 'CommunityProgramme',
      required: true,
      index: true,
    },
    programmeSessionId: {
      type: Schema.Types.ObjectId,
      ref: 'ProgrammeSession',
      required: true,
      index: true,
    },
    studentUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    studentPlatformId: {type: String, default: null, trim: true},
    sessionDateKey: {type: String, required: true, trim: true},
    checkInSessionId: {
      type: Schema.Types.ObjectId,
      ref: 'ProgrammeQrSession',
      required: true,
    },
    checkInAt: {type: Date, required: true},
    checkOutSessionId: {
      type: Schema.Types.ObjectId,
      ref: 'ProgrammeQrSession',
      default: null,
    },
    checkOutAt: {type: Date, default: null},
    calculatedHours: {type: Number, default: 0, min: 0, max: 16},
    hoursAppliedToTotals: {type: Boolean, default: false},
    status: {
      type: String,
      enum: ['checked_in', 'checked_out', 'confirmed'],
      default: 'checked_in',
      index: true,
    },
    flaggedIrregularity: {type: String, default: '', trim: true, maxlength: 400},
    confirmedAt: {type: Date, default: null},
    confirmedByNgoId: {type: Schema.Types.ObjectId, ref: 'User', default: null},
  },
  {timestamps: true}
);

programmeQrCheckInSchema.index(
  {programmeSessionId: 1, studentUserId: 1},
  {unique: true}
);
programmeQrCheckInSchema.index({programmeId: 1, studentUserId: 1, status: 1});

export const ProgrammeQrCheckIn: Model<IProgrammeQrCheckIn> =
  mongoose.models.ProgrammeQrCheckIn ||
  mongoose.model<IProgrammeQrCheckIn>('ProgrammeQrCheckIn', programmeQrCheckInSchema);
