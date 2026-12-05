import mongoose, {Schema, type Document, type Model} from 'mongoose';

export type McaDatasetFileFormat = 'csv' | 'json';

export type McaDatasetImportStatus =
  | 'staging'
  | 'validating'
  | 'active'
  | 'superseded'
  | 'failed'
  | 'rolled_back';

export interface IMcaImportValidationError {
  rowNumber: number;
  cin: string;
  reason: string;
}

export interface IMcaDatasetImport extends Document {
  sourceUrl: string;
  sourceLabel: string;
  fileName: string;
  fileFormat: McaDatasetFileFormat;
  fileSizeBytes: number;
  fileSha256: string;
  datasetDate: Date;
  datasetDateIso: string;
  downloadedAt: Date;
  importedAt: Date;
  coverage: string;
  coverageNormalized: string;
  status: McaDatasetImportStatus;
  isActiveSnapshot: boolean;
  recordCount: number;
  insertedCount: number;
  updatedCount: number;
  skippedOlderCount: number;
  rejectedCount: number;
  duplicateCount: number;
  validationErrors: IMcaImportValidationError[];
  errorSummary: string;
  rolledBackAt?: Date | null;
  rolledBackByAdminId?: mongoose.Types.ObjectId | null;
  uploadedByAdminId: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const validationErrorSampleSchema = new Schema<IMcaImportValidationError>(
  {
    rowNumber: {type: Number, required: true},
    cin: {type: String, default: ''},
    reason: {type: String, required: true, maxlength: 300},
  },
  {_id: false}
);

const mcaDatasetImportSchema = new Schema<IMcaDatasetImport>(
  {
    sourceUrl: {
      type: String,
      required: [true, 'Official dataset source URL is required.'],
      trim: true,
      maxlength: 500,
    },
    sourceLabel: {
      type: String,
      default: 'Official MCA Company Master Data Snapshot',
      trim: true,
      maxlength: 250,
    },
    fileName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 255,
    },
    fileFormat: {
      type: String,
      enum: ['csv', 'json'],
      required: true,
    },
    fileSizeBytes: {
      type: Number,
      required: true,
      min: 1,
    },
    fileSha256: {
      type: String,
      required: true,
      trim: true,
    },
    datasetDate: {
      type: Date,
      required: [true, 'Official dataset date is required.'],
    },
    datasetDateIso: {
      type: String,
      required: true,
      trim: true,
    },
    downloadedAt: {
      type: Date,
      required: [true, 'Dataset download timestamp is required.'],
    },
    importedAt: {
      type: Date,
      default: Date.now,
    },
    coverage: {
      type: String,
      required: [true, 'Dataset coverage (e.g. All India or State name) is required.'],
      trim: true,
      maxlength: 160,
    },
    coverageNormalized: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },
    status: {
      type: String,
      enum: ['staging', 'validating', 'active', 'superseded', 'failed', 'rolled_back'],
      default: 'staging',
    },
    isActiveSnapshot: {
      type: Boolean,
      default: false,
    },
    recordCount: {type: Number, default: 0, min: 0},
    insertedCount: {type: Number, default: 0, min: 0},
    updatedCount: {type: Number, default: 0, min: 0},
    skippedOlderCount: {type: Number, default: 0, min: 0},
    rejectedCount: {type: Number, default: 0, min: 0},
    duplicateCount: {type: Number, default: 0, min: 0},
    validationErrors: {
      type: [validationErrorSampleSchema],
      default: [],
    },
    errorSummary: {
      type: String,
      default: '',
      maxlength: 1000,
    },
    rolledBackAt: {
      type: Date,
      default: null,
    },
    rolledBackByAdminId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    uploadedByAdminId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
  },
  {
    timestamps: true,
    collection: 'mcadatasetimports',
  }
);

mcaDatasetImportSchema.index({status: 1, datasetDate: -1});
mcaDatasetImportSchema.index({importedAt: -1});
mcaDatasetImportSchema.index({fileSha256: 1, datasetDateIso: 1});

export const McaDatasetImport: Model<IMcaDatasetImport> =
  mongoose.models.McaDatasetImport ||
  mongoose.model<IMcaDatasetImport>('McaDatasetImport', mcaDatasetImportSchema);
