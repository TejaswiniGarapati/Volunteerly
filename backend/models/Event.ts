import mongoose, {Schema, type Document, type Model} from 'mongoose';

export type CreditAwardMode = 'per_event' | 'per_hour';
export type EventStatus =
  | 'draft'
  | 'published'
  | 'ongoing'
  | 'completed'
  | 'cancelled';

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
  registeredCount: number; // Tracks approved volunteer registrations only
  creditAwardMode: CreditAwardMode;
  creditsOffered: number;
  maxCreditsPerEvent: number;
  requiredSkills: string[];
  status: EventStatus;
  publishedAt?: Date | null;
  completedAt?: Date | null;
  cancelledAt?: Date | null;
  cancellationReason?: string;
  createdAt: Date;
  updatedAt: Date;
}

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
  if (this.status === 'published' && !this.publishedAt) {
    this.publishedAt = new Date();
  }
});

eventSchema.index({status: 1, startDate: 1});
eventSchema.index({ngoUserId: 1, status: 1, startDate: -1});
eventSchema.index({status: 1, category: 1, startDate: 1});
eventSchema.index({status: 1, isRemote: 1, startDate: 1});

export const Event: Model<IEvent> =
  mongoose.models.Event || mongoose.model<IEvent>('Event', eventSchema);
