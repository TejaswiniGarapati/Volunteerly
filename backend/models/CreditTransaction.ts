import mongoose, {Schema, type Document, type Model} from 'mongoose';

export type CreditTransactionType =
  | 'earned'
  | 'bonus'
  | 'reversal'
  | 'adjustment';

export interface ICreditTransaction extends Document {
  studentUserId: mongoose.Types.ObjectId;
  eventId: mongoose.Types.ObjectId;
  attendanceId: mongoose.Types.ObjectId;
  awardedByNgoId: mongoose.Types.ObjectId;
  credits: number;
  type: CreditTransactionType;
  reversedTransactionId?: mongoose.Types.ObjectId | null;
  ruleApplied: string;
  reason: string;
  createdAt: Date;
}

const creditTransactionSchema = new Schema<ICreditTransaction>(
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
    attendanceId: {
      type: Schema.Types.ObjectId,
      ref: 'Attendance',
      required: true,
    },
    awardedByNgoId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    credits: {
      type: Number,
      required: true,
      validate: {
        validator: (value: number) => Number.isFinite(value) && value !== 0,
        message: 'Credit transaction amount must be a non-zero number.',
      },
    },
    type: {
      type: String,
      enum: ['earned', 'bonus', 'reversal', 'adjustment'],
      required: true,
    },
    reversedTransactionId: {
      type: Schema.Types.ObjectId,
      ref: 'CreditTransaction',
      default: null,
    },
    ruleApplied: {
      type: String,
      required: [true, 'Rule applied description is required for credit auditability.'],
      trim: true,
      maxlength: 200,
    },
    reason: {
      type: String,
      required: [true, 'Reason is required for credit transactions.'],
      trim: true,
      maxlength: 400,
    },
  },
  {
    timestamps: {createdAt: true, updatedAt: false},
  }
);

creditTransactionSchema.pre('validate', function () {
  if ((this.type === 'earned' || this.type === 'bonus') && this.credits <= 0) {
    this.invalidate('credits', `${this.type} credit transactions must have positive credits.`);
  }
  if (this.type === 'reversal') {
    if (this.credits >= 0) {
      this.invalidate('credits', 'Reversal credit transactions must have negative credits.');
    }
    if (!this.reversedTransactionId) {
      this.invalidate(
        'reversedTransactionId',
        'Reversal credit transactions must reference the original transaction.'
      );
    }
  }
});

const IMMUTABLE_LEDGER_ERROR =
  'CreditTransaction ledger entries are immutable and cannot be modified, replaced, or deleted. Record a reversal or adjustment transaction instead.';

// Enforce ledger immutability: existing transactions cannot be updated, replaced, or deleted via query middleware
for (const hook of [
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'replaceOne',
  'findOneAndReplace',
  'deleteOne',
  'deleteMany',
  'findOneAndDelete',
] as const) {
  creditTransactionSchema.pre(hook, function () {
    throw new Error(IMMUTABLE_LEDGER_ERROR);
  });
}

// Enforce ledger immutability on document-level deleteOne calls as well
creditTransactionSchema.pre('deleteOne', {document: true, query: false}, function () {
  throw new Error(IMMUTABLE_LEDGER_ERROR);
});

// Strictly prevent duplicate 'earned' completion credit awards for the same student & event
creditTransactionSchema.index(
  {eventId: 1, studentUserId: 1, type: 1},
  {
    unique: true,
    partialFilterExpression: {type: 'earned'},
  }
);

// Prevent duplicate reversals of the same original credit transaction
creditTransactionSchema.index(
  {reversedTransactionId: 1},
  {
    unique: true,
    partialFilterExpression: {
      type: 'reversal',
      reversedTransactionId: {$type: 'objectId'},
    },
  }
);

creditTransactionSchema.index({studentUserId: 1, createdAt: -1});

const CreditTransactionModel: Model<ICreditTransaction> =
  mongoose.models.CreditTransaction ||
  mongoose.model<ICreditTransaction>('CreditTransaction', creditTransactionSchema);

// Block bulk modification/deletion via bulkWrite
CreditTransactionModel.bulkWrite = (async () => {
  throw new Error(IMMUTABLE_LEDGER_ERROR);
}) as typeof CreditTransactionModel.bulkWrite;

export const CreditTransaction: Model<ICreditTransaction> = CreditTransactionModel;
