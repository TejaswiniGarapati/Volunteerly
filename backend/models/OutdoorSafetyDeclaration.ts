import mongoose, {Schema, type Document, type Model} from 'mongoose';
import {
  OUTDOOR_SAFETY_DISCLAIMER,
  OUTDOOR_SAFETY_POLICY_VERSION,
} from '../utils/recruitmentTimeline.ts';

export type SafetyAdminReviewStatus = 'pending' | 'approved' | 'flagged';

export interface ISafetyDeclarationResponses {
  safeVenueAndPermissions: boolean;
  safeVenueNotes: string;
  riskAssessmentAndWeather: boolean;
  riskAssessmentNotes: string;
  volunteerSupervision: boolean;
  supervisionNotes: string;
  firstAidAndEmergency: boolean;
  firstAidNotes: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  emergencyContactRole: string;
  transportationProvided: boolean;
  transportationSafety: boolean;
  transportationNotes: string;
  attendanceAndSafeDeparture: boolean;
  departureNotes: string;
  incidentReportingAndEscalation: boolean;
  incidentNotes: string;
  volunteerReleaseProcedures: boolean;
  releaseNotes: string;
}

export interface ISafetyDeclarationHistoryEntry {
  policyVersion: string;
  representativeUserId: mongoose.Types.ObjectId;
  acceptedAt: Date;
  summary: string;
}

export interface IOutdoorSafetyDeclaration extends Document {
  eventId: mongoose.Types.ObjectId;
  ngoUserId: mongoose.Types.ObjectId;
  representativeUserId: mongoose.Types.ObjectId;
  policyVersion: string;
  disclaimerText: string;
  disclaimerAcknowledged: boolean;
  declarationResponses: ISafetyDeclarationResponses;
  safetyInstructions: string;
  supportingDocumentUrls: string[];
  acceptedAt: Date;
  adminReviewStatus: SafetyAdminReviewStatus;
  adminReviewNote: string;
  adminReviewedByUserId?: mongoose.Types.ObjectId | null;
  adminReviewedAt?: Date | null;
  history: ISafetyDeclarationHistoryEntry[];
  createdAt: Date;
  updatedAt: Date;
}

const safetyResponsesSchema = new Schema<ISafetyDeclarationResponses>(
  {
    safeVenueAndPermissions: {type: Boolean, required: true},
    safeVenueNotes: {type: String, default: '', trim: true, maxlength: 500},
    riskAssessmentAndWeather: {type: Boolean, required: true},
    riskAssessmentNotes: {type: String, default: '', trim: true, maxlength: 500},
    volunteerSupervision: {type: Boolean, required: true},
    supervisionNotes: {type: String, default: '', trim: true, maxlength: 500},
    firstAidAndEmergency: {type: Boolean, required: true},
    firstAidNotes: {type: String, default: '', trim: true, maxlength: 500},
    emergencyContactName: {type: String, required: true, trim: true, maxlength: 120},
    emergencyContactPhone: {type: String, required: true, trim: true, maxlength: 30},
    emergencyContactRole: {type: String, default: 'Site Coordinator', trim: true, maxlength: 80},
    transportationProvided: {type: Boolean, default: false},
    transportationSafety: {type: Boolean, default: false},
    transportationNotes: {type: String, default: '', trim: true, maxlength: 500},
    attendanceAndSafeDeparture: {type: Boolean, required: true},
    departureNotes: {type: String, default: '', trim: true, maxlength: 500},
    incidentReportingAndEscalation: {type: Boolean, required: true},
    incidentNotes: {type: String, default: '', trim: true, maxlength: 500},
    volunteerReleaseProcedures: {type: Boolean, required: true},
    releaseNotes: {type: String, default: '', trim: true, maxlength: 500},
  },
  {_id: false}
);

const historyEntrySchema = new Schema<ISafetyDeclarationHistoryEntry>(
  {
    policyVersion: {type: String, required: true},
    representativeUserId: {type: Schema.Types.ObjectId, ref: 'User', required: true},
    acceptedAt: {type: Date, required: true},
    summary: {type: String, default: '', maxlength: 300},
  },
  {_id: false}
);

const outdoorSafetyDeclarationSchema = new Schema<IOutdoorSafetyDeclaration>(
  {
    eventId: {
      type: Schema.Types.ObjectId,
      ref: 'Event',
      required: true,
      unique: true,
    },
    ngoUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    representativeUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    policyVersion: {
      type: String,
      default: OUTDOOR_SAFETY_POLICY_VERSION,
      required: true,
    },
    disclaimerText: {
      type: String,
      default: OUTDOOR_SAFETY_DISCLAIMER,
      required: true,
    },
    disclaimerAcknowledged: {
      type: Boolean,
      required: true,
    },
    declarationResponses: {
      type: safetyResponsesSchema,
      required: true,
    },
    safetyInstructions: {
      type: String,
      default: '',
      trim: true,
      maxlength: 2500,
    },
    supportingDocumentUrls: {
      type: [String],
      default: [],
    },
    acceptedAt: {
      type: Date,
      required: true,
      default: Date.now,
    },
    adminReviewStatus: {
      type: String,
      enum: ['pending', 'approved', 'flagged'],
      default: 'pending',
      index: true,
    },
    adminReviewNote: {
      type: String,
      default: '',
      trim: true,
      maxlength: 600,
    },
    adminReviewedByUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    adminReviewedAt: {
      type: Date,
      default: null,
    },
    history: {
      type: [historyEntrySchema],
      default: [],
    },
  },
  {
    timestamps: true,
  }
);

outdoorSafetyDeclarationSchema.index({ngoUserId: 1, adminReviewStatus: 1});

export const OutdoorSafetyDeclaration: Model<IOutdoorSafetyDeclaration> =
  mongoose.models.OutdoorSafetyDeclaration ||
  mongoose.model<IOutdoorSafetyDeclaration>(
    'OutdoorSafetyDeclaration',
    outdoorSafetyDeclarationSchema
  );
