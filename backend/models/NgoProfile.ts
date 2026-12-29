import mongoose, {Schema, type Document, type Model} from 'mongoose';

export type NgoDocType =
  | 'registration_certificate'
  | 'tax_exemption_doc'
  | 'trust_deed'
  | 'darpan_certificate'
  | 'fcra_certificate'
  | 'masked_aadhaar'
  | 'alternative_identity_proof'
  | 'signing_authority_proof'
  | 'additional_proof';

export type NgoDocumentReviewStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'replacement_requested';

export type PrimaryNgoRegistrationType =
  | 'Section 8 Company'
  | 'Registered Society'
  | 'Registered Trust'
  | 'NGO with NGO Darpan ID'
  | 'FCRA Registered Association';

export type LegacyNgoOrganizationType =
  | 'Trust'
  | 'Society'
  | 'Non-Profit Foundation'
  | 'Community Organization'
  | 'Other';

export type NgoOrganizationType =
  | PrimaryNgoRegistrationType
  | LegacyNgoOrganizationType;

export interface INgoAdditionalRegistrations {
  darpanId?: string;
  fcraRegistrationNumber?: string;
  fcraValidUntil?: string;
  fcraCategory?: string;
}

export interface INgoPrivateDocument {
  _id: mongoose.Types.ObjectId;
  docType: NgoDocType;
  cloudinaryPublicId: string;
  resourceType: string;
  format: string;
  bytes: number;
  accessMode: 'authenticated';
  originalName: string;
  mimeType: string;
  verificationStatus?: NgoDocumentReviewStatus;
  reviewNote?: string;
  reviewedAt?: Date | null;
  reviewedByAdminId?: mongoose.Types.ObjectId | null;
  uploadedAt: Date;
}

export interface INgoProfile extends Document {
  userId: mongoose.Types.ObjectId;
  organizationName: string;
  registrationNumber: string;
  registrationNumberNormalized: string;
  organizationType: NgoOrganizationType;
  city: string;
  state: string;
  district: string;
  registrationYear: string;
  registeringAuthority: string;
  incorporationDate: string;
  additionalRegistrations: INgoAdditionalRegistrations;
  address: string;
  website: string;
  contactPersonName: string;
  contactPhone: string;
  missionStatement: string;
  authorizedSignatoryName: string;
  authorizedSignatoryDesignation: string;
  certificateIssuanceAuthorized: boolean;
  signatoryUpdatedAt?: Date | null;
  signatoryUpdatedByUserId?: mongoose.Types.ObjectId | null;
  logoImage?: {
    publicId: string;
    resourceType: string;
    format: string;
    url: string;
    thumbnailUrl: string;
    bytes: number;
    width?: number;
    height?: number;
    uploadedAt: Date;
  } | null;
  headProfileImage?: {
    publicId: string;
    resourceType: string;
    format: string;
    url: string;
    thumbnailUrl: string;
    bytes: number;
    width?: number;
    height?: number;
    uploadedAt: Date;
  } | null;
  registrationVerificationStatus?: 'pending' | 'under_review' | 'verified' | 'rejected' | 're_verification_required';
  registrationVerifiedAt?: Date | null;
  identityDetailsVerificationStatus?: 'pending' | 'under_review' | 'verified' | 'rejected' | 're_verification_required';
  identityDetailsVerifiedAt?: Date | null;
  representativeVerificationStatus?: 'pending' | 'under_review' | 'verified' | 'rejected' | 're_verification_required';
  representativeVerifiedAt?: Date | null;
  signingAuthorityVerificationStatus?: 'pending' | 'under_review' | 'verified' | 'rejected' | 're_verification_required';
  signingAuthorityVerifiedAt?: Date | null;
  signingAuthorityVerifiedByAdminId?: mongoose.Types.ObjectId | null;
  signingAuthorityProofNote?: string;
  documents: INgoPrivateDocument[];
  createdAt: Date;
  updatedAt: Date;
}

