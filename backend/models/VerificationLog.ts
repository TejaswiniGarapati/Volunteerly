import mongoose, {Schema, type Document, type Model} from 'mongoose';

export type VerificationSource =
  | 'Automated Pre-Check'
  | 'MCA'
  | 'MCA (data.gov.in Dataset)'
  | 'MCA (Imported Official Dataset)'
  | 'NGO Darpan'
  | 'Andhra Pradesh IGRS Registry'
  | 'State Registrar of Societies'
  | 'Trust Registry / Sub-Registrar'
  | 'Charity Commissioner'
  | 'MHA FCRA Online'
  | 'Other';

export type VerificationResult =
  | 'pending_review'
  | 'verified'
  | 'discrepancy_found'
  | 'additional_docs_requested'
  | 'rejected'
  | 'source_unavailable'
  | 'access_required';

export type StandardVerificationStatus =
  | 'VERIFIED_MATCH'
  | 'MISMATCH'
  | 'SOURCE_UNAVAILABLE'
  | 'MANUAL_VERIFICATION_REQUIRED';

export type VerificationOrigin =
  | 'live_api'
  | 'periodically_updated_dataset'
  | 'imported_dataset_snapshot'
  | 'manual_admin_review'
  | 'demo_sample'
  | 'none';

export type VerificationMode =
  | 'automated_dataset'
  | 'imported_dataset_snapshot'
  | 'automated_precheck'
  | 'source_access_required'
  | 'manual_fallback';

export type VerificationSourceType =
  | 'live_api'
  | 'periodically_updated_dataset'
  | 'imported_dataset_snapshot'
  | 'live_api_unavailable'
  | 'internal_precheck'
  | 'manual_fallback';

export type OfficialQueryStatus =
  | 'matched'
  | 'partial_mismatch'
  | 'mismatch'
  | 'not_found'
  | 'invalid_cin'
  | 'invalid_identifier'
  | 'auth_failed'
  | 'rate_limited'
  | 'source_unavailable'
  | 'not_configured'
  | 'access_required';

export type FieldComparisonStatus =
  | 'match'
  | 'partial_match'
  | 'mismatch'
  | 'not_provided'
  | 'info_only';

export interface IOfficialFieldComparison {
  field: string;
  label: string;
  submittedValue: string;
  retrievedValue: string;
  status: FieldComparisonStatus;
  notes: string;
}

export interface IOfficialRetrievedRecord {
  cin: string;
  companyName: string;
  companyStatus: string;
  companyCategory: string;
  companySubCategory: string;
  companyClass: string;
  incorporationDate: string;
  registeredState: string;
  registeredOfficeAddress: string;
  rocCode: string;
  industrialClassification: string;
  rawFields: Record<string, unknown> | null;
}

export interface IOfficialQueryDetails {
  queryStatus: OfficialQueryStatus;
  httpStatus: number | null;
  resourceId: string;
  datasetTitle: string;
  datasetUpdatedAt: string;
  datasetCoverage?: string;
  snapshotAgeDays?: number | null;
  importId?: string;
  message: string;
  retrievedRecord: IOfficialRetrievedRecord | null;
  comparisons: IOfficialFieldComparison[];
}

export interface IAutomatedChecks {
  regFormatValid: boolean;
  duplicateRegFound: boolean;
  docsUploadedValid: boolean;
  notes: string;
  checkedAt: Date;
}

