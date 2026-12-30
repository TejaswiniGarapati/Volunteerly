import mongoose, {Schema, type Document, type Model} from 'mongoose';
import {
  TIMING_SLOTS,
  validateMatchingConfig,
  type MatchingConfig,
  type TimingSlot,
} from '../utils/engagementConstants.ts';
import {
  OTHER_SECTOR_MAX_LENGTH,
  VOLUNTEERING_SECTORS,
  type SectorClassificationStatus,
  type VolunteeringSector,
} from '../utils/volunteeringSectors.ts';
import {
  APPLICANT_CATEGORIES,
  type ApplicantCategory,
} from '../utils/applicantEligibility.ts';

export type CreditAwardMode = 'per_event' | 'per_hour';
export type EventStatus =
  | 'draft'
  | 'published'
  | 'ongoing'
  | 'completed'
  | 'cancelled';

export type RecruitmentStatus =
  | 'scheduled'
  | 'open'
  | 'closed'
  | 'overflow'
  | 'underflow'
  | 'extended'
  | 'completed'
  | 'cancelled';

export type EventLifecycleStage =
  | 'draft'
  | 'published'
  | 'applications_open'
  | 'applications_closed'
  | 'selection'
  | 'ongoing'
  | 'completed'
  | 'cancelled';

export type EventAnomalySeverity = 'info' | 'warning' | 'critical';

export interface IEventAutomationAnomaly {
  code: string;
  severity: EventAnomalySeverity;
  message: string;
  entityId?: string;
  detectedAt: Date;
  resolved?: boolean;
}

export type ApplicationScheduleMode = 'enforced' | 'legacy';
export type AdminExceptionStatus = 'none' | 'pending' | 'approved' | 'rejected';
export type EventSafetyDeclarationStatus =
  | 'not_required'
  | 'pending'
  | 'accepted'
  | 'flagged'
  | 'approved';

export interface IEventEligibilityCriteria {
  departments: string[];
  yearsOfStudy: string[];
  institutions: string[];
}

export interface IEvent extends Document {
  ngoUserId: mongoose.Types.ObjectId;
  title: string;
  description: string;
  category: string;
  sector?: VolunteeringSector | null;
  sectorOtherDescription?: string | null;
  sectorClassificationStatus?: SectorClassificationStatus;
  sectorChangeHistory?: Array<{
    previousSector: string | null;
    previousOtherDescription: string | null;
    newSector: string | null;
    newOtherDescription: string | null;
    changedByUserId?: mongoose.Types.ObjectId | null;
    changedByRole: 'ngo' | 'admin';
    note?: string;
    changedAt: Date;
  }>;
  interestNotificationsSentAt?: Date | null;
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
  location: string;
  isRemote: boolean;
  startDate: Date;
  endDate: Date;
  registrationDeadline: Date;
  maxVolunteers: number;
  overflowBuffer?: number;
  minVolunteers?: number | null;
  registeredCount: number; // Tracks approved volunteer registrations only
  creditAwardMode: CreditAwardMode;
  creditsOffered: number;
  maxCreditsPerEvent: number;
  requiredSkills: string[];
  requiredQualifications: string[];
  timingSlot: TimingSlot;
  eligibilityCriteria: IEventEligibilityCriteria;
  waitlistEnabled: boolean;
  matchingConfig?: Partial<MatchingConfig> | null;
  isRecruitingShortage: boolean;
  status: EventStatus;
  publishedAt?: Date | null;
  completedAt?: Date | null;
  cancelledAt?: Date | null;
  cancellationReason?: string;
  eventTimezone: string;
  applicationOpenAt?: Date | null;
  originalApplicationCloseAt?: Date | null;
  extendedApplicationCloseAt?: Date | null;
  applicationCloseAt?: Date | null;
  applicationScheduleMode: ApplicationScheduleMode;
  recruitmentStatus: RecruitmentStatus;
  requiresAdminException: boolean;
  adminExceptionStatus: AdminExceptionStatus;
  adminExceptionReason?: string;
  adminExceptionDecisionNote?: string;
  adminExceptionRequestedAt?: Date | null;
  adminExceptionByUserId?: mongoose.Types.ObjectId | null;
  adminExceptionAt?: Date | null;
  extensionCount: number;
  adminApprovedExtensionAllowance: number;
  lastExtendedAt?: Date | null;
  shortageReportedAt?: Date | null;
  shortageResolvedAt?: Date | null;
  isOutdoor: boolean;
  safetyDeclarationStatus: EventSafetyDeclarationStatus;
  safetyInstructions?: string;
  eventCity?: string;
  eventArea?: string;
  eventPincode?: string;
  lifecycleStage?: EventLifecycleStage;
  reminder24hSentAt?: Date | null;
  feedbackRequestedAt?: Date | null;
  impactDraftGeneratedAt?: Date | null;
  nearbyNotificationsSentAt?: Date | null;
  closureCompletedAt?: Date | null;
  closureSteps?: Record<string, {status: string; completedAt?: Date | null; note?: string}>;
  automationAnomalies?: IEventAutomationAnomaly[];
  createdAt: Date;
  updatedAt: Date;
}

