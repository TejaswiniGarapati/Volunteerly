import mongoose, {Schema, type Document, type Model} from 'mongoose';

export type AutomationJobStatus = 'idle' | 'running' | 'succeeded' | 'failed';
export type AutomationTriggerSource =
  | 'startup'
  | 'interval'
  | 'cron_http'
  | 'admin_manual'
  | 'event_hook';

export interface IAutomationRunHistoryEntry {
  startedAt: Date;
  finishedAt: Date;
  status: 'succeeded' | 'failed';
  triggerSource: AutomationTriggerSource;
  durationMs: number;
  summary?: Record<string, unknown>;
  error?: string;
}

export interface IAutomationJobState extends Document {
  jobKey: string;
  status: AutomationJobStatus;
  lockedBy: string | null;
  leaseUntil: Date | null;
  lastRunAt: Date | null;
  lastSucceededAt: Date | null;
  nextRunAt: Date | null;
  attempts: number;
  maxAttempts: number;
  consecutiveFailures: number;
  totalRuns: number;
  lastTriggerSource: AutomationTriggerSource | null;
  lastDurationMs: number;
  lastError: string;
  lastSummary: Record<string, unknown>;
  history: IAutomationRunHistoryEntry[];
  createdAt: Date;
  updatedAt: Date;
}

const historyEntrySchema = new Schema<IAutomationRunHistoryEntry>(
  {
    startedAt: {type: Date, required: true},
    finishedAt: {type: Date, required: true},
    status: {
      type: String,
      enum: ['succeeded', 'failed'],
      required: true,
    },
    triggerSource: {
      type: String,
      enum: ['startup', 'interval', 'cron_http', 'admin_manual', 'event_hook'],
      required: true,
    },
    durationMs: {type: Number, required: true, min: 0},
    summary: {type: Schema.Types.Mixed, default: {}},
    error: {type: String, default: '', maxlength: 1000},
  },
  {_id: false}
);

const automationJobStateSchema = new Schema<IAutomationJobState>(
  {
    jobKey: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      maxlength: 120,
      index: true,
    },
    status: {
      type: String,
      enum: ['idle', 'running', 'succeeded', 'failed'],
      default: 'idle',
      index: true,
    },
    lockedBy: {
      type: String,
      default: null,
      trim: true,
      maxlength: 160,
    },
    leaseUntil: {
      type: Date,
      default: null,
      index: true,
    },
    lastRunAt: {type: Date, default: null},
    lastSucceededAt: {type: Date, default: null},
    nextRunAt: {type: Date, default: null, index: true},
    attempts: {type: Number, default: 0, min: 0},
    maxAttempts: {type: Number, default: 5, min: 1, max: 20},
    consecutiveFailures: {type: Number, default: 0, min: 0},
    totalRuns: {type: Number, default: 0, min: 0},
    lastTriggerSource: {
      type: String,
      enum: ['startup', 'interval', 'cron_http', 'admin_manual', 'event_hook', null],
      default: null,
    },
    lastDurationMs: {type: Number, default: 0, min: 0},
    lastError: {type: String, default: '', maxlength: 1000},
    lastSummary: {type: Schema.Types.Mixed, default: {}},
    history: {type: [historyEntrySchema], default: []},
  },
  {
    timestamps: true,
  }
);

export const AutomationJobState: Model<IAutomationJobState> =
  mongoose.models.AutomationJobState ||
  mongoose.model<IAutomationJobState>('AutomationJobState', automationJobStateSchema);
