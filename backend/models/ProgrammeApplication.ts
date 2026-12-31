import mongoose, {Schema, type Document, type Model} from 'mongoose';
import {
  PROGRAMME_APPLICATION_STATUSES,
  PROGRAMME_DAYS_OF_WEEK,
  type ProgrammeApplicationStatus,
  type ProgrammeDayOfWeek,
} from '../utils/programmeConstants.ts';
import {
  ASSIGNMENT_STATUSES,
  SCHEDULE_MATCH_STATUSES,
  type AssignmentStatus,
  type ScheduleMatchStatus,
} from '../utils/volunteerAvailability.ts';

export interface IAssignmentHistoryEntry {
  action: 'approved' | 'days_assigned' | 'accepted' | 'declined' | 'reassigned' | 'withdrawn' | 'rejected';
  assignedDays: ProgrammeDayOfWeek[];
  actorUserId?: mongoose.Types.ObjectId | null;
  actorRole: 'ngo' | 'student' | 'admin';
  note?: string;
  createdAt: Date;
}

export interface IProgrammeApplication extends Document {
  programmeId: mongoose.Types.ObjectId;
  ngoUserId: mongoose.Types.ObjectId;
  studentUserId: mongoose.Types.ObjectId;
  studentPlatformId?: string | null;
  status: ProgrammeApplicationStatus;
  motivationNote: string;
  availabilityNote: string;
  requestedDays: ProgrammeDayOfWeek[];
  assignedDays: ProgrammeDayOfWeek[];
  scheduleMatchStatus: ScheduleMatchStatus;
  assignmentStatus: AssignmentStatus;
  assignmentNote: string;
  expectedAttendanceFrequency: string;
  assignedAt?: Date | null;
  assignmentRespondedAt?: Date | null;
  assignmentDeclineReason?: string;
  assignmentHistory: IAssignmentHistoryEntry[];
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
    frequencyMatch?: number;
    commitmentMatch?: number;
    experienceBonus: number;
    scheduleMatchStatus?: ScheduleMatchStatus;
    matchingDays?: ProgrammeDayOfWeek[];
    missingDays?: ProgrammeDayOfWeek[];
    meetsCommitment?: boolean;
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
    requestedDays: {
      type: [String],
      enum: PROGRAMME_DAYS_OF_WEEK,
      default: [],
    },
    assignedDays: {
      type: [String],
      enum: PROGRAMME_DAYS_OF_WEEK,
      default: [],
    },
    scheduleMatchStatus: {
      type: String,
      enum: SCHEDULE_MATCH_STATUSES,
      default: 'availability_missing',
      index: true,
    },
    assignmentStatus: {
      type: String,
      enum: ASSIGNMENT_STATUSES,
      default: 'none',
      index: true,
    },
    assignmentNote: {type: String, default: '', trim: true, maxlength: 600},
    expectedAttendanceFrequency: {type: String, default: '', trim: true, maxlength: 120},
    assignedAt: {type: Date, default: null},
    assignmentRespondedAt: {type: Date, default: null},
    assignmentDeclineReason: {type: String, default: '', trim: true, maxlength: 500},
    assignmentHistory: {
      type: [
        new Schema<IAssignmentHistoryEntry>(
          {
            action: {
              type: String,
              enum: ['approved', 'days_assigned', 'accepted', 'declined', 'reassigned', 'withdrawn', 'rejected'],
              required: true,
            },
            assignedDays: {type: [String], enum: PROGRAMME_DAYS_OF_WEEK, default: []},
            actorUserId: {type: Schema.Types.ObjectId, ref: 'User', default: null},
            actorRole: {type: String, enum: ['ngo', 'student', 'admin'], required: true},
            note: {type: String, default: '', trim: true, maxlength: 500},
            createdAt: {type: Date, default: Date.now},
          },
          {_id: false}
        ),
      ],
      default: [],
    },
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
      frequencyMatch: {type: Number, default: 0},
      commitmentMatch: {type: Number, default: 0},
      experienceBonus: {type: Number, default: 0},
      scheduleMatchStatus: {type: String, enum: SCHEDULE_MATCH_STATUSES, default: 'availability_missing'},
      matchingDays: {type: [String], enum: PROGRAMME_DAYS_OF_WEEK, default: []},
      missingDays: {type: [String], enum: PROGRAMME_DAYS_OF_WEEK, default: []},
      meetsCommitment: {type: Boolean, default: false},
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
