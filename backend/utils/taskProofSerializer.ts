import {
  DEFAULT_TASK_PROOF_MAX_FILE_BYTES,
  DEFAULT_TASK_PROOF_MAX_IMAGES,
  DEFAULT_TASK_PROOF_MIN_IMAGES,
  HARD_CAP_TASK_PROOF_MAX_IMAGES,
  type ITask,
  type ITaskProofConfig,
  type ITaskProofImage,
  type ITaskProofSubmission,
  type TaskProofStatus,
} from '../models/Task.ts';

export type TaskProofViewerRole = 'student' | 'ngo' | 'admin';

export interface SerializedTaskProofImage {
  _id: string;
  format: string;
  bytes: number;
  originalName: string;
  mimeType: string;
  uploadedAt: string | Date;
  previewUrl: string;
}

export interface SerializedTaskProofSubmission {
  _id: string;
  submissionNumber: number;
  submittedByStudentId: string;
  submittedAt: string | Date;
  note: string;
  status: string;
  reviewNote: string;
  reviewedByUserId: string | null;
  reviewedByRole: 'ngo' | 'admin' | null;
  reviewedAt: string | Date | null;
  images: SerializedTaskProofImage[];
}

export function buildTaskProofImageProxyPath(
  role: TaskProofViewerRole,
  taskId: string,
  imageId: string
): string {
  return `/api/${role}/tasks/${encodeURIComponent(taskId)}/proof-images/${encodeURIComponent(imageId)}`;
}

/**
 * Strips `cloudinaryPublicId` and private storage metadata from every submission image
 * and replaces them with role-scoped authenticated proxy URLs.
 */
export function serializeTaskForClient<T extends Record<string, unknown>>(
  rawTask: (ITask | T) & {_id: unknown},
  viewerRole: TaskProofViewerRole
): Record<string, unknown> {
  const plain: Record<string, unknown> =
    rawTask && typeof (rawTask as ITask).toObject === 'function'
      ? (rawTask as ITask).toObject()
      : {...(rawTask as Record<string, unknown>)};

  const taskId = String(plain._id);
  const rawConfig = (plain.proofConfig || {}) as Partial<ITaskProofConfig>;
  const proofConfig: ITaskProofConfig = {
    required: Boolean(rawConfig.required),
    instructions: String(rawConfig.instructions || ''),
    minImages:
      typeof rawConfig.minImages === 'number' && rawConfig.minImages >= 1
        ? rawConfig.minImages
        : DEFAULT_TASK_PROOF_MIN_IMAGES,
    maxImages:
      typeof rawConfig.maxImages === 'number' && rawConfig.maxImages >= 1
        ? rawConfig.maxImages
        : DEFAULT_TASK_PROOF_MAX_IMAGES,
    maxFileSizeBytes:
      typeof rawConfig.maxFileSizeBytes === 'number' && rawConfig.maxFileSizeBytes > 0
        ? Math.min(rawConfig.maxFileSizeBytes, DEFAULT_TASK_PROOF_MAX_FILE_BYTES)
        : DEFAULT_TASK_PROOF_MAX_FILE_BYTES,
  };

  const proofStatus: TaskProofStatus = proofConfig.required
    ? ((plain.proofStatus as TaskProofStatus) || 'awaiting_submission')
    : 'not_required';

  const rawSubmissions = Array.isArray(plain.proofSubmissions)
    ? (plain.proofSubmissions as ITaskProofSubmission[])
    : [];

  const proofSubmissions: SerializedTaskProofSubmission[] = rawSubmissions
    .map((sub) => {
      const images: SerializedTaskProofImage[] = Array.isArray(sub.images)
        ? sub.images.map((img: ITaskProofImage) => {
            const imageId = String(img._id);
            return {
              _id: imageId,
              format: img.format,
              bytes: img.bytes,
              originalName: img.originalName,
              mimeType: img.mimeType,
              uploadedAt: img.uploadedAt,
              previewUrl: buildTaskProofImageProxyPath(viewerRole, taskId, imageId),
            };
          })
        : [];
      return {
        _id: String(sub._id),
        submissionNumber: sub.submissionNumber,
        submittedByStudentId: String(sub.submittedByStudentId),
        submittedAt: sub.submittedAt,
        note: sub.note || '',
        status: sub.status,
        reviewNote: sub.reviewNote || '',
        reviewedByUserId: sub.reviewedByUserId ? String(sub.reviewedByUserId) : null,
        reviewedByRole: sub.reviewedByRole || null,
        reviewedAt: sub.reviewedAt || null,
        images,
      };
    })
    .sort((a, b) => b.submissionNumber - a.submissionNumber);

  return {
    ...plain,
    proofConfig,
    proofStatus,
    proofSubmissions,
    latestSubmissionId: plain.latestSubmissionId ? String(plain.latestSubmissionId) : null,
    approvedSubmissionId: plain.approvedSubmissionId
      ? String(plain.approvedSubmissionId)
      : null,
  };
}

