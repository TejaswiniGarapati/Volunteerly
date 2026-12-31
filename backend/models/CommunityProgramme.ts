import mongoose, {Schema, type Document, type Model} from 'mongoose';
import {
  INSTITUTION_TYPES,
  PROGRAMME_DAYS_OF_WEEK,
  PROGRAMME_STATUSES,
  type InstitutionType,
  type ProgrammeDayOfWeek,
  type ProgrammeStatus,
} from '../utils/programmeConstants.ts';
import {
  TEACHING_CLASS_GROUPS,
  TEACHING_EXPERIENCE_LEVELS,
  TEACHING_LANGUAGES,
  TEACHING_SUBJECTS,
  VOLUNTEERING_SECTORS,
  type TeachingClassGroup,
  type TeachingExperienceLevel,
  type TeachingLanguage,
  type TeachingSubject,
  type VolunteeringSector,
} from '../utils/volunteeringSectors.ts';
import {
  APPLICANT_CATEGORIES,
  type ApplicantCategory,
} from '../utils/applicantEligibility.ts';
import type {
  ProgrammeCommitmentPolicy,
  ProgrammeWeeklyScheduleSlot,
} from '../utils/volunteerAvailability.ts';

export interface IProgrammePermissionDocument {
  _id: mongoose.Types.ObjectId;
  cloudinaryPublicId: string;
  resourceType: string;
  format: string;
  bytes: number;
  accessMode: 'authenticated';
  originalName: string;
  mimeType: string;
  description: string;
  uploadedByUserId: mongoose.Types.ObjectId;
  uploadedAt: Date;
  verificationStatus: 'pending' | 'approved' | 'rejected' | 'replacement_requested';
  reviewNote: string;
  reviewedByAdminId?: mongoose.Types.ObjectId | null;
  reviewedAt?: Date | null;
}

export interface IProgrammeReviewHistoryEntry {
  fromStatus: ProgrammeStatus;
  toStatus: ProgrammeStatus;
  actorUserId?: mongoose.Types.ObjectId | null;
  actorRole: 'ngo' | 'admin' | 'system';
  reason: string;
  createdAt: Date;
}

