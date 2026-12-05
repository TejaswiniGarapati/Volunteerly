import mongoose, {Schema, type Document, type Model} from 'mongoose';

export type CertificateStatus = 'issued' | 'revoked';

export interface ICertificate extends Document {
  certificateCode: string;
  eventId: mongoose.Types.ObjectId;
  studentUserId: mongoose.Types.ObjectId;
  ngoUserId: mongoose.Types.ObjectId;
  issuedByUserId?: mongoose.Types.ObjectId | null;
  attendanceId: mongoose.Types.ObjectId;
  registrationId: mongoose.Types.ObjectId;
  studentPlatformId: string;
  ngoPlatformId: string;
  studentName: string;
  ngoName: string;
  signatoryName: string;
  signatoryDesignation: string;
  eventTitle: string;
  eventStartDate: Date;
  eventEndDate: Date;
  hoursServed: number;
  creditsEarned: number;
  issuedAt: Date;
  verificationHash: string;
  status: CertificateStatus;
  revokedAt?: Date | null;
  revokedByUserId?: mongoose.Types.ObjectId | null;
  revocationReason: string;
  createdAt: Date;
}

const IMMUTABLE_CERTIFICATE_FIELDS = [
  'certificateCode',
  'eventId',
  'studentUserId',
  'ngoUserId',
  'issuedByUserId',
  'attendanceId',
  'registrationId',
  'studentPlatformId',
  'ngoPlatformId',
  'studentName',
  'ngoName',
  'signatoryName',
  'signatoryDesignation',
  'eventTitle',
  'eventStartDate',
  'eventEndDate',
  'hoursServed',
  'creditsEarned',
  'issuedAt',
  'verificationHash',
] as const;

const ALLOWED_REVOCATION_UPDATE_FIELDS = new Set<string>([
  'status',
  'revokedAt',
  'revokedByUserId',
  'revocationReason',
]);

const IMMUTABLE_CERTIFICATE_ERROR =
  'Issued Certificate snapshot fields are immutable and certificates cannot be deleted or overwritten. Use revokeCertificate() to revoke an active certificate.';

const certificateSchema = new Schema<ICertificate>(
  {
    certificateCode: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      immutable: true,
    },
    eventId: {
      type: Schema.Types.ObjectId,
      ref: 'Event',
      required: true,
      immutable: true,
    },
    studentUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
      immutable: true,
    },
    ngoUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
      immutable: true,
    },
    issuedByUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      immutable: true,
    },
    attendanceId: {
      type: Schema.Types.ObjectId,
      ref: 'Attendance',
      required: true,
      immutable: true,
    },
    registrationId: {
      type: Schema.Types.ObjectId,
      ref: 'Registration',
      required: true,
      immutable: true,
    },
    studentPlatformId: {
      type: String,
      default: '',
      trim: true,
      immutable: true,
    },
    ngoPlatformId: {
      type: String,
      default: '',
      trim: true,
      immutable: true,
    },
    studentName: {
      type: String,
      required: true,
      trim: true,
      immutable: true,
    },
    ngoName: {
      type: String,
      required: true,
      trim: true,
      immutable: true,
    },
    signatoryName: {
      type: String,
      default: '',
      trim: true,
      maxlength: 120,
      immutable: true,
    },
    signatoryDesignation: {
      type: String,
      default: '',
      trim: true,
      maxlength: 120,
      immutable: true,
    },
    eventTitle: {
      type: String,
      required: true,
      trim: true,
      immutable: true,
    },
    eventStartDate: {
      type: Date,
      required: true,
      immutable: true,
    },
    eventEndDate: {
      type: Date,
      required: true,
      immutable: true,
    },
    hoursServed: {
      type: Number,
      required: true,
      min: 0.01,
      immutable: true,
    },
    creditsEarned: {
      type: Number,
      required: true,
      min: 0.01,
      immutable: true,
    },
    issuedAt: {
      type: Date,
      default: Date.now,
      immutable: true,
    },
    verificationHash: {
      type: String,
      required: true,
      index: true,
      immutable: true,
    },
    status: {
      type: String,
      enum: ['issued', 'revoked'],
      default: 'issued',
      index: true,
    },
    revokedAt: {
      type: Date,
      default: null,
    },
    revokedByUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    revocationReason: {
      type: String,
      default: '',
      trim: true,
      maxlength: 500,
    },
  },
  {
    timestamps: {createdAt: true, updatedAt: false},
  }
);

