import mongoose, {Schema, type Document, type Model} from 'mongoose';

export type RegistrationStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export interface IRegistration extends Document {
  eventId: mongoose.Types.ObjectId;
  studentUserId: mongoose.Types.ObjectId;
  status: RegistrationStatus;
  motivationNote: string;
  registeredAt: Date;
  reviewedByNgoId?: mongoose.Types.ObjectId | null;
  reviewedAt?: Date | null;
  rejectionReason?: string;
  cancelledAt?: Date | null;
  cancellationReason?: string;
  createdAt: Date;
  updatedAt: Date;
}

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
      enum: ['pending', 'approved', 'rejected', 'cancelled'],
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
  },
  {
    timestamps: true,
  }
);

registrationSchema.index({eventId: 1, studentUserId: 1}, {unique: true});
registrationSchema.index({eventId: 1, status: 1});
registrationSchema.index({studentUserId: 1, status: 1, createdAt: -1});

export const Registration: Model<IRegistration> =
  mongoose.models.Registration ||
  mongoose.model<IRegistration>('Registration', registrationSchema);
