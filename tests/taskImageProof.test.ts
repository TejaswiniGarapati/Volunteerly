import assert from 'node:assert/strict';
import {afterEach, beforeEach, describe, it} from 'node:test';
import mongoose from 'mongoose';
import type {Response} from 'express';
import {
  createStreamTaskProofImageHandler,
  handleSubmitStudentTaskProof,
  listAdminTaskProofs,
  recordAdminTaskProofNote,
  reviewNgoTaskProof,
  type TaskProofStorageAdapter,
} from '../backend/controllers/taskProofController.ts';
import {updateNgoTask} from '../backend/controllers/eventController.ts';
import {updateStudentTaskStatus} from '../backend/controllers/studentController.ts';
import {AuditLog} from '../backend/models/AuditLog.ts';
import {CreditTransaction} from '../backend/models/CreditTransaction.ts';
import {Event} from '../backend/models/Event.ts';
import {NgoProfile} from '../backend/models/NgoProfile.ts';
import {Notification} from '../backend/models/Notification.ts';
import {NotificationLog} from '../backend/models/NotificationLog.ts';
import {StudentProfile} from '../backend/models/StudentProfile.ts';
import {Task} from '../backend/models/Task.ts';
import {User} from '../backend/models/User.ts';
import {
  detectTaskProofImageSignature,
  validateTaskProofImageFile,
} from '../backend/utils/fileSignatures.ts';
import {
  parseAndValidateTaskProofConfig,
  serializeTaskForClient,
} from '../backend/utils/taskProofSerializer.ts';
import {resolveNotificationDeepLink} from '../frontend/src/utils/notificationLinks.ts';

const JPEG_BYTES = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9,
]);
const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48,
]);
const WEBP_BYTES = Buffer.concat([
  Buffer.from('RIFF', 'ascii'),
  Buffer.from([0x24, 0x00, 0x00, 0x00]),
  Buffer.from('WEBP', 'ascii'),
  Buffer.from('VP8 ', 'ascii'),
]);
const FAKE_HTML_BYTES = Buffer.from('<html><script>alert(1)</script></html>', 'utf8');

function createMockRes() {
  const headers = new Map<string, string>();
  let statusCode = 200;
  let body: unknown = null;
  const res = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    setHeader(name: string, value: string) {
      headers.set(name.toLowerCase(), value);
      return res;
    },
    json(payload: unknown) {
      body = payload;
      return res;
    },
    send(payload: unknown) {
      body = payload;
      return res;
    },
  };
  return {
    res: res as unknown as Response,
    getStatus: () => statusCode,
    getBody: () => body as Record<string, unknown>,
    getHeader: (name: string) => headers.get(name.toLowerCase()),
  };
}

function makeLeanQuery<T>(value: T) {
  return {
    select() {
      return this;
    },
    sort() {
      return this;
    },
    limit() {
      return this;
    },
    lean: async () => value,
  };
}

