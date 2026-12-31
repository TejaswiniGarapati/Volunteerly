import mongoose, {Schema, type Document, type Model} from 'mongoose';
import {
  PROGRAMME_DAYS_OF_WEEK,
  PROGRAMME_SESSION_STATUSES,
  type ProgrammeDayOfWeek,
  type ProgrammeSessionStatus,
} from '../utils/programmeConstants.ts';

export interface ISessionAbsenceReport {
  studentUserId: mongoose.Types.ObjectId;
  reason: string;
  reportedByUserId: mongoose.Types.ObjectId;
  reportedAt: Date;
}

export interface IProgrammeSession extends Document {
  programmeId: mongoose.Types.ObjectId;
  ngoUserId: mongoose.Types.ObjectId;
  sessionNumber: number;
  sessionDateKey: string; // YYYY-MM-DD in programme timezone
  dayOfWeek: ProgrammeDayOfWeek;
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  durationMinutes: number;
  startAt: Date;
  endAt: Date;
  timezone: string;
  volunteersRequired?: number;
  status: ProgrammeSessionStatus;
  assignedVolunteerIds: mongoose.Types.ObjectId[];
  activityReport: string;
  progressObservations: string;
  replacementNeededCount: number;
  replacementNote: string;
  cancellationReason: string;
  cancelledAt?: Date | null;
  rescheduledFrom?: {
    sessionDateKey: string;
    startTime: string;
    endTime: string;
    startAt: Date;
    endAt: Date;
    reason: string;
    changedAt: Date;
    changedByUserId: mongoose.Types.ObjectId;
  } | null;
  scheduleChangeHistory?: Array<{
    previousDateKey: string;
    previousStartTime: string;
    previousEndTime: string;
    newDateKey: string;
    newStartTime: string;
    newEndTime: string;
    reason: string;
    changedAt: Date;
    changedByUserId: mongoose.Types.ObjectId;
  }>;
  absences: ISessionAbsenceReport[];
  completedAt?: Date | null;
  completedByUserId?: mongoose.Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const absenceSchema = new Schema<ISessionAbsenceReport>(
  {
    studentUserId: {type: Schema.Types.ObjectId, ref: 'User', required: true},
    reason: {type: String, default: '', trim: true, maxlength: 400},
    reportedByUserId: {type: Schema.Types.ObjectId, ref: 'User', required: true},
    reportedAt: {type: Date, default: Date.now},
  },
  {_id: false}
);

const programmeSessionSchema = new Schema<IProgrammeSession>(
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
    sessionNumber: {type: Number, required: true, min: 1},
    sessionDateKey: {type: String, required: true, trim: true},
    dayOfWeek: {type: String, enum: PROGRAMME_DAYS_OF_WEEK, required: true},
    startTime: {type: String, required: true, trim: true},
    endTime: {type: String, required: true, trim: true},
    durationMinutes: {type: Number, required: true, min: 15, max: 720},
    startAt: {type: Date, required: true, index: true},
    endAt: {type: Date, required: true},
    timezone: {type: String, default: 'Asia/Kolkata', trim: true},
    volunteersRequired: {type: Number, default: 1, min: 1, max: 500},
    status: {
      type: String,
      enum: PROGRAMME_SESSION_STATUSES,
      default: 'scheduled',
      index: true,
    },
    assignedVolunteerIds: {
      type: [Schema.Types.ObjectId],
      ref: 'User',
      default: [],
    },
    activityReport: {type: String, default: '', trim: true, maxlength: 2000},
    progressObservations: {type: String, default: '', trim: true, maxlength: 1500},
    replacementNeededCount: {type: Number, default: 0, min: 0, max: 200},
    replacementNote: {type: String, default: '', trim: true, maxlength: 400},
    cancellationReason: {type: String, default: '', trim: true, maxlength: 500},
    cancelledAt: {type: Date, default: null},
    rescheduledFrom: {
      type: new Schema(
        {
          sessionDateKey: {type: String, required: true},
          startTime: {type: String, required: true},
          endTime: {type: String, required: true},
          startAt: {type: Date, required: true},
          endAt: {type: Date, required: true},
          reason: {type: String, default: '', maxlength: 500},
          changedAt: {type: Date, default: Date.now},
          changedByUserId: {type: Schema.Types.ObjectId, ref: 'User', required: true},
        },
        {_id: false}
      ),
      default: null,
    },
    scheduleChangeHistory: {
      type: [
        new Schema(
          {
            previousDateKey: {type: String, required: true},
            previousStartTime: {type: String, required: true},
            previousEndTime: {type: String, required: true},
            newDateKey: {type: String, required: true},
            newStartTime: {type: String, required: true},
            newEndTime: {type: String, required: true},
            reason: {type: String, default: '', maxlength: 500},
            changedAt: {type: Date, default: Date.now},
            changedByUserId: {type: Schema.Types.ObjectId, ref: 'User', required: true},
          },
          {_id: false}
        ),
      ],
      default: [],
    },
    absences: {type: [absenceSchema], default: []},
    completedAt: {type: Date, default: null},
    completedByUserId: {type: Schema.Types.ObjectId, ref: 'User', default: null},
  },
  {timestamps: true}
);

programmeSessionSchema.index(
  {programmeId: 1, sessionDateKey: 1, startTime: 1},
  {unique: true}
);
programmeSessionSchema.index({programmeId: 1, startAt: 1});
programmeSessionSchema.index({assignedVolunteerIds: 1, startAt: 1});

export const ProgrammeSession: Model<IProgrammeSession> =
  mongoose.models.ProgrammeSession ||
  mongoose.model<IProgrammeSession>('ProgrammeSession', programmeSessionSchema);
