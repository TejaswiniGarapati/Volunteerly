import mongoose, {Schema, type Document, type Model} from 'mongoose';
import {
  PROGRAMME_APPLICATION_STATUSES,
  type ProgrammeApplicationStatus,
} from '../utils/programmeConstants.ts';

export interface IProgrammeApplication extends Document {
  programmeId: mongoose.Types.ObjectId;
  ngoUserId: mongoose.Types.ObjectId;
  studentUserId: mongoose.Types.ObjectId;
  studentPlatformId?: string | null;
  status: ProgrammeApplicationStatus;
  motivationNote: string;
  availabilityNote: string;
  assignedResponsibilities: string;
  matchScore: number;
  matchBreakdown: {
    sectorMatch: number;
    subjectMatch: number;
    classGroupMatch: number;
    languageMatch: number;
    locationMatch: number;
    skillsMatch: number;
    availabilityMatch: number;
    experienceBonus: number;
    reasons: string[];
  };
  decisionNote: string;
  decidedByUserId?: mongoose.Types.ObjectId | null;
  decidedAt?: Date | null;
  withdrawnAt?: Date | null;
  withdrawalReason?: string;
  totalVerifiedHours: number;
  sessionsAttendedCount: number;
  createdAt: Date;
  updatedAt: Date;
}

const programmeApplicationSchema = new Schema<IProgrammeApplication>(
  {
    programmeId: {
      type: Schema.Types.ObjectId,
      ref: 'CommunityProgramme',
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
    studentPlatformId: {type: String, default: null, trim: true},
    status: {
      type: String,
      enum: PROGRAMME_APPLICATION_STATUSES,
      default: 'pending',
      index: true,
    },
    motivationNote: {type: String, default: '', trim: true, maxlength: 1000},
    availabilityNote: {type: String, default: '', trim: true, maxlength: 400},
    assignedResponsibilities: {type: String, default: '', trim: true, maxlength: 1000},
    matchScore: {type: Number, default: 0, min: 0, max: 100},
    matchBreakdown: {
      sectorMatch: {type: Number, default: 0},
      subjectMatch: {type: Number, default: 0},
      classGroupMatch: {type: Number, default: 0},
      languageMatch: {type: Number, default: 0},
      locationMatch: {type: Number, default: 0},
      skillsMatch: {type: Number, default: 0},
      availabilityMatch: {type: Number, default: 0},
      experienceBonus: {type: Number, default: 0},
      reasons: {type: [String], default: []},
    },
    decisionNote: {type: String, default: '', trim: true, maxlength: 600},
    decidedByUserId: {type: Schema.Types.ObjectId, ref: 'User', default: null},
    decidedAt: {type: Date, default: null},
    withdrawnAt: {type: Date, default: null},
    withdrawalReason: {type: String, default: '', trim: true, maxlength: 400},
    totalVerifiedHours: {type: Number, default: 0, min: 0},
    sessionsAttendedCount: {type: Number, default: 0, min: 0},
  },
  {timestamps: true}
);

programmeApplicationSchema.index({programmeId: 1, studentUserId: 1}, {unique: true});
programmeApplicationSchema.index({programmeId: 1, status: 1, matchScore: -1});

export const ProgrammeApplication: Model<IProgrammeApplication> =
  mongoose.models.ProgrammeApplication ||
  mongoose.model<IProgrammeApplication>('ProgrammeApplication', programmeApplicationSchema);