export interface ICommunityProgramme extends Document {
  programmeCode: string;
  ngoUserId: mongoose.Types.ObjectId;
  ngoPlatformId?: string | null;
  name: string;
  description: string;
  sector: VolunteeringSector;
  sectorOtherDescription?: string | null;
  applicantCategory?: ApplicantCategory;
  applicantCategoryDefaulted?: boolean;
  applicantCategoryChangeHistory?: Array<{
    previousCategory: string | null;
    newCategory: ApplicantCategory;
    changedByUserId?: mongoose.Types.ObjectId | null;
    changedByRole: 'ngo' | 'admin';
    note?: string;
    changedAt: Date;
  }>;
  eligibilityRejectionCount?: number;
  objectives: string;
  // Informational only — schools/institutions are NOT platform users
  institutionType: InstitutionType;
  institutionName: string;
  location: {
    village: string;
    mandal: string;
    district: string;
    state: string;
    pincode?: string;
    addressNote?: string;
  };
  coordinatorName: string;
  coordinatorContact: string;
  involvesChildren: boolean;
  educationDetails?: {
    subjects: TeachingSubject[];
    otherSubjectDescription?: string;
    classGroups: TeachingClassGroup[];
    aggregateBeneficiaries: number;
    languagesRequired: TeachingLanguage[];
    otherLanguageDescription?: string;
    preferredExperienceLevel?: TeachingExperienceLevel | null;
    preferredQualifications?: string;
  } | null;
  requirements: {
    volunteersRequired: number;
    skillsRequired: string[];
    preferredExperience: string;
    qualificationsRequired: string;
    preferredVolunteerSectors: VolunteeringSector[];
    responsibilities: string;
    eligibilityRequirements: string;
  };
  schedule: {
    startDate: Date;
    endDate: Date;
    recurringDays: ProgrammeDayOfWeek[];
    startTime: string; // HH:MM
    endTime: string; // HH:MM
    sessionDurationMinutes: number;
    timezone: string;
    extendedUntil?: Date | null;
    weeklySchedule?: ProgrammeWeeklyScheduleSlot[];
  };
  commitmentPolicy?: ProgrammeCommitmentPolicy;
  safeguarding: {
    declarationAccepted: boolean;
    permissionObtained: boolean;
    supervisionArranged: boolean;
    childProtectionFollowed: boolean;
    noUnauthorisedContact: boolean;
    noUnnecessaryChildData: boolean;
    mediaConsentFollowed: boolean;
    declaredAt?: Date | null;
    declaredByUserId?: mongoose.Types.ObjectId | null;
    additionalNotes?: string;
    permissionDocuments: IProgrammePermissionDocument[];
  };
  status: ProgrammeStatus;
  reviewNote: string;
  reviewedByAdminId?: mongoose.Types.ObjectId | null;
  reviewedAt?: Date | null;
  submittedAt?: Date | null;
  activatedAt?: Date | null;
  pausedAt?: Date | null;
  completedAt?: Date | null;
  cancelledAt?: Date | null;
  cancellationReason?: string;
  reviewHistory: IProgrammeReviewHistoryEntry[];
  approvedVolunteerCount: number;
  totalCompletedSessions: number;
  totalVerifiedHours: number;
  opportunityNotificationsSentAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const permissionDocSchema = new Schema<IProgrammePermissionDocument>(
  {
    cloudinaryPublicId: {type: String, required: true},
    resourceType: {type: String, required: true},
    format: {type: String, default: ''},
    bytes: {type: Number, required: true, min: 1},
    accessMode: {
      type: String,
      enum: ['authenticated'],
      default: 'authenticated',
      immutable: true,
    },
    originalName: {type: String, required: true, trim: true, maxlength: 200},
    mimeType: {type: String, required: true, trim: true},
    description: {type: String, default: '', trim: true, maxlength: 240},
    uploadedByUserId: {type: Schema.Types.ObjectId, ref: 'User', required: true},
    uploadedAt: {type: Date, default: Date.now},
    verificationStatus: {
      type: String,
      enum: ['pending', 'approved', 'rejected', 'replacement_requested'],
      default: 'pending',
    },
    reviewNote: {type: String, default: '', trim: true, maxlength: 500},
    reviewedByAdminId: {type: Schema.Types.ObjectId, ref: 'User', default: null},
    reviewedAt: {type: Date, default: null},
  },
  {_id: true}
);

const reviewHistorySchema = new Schema<IProgrammeReviewHistoryEntry>(
  {
    fromStatus: {type: String, enum: PROGRAMME_STATUSES, required: true},
    toStatus: {type: String, enum: PROGRAMME_STATUSES, required: true},
    actorUserId: {type: Schema.Types.ObjectId, ref: 'User', default: null},
    actorRole: {type: String, enum: ['ngo', 'admin', 'system'], required: true},
    reason: {type: String, default: '', trim: true, maxlength: 600},
    createdAt: {type: Date, default: Date.now},
  },
  {_id: false}
);

const communityProgrammeSchema = new Schema<ICommunityProgramme>(
  {
    programmeCode: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      uppercase: true,
    },
    ngoUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    ngoPlatformId: {type: String, default: null, trim: true},
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 3,
      maxlength: 160,
    },
    description: {
      type: String,
      required: true,
      trim: true,
      minlength: 10,
      maxlength: 3000,
    },
    sector: {
      type: String,
      enum: VOLUNTEERING_SECTORS,
      required: true,
      index: true,
    },
    sectorOtherDescription: {
      type: String,
      default: null,
      trim: true,
      maxlength: 160,
    },
    applicantCategory: {
      type: String,
      enum: APPLICANT_CATEGORIES,
      default: 'both',
      index: true,
    },
    applicantCategoryDefaulted: {
      type: Boolean,
      default: true,
      index: true,
    },
    applicantCategoryChangeHistory: {
      type: [
        new Schema(
          {
            previousCategory: {type: String, default: null},
            newCategory: {type: String, enum: APPLICANT_CATEGORIES, required: true},
            changedByUserId: {type: Schema.Types.ObjectId, ref: 'User', default: null},
            changedByRole: {type: String, enum: ['ngo', 'admin'], required: true},
            note: {type: String, default: '', trim: true, maxlength: 400},
            changedAt: {type: Date, default: Date.now},
          },
          {_id: false}
        ),
      ],
      default: [],
    },
    eligibilityRejectionCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    objectives: {type: String, default: '', trim: true, maxlength: 1500},
    institutionType: {
      type: String,
      enum: INSTITUTION_TYPES,
      default: 'not_applicable',
    },
    institutionName: {type: String, default: '', trim: true, maxlength: 180},
    location: {
      village: {type: String, default: '', trim: true, maxlength: 120},
      mandal: {type: String, default: '', trim: true, maxlength: 120},
      district: {type: String, required: true, trim: true, maxlength: 120},
      state: {type: String, required: true, trim: true, maxlength: 120},
      pincode: {type: String, default: '', trim: true, maxlength: 12},
      addressNote: {type: String, default: '', trim: true, maxlength: 240},
    },
    coordinatorName: {type: String, required: true, trim: true, maxlength: 120},
    coordinatorContact: {type: String, default: '', trim: true, maxlength: 120},
    involvesChildren: {type: Boolean, default: false, index: true},
    educationDetails: {
      type: new Schema(
        {
          subjects: {type: [String], enum: TEACHING_SUBJECTS, default: []},
          otherSubjectDescription: {type: String, default: '', trim: true, maxlength: 160},
          classGroups: {type: [String], enum: TEACHING_CLASS_GROUPS, default: []},
          aggregateBeneficiaries: {type: Number, default: 0, min: 0, max: 100000},
          languagesRequired: {type: [String], enum: TEACHING_LANGUAGES, default: []},
          otherLanguageDescription: {type: String, default: '', trim: true, maxlength: 120},
          preferredExperienceLevel: {
            type: String,
            enum: [...TEACHING_EXPERIENCE_LEVELS, null],
            default: null,
          },
          preferredQualifications: {type: String, default: '', trim: true, maxlength: 400},
        },
        {_id: false}
      ),
      default: null,
    },
    requirements: {
      volunteersRequired: {type: Number, required: true, min: 1, max: 500},
      skillsRequired: {type: [String], default: []},
      preferredExperience: {type: String, default: '', trim: true, maxlength: 400},
      qualificationsRequired: {type: String, default: '', trim: true, maxlength: 400},
      preferredVolunteerSectors: {
        type: [String],
        enum: VOLUNTEERING_SECTORS,
        default: [],
      },
      responsibilities: {type: String, default: '', trim: true, maxlength: 1500},
      eligibilityRequirements: {type: String, default: '', trim: true, maxlength: 800},
    },
    schedule: {
      startDate: {type: Date, required: true},
      endDate: {type: Date, required: true},
      recurringDays: {
        type: [String],
        enum: PROGRAMME_DAYS_OF_WEEK,
        required: true,
        validate: {
          validator: (arr: string[]) => Array.isArray(arr) && arr.length >= 1,
          message: 'Select at least one recurring day.',
        },
      },
      startTime: {type: String, required: true, trim: true},
      endTime: {type: String, required: true, trim: true},
      sessionDurationMinutes: {type: Number, required: true, min: 15, max: 720},
      timezone: {type: String, default: 'Asia/Kolkata', trim: true},
      extendedUntil: {type: Date, default: null},
      weeklySchedule: {
        type: [
          new Schema<ProgrammeWeeklyScheduleSlot>(
            {
              dayOfWeek: {type: String, enum: PROGRAMME_DAYS_OF_WEEK, required: true},
              startTime: {type: String, required: true, trim: true},
              endTime: {type: String, required: true, trim: true},
              sessionDurationMinutes: {type: Number, required: true, min: 15, max: 720},
              volunteersRequired: {type: Number, required: true, min: 1, max: 500},
            },
            {_id: false}
          ),
        ],
        default: [],
      },
    },
    commitmentPolicy: {
      type: new Schema<ProgrammeCommitmentPolicy>(
        {
          mustAttendAllDays: {type: Boolean, default: false},
          allowDaySelection: {type: Boolean, default: true},
          minWeeklyDays: {type: Number, default: 1, min: 1, max: 7},
          requiredDaysPerWeek: {type: Number, default: 1, min: 1, max: 7},
          acceptFlexibleVolunteers: {type: Boolean, default: true},
        },
        {_id: false}
      ),
      default: () => ({
        mustAttendAllDays: false,
        allowDaySelection: true,
        minWeeklyDays: 1,
        requiredDaysPerWeek: 1,
        acceptFlexibleVolunteers: true,
      }),
    },
    safeguarding: {
      declarationAccepted: {type: Boolean, default: false},
      permissionObtained: {type: Boolean, default: false},
      supervisionArranged: {type: Boolean, default: false},
      childProtectionFollowed: {type: Boolean, default: false},
      noUnauthorisedContact: {type: Boolean, default: false},
      noUnnecessaryChildData: {type: Boolean, default: false},
      mediaConsentFollowed: {type: Boolean, default: false},
      declaredAt: {type: Date, default: null},
      declaredByUserId: {type: Schema.Types.ObjectId, ref: 'User', default: null},
      additionalNotes: {type: String, default: '', trim: true, maxlength: 800},
      permissionDocuments: {type: [permissionDocSchema], default: []},
    },
    status: {
      type: String,
      enum: PROGRAMME_STATUSES,
      default: 'draft',
      index: true,
    },
    reviewNote: {type: String, default: '', trim: true, maxlength: 800},
    reviewedByAdminId: {type: Schema.Types.ObjectId, ref: 'User', default: null},
    reviewedAt: {type: Date, default: null},
    submittedAt: {type: Date, default: null},
    activatedAt: {type: Date, default: null},
    pausedAt: {type: Date, default: null},
    completedAt: {type: Date, default: null},
    cancelledAt: {type: Date, default: null},
    cancellationReason: {type: String, default: '', trim: true, maxlength: 600},
    reviewHistory: {type: [reviewHistorySchema], default: []},
    approvedVolunteerCount: {type: Number, default: 0, min: 0},
    totalCompletedSessions: {type: Number, default: 0, min: 0},
    totalVerifiedHours: {type: Number, default: 0, min: 0},
    opportunityNotificationsSentAt: {type: Date, default: null},
  },
  {timestamps: true}
);

communityProgrammeSchema.index({status: 1, sector: 1, 'location.state': 1, 'location.district': 1});
communityProgrammeSchema.index({status: 1, applicantCategory: 1, sector: 1});
communityProgrammeSchema.index({ngoUserId: 1, status: 1, updatedAt: -1});

export const CommunityProgramme: Model<ICommunityProgramme> =
  mongoose.models.CommunityProgramme ||
  mongoose.model<ICommunityProgramme>('CommunityProgramme', communityProgrammeSchema);
