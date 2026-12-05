import mongoose, {Schema, type Document, type Model} from 'mongoose';

export type UserRole = 'admin' | 'ngo' | 'student';
export type AccountStatus =
  | 'pending'
  | 'more_docs_needed'
  | 'approved'
  | 'rejected'
  | 'suspended';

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
