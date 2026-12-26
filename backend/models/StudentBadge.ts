import mongoose, {Schema, type Document} from 'mongoose';

export type BadgeTier = 'bronze' | 'silver' | 'gold' | 'platinum';

export interface IStudentBadge extends Document {
  studentUserId: mongoose.Types.ObjectId;
  badgeCode: string;
  label: string;
  description: string;
  tier: BadgeTier;
  earnedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const studentBadgeSchema = new Schema<IStudentBadge>(
  {
    studentUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    badgeCode: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
    },
    label: {type: String, required: true, trim: true},
    description: {type: String, required: true, trim: true},
    tier: {
      type: String,
      enum: ['bronze', 'silver', 'gold', 'platinum'],
      required: true,
    },
    earnedAt: {type: Date, default: () => new Date()},
  },
  {timestamps: true}
);

studentBadgeSchema.index({studentUserId: 1, badgeCode: 1}, {unique: true});

export const StudentBadge =
  (mongoose.models.StudentBadge as mongoose.Model<IStudentBadge>) ||
  mongoose.model<IStudentBadge>('StudentBadge', studentBadgeSchema);
