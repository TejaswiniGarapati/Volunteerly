import crypto from 'crypto';
import path from 'path';
import type {Response} from 'express';
import mongoose from 'mongoose';
import {
  deletePrivateCloudinaryAsset,
  fetchPrivateDocumentBuffer,
  uploadPrivateBufferToCloudinary,
  type PrivateUploadResult,
} from '../config/cloudinary.ts';
import type {AuthenticatedRequest} from '../middleware/auth.ts';
import {AuditLog} from '../models/AuditLog.ts';
import {Event} from '../models/Event.ts';
import {NgoProfile} from '../models/NgoProfile.ts';
import {Notification} from '../models/Notification.ts';
import {StudentProfile} from '../models/StudentProfile.ts';
import {
  DEFAULT_TASK_PROOF_MAX_FILE_BYTES,
  DEFAULT_TASK_PROOF_MAX_IMAGES,
  DEFAULT_TASK_PROOF_MIN_IMAGES,
  Task,
  type ITaskProofImage,
  type ITaskProofSubmission,
  type TaskProofStatus,
} from '../models/Task.ts';
import {User} from '../models/User.ts';
import {enqueueEmailForExistingNotification} from '../services/notificationService.ts';
import {validateTaskProofImageFiles} from '../utils/fileSignatures.ts';
import {optionalPlainString} from '../utils/sanitize.ts';
import {
  serializeTaskForClient,
  type TaskProofViewerRole,
} from '../utils/taskProofSerializer.ts';

export interface TaskProofStorageAdapter {
  uploadBuffer: (
    buffer: Buffer,
    folder: string,
    originalName: string
  ) => Promise<PrivateUploadResult>;
  deleteAsset: (publicId: string, resourceType: string) => Promise<void>;
  fetchBuffer: (
    publicId: string,
    resourceType: string,
    format?: string
  ) => Promise<{buffer: Buffer; contentType: string}>;
}

const defaultStorageAdapter: TaskProofStorageAdapter = {
  uploadBuffer: uploadPrivateBufferToCloudinary,
  deleteAsset: deletePrivateCloudinaryAsset,
  fetchBuffer: fetchPrivateDocumentBuffer,
};

const VALID_REVIEW_ACTIONS = new Set(['approve', 'request_resubmission', 'reject']);
const VALID_PROOF_STATUSES = new Set<TaskProofStatus>([
  'not_required',
  'awaiting_submission',
  'pending_review',
  'changes_requested',
  'rejected',
  'approved',
]);

function parsePagination(query: Record<string, unknown>): {
  page: number;
  limit: number;
  skip: number;
} {
  const rawPage = Number.parseInt(String(query.page ?? '1'), 10);
  const rawLimit = Number.parseInt(String(query.limit ?? '20'), 10);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? rawPage : 1;
  const limit =
    Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.min(rawLimit, 50) : 20;
  return {page, limit, skip: (page - 1) * limit};
}

function sanitizeDownloadFilename(rawName: string): string {
  const base = path.basename(rawName || 'proof-image.jpg');
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
  return cleaned || 'proof-image.jpg';
}

function buildStudentTaskDeepLink(eventId: string, taskId: string): string {
  return `/dashboard?tab=tasks&eventId=${encodeURIComponent(eventId)}&taskId=${encodeURIComponent(taskId)}`;
}

function buildNgoTaskDeepLink(eventId: string, taskId: string): string {
  return `/dashboard?tab=events&eventId=${encodeURIComponent(eventId)}&taskId=${encodeURIComponent(taskId)}`;
}

function buildAdminTaskDeepLink(eventId: string, taskId: string): string {
  return `/dashboard?tab=verifications&eventId=${encodeURIComponent(eventId)}&taskId=${encodeURIComponent(taskId)}`;
}

async function rollbackUploadedAssets(
  assets: Array<{publicId: string; resourceType: string}>,
  storage: TaskProofStorageAdapter
): Promise<void> {
  if (assets.length === 0) return;
  await Promise.allSettled(
    assets.map((a) => storage.deleteAsset(a.publicId, a.resourceType))
  );
}

