import mongoose, {Schema, type Document, type Model} from 'mongoose';
import {
  EDUCATION_CLASSIFICATIONS,
  MAX_GRADUATION_YEAR,
  MIN_GRADUATION_YEAR,
  type EducationClassification,
  type GraduationReviewStatus,
} from '../utils/graduationClassification.ts';

export type StudentDocType =
  | 'college_id_card'
  | 'bonafide_certificate'
  | 'letter_of_conduct'
  | 'masked_aadhaar'
  | 'alternative_identity_proof'
  | 'additional_proof';

export type DocumentReviewStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'replacement_requested';

export interface IPrivateDocument {
  _id: mongoose.Types.ObjectId;
  docType: StudentDocType;
  cloudinaryPublicId: string;
  resourceType: string;
  format: string;
  bytes: number;
  accessMode: 'authenticated';
  originalName: string;
  mimeType: string;
  verificationStatus?: DocumentReviewStatus;
  reviewNote?: string;
  reviewedAt?: Date | null;
  reviewedByAdminId?: mongoose.Types.ObjectId | null;
  uploadedAt: Date;
}

export interface IStudentProfile extends Document {
  userId: mongoose.Types.ObjectId;
  fullName: string;
  phone: string;
  institution: string;
  institutionNormalized: string;
  department: string;
  yearOfStudy: string;
  studentRollNumber: string;
  rollNumberNormalized: string;
  skills: string[];
  bio: string;
  documents: IPrivateDocument[];
  totalCredits: number;
  portfolioPublic?: boolean;
  portfolioSlug?: string;
  portfolioHeadline?: string;
  portfolioShowSkills?: boolean;
  portfolioShowCertificates?: boolean;
  portfolioShowEvents?: boolean;
  portfolioShowBadges?: boolean;
  profileImage?: {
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
  collegeVerificationStatus?: 'pending' | 'under_review' | 'verified' | 'rejected' | 're_verification_required';
  collegeVerifiedAt?: Date | null;
  graduationMonth?: number | null;
  graduationYear?: number | null;
  educationClassification?: EducationClassification;
  classificationUpdatedAt?: Date | null;
  graduationReviewStatus?: GraduationReviewStatus;
  graduationChangeHistory?: Array<{
    previousMonth: number | null;
    previousYear: number | null;
    newMonth: number | null;
    newYear: number | null;
    previousClassification: EducationClassification;
    newClassification: EducationClassification;
    changedByUserId?: mongoose.Types.ObjectId | null;
    source: 'registration' | 'student_update' | 'scheduler' | 'admin_review' | 'admin_correction';
    note?: string;
    changedAt: Date;
  }>;
  createdAt: Date;
  updatedAt: Date;
}

const studentDocumentSchema = new Schema<IPrivateDocument>(
  {
    docType: {
      type: String,
      enum: [
        'college_id_card',
        'bonafide_certificate',
        'letter_of_conduct',
        'masked_aadhaar',
        'alternative_identity_proof',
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

const studentProfileSchema = new Schema<IStudentProfile>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
    },
    fullName: {
      type: String,
      required: [true, 'Full name is required.'],
      trim: true,
      minlength: [2, 'Full name must be at least 2 characters.'],
      maxlength: [120, 'Full name cannot exceed 120 characters.'],
    },
    phone: {
      type: String,
      required: [true, 'Phone number is required.'],
      trim: true,
      match: [/^[0-9+\-\s()]{7,20}$/, 'Please provide a valid phone number.'],
    },
    institution: {
      type: String,
      required: [true, 'College or university name is required.'],
      trim: true,
      minlength: [2, 'Institution name is too short.'],
      maxlength: [180, 'Institution name cannot exceed 180 characters.'],
    },
    institutionNormalized: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    department: {
      type: String,
      required: [true, 'Department is required.'],
      trim: true,
      maxlength: [120, 'Department cannot exceed 120 characters.'],
    },
    yearOfStudy: {
      type: String,
      required: [true, 'Year of study is required.'],
      trim: true,
      maxlength: [40, 'Year of study cannot exceed 40 characters.'],
    },
    studentRollNumber: {
      type: String,
      required: [true, 'Official college roll number is required.'],
      trim: true,
      minlength: [2, 'College roll number must be at least 2 characters.'],
      maxlength: [50, 'College roll number cannot exceed 50 characters.'],
    },
    rollNumberNormalized: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
    },
    skills: {
      type: [String],
      default: [],
    },
    bio: {
      type: String,
      default: '',
      trim: true,
      maxlength: 600,
    },
    documents: {
      type: [studentDocumentSchema],
      validate: {
        validator: (docs: IPrivateDocument[]) => Array.isArray(docs) && docs.length >= 1,
        message: 'Required proof documents (College ID/Bonafide/LOC and Masked Aadhaar or alternative proof) must be uploaded.',
      },
    },
    totalCredits: {
      type: Number,
      default: 0,
      min: 0,
    },
    portfolioPublic: {
      type: Boolean,
      default: false,
    },
    portfolioSlug: {
      type: String,
      trim: true,
      lowercase: true,
      sparse: true,
      unique: true,
      match: [/^[a-z0-9](?:[a-z0-9-]{1,78}[a-z0-9])$/, 'Invalid portfolio slug.'],
    },
    portfolioHeadline: {
      type: String,
      default: '',
      trim: true,
      maxlength: 140,
    },
    portfolioShowSkills: {type: Boolean, default: true},
    portfolioShowCertificates: {type: Boolean, default: true},
    portfolioShowEvents: {type: Boolean, default: true},
    portfolioShowBadges: {type: Boolean, default: true},
    profileImage: {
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
    collegeVerificationStatus: {
      type: String,
      enum: ['pending', 'under_review', 'verified', 'rejected', 're_verification_required'],
      default: 'pending',
    },
    collegeVerifiedAt: {type: Date, default: null},
    graduationMonth: {
      type: Number,
      default: null,
      min: [1, 'Graduation month must be between 1 and 12.'],
      max: [12, 'Graduation month must be between 1 and 12.'],
    },
    graduationYear: {
      type: Number,
      default: null,
      min: [MIN_GRADUATION_YEAR, `Graduation year must be at least ${MIN_GRADUATION_YEAR}.`],
      max: [MAX_GRADUATION_YEAR, `Graduation year cannot exceed ${MAX_GRADUATION_YEAR}.`],
    },
    educationClassification: {
      type: String,
      enum: EDUCATION_CLASSIFICATIONS,
      default: 'pending_graduation_info',
    },
    classificationUpdatedAt: {type: Date, default: null},
    graduationReviewStatus: {
      type: String,
      enum: ['none', 'pending_review', 'approved', 'rejected'],
      default: 'none',
    },
    graduationChangeHistory: {
      type: [
        new Schema(
          {
            previousMonth: {type: Number, default: null},
            previousYear: {type: Number, default: null},
            newMonth: {type: Number, default: null},
            newYear: {type: Number, default: null},
            previousClassification: {
              type: String,
              enum: EDUCATION_CLASSIFICATIONS,
              default: 'pending_graduation_info',
            },
            newClassification: {
              type: String,
              enum: EDUCATION_CLASSIFICATIONS,
              default: 'pending_graduation_info',
            },
            changedByUserId: {
              type: Schema.Types.ObjectId,
              ref: 'User',
              default: null,
            },
            source: {
              type: String,
              enum: ['registration', 'student_update', 'scheduler', 'admin_review', 'admin_correction'],
              required: true,
            },
            note: {type: String, default: '', trim: true, maxlength: 400},
            changedAt: {type: Date, default: Date.now},
          },
          {_id: false}
        ),
      ],
      default: [],
    },
  },
  {
    timestamps: true,
  }
);

studentProfileSchema.pre('validate', function () {
  if (this.institution) {
    this.institutionNormalized = this.institution.trim().toLowerCase().replace(/\s+/g, ' ');
  }
  if (this.studentRollNumber) {
    this.rollNumberNormalized = this.studentRollNumber.trim().toUpperCase().replace(/\s+/g, '');
  }
});

// Prevent duplicate student roll numbers within the same institution
studentProfileSchema.index(
  {institutionNormalized: 1, rollNumberNormalized: 1},
  {unique: true}
);
studentProfileSchema.index({educationClassification: 1, graduationYear: 1, graduationMonth: 1});
studentProfileSchema.index({graduationReviewStatus: 1, updatedAt: -1});

export const StudentProfile: Model<IStudentProfile> =
  mongoose.models.StudentProfile ||
  mongoose.model<IStudentProfile>('StudentProfile', studentProfileSchema);
