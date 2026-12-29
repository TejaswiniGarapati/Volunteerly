import mongoose, {Schema, type Document} from 'mongoose';

export type ImpactVerificationStatus =
  | 'reported'
  | 'changes_requested'
  | 'verified'
  | 'rejected';

export interface IMeasurableOutcome {
  metric: string;
  value: string;
  unit: string;
}

export interface IImpactReportRevision {
  version: number;
  beneficiariesReached: number;
  activitiesSummary: string;
  measurableOutcomes: IMeasurableOutcome[];
  evidenceNotes: string;
  evidenceUrls: string[];
  submittedAt: Date;
}

export interface IImpactReviewHistoryEntry {
  fromStatus: ImpactVerificationStatus;
  toStatus: ImpactVerificationStatus;
  note: string;
  actorUserId?: mongoose.Types.ObjectId | null;
  actorPlatformId?: string | null;
  reviewedAt: Date;
}

export interface IImpactReport extends Document {
  eventId: mongoose.Types.ObjectId;
  ngoUserId: mongoose.Types.ObjectId;
  beneficiariesReached: number;
  activitiesSummary: string;
  measurableOutcomes: IMeasurableOutcome[];
  evidenceNotes: string;
  evidenceUrls: string[];
  verificationStatus: ImpactVerificationStatus;
  verificationNote?: string;
  verifiedByUserId?: mongoose.Types.ObjectId | null;
  verifiedAt?: Date | null;
  version: number;
  revisionHistory: IImpactReportRevision[];
  reviewHistory: IImpactReviewHistoryEntry[];
  createdAt: Date;
  updatedAt: Date;
}

const measurableOutcomeSchema = new Schema<IMeasurableOutcome>(
  {
    metric: {type: String, required: true, trim: true, maxlength: 100},
    value: {type: String, required: true, trim: true, maxlength: 60},
    unit: {type: String, default: '', trim: true, maxlength: 40},
  },
  {_id: false}
);

const revisionSchema = new Schema<IImpactReportRevision>(
  {
    version: {type: Number, required: true, min: 1},
    beneficiariesReached: {type: Number, default: 0, min: 0},
    activitiesSummary: {type: String, default: '', trim: true, maxlength: 2000},
    measurableOutcomes: {type: [measurableOutcomeSchema], default: []},
    evidenceNotes: {type: String, default: '', trim: true, maxlength: 1500},
    evidenceUrls: {type: [String], default: []},
    submittedAt: {type: Date, default: Date.now},
  },
  {_id: false}
);

const reviewHistorySchema = new Schema<IImpactReviewHistoryEntry>(
  {
    fromStatus: {
      type: String,
      enum: ['reported', 'changes_requested', 'verified', 'rejected'],
      required: true,
    },
    toStatus: {
      type: String,
      enum: ['reported', 'changes_requested', 'verified', 'rejected'],
      required: true,
    },
    note: {type: String, default: '', trim: true, maxlength: 500},
    actorUserId: {type: Schema.Types.ObjectId, ref: 'User', default: null},
    actorPlatformId: {type: String, default: null, trim: true},
    reviewedAt: {type: Date, default: Date.now},
  },
  {_id: false}
);

const impactReportSchema = new Schema<IImpactReport>(
  {
    eventId: {
      type: Schema.Types.ObjectId,
      ref: 'Event',
      required: true,
      unique: true,
      index: true,
    },
    ngoUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    beneficiariesReached: {type: Number, default: 0, min: 0},
    activitiesSummary: {type: String, required: true, trim: true, maxlength: 2000},
    measurableOutcomes: {type: [measurableOutcomeSchema], default: []},
    evidenceNotes: {type: String, default: '', trim: true, maxlength: 1500},
    evidenceUrls: {type: [String], default: []},
    verificationStatus: {
      type: String,
      enum: ['reported', 'changes_requested', 'verified', 'rejected'],
      default: 'reported',
      index: true,
    },
    verificationNote: {type: String, default: '', trim: true, maxlength: 500},
    verifiedByUserId: {type: Schema.Types.ObjectId, ref: 'User', default: null},
    verifiedAt: {type: Date, default: null},
    version: {type: Number, default: 1, min: 1},
    revisionHistory: {type: [revisionSchema], default: []},
    reviewHistory: {type: [reviewHistorySchema], default: []},
  },
  {timestamps: true}
);

export const ImpactReport =
  (mongoose.models.ImpactReport as mongoose.Model<IImpactReport>) ||
  mongoose.model<IImpactReport>('ImpactReport', impactReportSchema);
