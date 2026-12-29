import mongoose, {Schema, type Document, type Model} from 'mongoose';

export type TaskPriority = 'low' | 'medium' | 'high';
export type TaskStatus = 'assigned' | 'in_progress' | 'completed';
export type TaskProofStatus =
  | 'not_required'
  | 'awaiting_submission'
  | 'pending_review'
  | 'changes_requested'
  | 'rejected'
  | 'approved';

export type TaskProofSubmissionStatus =
  | 'pending_review'
  | 'changes_requested'
  | 'rejected'
  | 'approved';

export const DEFAULT_TASK_PROOF_MIN_IMAGES = 1;
export const DEFAULT_TASK_PROOF_MAX_IMAGES = 3;
export const HARD_CAP_TASK_PROOF_MAX_IMAGES = 10;
export const DEFAULT_TASK_PROOF_MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB

export interface ITaskProofConfig {
  required: boolean;
  instructions: string;
  minImages: number;
  maxImages: number;
  maxFileSizeBytes: number;
}

export interface ITaskProofImage {
  _id: mongoose.Types.ObjectId;
  cloudinaryPublicId: string;
  resourceType: 'image';
  format: string;
  bytes: number;
  originalName: string;
  mimeType: string;
  accessMode: 'authenticated';
  uploadedAt: Date;
}

export interface ITaskProofSubmission {
  _id: mongoose.Types.ObjectId;
  submissionNumber: number;
  submittedByStudentId: mongoose.Types.ObjectId;
  submittedAt: Date;
  note: string;
  status: TaskProofSubmissionStatus;
  reviewNote: string;
  reviewedByUserId?: mongoose.Types.ObjectId | null;
  reviewedByRole?: 'ngo' | 'admin' | null;
  reviewedAt?: Date | null;
  images: ITaskProofImage[];
}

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
  proofConfig?: ITaskProofConfig;
  proofStatus?: TaskProofStatus;
  proofSubmissions?: ITaskProofSubmission[];
  latestSubmissionId?: mongoose.Types.ObjectId | null;
  approvedSubmissionId?: mongoose.Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const taskProofImageSchema = new Schema<ITaskProofImage>(
  {
    cloudinaryPublicId: {
      type: String,
      required: true,
      trim: true,
      maxlength: 500,
    },
    resourceType: {
      type: String,
      enum: ['image'],
      default: 'image',
    },
    format: {
      type: String,
      required: true,
      trim: true,
      maxlength: 16,
    },
    bytes: {
      type: Number,
      required: true,
      min: 1,
      max: DEFAULT_TASK_PROOF_MAX_FILE_BYTES,
    },
    originalName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 255,
    },
    mimeType: {
      type: String,
      required: true,
      trim: true,
      maxlength: 64,
    },
    accessMode: {
      type: String,
      enum: ['authenticated'],
      default: 'authenticated',
    },
    uploadedAt: {
      type: Date,
      default: Date.now,
    },
  },
  {_id: true}
);

const taskProofSubmissionSchema = new Schema<ITaskProofSubmission>(
  {
    submissionNumber: {
      type: Number,
      required: true,
      min: 1,
    },
    submittedByStudentId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    submittedAt: {
      type: Date,
      default: Date.now,
    },
    note: {
      type: String,
      default: '',
      trim: true,
      maxlength: 500,
    },
    status: {
      type: String,
      enum: ['pending_review', 'changes_requested', 'rejected', 'approved'],
      default: 'pending_review',
    },
    reviewNote: {
      type: String,
      default: '',
      trim: true,
      maxlength: 1000,
    },
    reviewedByUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    reviewedByRole: {
      type: String,
      enum: ['ngo', 'admin', null],
      default: null,
    },
    reviewedAt: {
      type: Date,
      default: null,
    },
    images: {
      type: [taskProofImageSchema],
      default: [],
    },
  },
  {_id: true}
);

const taskProofConfigSchema = new Schema<ITaskProofConfig>(
  {
    required: {
      type: Boolean,
      default: false,
    },
    instructions: {
      type: String,
      default: '',
      trim: true,
      maxlength: 1000,
    },
    minImages: {
      type: Number,
      default: DEFAULT_TASK_PROOF_MIN_IMAGES,
      min: 1,
      max: HARD_CAP_TASK_PROOF_MAX_IMAGES,
    },
    maxImages: {
      type: Number,
      default: DEFAULT_TASK_PROOF_MAX_IMAGES,
      min: 1,
      max: HARD_CAP_TASK_PROOF_MAX_IMAGES,
    },
    maxFileSizeBytes: {
      type: Number,
      default: DEFAULT_TASK_PROOF_MAX_FILE_BYTES,
      min: 1024,
      max: DEFAULT_TASK_PROOF_MAX_FILE_BYTES,
    },
  },
  {_id: false}
);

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
    proofConfig: {
      type: taskProofConfigSchema,
      default: () => ({
        required: false,
        instructions: '',
        minImages: DEFAULT_TASK_PROOF_MIN_IMAGES,
        maxImages: DEFAULT_TASK_PROOF_MAX_IMAGES,
        maxFileSizeBytes: DEFAULT_TASK_PROOF_MAX_FILE_BYTES,
      }),
    },
    proofStatus: {
      type: String,
      enum: [
        'not_required',
        'awaiting_submission',
        'pending_review',
        'changes_requested',
        'rejected',
        'approved',
      ],
      default: 'not_required',
    },
    proofSubmissions: {
      type: [taskProofSubmissionSchema],
      default: [],
    },
    latestSubmissionId: {
      type: Schema.Types.ObjectId,
      default: null,
    },
    approvedSubmissionId: {
      type: Schema.Types.ObjectId,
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
  if (this.proofConfig?.required) {
    if (this.proofConfig.maxImages < this.proofConfig.minImages) {
      this.invalidate(
        'proofConfig.maxImages',
        'Maximum proof image count cannot be less than minimum image count.'
      );
    }
    if (
      !this.proofStatus ||
      this.proofStatus === 'not_required'
    ) {
      this.proofStatus = 'awaiting_submission';
    }
  } else if (!this.proofStatus) {
    this.proofStatus = 'not_required';
  }
});

taskSchema.index({eventId: 1, assignedToStudentId: 1, status: 1});
taskSchema.index({assignedToStudentId: 1, status: 1, createdAt: -1});
taskSchema.index({'proofConfig.required': 1, proofStatus: 1, updatedAt: -1});

export const Task: Model<ITask> =
  mongoose.models.Task || mongoose.model<ITask>('Task', taskSchema);

