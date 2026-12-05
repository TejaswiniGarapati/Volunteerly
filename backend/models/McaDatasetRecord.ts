import mongoose, {Schema, type Document, type Model} from 'mongoose';

export type McaRecordImportState = 'staged' | 'active' | 'superseded' | 'rolled_back';

export interface IMcaDatasetRecord extends Document {
  importId: mongoose.Types.ObjectId;
  supersededByImportId?: mongoose.Types.ObjectId | null;
  isActive: boolean;
  importState: McaRecordImportState;
  datasetDate: Date;
  datasetDateIso: string;
  sourceUrl: string;
  coverage: string;
  cin: string;
  cinNormalized: string;
  companyName: string;
  companyNameNormalized: string;
  companyStatus: string;
  companyStatusNormalized: string;
  companyCategory: string;
  companySubCategory: string;
  companyClass: string;
  incorporationDate: string;
  registeredState: string;
  registeredStateNormalized: string;
  registeredOfficeAddress: string;
  rocCode: string;
  industrialClassification: string;
  rawRecord: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

const mcaDatasetRecordSchema = new Schema<IMcaDatasetRecord>(
  {
    importId: {
      type: Schema.Types.ObjectId,
      ref: 'McaDatasetImport',
      required: true,
    },
    supersededByImportId: {
      type: Schema.Types.ObjectId,
      ref: 'McaDatasetImport',
      default: null,
    },
    isActive: {
      type: Boolean,
      default: false,
    },
    importState: {
      type: String,
      enum: ['staged', 'active', 'superseded', 'rolled_back'],
      default: 'staged',
    },
    datasetDate: {
      type: Date,
      required: true,
    },
    datasetDateIso: {
      type: String,
      required: true,
      trim: true,
    },
    sourceUrl: {
      type: String,
      required: true,
      trim: true,
    },
    coverage: {
      type: String,
      required: true,
      trim: true,
    },
    cin: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
    },
    cinNormalized: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
    },
    companyName: {
      type: String,
      required: true,
      trim: true,
    },
    companyNameNormalized: {
      type: String,
      required: true,
      trim: true,
    },
    companyStatus: {
      type: String,
      required: true,
      trim: true,
    },
    companyStatusNormalized: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },
    companyCategory: {type: String, default: '', trim: true},
    companySubCategory: {type: String, default: '', trim: true},
    companyClass: {type: String, default: '', trim: true},
    incorporationDate: {type: String, default: '', trim: true},
    registeredState: {type: String, default: '', trim: true},
    registeredStateNormalized: {type: String, default: '', trim: true, lowercase: true},
    registeredOfficeAddress: {type: String, default: '', trim: true},
    rocCode: {type: String, default: '', trim: true},
    industrialClassification: {type: String, default: '', trim: true},
    rawRecord: {type: Schema.Types.Mixed, default: {}},
  },
  {
    timestamps: true,
    collection: 'mcadatasetrecords',
  }
);

// Prevent duplicate CINs inside any staged or active import batch
mcaDatasetRecordSchema.index({importId: 1, cinNormalized: 1}, {unique: true});

// Enforce at most one active canonical record per CIN across the collection
mcaDatasetRecordSchema.index(
  {cinNormalized: 1},
  {unique: true, partialFilterExpression: {isActive: true}}
);

mcaDatasetRecordSchema.index({cinNormalized: 1, datasetDate: -1});
mcaDatasetRecordSchema.index({companyNameNormalized: 1});
mcaDatasetRecordSchema.index({registeredStateNormalized: 1, companyStatusNormalized: 1});
mcaDatasetRecordSchema.index({supersededByImportId: 1});

export const McaDatasetRecord: Model<IMcaDatasetRecord> =
  mongoose.models.McaDatasetRecord ||
  mongoose.model<IMcaDatasetRecord>('McaDatasetRecord', mcaDatasetRecordSchema);
