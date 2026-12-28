import mongoose, {Schema, type Document, type Model} from 'mongoose';

export type TaskPriority = 'low' | 'medium' | 'high';
export type TaskStatus = 'assigned' | 'in_progress' | 'completed';

export interface ITask extends Document {
  eventId: mongoose.Types.ObjectId;
  ngoUserId: mongoose.Types.ObjectId;
  assignedToStudentId: mongoose.Types.ObjectId;
  title: string;
  description: string;
  priority: TaskPriority;
  status: TaskStatus;
  dueDate?: Date | null;
  completionNote?: string;
  completedAt?: Date | null;
  requiredSkills?: string[];
  autoAssigned?: boolean;
  assignmentScore?: number | null;
  assignmentReason?: string;
  manualOverride?: boolean;
  deadlineReminderSentAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const taskSchema = new Schema<ITask>(
  {
    eventId: {
      type: Schema.Types.ObjectId,
      ref: 'Event',
      required: true,
      index: true,
    },
    ngoUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    assignedToStudentId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      minlength: [3, 'Task title must be at least 3 characters.'],
      maxlength: 160,
    },
    description: {
      type: String,
      default: '',
      trim: true,
      maxlength: 1000,
    },
    priority: {
      type: String,
      enum: ['low', 'medium', 'high'],
      default: 'medium',
    },
    status: {
      type: String,
      enum: ['assigned', 'in_progress', 'completed'],
      default: 'assigned',
    },
    dueDate: {
      type: Date,
      default: null,
    },
    completionNote: {
      type: String,
      default: '',
      trim: true,
      maxlength: 500,
    },
    completedAt: {
      type: Date,
      default: null,
    },
    requiredSkills: {
      type: [String],
      default: [],
    },
    autoAssigned: {
      type: Boolean,
      default: false,
    },
    assignmentScore: {
      type: Number,
      default: null,
      min: 0,
      max: 100,
    },
    assignmentReason: {
      type: String,
      default: '',
      trim: true,
      maxlength: 300,
    },
    manualOverride: {
      type: Boolean,
      default: false,
    },
    deadlineReminderSentAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

taskSchema.pre('validate', function () {
  if (this.status === 'completed' && !this.completedAt) {
    this.completedAt = new Date();
  }
});

taskSchema.index({eventId: 1, assignedToStudentId: 1, status: 1});
taskSchema.index({assignedToStudentId: 1, status: 1, createdAt: -1});

export const Task: Model<ITask> =
  mongoose.models.Task || mongoose.model<ITask>('Task', taskSchema);