export async function handleSubmitStudentTaskProof(
  req: AuthenticatedRequest,
  res: Response,
  storage: TaskProofStorageAdapter = defaultStorageAdapter
): Promise<void> {
  const student = req.authUser!;
  const {taskId} = req.params;

  if (!mongoose.isValidObjectId(taskId)) {
    res.status(400).json({success: false, error: 'Invalid task ID.'});
    return;
  }

  const task = await Task.findById(taskId);
  if (!task) {
    res.status(404).json({success: false, error: 'Task not found.'});
    return;
  }

  if (String(task.assignedToStudentId) !== String(student._id)) {
    res.status(403).json({
      success: false,
      error: 'Forbidden: you can only submit proof for tasks assigned to you.',
    });
    return;
  }

  const event = await Event.findById(task.eventId).lean();
  if (!event) {
    res.status(404).json({success: false, error: 'Associated event not found.'});
    return;
  }
  if (event.status === 'cancelled') {
    res.status(400).json({
      success: false,
      error: 'Cannot submit proof for a task on a cancelled event.',
    });
    return;
  }

  if (!task.proofConfig?.required) {
    res.status(400).json({
      success: false,
      code: 'PROOF_NOT_REQUIRED',
      error: 'Image proof is not required for this task. You can mark it completed directly.',
    });
    return;
  }

  if (task.status === 'completed' || task.proofStatus === 'approved') {
    res.status(409).json({
      success: false,
      code: 'TASK_ALREADY_COMPLETED',
      error: 'This task completion has already been approved by the NGO.',
    });
    return;
  }

  if (task.proofStatus === 'pending_review') {
    res.status(409).json({
      success: false,
      code: 'SUBMISSION_ALREADY_PENDING',
      error:
        'A proof submission is already pending NGO review. Wait for the NGO decision before submitting again.',
    });
    return;
  }

  const note = optionalPlainString(req.body?.note);
  if (note.length > 500) {
    res.status(400).json({
      success: false,
      error: 'Submission note cannot exceed 500 characters.',
    });
    return;
  }

  const files = Array.isArray(req.files)
    ? (req.files as Express.Multer.File[])
    : [];
  const minImages = task.proofConfig.minImages ?? DEFAULT_TASK_PROOF_MIN_IMAGES;
  const maxImages = task.proofConfig.maxImages ?? DEFAULT_TASK_PROOF_MAX_IMAGES;
  const maxFileBytes =
    task.proofConfig.maxFileSizeBytes ?? DEFAULT_TASK_PROOF_MAX_FILE_BYTES;

  if (files.length < minImages) {
    res.status(400).json({
      success: false,
      code: 'INSUFFICIENT_PROOF_IMAGES',
      error: `Upload at least ${minImages} image${minImages === 1 ? '' : 's'} as proof for this task.`,
    });
    return;
  }
  if (files.length > maxImages) {
    res.status(400).json({
      success: false,
      code: 'TOO_MANY_PROOF_IMAGES',
      error: `You can upload at most ${maxImages} image${maxImages === 1 ? '' : 's'} for this task.`,
    });
    return;
  }

  let validatedFiles;
  try {
    validatedFiles = validateTaskProofImageFiles(files, maxFileBytes);
  } catch (err) {
    const e = err as Error & {statusCode?: number};
    res.status(e.statusCode || 400).json({
      success: false,
      code: 'INVALID_PROOF_IMAGE',
      error: e.message || 'One or more uploaded images are invalid.',
    });
    return;
  }

  const existingSubmissions = Array.isArray(task.proofSubmissions)
    ? task.proofSubmissions
    : [];
  const nextSubmissionNumber =
    existingSubmissions.reduce(
      (max, sub) => Math.max(max, Number(sub.submissionNumber || 0)),
      0
    ) + 1;
  const isResubmission = nextSubmissionNumber > 1;

  const folder = `volunteerly/private-task-proofs/${String(task.eventId)}/${String(task._id)}`;
  const uploadedAssets: Array<{publicId: string; resourceType: string}> = [];
  const imageSubdocs: ITaskProofImage[] = [];

  try {
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const validated = validatedFiles[i];
      const safeOriginal = sanitizeDownloadFilename(file.originalname);
      const uniqueUploadName = `sub${nextSubmissionNumber}_${i + 1}_${crypto.randomBytes(4).toString('hex')}_${safeOriginal}`;

      const uploaded = await storage.uploadBuffer(
        file.buffer,
        folder,
        uniqueUploadName
      );
      uploadedAssets.push({
        publicId: uploaded.publicId,
        resourceType: uploaded.resourceType || 'image',
      });

      imageSubdocs.push({
        _id: new mongoose.Types.ObjectId(),
        cloudinaryPublicId: uploaded.publicId,
        resourceType: 'image',
        format: uploaded.format || validated.kind,
        bytes: file.buffer.length,
        originalName: safeOriginal,
        mimeType: validated.canonicalMimeType,
        accessMode: 'authenticated',
        uploadedAt: new Date(),
      });
    }

    const newSubmission: ITaskProofSubmission = {
      _id: new mongoose.Types.ObjectId(),
      submissionNumber: nextSubmissionNumber,
      submittedByStudentId: student._id,
      submittedAt: new Date(),
      note,
      status: 'pending_review',
      reviewNote: '',
      reviewedByUserId: null,
      reviewedByRole: null,
      reviewedAt: null,
      images: imageSubdocs,
    };

    if (!Array.isArray(task.proofSubmissions)) {
      task.proofSubmissions = [];
    }
    task.proofSubmissions.push(newSubmission);
    task.latestSubmissionId = newSubmission._id;
    task.proofStatus = 'pending_review';
    if (task.status === 'assigned') {
      task.status = 'in_progress';
    }
    // Uploading proof alone must NEVER mark the task completed.
    task.completedAt = null;

    await task.validate();
    await task.save();

    const eventIdStr = String(task.eventId);
    const taskIdStr = String(task._id);
    const studentDeepLink = buildStudentTaskDeepLink(eventIdStr, taskIdStr);
    const ngoDeepLink = buildNgoTaskDeepLink(eventIdStr, taskIdStr);

    await AuditLog.create({
      actorUserId: student._id,
      actorRole: 'student',
      action: isResubmission ? 'TASK_PROOF_RESUBMITTED' : 'TASK_PROOF_SUBMITTED',
      targetUserId: task.ngoUserId,
      details: {
        taskId: taskIdStr,
        eventId: eventIdStr,
        submissionId: String(newSubmission._id),
        submissionNumber: nextSubmissionNumber,
        imageCount: imageSubdocs.length,
      },
      ipAddress: req.ip || '',
    });

    const studentProfile = await StudentProfile.findOne({userId: student._id})
      .select('fullName')
      .lean();
    const studentName = studentProfile?.fullName || 'A volunteer';

    // Notify student (confirmation)
    const studentNotif = await Notification.create({
      recipientUserId: student._id,
      title: isResubmission
        ? `Proof Resubmitted (${task.title})`
        : `Proof Submitted (${task.title})`,
      message: `Your task proof (${imageSubdocs.length} image${imageSubdocs.length === 1 ? '' : 's'}, submission #${nextSubmissionNumber}) for '${task.title}' is awaiting NGO review.`,
      type: 'task',
      relatedEntityId: taskIdStr,
      eventId: task.eventId,
      deepLink: studentDeepLink,
      metadata: {
        taskId: taskIdStr,
        submissionId: String(newSubmission._id),
        proofStatus: 'pending_review',
      },
    });

    await enqueueEmailForExistingNotification({
      recipientUserId: student._id,
      notificationId: studentNotif?._id || null,
      type: 'task',
      category: 'transactional',
      priority: 'normal',
      eventId: task.eventId,
      title: isResubmission
        ? `Proof Resubmitted (${task.title})`
        : `Proof Submitted (${task.title})`,
      message: `Your task proof for '${task.title}' (${event.title}) was received and is awaiting NGO review.`,
      dedupeKey: `task:proof:student:${taskIdStr}:sub:${nextSubmissionNumber}`,
      deepLink: studentDeepLink,
      badgeText: 'Task Proof',
    });

    // Notify NGO (review requested)
    const ngoTitle = isResubmission
      ? `Task Proof Resubmitted (${event.title})`
      : `Task Proof Submitted (${event.title})`;
    const ngoMessage = `${studentName} ${isResubmission ? 'resubmitted' : 'submitted'} ${imageSubdocs.length} image${imageSubdocs.length === 1 ? '' : 's'} for task '${task.title}'. Review the evidence to approve or request changes.`;

    const ngoNotif = await Notification.create({
      recipientUserId: task.ngoUserId,
      title: ngoTitle,
      message: ngoMessage,
      type: 'task',
      relatedEntityId: taskIdStr,
      eventId: task.eventId,
      deepLink: ngoDeepLink,
      metadata: {
        taskId: taskIdStr,
        submissionId: String(newSubmission._id),
        submissionNumber: nextSubmissionNumber,
        proofStatus: 'pending_review',
      },
    });

    await enqueueEmailForExistingNotification({
      recipientUserId: task.ngoUserId,
      notificationId: ngoNotif?._id || null,
      type: 'task',
      category: 'transactional',
      priority: 'normal',
      eventId: task.eventId,
      title: ngoTitle,
      message: ngoMessage,
      dedupeKey: `task:proof:ngo:${taskIdStr}:sub:${nextSubmissionNumber}`,
      deepLink: ngoDeepLink,
      badgeText: 'Evidence Review',
    });

    res.status(201).json({
      success: true,
      message: isResubmission
        ? 'Updated proof resubmitted and sent for NGO review.'
        : 'Task proof submitted and sent for NGO review.',
      submissionId: String(newSubmission._id),
      task: serializeTaskForClient(task, 'student'),
    });
  } catch (err) {
    await rollbackUploadedAssets(uploadedAssets, storage);
    throw err;
  }
}