const ngoDocumentSchema = new Schema<INgoPrivateDocument>(
  {
    docType: {
      type: String,
      enum: [
        'registration_certificate',
        'tax_exemption_doc',
        'trust_deed',
        'darpan_certificate',
        'fcra_certificate',
        'masked_aadhaar',
        'alternative_identity_proof',
        'signing_authority_proof',
        'additional_proof',
      ],
      required: true,
    },
    cloudinaryPublicId: {
      type: String,
      required: true,
    },
    resourceType: {
      type: String,
      required: true,
    },
    format: {
      type: String,
      default: '',
    },
    bytes: {
      type: Number,
      required: true,
      min: 1,
    },
    accessMode: {
      type: String,
      enum: ['authenticated'],
      default: 'authenticated',
      immutable: true,
    },
    originalName: {
      type: String,
      required: true,
    },
    mimeType: {
      type: String,
      required: true,
    },
    verificationStatus: {
      type: String,
      enum: ['pending', 'approved', 'rejected', 'replacement_requested'],
      default: 'pending',
    },
    reviewNote: {
      type: String,
      default: '',
      trim: true,
      maxlength: 500,
    },
    reviewedAt: {
      type: Date,
      default: null,
    },
    reviewedByAdminId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    uploadedAt: {
      type: Date,
      default: Date.now,
    },
  },
  {_id: true}
);

const additionalRegistrationsSchema = new Schema<INgoAdditionalRegistrations>(
  {
    darpanId: {type: String, default: '', trim: true, maxlength: 60},
    fcraRegistrationNumber: {type: String, default: '', trim: true, maxlength: 60},
    fcraValidUntil: {type: String, default: '', trim: true, maxlength: 40},
    fcraCategory: {type: String, default: '', trim: true, maxlength: 120},
  },
  {_id: false}
);

