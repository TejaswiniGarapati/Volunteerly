import mongoose, {Schema, type Document, type Model} from 'mongoose';
import {
  PROGRAMME_REPORT_STATUSES,
  SAFEGUARDING_INCIDENT_STATUSES,
  type ProgrammeReportStatus,
  type SafeguardingIncidentStatus,
} from '../utils/programmeConstants.ts';

export interface IProgrammeReportRevision {
  version: number;
  periodLabel: string;
  sessionsScheduled: number;
  sessionsCompleted: number;
  volunteerParticipationCount: number;
  verifiedVolunteerHours: number;
  aggregateBeneficiaries: number;
  activitiesCovered: string;
  attendanceConsistencyPercent: number;
  challengesFaced: string;
  achievements: string;
  educationObservations: string;
  nextPeriodObjectives: string;
  evidenceNotes: string;
  submittedAt: Date;
}

export interface IProgrammeReportReviewEntry {
  fromStatus: ProgrammeReportStatus;
  toStatus: ProgrammeReportStatus;
  note: string;
  actorUserId: mongoose.Types.ObjectId;
  actorPlatformId?: string | null;
  reviewedAt: Date;
}

export interface IProgrammeReport extends Document {
  programmeId: mongoose.Types.ObjectId;
  ngoUserId: mongoose.Types.ObjectId;
  periodLabel: string;
  periodStart: Date;
  periodEnd: Date;
  sessionsScheduled: number;
  sessionsCompleted: number;
  volunteerParticipationCount: number;
  verifiedVolunteerHours: number;
  aggregateBeneficiaries: number;
  activitiesCovered: string;
  attendanceConsistencyPercent: number;
  challengesFaced: string;
  achievements: string;
  educationObservations: string;
  learningOutcomeEvidenceNote: string;
  nextPeriodObjectives: string;
  evidenceNotes: string;
  verificationStatus: ProgrammeReportStatus;
  verificationNote: string;
  verifiedByUserId?: mongoose.Types.ObjectId | null;
  verifiedAt?: Date | null;
  version: number;
  revisionHistory: IProgrammeReportRevision[];
  reviewHistory: IProgrammeReportReviewEntry[];
  createdAt: Date;
  updatedAt: Date;
}

const reportRevisionSchema = new Schema<IProgrammeReportRevision>(
  {
    version: {type: Number, required: true, min: 1},
    periodLabel: {type: String, default: '', trim: true, maxlength: 100},
    sessionsScheduled: {type: Number, default: 0, min: 0},
    sessionsCompleted: {type: Number, default: 0, min: 0},
    volunteerParticipationCount: {type: Number, default: 0, min: 0},
    verifiedVolunteerHours: {type: Number, default: 0, min: 0},
    aggregateBeneficiaries: {type: Number, default: 0, min: 0},
    activitiesCovered: {type: String, default: '', trim: true, maxlength: 2000},
    attendanceConsistencyPercent: {type: Number, default: 0, min: 0, max: 100},
    challengesFaced: {type: String, default: '', trim: true, maxlength: 1200},
    achievements: {type: String, default: '', trim: true, maxlength: 1200},
    educationObservations: {type: String, default: '', trim: true, maxlength: 1200},
    nextPeriodObjectives: {type: String, default: '', trim: true, maxlength: 1200},
    evidenceNotes: {type: String, default: '', trim: true, maxlength: 1200},
    submittedAt: {type: Date, default: Date.now},
  },
  {_id: false}
);

const reportReviewSchema = new Schema<IProgrammeReportReviewEntry>(
  {
    fromStatus: {type: String, enum: PROGRAMME_REPORT_STATUSES, required: true},
    toStatus: {type: String, enum: PROGRAMME_REPORT_STATUSES, required: true},
    note: {type: String, default: '', trim: true, maxlength: 600},
    actorUserId: {type: Schema.Types.ObjectId, ref: 'User', required: true},
    actorPlatformId: {type: String, default: null, trim: true},
    reviewedAt: {type: Date, default: Date.now},
  },
  {_id: false}
);