export async function submitStudentTaskProof(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  await handleSubmitStudentTaskProof(req, res, defaultStorageAdapter);
}

export async function reviewNgoTaskProof(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
  const {taskId, submissionId} = req.params;

  if (!mongoose.isValidObjectId(taskId) || !mongoose.isValidObjectId(submissionId)) {
    res.status(400).json({
      success: false,
      error: 'Invalid task ID or submission ID.',
    });
    return;
  }

  const action = optionalPlainString(req.body?.action).toLowerCase();
  if (!VALID_REVIEW_ACTIONS.has(action)) {
    res.status(400).json({
      success: false,
      error: "Review action must be 'approve', 'request_resubmission', or 'reject'.",
    });
    return;
  }

  const reviewNote = optionalPlainString(req.body?.reviewNote);
  if (reviewNote.length > 1000) {
    res.status(400).json({
      success: false,
      error: 'Review feedback cannot exceed 1000 characters.',
    });
    return;
  }

  if (
    (action === 'reject' || action === 'request_resubmission') &&
    reviewNote.length < 5
  ) {
    res.status(400).json({
      success: false,
      error:
        action === 'reject'
          ? 'Provide a clear rejection reason (at least 5 characters).'
          : 'Provide clear resubmission instructions (at least 5 characters).',
    });
    return;
  }

  const task = await Task.findById(taskId);
  if (!task) {
    res.status(404).json({success: false, error: 'Task not found.'});
    return;
  }

  if (String(task.ngoUserId) !== String(ngoUser._id)) {
    res.status(403).json({
      success: false,
      error: 'Forbidden: only the NGO that owns this task can review its proof.',
    });
    return;
  }

  if (task.status === 'completed' && task.proofStatus === 'approved') {
    res.status(409).json({
      success: false,
      code: 'ALREADY_APPROVED',
      error: 'This task completion has already been approved.',
    });
    return;
  }

  const submissions = Array.isArray(task.proofSubmissions)
    ? task.proofSubmissions
    : [];
  const submission = submissions.find((s) => String(s._id) === String(submissionId));
  if (!submission) {
    res.status(404).json({
      success: false,
      error: 'Proof submission not found for this task.',
    });
    return;
  }

  if (submission.status !== 'pending_review') {
    res.status(409).json({
      success: false,
      code: 'SUBMISSION_ALREADY_REVIEWED',
      error: `This proof submission has already been reviewed (${submission.status}).`,
    });
    return;
  }

  const now = new Date();
  submission.reviewedByUserId = ngoUser._id;
  submission.reviewedByRole = 'ngo';
  submission.reviewedAt = now;
  submission.reviewNote = reviewNote;

  let auditAction = 'TASK_PROOF_APPROVED';
  let studentTitle = '';
  let studentMessage = '';

  if (action === 'approve') {
    submission.status = 'approved';
    task.proofStatus = 'approved';
    task.approvedSubmissionId = submission._id;
    task.status = 'completed';
    task.completedAt = now;
    auditAction = 'TASK_PROOF_APPROVED';
    studentTitle = `Task Completion Approved (${task.title})`;
    studentMessage = `Your proof submission #${submission.submissionNumber} for '${task.title}' was approved. The task is now marked completed.${
      reviewNote ? ` NGO note: ${reviewNote}` : ''
    }`;
  } else if (action === 'request_resubmission') {
    submission.status = 'changes_requested';
    task.proofStatus = 'changes_requested';
    task.status = 'in_progress';
    task.completedAt = null;
    auditAction = 'TASK_PROOF_CHANGES_REQUESTED';
    studentTitle = `Resubmission Requested (${task.title})`;
    studentMessage = `The NGO requested updated proof for '${task.title}' (submission #${submission.submissionNumber}). Instructions: ${reviewNote}`;
  } else {
    submission.status = 'rejected';
    task.proofStatus = 'rejected';
    task.status = 'in_progress';
    task.completedAt = null;
    auditAction = 'TASK_PROOF_REJECTED';
    studentTitle = `Task Proof Rejected (${task.title})`;
    studentMessage = `Your proof submission #${submission.submissionNumber} for '${task.title}' was rejected. Reason: ${reviewNote}. You may upload updated proof to try again.`;
  }

  await task.validate();
  await task.save();

  const eventIdStr = String(task.eventId);
  const taskIdStr = String(task._id);
  const studentDeepLink = buildStudentTaskDeepLink(eventIdStr, taskIdStr);

  await AuditLog.create({
    actorUserId: ngoUser._id,
    actorRole: 'ngo',
    action: auditAction,
    targetUserId: task.assignedToStudentId,
    details: {
      taskId: taskIdStr,
      eventId: eventIdStr,
      submissionId: String(submission._id),
      submissionNumber: submission.submissionNumber,
      decision: action,
      reviewNote,
    },
    ipAddress: req.ip || '',
  });

  const notif = await Notification.create({
    recipientUserId: task.assignedToStudentId,
    title: studentTitle,
    message: studentMessage,
    type: 'task',
    relatedEntityId: taskIdStr,
    eventId: task.eventId,
    deepLink: studentDeepLink,
    metadata: {
      taskId: taskIdStr,
      submissionId: String(submission._id),
      proofStatus: task.proofStatus,
      decision: action,
    },
  });

  await enqueueEmailForExistingNotification({
    recipientUserId: task.assignedToStudentId,
    notificationId: notif?._id || null,
    type: 'task',
    category: 'transactional',
    priority: action === 'approve' ? 'normal' : 'important',
    eventId: task.eventId,
    title: studentTitle,
    message: studentMessage,
    dedupeKey: `task:proof:review:${taskIdStr}:${String(submission._id)}:${action}`,
    deepLink: studentDeepLink,
    badgeText:
      action === 'approve'
        ? 'Completion Approved'
        : action === 'request_resubmission'
          ? 'Resubmission Requested'
          : 'Proof Rejected',
  });

  res.status(200).json({
    success: true,
    message:
      action === 'approve'
        ? 'Task completion approved.'
        : action === 'request_resubmission'
          ? 'Resubmission requested from the volunteer.'
          : 'Task proof rejected.',
    task: serializeTaskForClient(task, 'ngo'),
  });
}

