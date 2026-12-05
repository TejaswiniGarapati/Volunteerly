import mongoose, {Schema, type Document, type Model} from 'mongoose';

export interface IAuditLog extends Document {
  actorUserId?: mongoose.Types.ObjectId | null;
  actorRole: 'admin' | 'ngo' | 'student' | 'system';
  action: string;
  targetUserId?: mongoose.Types.ObjectId | null;
  details: Record<string, unknown>;
  ipAddress: string;
  createdAt: Date;
}

const auditLogSchema = new Schema<IAuditLog>(
  {
    actorUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    actorRole: {
      type: String,
      enum: ['admin', 'ngo', 'student', 'system'],
      required: true,
    },
    action: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    targetUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    details: {
      type: Schema.Types.Mixed,
      default: {},
    },
    ipAddress: {
      type: String,
      default: '',
    },
  },
  {
    timestamps: {createdAt: true, updatedAt: false},
  }
);

auditLogSchema.index({createdAt: -1});

const IMMUTABLE_AUDIT_LOG_ERROR =
  'AuditLog records are strictly append-only and immutable. Updates, replacements, and deletions are forbidden.';

auditLogSchema.pre('save', function () {
  if (!this.isNew) {
    throw new Error(IMMUTABLE_AUDIT_LOG_ERROR);
  }
});

for (const hook of [
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'deleteOne',
  'deleteMany',
  'findOneAndDelete',
  'replaceOne',
  'findOneAndReplace',
] as const) {
  auditLogSchema.pre(hook, function () {
    throw new Error(IMMUTABLE_AUDIT_LOG_ERROR);
  });
}

auditLogSchema.pre('deleteOne', {document: true, query: false}, function () {
  throw new Error(IMMUTABLE_AUDIT_LOG_ERROR);
});

const AuditLogModel: Model<IAuditLog> =
  mongoose.models.AuditLog || mongoose.model<IAuditLog>('AuditLog', auditLogSchema);

AuditLogModel.bulkWrite = (async () => {
  throw new Error(IMMUTABLE_AUDIT_LOG_ERROR);
}) as typeof AuditLogModel.bulkWrite;

export const AuditLog: Model<IAuditLog> = AuditLogModel;