const eligibilityCriteriaSchema = new Schema<IEventEligibilityCriteria>(
  {
    departments: {type: [String], default: []},
    yearsOfStudy: {type: [String], default: []},
    institutions: {type: [String], default: []},
  },
  {_id: false}
);

const matchingConfigSchema = new Schema<Partial<MatchingConfig>>(
  {
    categoryWeight: {type: Number, min: 0, max: 100},
    skillsWeight: {type: Number, min: 0, max: 100},
    locationWeight: {type: Number, min: 0, max: 100},
    modeWeight: {type: Number, min: 0, max: 100},
    scheduleWeight: {type: Number, min: 0, max: 100},
    historyBonusMax: {type: Number, min: 0, max: 100},
    minMatchScore: {type: Number, min: 0, max: 100},
  },
  {_id: false}
);

const eventSchema = new Schema<IEvent>(
  {
    ngoUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: [true, 'Event title is required.'],
      trim: true,
      minlength: 4,
      maxlength: 160,
    },
    description: {
      type: String,
      required: [true, 'Event description is required.'],
      trim: true,
      minlength: 15,
      maxlength: 4000,
    },
    category: {
      type: String,
      required: [true, 'Event category is required.'],
      trim: true,
      index: true,
    },
    sector: {
      type: String,
      enum: [...VOLUNTEERING_SECTORS, null],
      default: null,
    },
    sectorOtherDescription: {
      type: String,
      default: null,
      trim: true,
      maxlength: OTHER_SECTOR_MAX_LENGTH,
    },
    sectorClassificationStatus: {
      type: String,
      enum: ['classified', 'requires_classification'],
      default: 'requires_classification',
    },
    sectorChangeHistory: {
      type: [
        new Schema(
          {
            previousSector: {type: String, default: null, trim: true, maxlength: 80},
            previousOtherDescription: {
              type: String,
              default: null,
              trim: true,
              maxlength: OTHER_SECTOR_MAX_LENGTH,
            },
            newSector: {type: String, default: null, trim: true, maxlength: 80},
            newOtherDescription: {
              type: String,
              default: null,
              trim: true,
              maxlength: OTHER_SECTOR_MAX_LENGTH,
            },
            changedByUserId: {
              type: Schema.Types.ObjectId,
              ref: 'User',
              default: null,
            },
            changedByRole: {
              type: String,
              enum: ['ngo', 'admin'],
              default: 'ngo',
            },
            note: {type: String, default: '', trim: true, maxlength: 400},
            changedAt: {type: Date, default: Date.now},
          },
          {_id: false}
        ),
      ],
      default: [],
    },
    interestNotificationsSentAt: {
      type: Date,
      default: null,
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
    location: {
      type: String,
      required: [true, 'Event location is required.'],
      trim: true,
    },
    isRemote: {
      type: Boolean,
      default: false,
    },
    startDate: {
      type: Date,
      required: true,
      index: true,
    },
    endDate: {
      type: Date,
      required: true,
    },
    registrationDeadline: {
      type: Date,
      required: true,
    },
    maxVolunteers: {
      type: Number,
      required: true,
      min: 1,
      max: 5000,
    },
    overflowBuffer: {
      type: Number,
      default: 0,
      min: 0,
      max: 2000,
    },
    minVolunteers: {
      type: Number,
      default: null,
      min: 1,
      max: 5000,
    },
    registeredCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    creditAwardMode: {
      type: String,
      enum: ['per_event', 'per_hour'],
      default: 'per_event',
      required: true,
    },
    creditsOffered: {
      type: Number,
      required: true,
      min: 1,
      max: 500,
    },
    maxCreditsPerEvent: {
      type: Number,
      required: true,
      min: 1,
      max: 1000,
    },
    requiredSkills: {
      type: [String],
      default: [],
    },
    requiredQualifications: {
      type: [String],
      default: [],
    },
    timingSlot: {
      type: String,
      enum: TIMING_SLOTS,
      default: 'flexible',
    },
    eligibilityCriteria: {
      type: eligibilityCriteriaSchema,
      default: () => ({departments: [], yearsOfStudy: [], institutions: []}),
    },
    waitlistEnabled: {
      type: Boolean,
      default: true,
    },
    matchingConfig: {
      type: matchingConfigSchema,
      default: null,
    },
    isRecruitingShortage: {
      type: Boolean,
      default: false,
      index: true,
    },
    status: {
      type: String,
      enum: ['draft', 'published', 'ongoing', 'completed', 'cancelled'],
      default: 'published',
      index: true,
    },
    publishedAt: {
      type: Date,
      default: null,
    },
    completedAt: {
      type: Date,
      default: null,
    },
    cancelledAt: {
      type: Date,
      default: null,
    },
    cancellationReason: {
      type: String,
      default: '',
      trim: true,
      maxlength: 500,
    },
    eventTimezone: {
      type: String,
      default: 'Asia/Kolkata',
      trim: true,
      maxlength: 64,
    },
    applicationOpenAt: {
      type: Date,
      default: null,
      index: true,
    },
    originalApplicationCloseAt: {
      type: Date,
      default: null,
    },
    extendedApplicationCloseAt: {
      type: Date,
      default: null,
    },
    applicationCloseAt: {
      type: Date,
      default: null,
      index: true,
    },
    applicationScheduleMode: {
      type: String,
      enum: ['enforced', 'legacy'],
      default: 'enforced',
    },
    recruitmentStatus: {
      type: String,
      enum: [
        'scheduled',
        'open',
        'closed',
        'overflow',
        'underflow',
        'extended',
        'completed',
        'cancelled',
      ],
      default: 'open',
      index: true,
    },
    requiresAdminException: {
      type: Boolean,
      default: false,
      index: true,
    },
    adminExceptionStatus: {
      type: String,
      enum: ['none', 'pending', 'approved', 'rejected'],
      default: 'none',
      index: true,
    },
    adminExceptionReason: {
      type: String,
      default: '',
      trim: true,
      maxlength: 600,
    },
    adminExceptionDecisionNote: {
      type: String,
      default: '',
      trim: true,
      maxlength: 600,
    },
    adminExceptionRequestedAt: {
      type: Date,
      default: null,
    },
    adminExceptionByUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    adminExceptionAt: {
      type: Date,
      default: null,
    },
    extensionCount: {
      type: Number,
      default: 0,
      min: 0,
      max: 20,
    },
    adminApprovedExtensionAllowance: {
      type: Number,
      default: 0,
      min: 0,
      max: 20,
    },
    lastExtendedAt: {
      type: Date,
      default: null,
    },
    shortageReportedAt: {
      type: Date,
      default: null,
    },
    shortageResolvedAt: {
      type: Date,
      default: null,
    },
    isOutdoor: {
      type: Boolean,
      default: false,
      index: true,
    },
    safetyDeclarationStatus: {
      type: String,
      enum: ['not_required', 'pending', 'accepted', 'flagged', 'approved'],
      default: 'not_required',
      index: true,
    },
    safetyInstructions: {
      type: String,
      default: '',
      trim: true,
      maxlength: 2500,
    },
    eventCity: {
      type: String,
      default: '',
      trim: true,
      maxlength: 80,
    },
    eventArea: {
      type: String,
      default: '',
      trim: true,
      maxlength: 120,
    },
    eventPincode: {
      type: String,
      default: '',
      trim: true,
      maxlength: 12,
    },
    lifecycleStage: {
      type: String,
      enum: [
        'draft',
        'published',
        'applications_open',
        'applications_closed',
        'selection',
        'ongoing',
        'completed',
        'cancelled',
      ],
      default: 'draft',
      index: true,
    },
    reminder24hSentAt: {
      type: Date,
      default: null,
    },
    feedbackRequestedAt: {
      type: Date,
      default: null,
    },
    impactDraftGeneratedAt: {
      type: Date,
      default: null,
    },
    nearbyNotificationsSentAt: {
      type: Date,
      default: null,
    },
    closureCompletedAt: {
      type: Date,
      default: null,
    },
    closureSteps: {
      type: Schema.Types.Mixed,
      default: {},
    },
    automationAnomalies: {
      type: [
        new Schema<IEventAutomationAnomaly>(
          {
            code: {type: String, required: true, trim: true, maxlength: 80},
            severity: {
              type: String,
              enum: ['info', 'warning', 'critical'],
              default: 'warning',
            },
            message: {type: String, required: true, trim: true, maxlength: 400},
            entityId: {type: String, default: '', trim: true, maxlength: 80},
            detectedAt: {type: Date, default: Date.now},
            resolved: {type: Boolean, default: false},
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

eventSchema.pre('validate', function () {
  if (this.startDate && this.endDate && this.endDate.getTime() <= this.startDate.getTime()) {
    this.invalidate('endDate', 'Event end date must be after the start date.');
  }
  if (
    this.registrationDeadline &&
    this.endDate &&
    this.registrationDeadline.getTime() > this.endDate.getTime()
  ) {
    this.invalidate(
      'registrationDeadline',
      'Registration deadline cannot be after the event end date.'
    );
  }
  if (
    this.originalApplicationCloseAt &&
    this.endDate &&
    this.originalApplicationCloseAt.getTime() > this.endDate.getTime()
  ) {
    this.invalidate(
      'originalApplicationCloseAt',
      'Original application closing date cannot be after the event end date.'
    );
  }
  if (
    this.extendedApplicationCloseAt &&
    this.endDate &&
    this.extendedApplicationCloseAt.getTime() > this.endDate.getTime()
  ) {
    this.invalidate(
      'extendedApplicationCloseAt',
      'Extended application closing date cannot be after the event end date.'
    );
  }
  if (
    typeof this.minVolunteers === 'number' &&
    typeof this.maxVolunteers === 'number' &&
    this.minVolunteers > this.maxVolunteers
  ) {
    this.invalidate(
      'minVolunteers',
      'minVolunteers cannot exceed maxVolunteers.'
    );
  }
  if (
    typeof this.registeredCount === 'number' &&
    typeof this.maxVolunteers === 'number' &&
    this.registeredCount > this.maxVolunteers
  ) {
    this.invalidate(
      'registeredCount',
      'Approved volunteer count cannot exceed maxVolunteers.'
    );
  }
  if (
    typeof this.creditsOffered === 'number' &&
    typeof this.maxCreditsPerEvent === 'number' &&
    this.maxCreditsPerEvent < this.creditsOffered
  ) {
    this.invalidate(
      'maxCreditsPerEvent',
      'maxCreditsPerEvent cannot be less than creditsOffered.'
    );
  }
  if (this.matchingConfig) {
    const configCheck = validateMatchingConfig(this.matchingConfig);
    if (!configCheck.valid) {
      this.invalidate('matchingConfig', configCheck.error || 'Invalid matchingConfig.');
    }
  }
  if (this.sector) {
    this.sectorClassificationStatus = 'classified';
    if (this.sector !== 'Other') {
      this.sectorOtherDescription = null;
    }
  } else {
    this.sectorClassificationStatus = 'requires_classification';
    this.sectorOtherDescription = null;
  }
  if (this.status === 'published' && !this.publishedAt) {
    this.publishedAt = new Date();
  }
});

eventSchema.index({status: 1, startDate: 1});
eventSchema.index({ngoUserId: 1, status: 1, startDate: -1});
eventSchema.index({status: 1, category: 1, startDate: 1});
eventSchema.index({status: 1, sector: 1, startDate: 1});
eventSchema.index({status: 1, applicantCategory: 1, startDate: 1});
eventSchema.index({sectorClassificationStatus: 1, status: 1});
eventSchema.index({status: 1, isRemote: 1, startDate: 1});
eventSchema.index({status: 1, isRecruitingShortage: 1, registrationDeadline: 1});
eventSchema.index({status: 1, recruitmentStatus: 1, applicationCloseAt: 1});
eventSchema.index({adminExceptionStatus: 1, startDate: 1});

export const Event: Model<IEvent> =
  mongoose.models.Event || mongoose.model<IEvent>('Event', eventSchema);