export function createStreamTaskProofImageHandler(
  viewerRole: TaskProofViewerRole,
  storage: TaskProofStorageAdapter = defaultStorageAdapter
) {
  return async function streamTaskProofImage(
    req: AuthenticatedRequest,
    res: Response
  ): Promise<void> {
    const user = req.authUser!;
    const {taskId, imageId} = req.params;

    if (!mongoose.isValidObjectId(taskId) || !mongoose.isValidObjectId(imageId)) {
      res.status(400).json({success: false, error: 'Invalid task ID or image ID.'});
      return;
    }

    if (user.role !== viewerRole) {
      res.status(403).json({
        success: false,
        error: 'Forbidden: role mismatch for this image endpoint.',
      });
      return;
    }

    const task = await Task.findById(taskId).lean();
    if (!task) {
      res.status(404).json({success: false, error: 'Task not found.'});
      return;
    }

    if (
      viewerRole === 'student' &&
      String(task.assignedToStudentId) !== String(user._id)
    ) {
      res.status(403).json({
        success: false,
        error: 'Forbidden: you can only view proof images for your own tasks.',
      });
      return;
    }

    if (viewerRole === 'ngo' && String(task.ngoUserId) !== String(user._id)) {
      res.status(403).json({
        success: false,
        error: 'Forbidden: you can only view proof images for tasks owned by your NGO.',
      });
      return;
    }

    let foundImage: ITaskProofImage | null = null;
    let foundSubmissionId: string | null = null;
    const submissions = Array.isArray(task.proofSubmissions)
      ? task.proofSubmissions
      : [];
    for (const sub of submissions) {
      const img = (sub.images || []).find(
        (candidate) => String(candidate._id) === String(imageId)
      );
      if (img) {
        foundImage = img;
        foundSubmissionId = String(sub._id);
        break;
      }
    }

    if (!foundImage) {
      res.status(404).json({success: false, error: 'Proof image not found.'});
      return;
    }

    const {buffer} = await storage.fetchBuffer(
      foundImage.cloudinaryPublicId,
      foundImage.resourceType || 'image',
      foundImage.format
    );

    if (viewerRole === 'admin') {
      await AuditLog.create({
        actorUserId: user._id,
        actorRole: 'admin',
        action: 'ADMIN_VIEWED_TASK_PROOF_IMAGE',
        targetUserId: task.assignedToStudentId,
        details: {
          taskId: String(task._id),
          eventId: String(task.eventId),
          submissionId: foundSubmissionId,
          imageId: String(foundImage._id),
        },
        ipAddress: req.ip || '',
      });
    }

    const safeName = sanitizeDownloadFilename(foundImage.originalName);
    res.setHeader('Content-Type', foundImage.mimeType || 'image/jpeg');
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
    res.status(200).send(buffer);
  };
}

