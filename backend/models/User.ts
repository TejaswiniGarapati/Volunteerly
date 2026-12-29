import mongoose, {Schema, type Document, type Model} from 'mongoose';

export type UserRole = 'admin' | 'ngo' | 'student';
export type AccountStatus =
  | 'pending'
  | 'more_docs_needed'
  | 'approved'
  | 'rejected'
  | 'suspended';

export type VerificationWorkflowState =
  | 'pending'
  | 'under_review'
  | 'verified'
  | 'rejected'
  | 're_verification_required'
  | 'suspended'
  | 'revoked';

export type IdentityVerificationMethod =
  | 'none'
  | 'masked_document'
  | 'authorized_provider'
  | 'alternative_review';

export interface IProfileImageAsset {
  publicId: string;
  resourceType: string;
  format: string;
  url: string;
  thumbnailUrl: string;
  bytes: number;
  width?: number;
  height?: number;
  uploadedAt: Date;
}

export interface IIdentityVerificationMeta {
  method: IdentityVerificationMethod;
  status: VerificationWorkflowState;
  consentGiven: boolean;
  consentAt?: Date | null;
  providerReference?: string;
  maskedLast4?: string;
  verifiedAt?: Date | null;
  verifiedByAdminId?: mongoose.Types.ObjectId | null;
  notes?: string;
}

export interface IVerificationHistoryEntry {
  fromState: VerificationWorkflowState | string;
  toState: VerificationWorkflowState;
  reason: string;
  actorUserId?: mongoose.Types.ObjectId | null;
  actorRole: 'admin' | 'ngo' | 'student' | 'system';
  changedAt: Date;
}

export type ComplianceStatus =
  | 'compliant'
  | 'action_required'
  | 'pending_review'
  | 'restricted';

export interface IComplianceHistoryEntry {
  action: string;
  note: string;
  actorRole: 'admin' | 'ngo' | 'student' | 'system';
  at: Date;
}

export interface IComplianceState {
  required: boolean;
  status: ComplianceStatus;
  missingRequirements: string[];
  deadlineAt?: Date | null;
  gracePeriodDays?: number;
  declarationAccepted: boolean;
  declarationAcceptedAt?: Date | null;
  initialEmailSentAt?: Date | null;
  lastReminderSentAt?: Date | null;
  reminderCount: number;
  lastCheckedAt?: Date | null;
  history: IComplianceHistoryEntry[];
}