certificateSchema.pre('validate', function () {
  if (!Number.isFinite(this.hoursServed) || this.hoursServed <= 0) {
    this.invalidate('hoursServed', 'Certificate requires hoursServed greater than 0.');
  }
  if (!Number.isFinite(this.creditsEarned) || this.creditsEarned <= 0) {
    this.invalidate('creditsEarned', 'Certificate requires positive creditsEarned.');
  }
  if (this.status === 'revoked') {
    if (!this.revokedAt) {
      this.revokedAt = new Date();
    }
    if (!this.revocationReason || !this.revocationReason.trim()) {
      this.invalidate(
        'revocationReason',
        'Revocation reason is required when certificate status is revoked.'
      );
    }
  }
});

certificateSchema.pre('save', function () {
  if (this.isNew) {
    return;
  }

  for (const field of IMMUTABLE_CERTIFICATE_FIELDS) {
    if (this.isModified(field)) {
      throw new Error(IMMUTABLE_CERTIFICATE_ERROR);
    }
  }

  if (this.isModified('status') && this.status !== 'revoked') {
    throw new Error('Revoked certificates cannot transition back to issued.');
  }
});

// Block deletions and replacements completely
for (const hook of [
  'deleteOne',
  'deleteMany',
  'findOneAndDelete',
  'replaceOne',
  'findOneAndReplace',
  'updateMany',
] as const) {
  certificateSchema.pre(hook, function () {
    throw new Error(IMMUTABLE_CERTIFICATE_ERROR);
  });
}

certificateSchema.pre('deleteOne', {document: true, query: false}, function () {
  throw new Error(IMMUTABLE_CERTIFICATE_ERROR);
});

function validateCertificateUpdateQuery(updateArg: unknown): void {
  const update = (updateArg || {}) as Record<string, unknown>;
  const topKeys = Object.keys(update);

  for (const key of topKeys) {
    if (key.startsWith('$') && key !== '$set') {
      throw new Error(IMMUTABLE_CERTIFICATE_ERROR);
    }
  }

  const setObj =
    update.$set && typeof update.$set === 'object'
      ? (update.$set as Record<string, unknown>)
      : {};
  const directObj: Record<string, unknown> = {};
  for (const key of topKeys) {
    if (!key.startsWith('$')) directObj[key] = update[key];
  }

  const combined = {...directObj, ...setObj};
  const updatedFields = Object.keys(combined);

  if (updatedFields.length === 0) {
    throw new Error(IMMUTABLE_CERTIFICATE_ERROR);
  }

  for (const field of updatedFields) {
    if (!ALLOWED_REVOCATION_UPDATE_FIELDS.has(field)) {
      throw new Error(IMMUTABLE_CERTIFICATE_ERROR);
    }
  }

  if (combined.status !== 'revoked') {
    throw new Error('Certificates can only be updated to transition status to revoked.');
  }
  if (
    typeof combined.revocationReason !== 'string' ||
    combined.revocationReason.trim().length === 0
  ) {
    throw new Error('A revocationReason is required to revoke a certificate.');
  }
}

for (const hook of ['updateOne', 'findOneAndUpdate'] as const) {
  certificateSchema.pre(hook, function () {
    validateCertificateUpdateQuery(this.getUpdate());
  });
}

certificateSchema.index({eventId: 1, studentUserId: 1}, {unique: true});
certificateSchema.index({ngoUserId: 1, issuedAt: -1});
certificateSchema.index({studentUserId: 1, issuedAt: -1});

const CertificateModel: Model<ICertificate> =
  mongoose.models.Certificate ||
  mongoose.model<ICertificate>('Certificate', certificateSchema);

CertificateModel.bulkWrite = (async () => {
  throw new Error(IMMUTABLE_CERTIFICATE_ERROR);
}) as typeof CertificateModel.bulkWrite;

export const Certificate: Model<ICertificate> = CertificateModel;