export interface IVerificationLog extends Document {
  ngoUserId: mongoose.Types.ObjectId;
  ngoProfileId: mongoose.Types.ObjectId;
  registrationNumber: string;
  searchedIdentifier: string;
  verificationSource: VerificationSource;
  verificationMode: VerificationMode;
  sourceType: VerificationSourceType;
  verificationOrigin: VerificationOrigin;
  isLiveVerification: boolean;
  isDemoData?: boolean;
  sourceLabel: string;
  officialSourceUrl: string;
  sourceLastUpdatedAt: string;
  referenceDetails: string;
  supportingEvidence: string;
  errorDetailsSafe: string;
  automatedChecks: IAutomatedChecks;
  retrievedAt?: Date | null;
  officialQuery?: IOfficialQueryDetails | null;
  dateChecked: Date;
  verificationResult: VerificationResult;
  standardStatus?: StandardVerificationStatus | null;
  adminRemarks: string;
  checkedByAdminId?: mongoose.Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const fieldComparisonSchema = new Schema<IOfficialFieldComparison>(
  {
    field: {type: String, required: true},
    label: {type: String, required: true},
    submittedValue: {type: String, default: ''},
    retrievedValue: {type: String, default: ''},
    status: {
      type: String,
      enum: ['match', 'partial_match', 'mismatch', 'not_provided', 'info_only'],
      required: true,
    },
    notes: {type: String, default: ''},
  },
  {_id: false}
);

const retrievedRecordSchema = new Schema<IOfficialRetrievedRecord>(
  {
    cin: {type: String, default: ''},
    companyName: {type: String, default: ''},
    companyStatus: {type: String, default: ''},
    companyCategory: {type: String, default: ''},
    companySubCategory: {type: String, default: ''},
    companyClass: {type: String, default: ''},
    incorporationDate: {type: String, default: ''},
    registeredState: {type: String, default: ''},
    registeredOfficeAddress: {type: String, default: ''},
    rocCode: {type: String, default: ''},
    industrialClassification: {type: String, default: ''},
    rawFields: {type: Schema.Types.Mixed, default: null},
  },
  {_id: false}
);

const officialQuerySchema = new Schema<IOfficialQueryDetails>(
  {
    queryStatus: {
      type: String,
      enum: [
        'matched',
        'partial_mismatch',
        'mismatch',
        'not_found',
        'invalid_cin',
        'invalid_identifier',
        'auth_failed',
        'rate_limited',
        'source_unavailable',
        'not_configured',
        'access_required',
      ],
      required: true,
    },
    httpStatus: {type: Number, default: null},
    resourceId: {type: String, default: ''},
    datasetTitle: {type: String, default: ''},
    datasetUpdatedAt: {type: String, default: ''},
    datasetCoverage: {type: String, default: ''},
    snapshotAgeDays: {type: Number, default: null},
    importId: {type: String, default: ''},
    message: {type: String, default: ''},
    retrievedRecord: {type: retrievedRecordSchema, default: null},
    comparisons: {type: [fieldComparisonSchema], default: []},
  },
  {_id: false}
);

const verificationLogSchema = new Schema<IVerificationLog>(
  {
    ngoUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    ngoProfileId: {
      type: Schema.Types.ObjectId,
      ref: 'NgoProfile',
      required: true,
      index: true,
    },
    registrationNumber: {
      type: String,
      required: [true, 'Registration number is required in verification logs.'],
      trim: true,
    },
    searchedIdentifier: {
      type: String,
      default: '',
      trim: true,
    },
    verificationSource: {
      type: String,
      enum: {
        values: [
          'Automated Pre-Check',
          'MCA',
          'MCA (data.gov.in Dataset)',
          'MCA (Imported Official Dataset)',
          'NGO Darpan',
          'Andhra Pradesh IGRS Registry',
          'State Registrar of Societies',
          'Trust Registry / Sub-Registrar',
          'Charity Commissioner',
          'MHA FCRA Online',
          'Other',
        ],
        message: 'Invalid official verification source.',
      },
      required: true,
    },
    verificationMode: {
      type: String,
      enum: [
        'automated_dataset',
        'imported_dataset_snapshot',
        'automated_precheck',
        'source_access_required',
        'manual_fallback',
      ],
      default: 'automated_precheck',
    },
    sourceType: {
      type: String,
      enum: [
        'live_api',
        'periodically_updated_dataset',
        'imported_dataset_snapshot',
        'live_api_unavailable',
        'internal_precheck',
        'manual_fallback',
      ],
      default: 'internal_precheck',
    },
    verificationOrigin: {
      type: String,
      enum: [
        'live_api',
        'periodically_updated_dataset',
        'imported_dataset_snapshot',
        'manual_admin_review',
        'demo_sample',
        'none',
      ],
      default: 'none',
    },
    isLiveVerification: {
      type: Boolean,
      default: false,
    },
    isDemoData: {
      type: Boolean,
      default: false,
    },
    sourceLabel: {
      type: String,
      default: '',
      trim: true,
      maxlength: 300,
    },
    officialSourceUrl: {
      type: String,
      default: '',
      trim: true,
      maxlength: 400,
    },
    sourceLastUpdatedAt: {
      type: String,
      default: '',
      trim: true,
      maxlength: 120,
    },
    referenceDetails: {
      type: String,
      default: '',
      trim: true,
      maxlength: 500,
    },
    supportingEvidence: {
      type: String,
      default: '',
      trim: true,
      maxlength: 1000,
    },
    errorDetailsSafe: {
      type: String,
      default: '',
      trim: true,
      maxlength: 500,
    },
    automatedChecks: {
      regFormatValid: {type: Boolean, required: true},
      duplicateRegFound: {type: Boolean, required: true},
      docsUploadedValid: {type: Boolean, required: true},
      notes: {type: String, default: ''},
      checkedAt: {type: Date, required: true, default: Date.now},
    },
    retrievedAt: {
      type: Date,
      default: null,
    },
    officialQuery: {
      type: officialQuerySchema,
      default: null,
    },
    dateChecked: {
      type: Date,
      required: true,
      default: Date.now,
    },
    verificationResult: {
      type: String,
      enum: {
        values: [
          'pending_review',
          'verified',
          'discrepancy_found',
          'additional_docs_requested',
          'rejected',
          'source_unavailable',
          'access_required',
        ],
        message: 'Invalid verification result.',
      },
      required: true,
      index: true,
    },
    standardStatus: {
      type: String,
      enum: [
        'VERIFIED_MATCH',
        'MISMATCH',
        'SOURCE_UNAVAILABLE',
        'MANUAL_VERIFICATION_REQUIRED',
        null,
      ],
      default: null,
    },
    adminRemarks: {
      type: String,
      default: '',
      trim: true,
      maxlength: 1000,
    },
    checkedByAdminId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

verificationLogSchema.index({ngoUserId: 1, createdAt: -1});

export const VerificationLog: Model<IVerificationLog> =
  mongoose.models.VerificationLog ||
  mongoose.model<IVerificationLog>('VerificationLog', verificationLogSchema);