export interface IUser extends Document {
  email: string;
  role: UserRole;
  uniquePlatformId?: string | null;
  status: AccountStatus;
  passwordHash?: string | null;
  tempPasswordHash?: string | null;
  tempPasswordExpiresAt?: Date | null;
  tempPasswordUsed: boolean;
  mustChangePassword: boolean;
  tokenVersion: number;
  isBootstrapAdmin: boolean;
  rejectionReason?: string | null;
  additionalDocsRequestedNote?: string | null;
  resubmitTokenHash?: string | null;
  resubmitTokenExpiresAt?: Date | null;
  approvedAt?: Date | null;
  approvedByAdminId?: mongoose.Types.ObjectId | null;
  lastLoginAt?: Date | null;
  verificationState?: VerificationWorkflowState;
  verificationExpiresAt?: Date | null;
  verificationReviewedAt?: Date | null;
  verificationReviewedByAdminId?: mongoose.Types.ObjectId | null;
  verificationHistory?: IVerificationHistoryEntry[];
  identityVerification?: IIdentityVerificationMeta;
  compliance?: IComplianceState;
  profileImage?: IProfileImageAsset | null;
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new Schema<IUser>(
  {
    email: {
      type: String,
      required: [true, 'Email address is required.'],
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Please provide a valid email address.'],
    },
    role: {
      type: String,
      enum: {
        values: ['admin', 'ngo', 'student'],
        message: 'Role must be admin, ngo, or student.',
      },
      required: true,
    },
    uniquePlatformId: {
      type: String,
      default: null,
      trim: true,
    },
    status: {
      type: String,
      enum: {
        values: ['pending', 'more_docs_needed', 'approved', 'rejected', 'suspended'],
        message: 'Invalid account status.',
      },
      default: 'pending',
      index: true,
    },
    passwordHash: {
      type: String,
      default: null,
    },
    tempPasswordHash: {
      type: String,
      default: null,
    },
    tempPasswordExpiresAt: {
      type: Date,
      default: null,
    },
    tempPasswordUsed: {
      type: Boolean,
      default: false,
    },
    mustChangePassword: {
      type: Boolean,
      default: true,
    },
    tokenVersion: {
      type: Number,
      default: 0,
    },
    isBootstrapAdmin: {
      type: Boolean,
      default: false,
    },
    rejectionReason: {
      type: String,
      default: null,
      trim: true,
    },
    additionalDocsRequestedNote: {
      type: String,
      default: null,
      trim: true,
    },
    resubmitTokenHash: {
      type: String,
      default: null,
    },
    resubmitTokenExpiresAt: {
      type: Date,
      default: null,
    },
    approvedAt: {
      type: Date,
      default: null,
    },
    approvedByAdminId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    lastLoginAt: {
      type: Date,
      default: null,
    },
    verificationState: {
      type: String,
      enum: [
        'pending',
        'under_review',
        'verified',
        'rejected',
        're_verification_required',
        'suspended',
        'revoked',
      ],
      default: 'pending',
      index: true,
    },
    verificationExpiresAt: {
      type: Date,
      default: null,
      index: true,
    },
    verificationReviewedAt: {
      type: Date,
      default: null,
    },
    verificationReviewedByAdminId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    verificationHistory: {
      type: [
        new Schema<IVerificationHistoryEntry>(
          {
            fromState: {type: String, default: 'pending', trim: true},
            toState: {
              type: String,
              enum: [
                'pending',
                'under_review',
                'verified',
                'rejected',
                're_verification_required',
                'suspended',
                'revoked',
              ],
              required: true,
            },
            reason: {type: String, default: '', trim: true, maxlength: 500},
            actorUserId: {type: Schema.Types.ObjectId, ref: 'User', default: null},
            actorRole: {
              type: String,
              enum: ['admin', 'ngo', 'student', 'system'],
              default: 'system',
            },
            changedAt: {type: Date, default: Date.now},
          },
          {_id: false}
        ),
      ],
      default: [],
    },
    identityVerification: {
      type: new Schema<IIdentityVerificationMeta>(
        {
          method: {
            type: String,
            enum: ['none', 'masked_document', 'authorized_provider', 'alternative_review'],
            default: 'none',
          },
          status: {
            type: String,
            enum: [
              'pending',
              'under_review',
              'verified',
              'rejected',
              're_verification_required',
              'suspended',
              'revoked',
            ],
            default: 'pending',
          },
          consentGiven: {type: Boolean, default: false},
          consentAt: {type: Date, default: null},
          providerReference: {type: String, default: '', trim: true, maxlength: 120},
          // Only optional last-4 digits allowed; full Aadhaar numbers are strictly forbidden
          maskedLast4: {type: String, default: '', trim: true, maxlength: 4},
          verifiedAt: {type: Date, default: null},
          verifiedByAdminId: {type: Schema.Types.ObjectId, ref: 'User', default: null},
          notes: {type: String, default: '', trim: true, maxlength: 500},
        },
        {_id: false}
      ),
      default: () => ({method: 'none', status: 'pending', consentGiven: false}),
    },
    compliance: {
      type: new Schema<IComplianceState>(
        {
          required: {type: Boolean, default: false},
          status: {
            type: String,
            enum: ['compliant', 'action_required', 'pending_review', 'restricted'],
            default: 'compliant',
          },
          missingRequirements: {type: [String], default: []},
          deadlineAt: {type: Date, default: null},
          gracePeriodDays: {type: Number, default: 30, min: 1, max: 365},
          declarationAccepted: {type: Boolean, default: false},
          declarationAcceptedAt: {type: Date, default: null},
          initialEmailSentAt: {type: Date, default: null},
          lastReminderSentAt: {type: Date, default: null},
          reminderCount: {type: Number, default: 0, min: 0},
          lastCheckedAt: {type: Date, default: null},
          history: {
            type: [
              new Schema<IComplianceHistoryEntry>(
                {
                  action: {type: String, required: true, trim: true, maxlength: 100},
                  note: {type: String, default: '', trim: true, maxlength: 400},
                  actorRole: {
                    type: String,
                    enum: ['admin', 'ngo', 'student', 'system'],
                    default: 'system',
                  },
                  at: {type: Date, default: Date.now},
                },
                {_id: false}
              ),
            ],
            default: [],
          },
        },
        {_id: false}
      ),
      default: undefined,
    },
    profileImage: {
      type: new Schema<IProfileImageAsset>(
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
  },
  {
    timestamps: true,
  }
);

// Sparse unique index on uniquePlatformId when assigned
userSchema.index(
  {uniquePlatformId: 1},
  {
    unique: true,
    partialFilterExpression: {uniquePlatformId: {$type: 'string'}},
  }
);

// Atomic database-level lock guaranteeing at most ONE bootstrap admin
userSchema.index(
  {isBootstrapAdmin: 1},
  {
    unique: true,
    partialFilterExpression: {isBootstrapAdmin: true},
  }
);

userSchema.index({role: 1, status: 1});

export const User: Model<IUser> =
  mongoose.models.User || mongoose.model<IUser>('User', userSchema);
