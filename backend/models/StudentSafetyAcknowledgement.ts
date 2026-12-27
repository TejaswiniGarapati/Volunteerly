import mongoose, {Schema, type Document, type Model} from 'mongoose';
import {OUTDOOR_SAFETY_POLICY_VERSION} from '../utils/recruitmentTimeline.ts';

export interface IStudentSafetyAcknowledgement extends Document {
  eventId: mongoose.Types.ObjectId;
  studentUserId: mongoose.Types.ObjectId;
  declarationId?: mongoose.Types.ObjectId | null;
  policyVersion: string;
  instructionsHash: string;
  acknowledgedAt: Date;
  ipAddress: string;
  createdAt: Date;
}

const studentSafetyAckSchema = new Schema<IStudentSafetyAcknowledgement>(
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
    declarationId: {
      type: Schema.Types.ObjectId,
      ref: 'OutdoorSafetyDeclaration',
      default: null,
    },
    policyVersion: {
      type: String,
      default: OUTDOOR_SAFETY_POLICY_VERSION,
      required: true,
    },
    instructionsHash: {
      type: String,
      required: true,
      maxlength: 128,
    },
    acknowledgedAt: {
      type: Date,
      required: true,
      default: Date.now,
    },
    ipAddress: {
      type: String,
      default: '',
      maxlength: 80,
    },
  },
  {
    timestamps: {createdAt: true, updatedAt: false},
  }
);

studentSafetyAckSchema.index({eventId: 1, studentUserId: 1}, {unique: true});

export const StudentSafetyAcknowledgement: Model<IStudentSafetyAcknowledgement> =
  mongoose.models.StudentSafetyAcknowledgement ||
  mongoose.model<IStudentSafetyAcknowledgement>(
    'StudentSafetyAcknowledgement',
    studentSafetyAckSchema
  );
