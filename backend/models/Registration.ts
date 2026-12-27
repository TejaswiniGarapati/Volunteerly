import mongoose, {Schema, type Document, type Model} from 'mongoose';

export type RegistrationStatus =
  | 'pending'
  | 'approved'
  | 'waitlisted'
  | 'rejected'
  | 'cancelled';

export interface IRegistrationFeedback {
  rating: number;
  comment: string;
  submittedAt: Date;
}

export interface ISelectionBreakdown {
  skillsQualifications: number;
  volunteeringExperience: number;
  distance: number;
  availability: number;
  reliability: number;
}

export interface ISelectionDecisionEntry {
  decision: 'scored' | 'approved' | 'rejected' | 'waitlisted' | 'cancelled' | 'seat_offered';
  reason: string;
  actorUserId?: mongoose.Types.ObjectId | null;
  actorRole: 'ngo' | 'admin' | 'system' | 'student';
  scoreAtDecision?: number | null;
  decidedAt: Date;
}

export interface IRegistration extends Document {
  eventId: mongoose.Types.ObjectId;
  studentUserId: mongoose.Types.ObjectId;
  status: RegistrationStatus;
  motivationNote: string;
  registeredAt: Date;
  waitlistPosition?: number | null;
  waitlistedAt?: Date | null;
  seatOfferedAt?: Date | null;
  seatOfferExpiresAt?: Date | null;
  reviewedByNgoId?: mongoose.Types.ObjectId | null;
  reviewedAt?: Date | null;
  rejectionReason?: string;
  cancelledAt?: Date | null;
  cancellationReason?: string;
  feedback?: IRegistrationFeedback | null;
  selectionScore?: number | null;
  selectionBreakdown?: ISelectionBreakdown | null;
  selectionReasons?: string[];
  estimatedDistanceKm?: number | null;
  decisionHistory?: ISelectionDecisionEntry[];
  createdAt: Date;
  updatedAt: Date;
}

const registrationFeedbackSchema = new Schema<IRegistrationFeedback>(
  {
    rating: {
      type: Number,
      required: true,
      min: 1,
      max: 5,
    },
    comment: {
      type: String,
      default: '',
      trim: true,
      maxlength: 600,
    },
    submittedAt: {
      type: Date,
      default: Date.now,
    },
  },
  {_id: false}
);

const registrationSchema = new Schema<IRegistration>(
  {
    eventId: {
      type: Schema.Types.ObjectId,
      ref: 'Event',
      required: true,
      index: true,
    },
    studentUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: ['pending', 'approved', 'waitlisted', 'rejected', 'cancelled'],
      default: 'pending',
      index: true,
    },
    motivationNote: {
      type: String,
      default: '',
      trim: true,
      maxlength: 500,
    },
    registeredAt: {
      type: Date,
      default: Date.now,
    },
    waitlistPosition: {
      type: Number,
      default: null,
      min: 1,
    },
    waitlistedAt: {
      type: Date,
      default: null,
    },
    seatOfferedAt: {
      type: Date,
      default: null,
    },
    seatOfferExpiresAt: {
      type: Date,
      default: null,
    },
    reviewedByNgoId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    reviewedAt: {
      type: Date,
      default: null,
    },
    rejectionReason: {
      type: String,
      default: '',
      trim: true,
      maxlength: 500,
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
    feedback: {
      type: registrationFeedbackSchema,
      default: null,
    },
    selectionScore: {
      type: Number,
      default: null,
      min: 0,
      max: 100,
    },
    selectionBreakdown: {
      type: new Schema<ISelectionBreakdown>(
        {
          skillsQualifications: {type: Number, default: 0},
          volunteeringExperience: {type: Number, default: 0},
          distance: {type: Number, default: 0},
          availability: {type: Number, default: 0},
          reliability: {type: Number, default: 0},
        },
        {_id: false}
      ),
      default: null,
    },
    selectionReasons: {
      type: [String],
      default: [],
    },
    estimatedDistanceKm: {
      type: Number,
      default: null,
      min: 0,
    },
    decisionHistory: {
      type: [
        new Schema<ISelectionDecisionEntry>(
          {
            decision: {
              type: String,
              enum: ['scored', 'approved', 'rejected', 'waitlisted', 'cancelled', 'seat_offered'],
              required: true,
            },
            reason: {type: String, default: '', trim: true, maxlength: 500},
            actorUserId: {type: Schema.Types.ObjectId, ref: 'User', default: null},
            actorRole: {
              type: String,
              enum: ['ngo', 'admin', 'system', 'student'],
              default: 'system',
            },
            scoreAtDecision: {type: Number, default: null},
            decidedAt: {type: Date, default: Date.now},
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

registrationSchema.pre('validate', function () {
  if (
    this.seatOfferedAt &&
    this.seatOfferExpiresAt &&
    this.seatOfferExpiresAt.getTime() <= this.seatOfferedAt.getTime()
  ) {
    this.invalidate(
      'seatOfferExpiresAt',
      'seatOfferExpiresAt must be after seatOfferedAt.'
    );
  }
  if (this.status === 'waitlisted' && !this.waitlistedAt) {
    this.waitlistedAt = new Date();
  }
});

registrationSchema.index({eventId: 1, studentUserId: 1}, {unique: true});
registrationSchema.index({eventId: 1, status: 1});
registrationSchema.index({eventId: 1, status: 1, waitlistPosition: 1});
registrationSchema.index({studentUserId: 1, status: 1, createdAt: -1});

export const Registration: Model<IRegistration> =
  mongoose.models.Registration ||
  mongoose.model<IRegistration>('Registration', registrationSchema);