describe('Task Image Proof & Completion Verification', () => {
  const origTaskFindById = Task.findById;
  const origTaskFind = Task.find;
  const origEventFindById = Event.findById;
  const origEventFind = Event.find;
  const origAuditCreate = AuditLog.create;
  const origAuditFind = AuditLog.find;
  const origNotifCreate = Notification.create;
  const origNotifLogFindOne = NotificationLog.findOne;
  const origNotifLogCreate = NotificationLog.create;
  const origStudentFindOne = StudentProfile.findOne;
  const origStudentFind = StudentProfile.find;
  const origNgoFind = NgoProfile.find;
  const origUserFind = User.find;
  const origUserFindById = User.findById;
  const origCreditCreate = CreditTransaction.create;

  let auditLogs: Array<Record<string, unknown>> = [];
  let notifications: Array<Record<string, unknown>> = [];
  let creditCreateCalls = 0;

  beforeEach(() => {
    auditLogs = [];
    notifications = [];
    creditCreateCalls = 0;

    (AuditLog as unknown as Record<string, unknown>).create = async (doc: Record<string, unknown>) => {
      auditLogs.push(doc);
      return {...doc, _id: new mongoose.Types.ObjectId()};
    };
    (Notification as unknown as Record<string, unknown>).create = async (doc: Record<string, unknown>) => {
      const created = {...doc, _id: new mongoose.Types.ObjectId()};
      notifications.push(created);
      return created;
    };
    (NotificationLog as unknown as Record<string, unknown>).findOne = () => makeLeanQuery(null);
    (NotificationLog as unknown as Record<string, unknown>).create = async (doc: Record<string, unknown>) => ({
      ...doc,
      _id: new mongoose.Types.ObjectId(),
    });
    (StudentProfile as unknown as Record<string, unknown>).findOne = () =>
      makeLeanQuery({fullName: 'Aarav Patel'});
    (User as unknown as Record<string, unknown>).findById = () =>
      makeLeanQuery({email: 'test@volunteerly.local', role: 'student'});
    (CreditTransaction as unknown as Record<string, unknown>).create = async () => {
      creditCreateCalls += 1;
      throw new Error('Credits must NOT be awarded on task proof approval!');
    };
  });

  afterEach(() => {
    (Task as unknown as Record<string, unknown>).findById = origTaskFindById;
    (Task as unknown as Record<string, unknown>).find = origTaskFind;
    (Event as unknown as Record<string, unknown>).findById = origEventFindById;
    (Event as unknown as Record<string, unknown>).find = origEventFind;
    (AuditLog as unknown as Record<string, unknown>).create = origAuditCreate;
    (AuditLog as unknown as Record<string, unknown>).find = origAuditFind;
    (Notification as unknown as Record<string, unknown>).create = origNotifCreate;
    (NotificationLog as unknown as Record<string, unknown>).findOne = origNotifLogFindOne;
    (NotificationLog as unknown as Record<string, unknown>).create = origNotifLogCreate;
    (StudentProfile as unknown as Record<string, unknown>).findOne = origStudentFindOne;
    (StudentProfile as unknown as Record<string, unknown>).find = origStudentFind;
    (NgoProfile as unknown as Record<string, unknown>).find = origNgoFind;
    (User as unknown as Record<string, unknown>).find = origUserFind;
    (User as unknown as Record<string, unknown>).findById = origUserFindById;
    (CreditTransaction as unknown as Record<string, unknown>).create = origCreditCreate;
  });

  it('validates proofConfig defaults and rejects invalid configurations', () => {
    const disabled = parseAndValidateTaskProofConfig({required: false});
    assert.equal(disabled.required, false);

    const enabledDefault = parseAndValidateTaskProofConfig({
      required: true,
      instructions: 'Upload a clear photo of the cleanup site.',
    });
    assert.equal(enabledDefault.required, true);
    assert.equal(enabledDefault.minImages, 1);
    assert.equal(enabledDefault.maxImages, 3);

    assert.throws(
      () => parseAndValidateTaskProofConfig({required: true, instructions: 'hi'}),
      /at least 5 characters/
    );
    assert.throws(
      () =>
        parseAndValidateTaskProofConfig({
          required: true,
          instructions: 'Valid instructions here',
          minImages: 4,
          maxImages: 2,
        }),
      /cannot be less than minimum/
    );
    assert.throws(
      () =>
        parseAndValidateTaskProofConfig({
          required: true,
          instructions: 'Valid instructions here',
          minImages: 1,
          maxImages: 11,
        }),
      /between 1 and 10/
    );
  });

  it('validates JPG, JPEG, PNG, and WebP magic bytes and rejects spoofed or oversized files', () => {
    assert.equal(detectTaskProofImageSignature(JPEG_BYTES), 'jpeg');
    assert.equal(detectTaskProofImageSignature(PNG_BYTES), 'png');
    assert.equal(detectTaskProofImageSignature(WEBP_BYTES), 'webp');
    assert.equal(detectTaskProofImageSignature(FAKE_HTML_BYTES), null);

    const okJpg = validateTaskProofImageFile({
      buffer: JPEG_BYTES,
      originalname: 'proof.jpg',
      mimetype: 'image/jpeg',
      size: JPEG_BYTES.length,
    });
    assert.equal(okJpg.canonicalMimeType, 'image/jpeg');

    const okWebp = validateTaskProofImageFile({
      buffer: WEBP_BYTES,
      originalname: 'proof.webp',
      mimetype: 'image/webp',
      size: WEBP_BYTES.length,
    });
    assert.equal(okWebp.kind, 'webp');

    // Spoofed HTML renamed .jpg
    assert.throws(
      () =>
        validateTaskProofImageFile({
          buffer: FAKE_HTML_BYTES,
          originalname: 'malicious.jpg',
          mimetype: 'image/jpeg',
          size: FAKE_HTML_BYTES.length,
        }),
      /failed file signature verification/
    );

    // Mismatched extension (PNG bytes with .webp name)
    assert.throws(
      () =>
        validateTaskProofImageFile({
          buffer: PNG_BYTES,
          originalname: 'mismatch.webp',
          mimetype: 'image/webp',
          size: PNG_BYTES.length,
        }),
      /does not match its file extension/
    );

    // Empty file
    assert.throws(
      () =>
        validateTaskProofImageFile({
          buffer: Buffer.alloc(0),
          originalname: 'empty.png',
          mimetype: 'image/png',
          size: 0,
        }),
      /is empty/
    );

    // Oversized file
    assert.throws(
      () =>
        validateTaskProofImageFile(
          {
            buffer: PNG_BYTES,
            originalname: 'big.png',
            mimetype: 'image/png',
            size: PNG_BYTES.length,
          },
          5
        ),
      /exceeds the maximum allowed size/
    );
  });

  it('strips cloudinaryPublicId from serialized responses and builds role-scoped proxy URLs', () => {
    const taskId = new mongoose.Types.ObjectId();
    const imgId = new mongoose.Types.ObjectId();
    const subId = new mongoose.Types.ObjectId();
    const studentId = new mongoose.Types.ObjectId();

    const serialized = serializeTaskForClient(
      {
        _id: taskId,
        proofConfig: {
          required: true,
          instructions: 'Upload setup photo',
          minImages: 1,
          maxImages: 3,
          maxFileSizeBytes: 5 * 1024 * 1024,
        },
        proofStatus: 'pending_review',
        proofSubmissions: [
          {
            _id: subId,
            submissionNumber: 1,
            submittedByStudentId: studentId,
            submittedAt: new Date(),
            note: 'Done',
            status: 'pending_review',
            reviewNote: '',
            images: [
              {
                _id: imgId,
                cloudinaryPublicId: 'volunteerly/private-task-proofs/secret_id_123',
                resourceType: 'image',
                format: 'jpg',
                bytes: 1234,
                originalName: 'desk.jpg',
                mimeType: 'image/jpeg',
                accessMode: 'authenticated',
                uploadedAt: new Date(),
              },
            ],
          },
        ],
      },
      'student'
    );

    const json = JSON.stringify(serialized);
    assert.ok(!json.includes('cloudinaryPublicId'), 'Must never leak cloudinaryPublicId');
    assert.ok(!json.includes('secret_id_123'), 'Must never leak internal storage asset ID');
    assert.ok(
      json.includes(`/api/student/tasks/${String(taskId)}/proof-images/${String(imgId)}`),
      'Must emit role-scoped authenticated proxy URL'
    );
  });

  it('runs full submit -> request_resubmission -> resubmit (preserves history) -> approve lifecycle without premature credits', async () => {
    const studentId = new mongoose.Types.ObjectId();
    const ngoId = new mongoose.Types.ObjectId();
    const otherStudentId = new mongoose.Types.ObjectId();
    const otherNgoId = new mongoose.Types.ObjectId();
    const eventId = new mongoose.Types.ObjectId();
    const taskId = new mongoose.Types.ObjectId();

    const taskDoc: Record<string, unknown> = {
      _id: taskId,
      eventId,
      ngoUserId: ngoId,
      assignedToStudentId: studentId,
      title: 'Setup Registration Desk',
      description: 'Prepare check-in table',
      priority: 'high',
      status: 'assigned',
      completedAt: null,
      proofConfig: {
        required: true,
        instructions: 'Upload 1-2 photos of the setup desk.',
        minImages: 1,
        maxImages: 2,
        maxFileSizeBytes: 5 * 1024 * 1024,
      },
      proofStatus: 'awaiting_submission',
      proofSubmissions: [],
      latestSubmissionId: null,
      approvedSubmissionId: null,
      validate: async () => {},
      save: async () => taskDoc,
    };

    (Task as unknown as Record<string, unknown>).findById = (id: unknown) => {
      if (String(id) !== String(taskId)) {
        return Object.assign(Promise.resolve(null), {lean: async () => null});
      }
      return Object.assign(Promise.resolve(taskDoc), {lean: async () => taskDoc});
    };
    (Event as unknown as Record<string, unknown>).findById = () =>
      Object.assign(
        Promise.resolve({_id: eventId, title: 'Clean Park Drive', status: 'published'}),
        {lean: async () => ({_id: eventId, title: 'Clean Park Drive', status: 'published'})}
      );

    const uploadedBuffers = new Map<string, Buffer>();
    const deletedPublicIds: string[] = [];
    const storage: TaskProofStorageAdapter = {
      uploadBuffer: async (buffer, folder, originalName) => {
        const publicId = `${folder}/${originalName}_${uploadedBuffers.size + 1}`;
        uploadedBuffers.set(publicId, buffer);
        return {
          publicId,
          resourceType: 'image',
          format: 'jpeg',
          bytes: buffer.length,
          accessMode: 'authenticated',
        };
      },
      deleteAsset: async (publicId) => {
        deletedPublicIds.push(publicId);
      },
      fetchBuffer: async (publicId) => ({
        buffer: uploadedBuffers.get(publicId) || JPEG_BYTES,
        contentType: 'image/jpeg',
      }),
    };

    // 1. Direct manual completion bypass MUST be blocked for student & NGO
    {
      const r = createMockRes();
      await updateStudentTaskStatus(
        {
          authUser: {_id: studentId, role: 'student'},
          params: {taskId: String(taskId)},
          body: {status: 'completed'},
          ip: '127.0.0.1',
        } as never,
        r.res
      );
      assert.equal(r.getStatus(), 400);
      assert.equal(r.getBody().code, 'PROOF_SUBMISSION_REQUIRED');
    }
    {
      const r = createMockRes();
      await updateNgoTask(
        {
          authUser: {_id: ngoId, role: 'ngo'},
          params: {taskId: String(taskId)},
          body: {status: 'completed'},
          ip: '127.0.0.1',
        } as never,
        r.res
      );
      assert.equal(r.getStatus(), 400);
      assert.equal(r.getBody().code, 'PROOF_APPROVAL_REQUIRED');
    }

    // 2. Unrelated student cannot submit proof
    {
      const r = createMockRes();
      await handleSubmitStudentTaskProof(
        {
          authUser: {_id: otherStudentId, role: 'student'},
          params: {taskId: String(taskId)},
          body: {},
          files: [{buffer: JPEG_BYTES, originalname: 'a.jpg', mimetype: 'image/jpeg', size: JPEG_BYTES.length}],
          ip: '127.0.0.1',
        } as never,
        r.res,
        storage
      );
      assert.equal(r.getStatus(), 403);
    }

    // 3. Submit count validation (0 files & 3 files when max is 2)
    {
      const r = createMockRes();
      await handleSubmitStudentTaskProof(
        {
          authUser: {_id: studentId, role: 'student'},
          params: {taskId: String(taskId)},
          body: {},
          files: [],
          ip: '127.0.0.1',
        } as never,
        r.res,
        storage
      );
      assert.equal(r.getStatus(), 400);
      assert.equal(r.getBody().code, 'INSUFFICIENT_PROOF_IMAGES');
    }
    {
      const r = createMockRes();
      await handleSubmitStudentTaskProof(
        {
          authUser: {_id: studentId, role: 'student'},
          params: {taskId: String(taskId)},
          body: {},
          files: [
            {buffer: JPEG_BYTES, originalname: '1.jpg', mimetype: 'image/jpeg', size: JPEG_BYTES.length},
            {buffer: PNG_BYTES, originalname: '2.png', mimetype: 'image/png', size: PNG_BYTES.length},
            {buffer: WEBP_BYTES, originalname: '3.webp', mimetype: 'image/webp', size: WEBP_BYTES.length},
          ],
          ip: '127.0.0.1',
        } as never,
        r.res,
        storage
      );
      assert.equal(r.getStatus(), 400);
      assert.equal(r.getBody().code, 'TOO_MANY_PROOF_IMAGES');
    }

    // 4. Valid Submission #1 — MUST NOT mark task completed
    let sub1Id = '';
    let sub1ImgId = '';
    {
      const r = createMockRes();
      await handleSubmitStudentTaskProof(
        {
          authUser: {_id: studentId, role: 'student'},
          params: {taskId: String(taskId)},
          body: {note: 'Initial desk photo'},
          files: [{buffer: JPEG_BYTES, originalname: 'desk1.jpg', mimetype: 'image/jpeg', size: JPEG_BYTES.length}],
          ip: '127.0.0.1',
        } as never,
        r.res,
        storage
      );
      assert.equal(r.getStatus(), 201);
      sub1Id = String(r.getBody().submissionId);
      assert.equal(taskDoc.status, 'in_progress');
      assert.equal(taskDoc.proofStatus, 'pending_review');
      assert.equal(taskDoc.completedAt, null);
      const serialized = r.getBody().task as {proofSubmissions: Array<{images: Array<{_id: string}>}>};
      sub1ImgId = serialized.proofSubmissions[0].images[0]._id;
      assert.ok(!JSON.stringify(r.getBody()).includes('cloudinaryPublicId'));
      // Notifications sent to both student & NGO with taskId deep link
      assert.ok(notifications.some((n) => String(n.recipientUserId) === String(studentId) && String(n.deepLink).includes(`taskId=${String(taskId)}`)));
      assert.ok(notifications.some((n) => String(n.recipientUserId) === String(ngoId) && String(n.deepLink).includes(`taskId=${String(taskId)}`)));
    }

    // 5. Duplicate submission blocked while pending_review
    {
      const r = createMockRes();
      await handleSubmitStudentTaskProof(
        {
          authUser: {_id: studentId, role: 'student'},
          params: {taskId: String(taskId)},
          body: {},
          files: [{buffer: PNG_BYTES, originalname: 'dup.png', mimetype: 'image/png', size: PNG_BYTES.length}],
          ip: '127.0.0.1',
        } as never,
        r.res,
        storage
      );
      assert.equal(r.getStatus(), 409);
      assert.equal(r.getBody().code, 'SUBMISSION_ALREADY_PENDING');
    }

    // 6. Image proxy authorization: assigned student/owning NGO/admin allowed; unrelated denied
    const studentStream = createStreamTaskProofImageHandler('student', storage);
    const ngoStream = createStreamTaskProofImageHandler('ngo', storage);
    const adminStream = createStreamTaskProofImageHandler('admin', storage);
    {
      const rOk = createMockRes();
      await studentStream(
        {authUser: {_id: studentId, role: 'student'}, params: {taskId: String(taskId), imageId: sub1ImgId}, ip: '127.0.0.1'} as never,
        rOk.res
      );
      assert.equal(rOk.getStatus(), 200);
      assert.equal(rOk.getHeader('cache-control'), 'private, no-store, max-age=0');
      assert.equal(rOk.getHeader('x-content-type-options'), 'nosniff');

      const rOtherStu = createMockRes();
      await studentStream(
        {authUser: {_id: otherStudentId, role: 'student'}, params: {taskId: String(taskId), imageId: sub1ImgId}, ip: '127.0.0.1'} as never,
        rOtherStu.res
      );
      assert.equal(rOtherStu.getStatus(), 403);

      const rOtherNgo = createMockRes();
      await ngoStream(
        {authUser: {_id: otherNgoId, role: 'ngo'}, params: {taskId: String(taskId), imageId: sub1ImgId}, ip: '127.0.0.1'} as never,
        rOtherNgo.res
      );
      assert.equal(rOtherNgo.getStatus(), 403);

      const rAdmin = createMockRes();
      await adminStream(
        {authUser: {_id: new mongoose.Types.ObjectId(), role: 'admin'}, params: {taskId: String(taskId), imageId: sub1ImgId}, ip: '127.0.0.1'} as never,
        rAdmin.res
      );
      assert.equal(rAdmin.getStatus(), 200);
      assert.ok(auditLogs.some((l) => l.action === 'ADMIN_VIEWED_TASK_PROOF_IMAGE'));
    }

    // 7. NGO request_resubmission requires feedback >= 5 chars and rejects unrelated NGO
    {
      const rBadNgo = createMockRes();
      await reviewNgoTaskProof(
        {
          authUser: {_id: otherNgoId, role: 'ngo'},
          params: {taskId: String(taskId), submissionId: sub1Id},
          body: {action: 'approve'},
          ip: '127.0.0.1',
        } as never,
        rBadNgo.res
      );
      assert.equal(rBadNgo.getStatus(), 403);

      const rShortReason = createMockRes();
      await reviewNgoTaskProof(
        {
          authUser: {_id: ngoId, role: 'ngo'},
          params: {taskId: String(taskId), submissionId: sub1Id},
          body: {action: 'request_resubmission', reviewNote: 'no'},
          ip: '127.0.0.1',
        } as never,
        rShortReason.res
      );
      assert.equal(rShortReason.getStatus(), 400);

      const rReq = createMockRes();
      await reviewNgoTaskProof(
        {
          authUser: {_id: ngoId, role: 'ngo'},
          params: {taskId: String(taskId), submissionId: sub1Id},
          body: {action: 'request_resubmission', reviewNote: 'Please show the signed check-in sheet clearly.'},
          ip: '127.0.0.1',
        } as never,
        rReq.res
      );
      assert.equal(rReq.getStatus(), 200);
      assert.equal(taskDoc.proofStatus, 'changes_requested');
      assert.equal(taskDoc.status, 'in_progress');
    }

    // 8. Resubmission #2 preserves Submission #1 history intact
    let sub2Id = '';
    {
      const rResub = createMockRes();
      await handleSubmitStudentTaskProof(
        {
          authUser: {_id: studentId, role: 'student'},
          params: {taskId: String(taskId)},
          body: {note: 'Updated clear photo with check-in sheet'},
          files: [{buffer: WEBP_BYTES, originalname: 'desk2.webp', mimetype: 'image/webp', size: WEBP_BYTES.length}],
          ip: '127.0.0.1',
        } as never,
        rResub.res,
        storage
      );
      assert.equal(rResub.getStatus(), 201);
      sub2Id = String(rResub.getBody().submissionId);
      const subs = taskDoc.proofSubmissions as Array<{submissionNumber: number}>;
      assert.equal(subs.length, 2, 'Prior submission MUST be preserved on resubmission');
      assert.ok(auditLogs.some((l) => l.action === 'TASK_PROOF_RESUBMITTED'));
    }

    // 9. NGO cannot disable proofConfig once submissions exist
    {
      const rDisable = createMockRes();
      await updateNgoTask(
        {
          authUser: {_id: ngoId, role: 'ngo'},
          params: {taskId: String(taskId)},
          body: {proofConfig: {required: false}},
          ip: '127.0.0.1',
        } as never,
        rDisable.res
      );
      assert.equal(rDisable.getStatus(), 400);
    }

    // 10. NGO approves Submission #2 -> completed, no credits created, duplicate approval blocked
    {
      const rApprove = createMockRes();
      await reviewNgoTaskProof(
        {
          authUser: {_id: ngoId, role: 'ngo'},
          params: {taskId: String(taskId), submissionId: sub2Id},
          body: {action: 'approve', reviewNote: 'Looks great, verified!'},
          ip: '127.0.0.1',
        } as never,
        rApprove.res
      );
      assert.equal(rApprove.getStatus(), 200);
      assert.equal(taskDoc.status, 'completed');
      assert.equal(taskDoc.proofStatus, 'approved');
      assert.equal(String(taskDoc.approvedSubmissionId), sub2Id);
      assert.equal(creditCreateCalls, 0, 'Credits must NOT be awarded prematurely');

      const rDupApprove = createMockRes();
      await reviewNgoTaskProof(
        {
          authUser: {_id: ngoId, role: 'ngo'},
          params: {taskId: String(taskId), submissionId: sub2Id},
          body: {action: 'approve'},
          ip: '127.0.0.1',
        } as never,
        rDupApprove.res
      );
      assert.equal(rDupApprove.getStatus(), 409);
      assert.equal(rDupApprove.getBody().code, 'ALREADY_APPROVED');

      // Student cannot reopen an NGO-approved proof task
      const rReopen = createMockRes();
      await updateStudentTaskStatus(
        {
          authUser: {_id: studentId, role: 'student'},
          params: {taskId: String(taskId)},
          body: {status: 'in_progress'},
          ip: '127.0.0.1',
        } as never,
        rReopen.res
      );
      assert.equal(rReopen.getStatus(), 403);
      assert.equal(rReopen.getBody().code, 'APPROVED_TASK_LOCKED');
    }

    assert.equal(deletedPublicIds.length, 0);
  });

  it('rolls back uploaded Cloudinary assets if a subsequent upload fails', async () => {
    const studentId = new mongoose.Types.ObjectId();
    const ngoId = new mongoose.Types.ObjectId();
    const eventId = new mongoose.Types.ObjectId();
    const taskId = new mongoose.Types.ObjectId();

    const taskDoc: Record<string, unknown> = {
      _id: taskId,
      eventId,
      ngoUserId: ngoId,
      assignedToStudentId: studentId,
      title: 'Rollback Task',
      status: 'assigned',
      proofConfig: {
        required: true,
        instructions: 'Upload 2 images',
        minImages: 2,
        maxImages: 3,
        maxFileSizeBytes: 5 * 1024 * 1024,
      },
      proofStatus: 'awaiting_submission',
      proofSubmissions: [],
      validate: async () => {},
      save: async () => taskDoc,
    };

    (Task as unknown as Record<string, unknown>).findById = () =>
      Object.assign(Promise.resolve(taskDoc), {lean: async () => taskDoc});
    (Event as unknown as Record<string, unknown>).findById = () =>
      Object.assign(
        Promise.resolve({_id: eventId, title: 'Drive', status: 'published'}),
        {lean: async () => ({_id: eventId, title: 'Drive', status: 'published'})}
      );

    let callCount = 0;
    const deleted: string[] = [];
    const failingStorage: TaskProofStorageAdapter = {
      uploadBuffer: async () => {
        callCount += 1;
        if (callCount === 2) {
          throw new Error('Simulated Cloudinary outage');
        }
        return {
          publicId: 'volunteerly/private-task-proofs/orphan_1',
          resourceType: 'image',
          format: 'jpeg',
          bytes: JPEG_BYTES.length,
          accessMode: 'authenticated',
        };
      },
      deleteAsset: async (publicId) => {
        deleted.push(publicId);
      },
      fetchBuffer: async () => ({buffer: JPEG_BYTES, contentType: 'image/jpeg'}),
    };

    const r = createMockRes();
    await assert.rejects(
      () =>
        handleSubmitStudentTaskProof(
          {
            authUser: {_id: studentId, role: 'student'},
            params: {taskId: String(taskId)},
            body: {},
            files: [
              {buffer: JPEG_BYTES, originalname: '1.jpg', mimetype: 'image/jpeg', size: JPEG_BYTES.length},
              {buffer: PNG_BYTES, originalname: '2.png', mimetype: 'image/png', size: PNG_BYTES.length},
            ],
            ip: '127.0.0.1',
          } as never,
          r.res,
          failingStorage
        ),
      /Simulated Cloudinary outage/
    );
    assert.deepEqual(deleted, ['volunteerly/private-task-proofs/orphan_1']);
    assert.equal((taskDoc.proofSubmissions as unknown[]).length, 0);
  });

  it('preserves existing manual completion for tasks where proofConfig.required is false', async () => {
    const studentId = new mongoose.Types.ObjectId();
    const ngoId = new mongoose.Types.ObjectId();
    const eventId = new mongoose.Types.ObjectId();
    const taskId = new mongoose.Types.ObjectId();

    const taskDoc: Record<string, unknown> = {
      _id: taskId,
      eventId,
      ngoUserId: ngoId,
      assignedToStudentId: studentId,
      title: 'Distribute Flyers',
      status: 'assigned',
      completionNote: '',
      completedAt: null,
      proofConfig: {required: false},
      proofStatus: 'not_required',
      proofSubmissions: [],
      validate: async () => {},
      save: async () => taskDoc,
    };

    (Task as unknown as Record<string, unknown>).findById = () =>
      Object.assign(Promise.resolve(taskDoc), {lean: async () => taskDoc});
    (Event as unknown as Record<string, unknown>).findById = () =>
      Object.assign(
        Promise.resolve({_id: eventId, title: 'Awareness Walk', status: 'published'}),
        {lean: async () => ({_id: eventId, title: 'Awareness Walk', status: 'published'})}
      );

    const r = createMockRes();
    await updateStudentTaskStatus(
      {
        authUser: {_id: studentId, role: 'student'},
        params: {taskId: String(taskId)},
        body: {status: 'completed', completionNote: 'All flyers handed out.'},
        ip: '127.0.0.1',
      } as never,
      r.res
    );
    assert.equal(r.getStatus(), 200);
    assert.equal(taskDoc.status, 'completed');
    assert.ok(taskDoc.completedAt);
    assert.ok(String(notifications[0]?.deepLink).includes(`taskId=${String(taskId)}`));
  });

  it('resolves role-aware task notification deep links with exact eventId and taskId', () => {
    const base = {
      type: 'task',
      eventId: 'evt123',
      relatedEntityId: 'task456',
    };
    assert.equal(
      resolveNotificationDeepLink(base, 'student'),
      '/dashboard?tab=tasks&eventId=evt123&taskId=task456'
    );
    assert.equal(
      resolveNotificationDeepLink(base, 'ngo'),
      '/dashboard?tab=events&eventId=evt123&taskId=task456'
    );
    assert.equal(
      resolveNotificationDeepLink(base, 'admin'),
      '/dashboard?tab=verifications&eventId=evt123&taskId=task456'
    );
  });

  it('supports admin oversight listing (Platform ID search, no leaked public IDs) and dispute notes', async () => {
    const studentId = new mongoose.Types.ObjectId();
    const ngoId = new mongoose.Types.ObjectId();
    const eventId = new mongoose.Types.ObjectId();
    const taskId = new mongoose.Types.ObjectId();
    const imgId = new mongoose.Types.ObjectId();
    const subId = new mongoose.Types.ObjectId();

    const rawTask = {
      _id: taskId,
      eventId,
      ngoUserId: ngoId,
      assignedToStudentId: studentId,
      title: 'Verify Supplies',
      description: 'Check count',
      priority: 'medium',
      status: 'in_progress',
      proofConfig: {required: true, instructions: 'Photo of box', minImages: 1, maxImages: 3, maxFileSizeBytes: 5 * 1024 * 1024},
      proofStatus: 'rejected',
      proofSubmissions: [
        {
          _id: subId,
          submissionNumber: 1,
          submittedByStudentId: studentId,
          submittedAt: new Date(),
          note: 'Box photo',
          status: 'rejected',
          reviewNote: 'Too blurry to read labels',
          images: [
            {
              _id: imgId,
              cloudinaryPublicId: 'secret/admin_hidden',
              resourceType: 'image',
              format: 'jpg',
              bytes: 2048,
              originalName: 'box.jpg',
              mimeType: 'image/jpeg',
              accessMode: 'authenticated',
              uploadedAt: new Date(),
            },
          ],
        },
      ],
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    (Task as unknown as Record<string, unknown>).find = () => makeLeanQuery([rawTask]);
    (Task as unknown as Record<string, unknown>).findById = () => makeLeanQuery(rawTask);
    (Event as unknown as Record<string, unknown>).find = () =>
      makeLeanQuery([{_id: eventId, title: 'Relief Camp', status: 'published', startDate: new Date(), endDate: new Date()}]);
    (User as unknown as Record<string, unknown>).find = () =>
      makeLeanQuery([
        {_id: studentId, email: 'stu@test.local', uniquePlatformId: 'VOL-STU-2026-0042', role: 'student'},
        {_id: ngoId, email: 'ngo@test.local', uniquePlatformId: 'VOL-NGO-2026-0007', role: 'ngo'},
      ]);
    (StudentProfile as unknown as Record<string, unknown>).find = () =>
      makeLeanQuery([{userId: studentId, fullName: 'Riya Sharma', institution: 'Demo College'}]);
    (NgoProfile as unknown as Record<string, unknown>).find = () =>
      makeLeanQuery([{userId: ngoId, organizationName: 'Helping Hands'}]);
    (AuditLog as unknown as Record<string, unknown>).find = () => makeLeanQuery([]);

    const rList = createMockRes();
    await listAdminTaskProofs(
      {authUser: {_id: new mongoose.Types.ObjectId(), role: 'admin'}, query: {search: 'VOL-STU-2026-0042'}} as never,
      rList.res
    );
    assert.equal(rList.getStatus(), 200);
    const listJson = JSON.stringify(rList.getBody());
    assert.ok(listJson.includes('VOL-STU-2026-0042'));
    assert.ok(!listJson.includes('secret/admin_hidden'));
    assert.ok(listJson.includes(`/api/admin/tasks/${String(taskId)}/proof-images/${String(imgId)}`));

    const rNote = createMockRes();
    await recordAdminTaskProofNote(
      {
        authUser: {_id: new mongoose.Types.ObjectId(), role: 'admin'},
        params: {taskId: String(taskId)},
        body: {note: 'Escalated blurry image dispute; student requested to re-upload.', notifyParties: true},
        ip: '127.0.0.1',
      } as never,
      rNote.res
    );
    assert.equal(rNote.getStatus(), 201);
    assert.ok(auditLogs.some((l) => l.action === 'ADMIN_TASK_PROOF_NOTE'));
    assert.equal(notifications.length, 2);
  });
});
