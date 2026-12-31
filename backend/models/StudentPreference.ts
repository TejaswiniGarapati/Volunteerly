import mongoose, {Schema, type Document, type Model} from 'mongoose';
import {
  DAYS_OF_WEEK,
  DEFAULT_QUIET_HOURS,
  NOTIFICATION_FREQUENCIES,
  TIMING_SLOTS,
  VOLUNTEERING_CATEGORIES,
  VOLUNTEERING_MODES,
  clampCategoryAffinity,
  validateQuietHoursConfig,
  type DayOfWeek,
  type NotificationFrequency,
  type QuietHoursConfig,
  type TimingSlot,
  type VolunteeringCategory,
  type VolunteeringMode,
} from '../utils/engagementConstants.ts';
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
  AVAILABILITY_VALIDITY_TYPES,
  PROGRAMME_DAYS_OF_WEEK,
  VOLUNTEER_COMMITMENTS,
  VOLUNTEER_FREQUENCIES,
  type WeeklyAvailabilityConfig,
} from '../utils/volunteerAvailability.ts';

export interface ITeachingPreferences {
  subjects: TeachingSubject[];
  otherSubjectDescription?: string;
  classGroups: TeachingClassGroup[];
  experienceLevel: TeachingExperienceLevel | null;
  preferredLanguages: TeachingLanguage[];
  otherLanguageDescription?: string;
  additionalDetails?: string;
  selfDeclared: boolean;
  reviewStatus?: 'none' | 'pending_review' | 'reviewed';
  updatedAt?: Date | null;
}

export interface INotificationPreferences {
  frequency: NotificationFrequency;
  pausePromotional: boolean;
  emailEnabled: boolean;
  pushEnabled?: boolean;
  nearbyEventsEnabled?: boolean;
  nearbyRadiusKm?: number;
  opportunityNotificationsEnabled?: boolean;
  mutedCategories?: string[];
  quietHours: QuietHoursConfig;
}