export const streamStudentTaskProofImage = createStreamTaskProofImageHandler('student');
export const streamNgoTaskProofImage = createStreamTaskProofImageHandler('ngo');
export const streamAdminTaskProofImage = createStreamTaskProofImageHandler('admin');

export async function listAdminTaskProofs(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const {page, limit, skip} = parsePagination(req.query as Record<string, unknown>);
  const proofStatusParam = optionalPlainString(req.query.proofStatus);
  const eventIdParam = optionalPlainString(req.query.eventId);
  const taskIdParam = optionalPlainString(req.query.taskId);
  const search = optionalPlainString(req.query.search).toLowerCase();

  const filter: Record<string, unknown> = {'proofConfig.required': true};
  if (proofStatusParam) {
    if (!VALID_PROOF_STATUSES.has(proofStatusParam as TaskProofStatus)) {
      res.status(400).json({success: false, error: 'Invalid proofStatus filter.'});
      return;
    }
    filter.proofStatus = proofStatusParam;
  }
  if (eventIdParam) {
    if (!mongoose.isValidObjectId(eventIdParam)) {
      res.status(400).json({success: false, error: 'Invalid eventId filter.'});
      return;
    }
    filter.eventId = new mongoose.Types.ObjectId(eventIdParam);
  }
  if (taskIdParam) {
    if (!mongoose.isValidObjectId(taskIdParam)) {
      res.status(400).json({success: false, error: 'Invalid taskId filter.'});
      return;
    }
    filter._id = new mongoose.Types.ObjectId(taskIdParam);
  }

  const tasksRaw = await Task.find(filter)
    .sort({updatedAt: -1})
    .lean();

  const eventIds = [...new Set(tasksRaw.map((t) => String(t.eventId)))];
  const studentIds = [...new Set(tasksRaw.map((t) => String(t.assignedToStudentId)))];
  const ngoIds = [...new Set(tasksRaw.map((t) => String(t.ngoUserId)))];
  const userIds = [...new Set([...studentIds, ...ngoIds])];

  const [events, users, studentProfiles, ngoProfiles] = await Promise.all([
    eventIds.length > 0
      ? Event.find({_id: {$in: eventIds}})
          .select('title status startDate endDate')
          .lean()
      : [],
    userIds.length > 0
      ? User.find({_id: {$in: userIds}})
          .select('email uniquePlatformId role')
          .lean()
      : [],
    studentIds.length > 0
      ? StudentProfile.find({userId: {$in: studentIds}})
          .select('userId fullName institution')
          .lean()
      : [],
    ngoIds.length > 0
      ? NgoProfile.find({userId: {$in: ngoIds}})
          .select('userId organizationName')
          .lean()
      : [],
  ]);

  const eventMap = new Map(events.map((e) => [String(e._id), e]));
  const userMap = new Map(users.map((u) => [String(u._id), u]));
  const studentProfileMap = new Map(studentProfiles.map((p) => [String(p.userId), p]));
  const ngoProfileMap = new Map(ngoProfiles.map((p) => [String(p.userId), p]));

  const filtered = search
    ? tasksRaw.filter((t) => {
        const event = eventMap.get(String(t.eventId));
        const stuUser = userMap.get(String(t.assignedToStudentId));
        const ngoUser = userMap.get(String(t.ngoUserId));
        const stuProfile = studentProfileMap.get(String(t.assignedToStudentId));
        const ngoProfile = ngoProfileMap.get(String(t.ngoUserId));
        const haystack = [
          t.title,
          event?.title,
          stuUser?.uniquePlatformId,
          stuUser?.email,
          stuProfile?.fullName,
          ngoUser?.uniquePlatformId,
          ngoUser?.email,
          ngoProfile?.organizationName,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return haystack.includes(search);
      })
    : tasksRaw;

  const total = filtered.length;
  const pageTasks = filtered.slice(skip, skip + limit);
  const pageTaskIds = pageTasks.map((t) => String(t._id));

  const auditLogs =
    pageTaskIds.length > 0
      ? await AuditLog.find({
          'details.taskId': {$in: pageTaskIds},
          action: {
            $in: [
              'TASK_PROOF_SUBMITTED',
              'TASK_PROOF_RESUBMITTED',
              'TASK_PROOF_APPROVED',
              'TASK_PROOF_CHANGES_REQUESTED',
              'TASK_PROOF_REJECTED',
              'ADMIN_TASK_PROOF_NOTE',
              'ADMIN_VIEWED_TASK_PROOF_IMAGE',
            ],
          },
        })
          .sort({createdAt: -1})
          .limit(200)
          .lean()
      : [];

  const auditByTask = new Map<string, Array<Record<string, unknown>>>();
  for (const log of auditLogs) {
    const tid = String((log.details as Record<string, unknown>)?.taskId || '');
    if (!tid) continue;
    const list = auditByTask.get(tid) || [];
    if (list.length < 15) {
      list.push({
        _id: String(log._id),
        action: log.action,
        actorRole: log.actorRole,
        details: log.details,
        createdAt: log.createdAt,
      });
      auditByTask.set(tid, list);
    }
  }

  const items = pageTasks.map((t) => {
    const serialized = serializeTaskForClient(t as unknown as Record<string, unknown> & {_id: unknown}, 'admin');
    const stuUser = userMap.get(String(t.assignedToStudentId));
    const ngoUser = userMap.get(String(t.ngoUserId));
    const stuProfile = studentProfileMap.get(String(t.assignedToStudentId));
    const ngoProfile = ngoProfileMap.get(String(t.ngoUserId));
    return {
      ...serialized,
      event: eventMap.get(String(t.eventId)) || null,
      student: {
        userId: String(t.assignedToStudentId),
        fullName: stuProfile?.fullName || '',
        institution: stuProfile?.institution || '',
        uniquePlatformId: stuUser?.uniquePlatformId || null,
        email: stuUser?.email || '',
      },
      ngo: {
        userId: String(t.ngoUserId),
        organizationName: ngoProfile?.organizationName || '',
        uniquePlatformId: ngoUser?.uniquePlatformId || null,
        email: ngoUser?.email || '',
      },
      auditTrail: auditByTask.get(String(t._id)) || [],
    };
  });

  res.status(200).json({
    success: true,
    tasks: items,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  });
}

export async function recordAdminTaskProofNote(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const admin = req.authUser!;
  const {taskId} = req.params;

  if (!mongoose.isValidObjectId(taskId)) {
    res.status(400).json({success: false, error: 'Invalid task ID.'});
    return;
  }

  const note = optionalPlainString(req.body?.note);
  if (note.length < 5 || note.length > 1000) {
    res.status(400).json({
      success: false,
      error: 'Oversight note must be between 5 and 1000 characters.',
    });
    return;
  }

  const notifyParties = Boolean(req.body?.notifyParties);
  const task = await Task.findById(taskId).lean();
  if (!task) {
    res.status(404).json({success: false, error: 'Task not found.'});
    return;
  }

  await AuditLog.create({
    actorUserId: admin._id,
    actorRole: 'admin',
    action: 'ADMIN_TASK_PROOF_NOTE',
    targetUserId: task.assignedToStudentId,
    details: {
      taskId: String(task._id),
      eventId: String(task.eventId),
      note,
      notifyParties,
    },
    ipAddress: req.ip || '',
  });

  if (notifyParties) {
    const eventIdStr = String(task.eventId);
    const taskIdStr = String(task._id);
    await Promise.all([
      Notification.create({
        recipientUserId: task.ngoUserId,
        title: `Admin Note on Task Proof (${task.title})`,
        message: note,
        type: 'task',
        relatedEntityId: taskIdStr,
        eventId: task.eventId,
        deepLink: buildNgoTaskDeepLink(eventIdStr, taskIdStr),
        metadata: {taskId: taskIdStr, adminOversight: true},
      }),
      Notification.create({
        recipientUserId: task.assignedToStudentId,
        title: `Admin Note on Task Proof (${task.title})`,
        message: note,
        type: 'task',
        relatedEntityId: taskIdStr,
        eventId: task.eventId,
        deepLink: buildStudentTaskDeepLink(eventIdStr, taskIdStr),
        metadata: {taskId: taskIdStr, adminOversight: true},
      }),
    ]);
  }

  res.status(201).json({
    success: true,
    message: notifyParties
      ? 'Admin oversight note recorded and parties notified.'
      : 'Admin oversight note recorded in audit log.',
    deepLink: buildAdminTaskDeepLink(String(task.eventId), String(task._id)),
  });
}
