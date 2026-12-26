import mongoose, {Schema, type Document, type Model} from 'mongoose';
import type {IMatchBreakdown} from './EventInvitation.ts';

export interface IStudentRecommendation extends Document {
  studentUserId: mongoose.Types.ObjectId;
  eventId: mongoose.Types.ObjectId;
  score: number;
  breakdown: IMatchBreakdown;
  matchReasons: string[];
  eligibilityPassed: boolean;
  ineligibilityReasons: string[];
  isDismissed: boolean;
  computedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const recommendationBreakdownSchema = new Schema<IMatchBreakdown>(
  {
    categoryScore: {type: Number, default: 0, min: 0, max: 100},
    skillsScore: {type: Number, default: 0, min: 0, max: 100},
    locationScore: {type: Number, default: 0, min: 0, max: 100},
    modeScore: {type: Number, default: 0, min: 0, max: 100},
    scheduleScore: {type: Number, default: 0, min: 0, max: 100},
    historyAdjustment: {type: Number, default: 0, min: -20, max: 20},
  },
  {_id: false}
);

const studentRecommendationSchema = new Schema<IStudentRecommendation>(
  {
    studentUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    eventId: {
      type: Schema.Types.ObjectId,
      ref: 'Event',
      required: true,
      index: true,
    },
    score: {
      type: Number,
      required: true,
      min: 0,
      max: 100,
    },
    breakdown: {
      type: recommendationBreakdownSchema,
      default: () => ({
        categoryScore: 0,
        skillsScore: 0,
        locationScore: 0,
        modeScore: 0,
        scheduleScore: 0,
        historyAdjustment: 0,
      }),
    },
    matchReasons: {
      type: [String],
      default: [],
      validate: {
        validator: (items: string[]) => Array.isArray(items) && items.length <= 12,
        message: 'matchReasons cannot exceed 12 items.',
      },
    },
    eligibilityPassed: {
      type: Boolean,
      default: true,
      index: true,
    },
    ineligibilityReasons: {
      type: [String],
      default: [],
      validate: {
        validator: (items: string[]) => Array.isArray(items) && items.length <= 10,
        message: 'ineligibilityReasons cannot exceed 10 items.',
      },
    },
    isDismissed: {
      type: Boolean,
      default: false,
    },
    computedAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: true,
  }
);

studentRecommendationSchema.index({studentUserId: 1, eventId: 1}, {unique: true});
studentRecommendationSchema.index({studentUserId: 1, eligibilityPassed: 1, score: -1});
studentRecommendationSchema.index({eventId: 1, eligibilityPassed: 1, score: -1});

export const StudentRecommendation: Model<IStudentRecommendation> =
  mongoose.models.StudentRecommendation ||
  mongoose.model<IStudentRecommendation>(
    'StudentRecommendation',
    studentRecommendationSchema
  );