export interface IStudentPreference extends Document {
  studentUserId: mongoose.Types.ObjectId;
  preferredCategories: VolunteeringCategory[];
  interestedSectors: VolunteeringSector[];
  sectorOtherDescription?: string | null;
  teachingPreferences?: ITeachingPreferences | null;
  skills: string[];
  qualifications: string[];
  preferredLocations: string[];
  preferredDays: DayOfWeek[];
  preferredTimings: TimingSlot[];
  weeklyAvailability?: WeeklyAvailabilityConfig | null;
  volunteeringMode: VolunteeringMode;
  allowMaybeReminders: boolean;
  homeCity?: string;
  homeArea?: string;
  homePincode?: string;
  maxTravelDistanceKm?: number | null;
  notificationPreferences: INotificationPreferences;
  pushSubscription?: {
    endpoint: string;
    keys?: {p256dh?: string; auth?: string};
    updatedAt: Date;
  } | null;
  categoryAffinities: Map<string, number>;
  lastDigestSentAt?: Date | null;
  resetAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const quietHoursSchema = new Schema<QuietHoursConfig>(
  {
    enabled: {type: Boolean, default: DEFAULT_QUIET_HOURS.enabled},
    startHour: {
      type: Number,
      default: DEFAULT_QUIET_HOURS.startHour,
      min: 0,
      max: 23,
    },
    endHour: {
      type: Number,
      default: DEFAULT_QUIET_HOURS.endHour,
      min: 0,
      max: 23,
    },
    timezone: {
      type: String,
      default: DEFAULT_QUIET_HOURS.timezone,
      trim: true,
      maxlength: 64,
    },
  },
  {_id: false}
);

const notificationPreferencesSchema = new Schema<INotificationPreferences>(
  {
    frequency: {
      type: String,
      enum: NOTIFICATION_FREQUENCIES,
      default: 'immediate',
    },
    pausePromotional: {
      type: Boolean,
      default: false,
    },
    emailEnabled: {
      type: Boolean,
      default: true,
    },
    pushEnabled: {
      type: Boolean,
      default: false,
    },
    nearbyEventsEnabled: {
      type: Boolean,
      default: true,
    },
    nearbyRadiusKm: {
      type: Number,
      default: 25,
      min: 1,
      max: 500,
    },
    opportunityNotificationsEnabled: {
      type: Boolean,
      default: true,
    },
    mutedCategories: {
      type: [String],
      default: [],
    },
    quietHours: {
      type: quietHoursSchema,
      default: () => ({...DEFAULT_QUIET_HOURS}),
    },
  },
  {_id: false}
);

const studentPreferenceSchema = new Schema<IStudentPreference>(
  {
    studentUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
    },
    preferredCategories: {
      type: [String],
      enum: VOLUNTEERING_CATEGORIES,
      default: [],
      validate: {
        validator: (items: string[]) => Array.isArray(items) && items.length <= 10,
        message: 'Cannot select more than 10 volunteering categories.',
      },
    },
    interestedSectors: {
      type: [String],
      enum: VOLUNTEERING_SECTORS,
      default: [],
      validate: {
        validator: (items: string[]) =>
          Array.isArray(items) && items.length <= VOLUNTEERING_SECTORS.length,
        message: `Cannot select more than ${VOLUNTEERING_SECTORS.length} volunteering sectors.`,
      },
    },
    sectorOtherDescription: {
      type: String,
      default: null,
      trim: true,
      maxlength: 160,
    },
    teachingPreferences: {
      type: new Schema<ITeachingPreferences>(
        {
          subjects: {
            type: [String],
            enum: TEACHING_SUBJECTS,
            default: [],
          },
          otherSubjectDescription: {
            type: String,
            default: '',
            trim: true,
            maxlength: 160,
          },
          classGroups: {
            type: [String],
            enum: TEACHING_CLASS_GROUPS,
            default: [],
          },
          experienceLevel: {
            type: String,
            enum: [...TEACHING_EXPERIENCE_LEVELS, null],
            default: null,
          },
          preferredLanguages: {
            type: [String],
            enum: TEACHING_LANGUAGES,
            default: [],
          },
          otherLanguageDescription: {
            type: String,
            default: '',
            trim: true,
            maxlength: 120,
          },
          additionalDetails: {
            type: String,
            default: '',
            trim: true,
            maxlength: 1000,
          },
          selfDeclared: {
            type: Boolean,
            default: true,
          },
          reviewStatus: {
            type: String,
            enum: ['none', 'pending_review', 'reviewed'],
            default: 'none',
          },
          updatedAt: {
            type: Date,
            default: null,
          },
        },
        {_id: false}
      ),
      default: null,
    },
    skills: {
      type: [String],
      default: [],
      validate: {
        validator: (items: string[]) => Array.isArray(items) && items.length <= 30,
        message: 'Skills list cannot exceed 30 items.',
      },
    },
    qualifications: {
      type: [String],
      default: [],
      validate: {
        validator: (items: string[]) => Array.isArray(items) && items.length <= 20,
        message: 'Qualifications list cannot exceed 20 items.',
      },
    },
    preferredLocations: {
      type: [String],
      default: [],
      validate: {
        validator: (items: string[]) => Array.isArray(items) && items.length <= 15,
        message: 'Preferred locations list cannot exceed 15 items.',
      },
    },
    preferredDays: {
      type: [String],
      enum: DAYS_OF_WEEK,
      default: [],
    },
    preferredTimings: {
      type: [String],
      enum: TIMING_SLOTS,
      default: [],
    },
    weeklyAvailability: {
      type: new Schema<WeeklyAvailabilityConfig>(
        {
          configured: {type: Boolean, default: false},
          days: {
            type: [
              new Schema(
                {
                  dayOfWeek: {type: String, enum: PROGRAMME_DAYS_OF_WEEK, required: true},
                  morning: {type: Boolean, default: false},
                  afternoon: {type: Boolean, default: false},
                  evening: {type: Boolean, default: false},
                  customStartTime: {type: String, default: null, trim: true, maxlength: 10},
                  customEndTime: {type: String, default: null, trim: true, maxlength: 10},
                },
                {_id: false}
              ),
            ],
            default: [],
          },
          preferredFrequency: {
            type: String,
            enum: [...VOLUNTEER_FREQUENCIES, null],
            default: null,
          },
          preferredCommitment: {
            type: String,
            enum: [...VOLUNTEER_COMMITMENTS, null],
            default: null,
          },
          validityType: {
            type: String,
            enum: AVAILABILITY_VALIDITY_TYPES,
            default: 'current',
          },
          availableUntilDate: {type: Date, default: null},
          routineNote: {type: String, default: '', trim: true, maxlength: 400},
          updatedAt: {type: Date, default: null},
        },
        {_id: false}
      ),
      default: null,
    },
    volunteeringMode: {
      type: String,
      enum: VOLUNTEERING_MODES,
      default: 'both',
      index: true,
    },
    allowMaybeReminders: {
      type: Boolean,
      default: true,
    },
    // Privacy-preserving coarse location only — NO street/residential address is stored or shared
    homeCity: {
      type: String,
      default: '',
      trim: true,
      maxlength: 80,
    },
    homeArea: {
      type: String,
      default: '',
      trim: true,
      maxlength: 100,
    },
    homePincode: {
      type: String,
      default: '',
      trim: true,
      maxlength: 12,
    },
    maxTravelDistanceKm: {
      type: Number,
      default: null,
      min: 1,
      max: 500,
    },
    notificationPreferences: {
      type: notificationPreferencesSchema,
      default: () => ({
        frequency: 'immediate',
        pausePromotional: false,
        emailEnabled: true,
        opportunityNotificationsEnabled: true,
        quietHours: {...DEFAULT_QUIET_HOURS},
      }),
    },
    pushSubscription: {
      type: new Schema(
        {
          endpoint: {type: String, required: true, trim: true, maxlength: 1000},
          keys: {
            p256dh: {type: String, default: '', trim: true, maxlength: 500},
            auth: {type: String, default: '', trim: true, maxlength: 200},
          },
          updatedAt: {type: Date, default: Date.now},
        },
        {_id: false}
      ),
      default: null,
    },
    // Soft, bounded learned affinities kept strictly separate from explicit preferredCategories
    categoryAffinities: {
      type: Map,
      of: Number,
      default: () => new Map<string, number>(),
    },
    lastDigestSentAt: {
      type: Date,
      default: null,
    },
    resetAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

studentPreferenceSchema.pre('validate', function () {
  if (this.notificationPreferences?.quietHours) {
    const check = validateQuietHoursConfig(this.notificationPreferences.quietHours);
    if (!check.valid) {
      this.invalidate(
        'notificationPreferences.quietHours',
        check.error || 'Invalid quiet hours configuration.'
      );
    }
  }

  if (this.categoryAffinities && typeof this.categoryAffinities.entries === 'function') {
    for (const [key, value] of this.categoryAffinities.entries()) {
      const clamped = clampCategoryAffinity(Number(value));
      if (clamped !== value) {
        this.categoryAffinities.set(key, clamped);
      }
    }
  }
});

studentPreferenceSchema.index({preferredCategories: 1});
studentPreferenceSchema.index({interestedSectors: 1});
studentPreferenceSchema.index({preferredLocations: 1});
studentPreferenceSchema.index({'notificationPreferences.frequency': 1});

export const StudentPreference: Model<IStudentPreference> =
  mongoose.models.StudentPreference ||
  mongoose.model<IStudentPreference>('StudentPreference', studentPreferenceSchema);