/**
 * Validates and normalizes `proofConfig` supplied when creating or updating a task.
 * Throws an Error with `statusCode = 400` on invalid configuration.
 */
export function parseAndValidateTaskProofConfig(
  raw: unknown
): ITaskProofConfig {
  if (!raw || typeof raw !== 'object') {
    return {
      required: false,
      instructions: '',
      minImages: DEFAULT_TASK_PROOF_MIN_IMAGES,
      maxImages: DEFAULT_TASK_PROOF_MAX_IMAGES,
      maxFileSizeBytes: DEFAULT_TASK_PROOF_MAX_FILE_BYTES,
    };
  }

  const input = raw as Record<string, unknown>;
  const required = Boolean(input.required);

  if (!required) {
    return {
      required: false,
      instructions: '',
      minImages: DEFAULT_TASK_PROOF_MIN_IMAGES,
      maxImages: DEFAULT_TASK_PROOF_MAX_IMAGES,
      maxFileSizeBytes: DEFAULT_TASK_PROOF_MAX_FILE_BYTES,
    };
  }

  const instructions =
    typeof input.instructions === 'string' ? input.instructions.trim() : '';
  if (instructions.length < 5) {
    const err = new Error(
      'Provide a clear description of the image evidence required (at least 5 characters).'
    ) as Error & {statusCode?: number};
    err.statusCode = 400;
    throw err;
  }
  if (instructions.length > 1000) {
    const err = new Error(
      'Proof instructions cannot exceed 1000 characters.'
    ) as Error & {statusCode?: number};
    err.statusCode = 400;
    throw err;
  }

  const rawMin =
    input.minImages === undefined || input.minImages === null || input.minImages === ''
      ? DEFAULT_TASK_PROOF_MIN_IMAGES
      : Number(input.minImages);
  const rawMax =
    input.maxImages === undefined || input.maxImages === null || input.maxImages === ''
      ? Math.max(DEFAULT_TASK_PROOF_MAX_IMAGES, Number.isFinite(rawMin) ? rawMin : DEFAULT_TASK_PROOF_MIN_IMAGES)
      : Number(input.maxImages);

  if (!Number.isInteger(rawMin) || rawMin < 1 || rawMin > HARD_CAP_TASK_PROOF_MAX_IMAGES) {
    const err = new Error(
      `Minimum proof image count must be an integer between 1 and ${HARD_CAP_TASK_PROOF_MAX_IMAGES}.`
    ) as Error & {statusCode?: number};
    err.statusCode = 400;
    throw err;
  }
  if (!Number.isInteger(rawMax) || rawMax < 1 || rawMax > HARD_CAP_TASK_PROOF_MAX_IMAGES) {
    const err = new Error(
      `Maximum proof image count must be an integer between 1 and ${HARD_CAP_TASK_PROOF_MAX_IMAGES}.`
    ) as Error & {statusCode?: number};
    err.statusCode = 400;
    throw err;
  }
  if (rawMax < rawMin) {
    const err = new Error(
      'Maximum proof image count cannot be less than minimum image count.'
    ) as Error & {statusCode?: number};
    err.statusCode = 400;
    throw err;
  }

  const rawMaxBytes =
    input.maxFileSizeBytes === undefined ||
    input.maxFileSizeBytes === null ||
    input.maxFileSizeBytes === ''
      ? DEFAULT_TASK_PROOF_MAX_FILE_BYTES
      : Number(input.maxFileSizeBytes);
  if (
    !Number.isFinite(rawMaxBytes) ||
    rawMaxBytes < 1024 ||
    rawMaxBytes > DEFAULT_TASK_PROOF_MAX_FILE_BYTES
  ) {
    const err = new Error(
      'Maximum file size per proof image must be between 1 KB and 5 MB.'
    ) as Error & {statusCode?: number};
    err.statusCode = 400;
    throw err;
  }

  return {
    required: true,
    instructions,
    minImages: rawMin,
    maxImages: rawMax,
    maxFileSizeBytes: Math.floor(rawMaxBytes),
  };
}
