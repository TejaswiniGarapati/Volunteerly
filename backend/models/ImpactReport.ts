import mongoose, {Schema, type Document} from 'mongoose';

export type ImpactVerificationStatus = 'reported' | 'verified' | 'rejected';

export interface IMeasurableOutcome {
  metric: string;
  value: string;
  unit: string;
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
      enum: ['reported', 'verified', 'rejected'],
      default: 'reported',
      index: true,
    },
    verificationNote: {type: String, default: '', trim: true, maxlength: 500},
    verifiedByUserId: {type: Schema.Types.ObjectId, ref: 'User', default: null},
    verifiedAt: {type: Date, default: null},
  },
  {timestamps: true}
);

export const ImpactReport =
  (mongoose.models.ImpactReport as mongoose.Model<IImpactReport>) ||
  mongoose.model<IImpactReport>('ImpactReport', impactReportSchema);