const programmeReportSchema = new Schema<IProgrammeReport>(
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
    periodLabel: {type: String, required: true, trim: true, maxlength: 100},
    periodStart: {type: Date, required: true},
    periodEnd: {type: Date, required: true},
    sessionsScheduled: {type: Number, default: 0, min: 0},
    sessionsCompleted: {type: Number, default: 0, min: 0},
    volunteerParticipationCount: {type: Number, default: 0, min: 0},
    verifiedVolunteerHours: {type: Number, default: 0, min: 0},
    aggregateBeneficiaries: {type: Number, default: 0, min: 0},
    activitiesCovered: {type: String, required: true, trim: true, maxlength: 2000},
    attendanceConsistencyPercent: {type: Number, default: 0, min: 0, max: 100},
    challengesFaced: {type: String, default: '', trim: true, maxlength: 1200},
    achievements: {type: String, default: '', trim: true, maxlength: 1200},
    educationObservations: {type: String, default: '', trim: true, maxlength: 1200},
    learningOutcomeEvidenceNote: {type: String, default: '', trim: true, maxlength: 800},
    nextPeriodObjectives: {type: String, default: '', trim: true, maxlength: 1200},
    evidenceNotes: {type: String, default: '', trim: true, maxlength: 1200},
    verificationStatus: {
      type: String,
      enum: PROGRAMME_REPORT_STATUSES,
      default: 'ngo_reported',
      index: true,
    },
    verificationNote: {type: String, default: '', trim: true, maxlength: 600},
    verifiedByUserId: {type: Schema.Types.ObjectId, ref: 'User', default: null},
    verifiedAt: {type: Date, default: null},
    version: {type: Number, default: 1, min: 1},
    revisionHistory: {type: [reportRevisionSchema], default: []},
    reviewHistory: {type: [reportReviewSchema], default: []},
  },
  {timestamps: true}
);

programmeReportSchema.index({programmeId: 1, periodStart: -1});

export const ProgrammeReport: Model<IProgrammeReport> =
  mongoose.models.ProgrammeReport ||
  mongoose.model<IProgrammeReport>('ProgrammeReport', programmeReportSchema);

export interface ISafeguardingIncident extends Document {
  programmeId: mongoose.Types.ObjectId;
  programmeSessionId?: mongoose.Types.ObjectId | null;
  reportedByUserId: mongoose.Types.ObjectId;
  reportedByRole: 'student' | 'ngo' | 'admin';
  category:
    | 'safeguarding_concern'
    | 'supervision_gap'
    | 'unauthorized_contact'
    | 'media_consent_issue'
    | 'attendance_irregularity'
    | 'complaint'
    | 'other';
  severity: 'low' | 'medium' | 'high' | 'critical';
  summary: string;
  details: string;
  status: SafeguardingIncidentStatus;
  resolutionNote: string;
  assignedAdminId?: mongoose.Types.ObjectId | null;
  resolvedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const safeguardingIncidentSchema = new Schema<ISafeguardingIncident>(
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
      default: null,
    },
    reportedByUserId: {type: Schema.Types.ObjectId, ref: 'User', required: true},
    reportedByRole: {type: String, enum: ['student', 'ngo', 'admin'], required: true},
    category: {
      type: String,
      enum: [
        'safeguarding_concern',
        'supervision_gap',
        'unauthorized_contact',
        'media_consent_issue',
        'attendance_irregularity',
        'complaint',
        'other',
      ],
      default: 'safeguarding_concern',
    },
    severity: {
      type: String,
      enum: ['low', 'medium', 'high', 'critical'],
      default: 'medium',
      index: true,
    },
    summary: {type: String, required: true, trim: true, maxlength: 200},
    details: {type: String, required: true, trim: true, maxlength: 2000},
    status: {
      type: String,
      enum: SAFEGUARDING_INCIDENT_STATUSES,
      default: 'open',
      index: true,
    },
    resolutionNote: {type: String, default: '', trim: true, maxlength: 1000},
    assignedAdminId: {type: Schema.Types.ObjectId, ref: 'User', default: null},
    resolvedAt: {type: Date, default: null},
  },
  {timestamps: true}
);

safeguardingIncidentSchema.index({status: 1, severity: -1, createdAt: -1});

export const SafeguardingIncident: Model<ISafeguardingIncident> =
  mongoose.models.SafeguardingIncident ||
  mongoose.model<ISafeguardingIncident>('SafeguardingIncident', safeguardingIncidentSchema);
