import mongoose, {Schema, type Document, type Model} from 'mongoose';
import {
  TIMING_SLOTS,
  validateMatchingConfig,
  type MatchingConfig,
  type TimingSlot,
} from '../utils/engagementConstants.ts';

export type CreditAwardMode = 'per_event' | 'per_hour';
export type EventStatus =
  | 'draft'
  | 'published'
  | 'ongoing'
  | 'completed'
  | 'cancelled';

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
  location: string;
  isRemote: boolean;
  startDate: Date;
  endDate: Date;
  registrationDeadline: Date;
  maxVolunteers: number;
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
  if (this.status === 'published' && !this.publishedAt) {
    this.publishedAt = new Date();
  }
});

eventSchema.index({status: 1, startDate: 1});
eventSchema.index({ngoUserId: 1, status: 1, startDate: -1});
eventSchema.index({status: 1, category: 1, startDate: 1});
eventSchema.index({status: 1, isRemote: 1, startDate: 1});
eventSchema.index({status: 1, isRecruitingShortage: 1, registrationDeadline: 1});

export const Event: Model<IEvent> =
  mongoose.models.Event || mongoose.model<IEvent>('Event', eventSchema);