const ngoProfileSchema = new Schema<INgoProfile>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
    },
    organizationName: {
      type: String,
      required: [true, 'Organization name is required.'],
      trim: true,
      minlength: [2, 'Organization name must be at least 2 characters.'],
      maxlength: [180, 'Organization name cannot exceed 180 characters.'],
    },
    registrationNumber: {
      type: String,
      required: [true, 'Government registration number is required.'],
      trim: true,
      minlength: [5, 'Registration number must be at least 5 characters.'],
      maxlength: [60, 'Registration number cannot exceed 60 characters.'],
    },
    registrationNumberNormalized: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
      unique: true,
    },
    organizationType: {
      type: String,
      enum: [
        'Section 8 Company',
        'Registered Society',
        'Registered Trust',
        'NGO with NGO Darpan ID',
        'FCRA Registered Association',
        'Trust',
        'Society',
        'Non-Profit Foundation',
        'Community Organization',
        'Other',
      ],
      required: [true, 'Organization type is required.'],
    },
    city: {
      type: String,
      required: [true, 'City is required.'],
      trim: true,
      maxlength: 100,
    },
    state: {
      type: String,
      default: '',
      trim: true,
      maxlength: 100,
    },
    district: {
      type: String,
      default: '',
      trim: true,
      maxlength: 100,
    },
    registrationYear: {
      type: String,
      default: '',
      trim: true,
      maxlength: 10,
    },
    registeringAuthority: {
      type: String,
      default: '',
      trim: true,
      maxlength: 180,
    },
    incorporationDate: {
      type: String,
      default: '',
      trim: true,
      maxlength: 40,
    },
    additionalRegistrations: {
      type: additionalRegistrationsSchema,
      default: () => ({}),
    },
    address: {
      type: String,
      required: [true, 'Registered address is required.'],
      trim: true,
      maxlength: 300,
    },
    website: {
      type: String,
      default: '',
      trim: true,
      maxlength: 200,
    },
    contactPersonName: {
      type: String,
      required: [true, 'Primary contact person name is required.'],
      trim: true,
      maxlength: 120,
    },
    contactPhone: {
      type: String,
      required: [true, 'Contact phone number is required.'],
      trim: true,
      match: [/^[0-9+\-\s()]{7,20}$/, 'Please provide a valid phone number.'],
    },
    missionStatement: {
      type: String,
      required: [true, 'Organization mission statement is required.'],
      trim: true,
      minlength: [10, 'Mission statement must be at least 10 characters.'],
      maxlength: [1000, 'Mission statement cannot exceed 1000 characters.'],
    },
    authorizedSignatoryName: {
      type: String,
      default: '',
      trim: true,
      maxlength: [120, 'Authorized signatory name cannot exceed 120 characters.'],
    },
    authorizedSignatoryDesignation: {
      type: String,
      default: '',
      trim: true,
      maxlength: [120, 'Authorized signatory designation cannot exceed 120 characters.'],
    },
    certificateIssuanceAuthorized: {
      type: Boolean,
      default: true,
    },
    signatoryUpdatedAt: {
      type: Date,
      default: null,
    },
    signatoryUpdatedByUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    logoImage: {
      type: new Schema(
        {
          publicId: {type: String, required: true, trim: true},
          resourceType: {type: String, default: 'image', trim: true},
          format: {type: String, default: '', trim: true},
          url: {type: String, required: true, trim: true},
          thumbnailUrl: {type: String, required: true, trim: true},
          bytes: {type: Number, required: true, min: 1},
          width: {type: Number, default: 0},
          height: {type: Number, default: 0},
          uploadedAt: {type: Date, default: Date.now},
        },
        {_id: false}
      ),
      default: null,
    },
    headProfileImage: {
      type: new Schema(
        {
          publicId: {type: String, required: true, trim: true},
          resourceType: {type: String, default: 'image', trim: true},
          format: {type: String, default: '', trim: true},
          url: {type: String, required: true, trim: true},
          thumbnailUrl: {type: String, required: true, trim: true},
          bytes: {type: Number, required: true, min: 1},
          width: {type: Number, default: 0},
          height: {type: Number, default: 0},
          uploadedAt: {type: Date, default: Date.now},
        },
        {_id: false}
      ),
      default: null,
    },
    registrationVerificationStatus: {
      type: String,
      enum: ['pending', 'under_review', 'verified', 'rejected', 're_verification_required'],
      default: 'pending',
    },
    registrationVerifiedAt: {type: Date, default: null},
    identityDetailsVerificationStatus: {
      type: String,
      enum: ['pending', 'under_review', 'verified', 'rejected', 're_verification_required'],
      default: 'pending',
    },
    identityDetailsVerifiedAt: {type: Date, default: null},
    representativeVerificationStatus: {
      type: String,
      enum: ['pending', 'under_review', 'verified', 'rejected', 're_verification_required'],
      default: 'pending',
    },
    representativeVerifiedAt: {type: Date, default: null},
    signingAuthorityVerificationStatus: {
      type: String,
      enum: ['pending', 'under_review', 'verified', 'rejected', 're_verification_required'],
      default: 'pending',
    },
    signingAuthorityVerifiedAt: {type: Date, default: null},
    signingAuthorityVerifiedByAdminId: {type: Schema.Types.ObjectId, ref: 'User', default: null},
    signingAuthorityProofNote: {type: String, default: '', trim: true, maxlength: 500},
    documents: {
      type: [ngoDocumentSchema],
      validate: {
        validator: (docs: INgoPrivateDocument[]) =>
          Array.isArray(docs) && docs.length >= 1,
        message: 'At least one legal supporting document is required for NGO registration.',
      },
    },
  },
  {
    timestamps: true,
  }
);

ngoProfileSchema.pre('validate', function () {
  if (this.registrationNumber) {
    this.registrationNumberNormalized = this.registrationNumber
      .trim()
      .toUpperCase()
      .replace(/\s+/g, '');
  }
});

export const NgoProfile: Model<INgoProfile> =
  mongoose.models.NgoProfile ||
  mongoose.model<INgoProfile>('NgoProfile', ngoProfileSchema);
