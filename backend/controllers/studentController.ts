import type {Response} from 'express';
import mongoose from 'mongoose';
import type {AuthenticatedRequest} from '../middleware/auth.ts';
import {Attendance} from '../models/Attendance.ts';
import {AuditLog} from '../models/AuditLog.ts';
import {CreditTransaction} from '../models/CreditTransaction.ts';
import {Event} from '../models/Event.ts';
import {NgoProfile} from '../models/NgoProfile.ts';
import {Notification} from '../models/Notification.ts';
import {
  Registration,
  type IRegistration,
  type RegistrationStatus,
} from '../models/Registration.ts';
import {StudentProfile} from '../models/StudentProfile.ts';
import {Task, type TaskStatus} from '../models/Task.ts';
import {reconcileStudentTotalCredits} from '../services/creditService.ts';
import {triggerPostWithdrawalHook} from '../services/lifecycleEngineService.ts';
import {roundCredits} from '../utils/creditCalculator.ts';
import {
  APPROVED_REGISTRATION_STATUSES,
  isApprovedRegistrationStatus,
  normalizeRegistrationStatus,
} from '../utils/eventLifecycle.ts';
import {assertPlainString, optionalPlainString} from '../utils/sanitize.ts';
import {serializeTaskForClient} from '../utils/taskProofSerializer.ts';
import {runOptionalTransaction} from '../utils/transaction.ts';
import {env} from '../config/env.ts';
import {
  computeEducationClassification,
  formatGraduationLabel,
  getEducationClassificationDisplayLabel,
  validateGraduationInput,
} from '../utils/graduationClassification.ts';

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

function normalizeSkillsInput(raw: unknown): string[] {
  let list: string[];
  if (Array.isArray(raw)) {
    list = raw.map((item) => {
      if (typeof item !== 'string') {
        const err = new Error('Each skill must be a string.') as Error & {
          statusCode?: number;
        };
        err.statusCode = 400;
        throw err;
      }
      return item.trim();
    });
  } else if (typeof raw === 'string') {
    list = raw.split(',').map((s) => s.trim());
  } else {
    const err = new Error('Skills must be an array of strings or comma-separated text.') as Error & {
      statusCode?: number;
    };
    err.statusCode = 400;
    throw err;
  }

  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (!item) continue;
    if (item.length > 50) {
      const err = new Error('Each skill cannot exceed 50 characters.') as Error & {
        statusCode?: number;
      };
      err.statusCode = 400;
      throw err;
    }
    const lower = item.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      deduped.push(item);
    }
    if (deduped.length >= 20) break;
  }
  return deduped;
}

const IMMUTABLE_STUDENT_PROFILE_FIELDS = [
  'userId',
  'fullName',
  'institution',
  'institutionNormalized',
  'studentRollNumber',
  'rollNumberNormalized',
  'documents',
  'totalCredits',
  'uniquePlatformId',
  'role',
  'status',
  'verificationState',
  'verificationExpiresAt',
  'verificationHistory',
  'identityVerification',
  'collegeVerificationStatus',
  'collegeVerifiedAt',
  'profileImage',
  'educationClassification',
  'classificationUpdatedAt',
  'graduationReviewStatus',
  'graduationChangeHistory',
] as const;

const ALLOWED_TASK_STATUSES = new Set<TaskStatus>([
  'assigned',
  'in_progress',
  'completed',
]);

export async function getStudentProfile(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const profile = await StudentProfile.findOne({userId: user._id})
    .select('-documents.cloudinaryPublicId')
    .lean();

  if (!profile) {
    res.status(404).json({success: false, error: 'Student profile not found.'});
    return;
  }

  const [
    totalRegistrations,
    approvedRegistrations,
    completedTasks,
    attendanceRows,
    creditRows,
  ] = await Promise.all([
    Registration.countDocuments({studentUserId: user._id}),
    Registration.countDocuments({
      studentUserId: user._id,
      status: {$in: [...APPROVED_REGISTRATION_STATUSES] as unknown as RegistrationStatus[]},
    }),
    Task.countDocuments({assignedToStudentId: user._id, status: 'completed'}),
    Attendance.find({
      studentUserId: user._id,
      status: 'present',
      verificationStatus: 'verified',
    }).lean(),
    CreditTransaction.find({studentUserId: user._id}).lean(),
  ]);

  const totalHoursServed = roundCredits(
    attendanceRows.reduce((sum, a) => sum + Number(a.hoursServed || 0), 0)
  );
  const ledgerBalance = roundCredits(
    Math.max(
      0,
      creditRows.reduce((sum, tx) => sum + Number(tx.credits || 0), 0)
    )
  );

  const computedClassification = computeEducationClassification(
    profile.graduationMonth ?? null,
    profile.graduationYear ?? null,
    new Date(),
    env.platformTimezone
  );

  res.status(200).json({
    success: true,
    user: {
      id: String(user._id),
      email: user.email,
      role: user.role,
      uniquePlatformId: user.uniquePlatformId || null,
      status: user.status,
    },
    profile: {
      ...profile,
      educationClassification: computedClassification,
      educationClassificationLabel: getEducationClassificationDisplayLabel(computedClassification),
      graduationLabel: formatGraduationLabel(profile.graduationMonth, profile.graduationYear),
      missingGraduationInfo: computedClassification === 'pending_graduation_info',
      totalCredits: ledgerBalance,
    },
    stats: {
      totalRegistrations,
      approvedRegistrations,
      completedTasks,
      totalHoursServed,
      totalCredits: ledgerBalance,
    },
  });
}

export async function updateStudentProfile(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const body = (req.body || {}) as Record<string, unknown>;

  for (const field of IMMUTABLE_STUDENT_PROFILE_FIELDS) {
    if (field in body) {
      res.status(400).json({
        success: false,
        error: `Field '${field}' is verified/system-managed and cannot be modified by student self-service.`,
      });
      return;
    }
  }

  const profile = await StudentProfile.findOne({userId: user._id});
  if (!profile) {
    res.status(404).json({success: false, error: 'Student profile not found.'});
    return;
  }

  const updatedFields: string[] = [];

  if ('phone' in body) {
    profile.phone = assertPlainString(body.phone, 'Phone number');
    updatedFields.push('phone');
  }
  if ('department' in body) {
    profile.department = assertPlainString(body.department, 'Department');
    updatedFields.push('department');
  }
  if ('yearOfStudy' in body) {
    profile.yearOfStudy = assertPlainString(body.yearOfStudy, 'Year of study');
    updatedFields.push('yearOfStudy');
  }
  if ('skills' in body) {
    profile.skills = normalizeSkillsInput(body.skills);
    updatedFields.push('skills');
  }
  if ('bio' in body) {
    const bio = optionalPlainString(body.bio);
    if (bio.length > 600) {
      res.status(400).json({
        success: false,
        error: 'Bio cannot exceed 600 characters.',
      });
      return;
    }
    profile.bio = bio;
    updatedFields.push('bio');
  }

  if ('graduationMonth' in body || 'graduationYear' in body) {
    const nextMonthRaw =
      'graduationMonth' in body ? body.graduationMonth : profile.graduationMonth;
    const nextYearRaw =
      'graduationYear' in body ? body.graduationYear : profile.graduationYear;
    const gradCheck = validateGraduationInput(nextMonthRaw, nextYearRaw, {
      required: true,
    });
    if (!gradCheck.ok) {
      res.status(400).json({
        success: false,
        code: 'INVALID_GRADUATION_INFO',
        error: gradCheck.error,
      });
      return;
    }

    const prevMonth = profile.graduationMonth ?? null;
    const prevYear = profile.graduationYear ?? null;
    const prevClassification = computeEducationClassification(
      prevMonth,
      prevYear,
      new Date(),
      env.platformTimezone
    );
    const nextClassification = computeEducationClassification(
      gradCheck.graduationMonth,
      gradCheck.graduationYear,
      new Date(),
      env.platformTimezone
    );

    const hasChanged =
      prevMonth !== gradCheck.graduationMonth || prevYear !== gradCheck.graduationYear;

    if (hasChanged) {
      const now = new Date();
      profile.graduationMonth = gradCheck.graduationMonth;
      profile.graduationYear = gradCheck.graduationYear;
      profile.educationClassification = nextClassification;
      profile.classificationUpdatedAt = now;

      // Flag for admin review when modifying previously verified graduation details
      const wasVerifiedWithExistingInfo =
        (user.status === 'approved' || profile.collegeVerificationStatus === 'verified') &&
        prevMonth !== null &&
        prevYear !== null;

      if (wasVerifiedWithExistingInfo) {
        profile.graduationReviewStatus = 'pending_review';
      }

      const history = Array.isArray(profile.graduationChangeHistory)
        ? [...profile.graduationChangeHistory]
        : [];
      history.push({
        previousMonth: prevMonth,
        previousYear: prevYear,
        newMonth: gradCheck.graduationMonth,
        newYear: gradCheck.graduationYear,
        previousClassification: prevClassification,
        newClassification: nextClassification,
        changedByUserId: user._id,
        source: 'student_update',
        note: wasVerifiedWithExistingInfo
          ? 'Student modified previously recorded graduation timeline; flagged for admin review.'
          : 'Student updated graduation timeline.',
        changedAt: now,
      });
      profile.graduationChangeHistory = history.slice(-30);

      updatedFields.push('graduationMonth', 'graduationYear');
    }
  }

  if (updatedFields.length === 0) {
    res.status(400).json({
      success: false,
      error:
        'Provide at least one editable field to update: phone, department, yearOfStudy, skills, bio, graduationMonth, or graduationYear.',
    });
    return;
  }

  await profile.validate();
  await profile.save();

  await AuditLog.create({
    actorUserId: user._id,
    actorRole: 'student',
    action: 'STUDENT_PROFILE_UPDATED',
    targetUserId: user._id,
    details: {updatedFields},
    ipAddress: req.ip || '',
  });

  const safeProfile = await StudentProfile.findOne({userId: user._id})
    .select('-documents.cloudinaryPublicId')
    .lean();

  res.status(200).json({
    success: true,
    message: 'Student volunteer profile updated successfully.',
    profile: safeProfile,
  });
}

export async function listStudentRegistrations(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const {page, limit, skip} = parsePagination(req.query as Record<string, unknown>);
  const statusParam = optionalPlainString(req.query.status);

  const filter: Record<string, unknown> = {studentUserId: user._id};
  if (statusParam) {
    if (statusParam === 'approved') {
      filter.status = {$in: [...APPROVED_REGISTRATION_STATUSES]};
    } else if (['pending', 'waitlisted', 'rejected', 'cancelled'].includes(statusParam)) {
      filter.status = statusParam;
    } else {
      res.status(400).json({
        success: false,
        error:
          'Invalid status filter. Use pending, waitlisted, approved, rejected, or cancelled.',
      });
      return;
    }
  }

  const [total, registrations] = await Promise.all([
    Registration.countDocuments(filter),
    Registration.find(filter)
      .sort({registeredAt: -1, createdAt: -1})
      .skip(skip)
      .limit(limit)
      .lean(),
  ]);

  const eventIds = registrations.map((r) => r.eventId);
  const [events, attendances, credits] = await Promise.all([
    eventIds.length > 0 ? Event.find({_id: {$in: eventIds}}).lean() : [],
    eventIds.length > 0
      ? Attendance.find({studentUserId: user._id, eventId: {$in: eventIds}}).lean()
      : [],
    eventIds.length > 0
      ? CreditTransaction.find({studentUserId: user._id, eventId: {$in: eventIds}}).lean()
      : [],
  ]);

  const ngoUserIds = events.map((e) => e.ngoUserId);
  const ngoProfiles =
    ngoUserIds.length > 0
      ? await NgoProfile.find({userId: {$in: ngoUserIds}})
          .select('userId organizationName organizationType city state')
          .lean()
      : [];

  const eventMap = new Map(events.map((e) => [String(e._id), e]));
  const ngoMap = new Map(ngoProfiles.map((n) => [String(n.userId), n]));
  const attendanceMap = new Map(attendances.map((a) => [String(a.eventId), a]));

  const creditsByEvent = new Map<string, number>();
  for (const tx of credits) {
    const key = String(tx.eventId);
    creditsByEvent.set(key, roundCredits((creditsByEvent.get(key) || 0) + Number(tx.credits || 0)));
  }

  const items = registrations.map((reg) => {
    const ev = eventMap.get(String(reg.eventId)) || null;
    const ngo = ev ? ngoMap.get(String(ev.ngoUserId)) || null : null;
    const att = attendanceMap.get(String(reg.eventId)) || null;
    const rawStatus = String(reg.status);

    return {
      ...reg,
      status: normalizeRegistrationStatus(rawStatus),
      legacyStatus: rawStatus === 'registered' ? 'registered' : undefined,
      event: ev
        ? {
            _id: ev._id,
            title: ev.title,
            category: ev.category,
            location: ev.location,
            isRemote: ev.isRemote,
            startDate: ev.startDate,
            endDate: ev.endDate,
            registrationDeadline: ev.registrationDeadline,
            status: ev.status,
            creditAwardMode: ev.creditAwardMode,
            creditsOffered: ev.creditsOffered,
            maxCreditsPerEvent: ev.maxCreditsPerEvent,
            ngo: ngo
              ? {
                  organizationName: ngo.organizationName,
                  organizationType: ngo.organizationType,
                  city: ngo.city,
                  state: ngo.state,
                }
              : null,
          }
        : null,
      attendance: att
        ? {
            _id: att._id,
            status: att.status,
            hoursServed: att.hoursServed,
            verificationStatus: att.verificationStatus || 'marked',
            verifiedAt: att.verifiedAt || null,
          }
        : null,
      netCreditsEarned: creditsByEvent.get(String(reg.eventId)) || 0,
    };
  });

  res.status(200).json({
    success: true,
    registrations: items,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  });
}

export async function cancelStudentRegistration(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const {registrationId} = req.params;

  if (!mongoose.isValidObjectId(registrationId)) {
    res.status(400).json({success: false, error: 'Invalid registration ID.'});
    return;
  }

  const registration = await Registration.findById(registrationId);
  if (!registration) {
    res.status(404).json({success: false, error: 'Registration record not found.'});
    return;
  }

  if (String(registration.studentUserId) !== String(user._id)) {
    res.status(403).json({
      success: false,
      error: 'Forbidden: you can only cancel your own event registrations.',
    });
    return;
  }

  const currentStatus = String(registration.status);
  if (currentStatus === 'cancelled') {
    res.status(400).json({
      success: false,
      error: 'This registration is already cancelled.',
    });
    return;
  }
  if (currentStatus === 'rejected') {
    res.status(400).json({
      success: false,
      error: 'Rejected registrations cannot be cancelled.',
    });
    return;
  }

  const event = await Event.findById(registration.eventId);
  if (!event) {
    res.status(404).json({success: false, error: 'Associated event not found.'});
    return;
  }

  if (event.status === 'completed' || event.status === 'cancelled') {
    res.status(400).json({
      success: false,
      error: `Cannot cancel registration because the event is already '${event.status}'.`,
    });
    return;
  }

  const [existingAttendance, existingCredits] = await Promise.all([
    Attendance.findOne({
      eventId: event._id,
      studentUserId: user._id,
    }).lean(),
    CreditTransaction.exists({
      eventId: event._id,
      studentUserId: user._id,
    }),
  ]);
  if (
    existingCredits ||
    (existingAttendance &&
      (existingAttendance.status === 'present' ||
        existingAttendance.verificationStatus === 'verified'))
  ) {
    res.status(400).json({
      success: false,
      error:
        'Cannot cancel registration after attendance has been marked/verified or credits have been issued.',
    });
    return;
  }

  const cancellationReason = optionalPlainString(req.body?.cancellationReason);
  const wasApproved = isApprovedRegistrationStatus(currentStatus);

  let updatedReg: IRegistration | null = null;

  await runOptionalTransaction(async (session) => {
    const condReg = await Registration.findOneAndUpdate(
      {_id: registration._id, status: currentStatus as RegistrationStatus},
      {
        $set: {
          status: 'cancelled',
          cancelledAt: new Date(),
          cancellationReason,
        },
      },
      session ? {new: true, session} : {new: true}
    );

    if (!condReg) {
      const err = new Error('Registration status changed concurrently. Please refresh.') as Error & {
        statusCode?: number;
      };
      err.statusCode = 409;
      throw err;
    }

    updatedReg = condReg as unknown as IRegistration;

    if (wasApproved) {
      await Event.findOneAndUpdate(
        {_id: event._id, registeredCount: {$gt: 0}},
        {$inc: {registeredCount: -1}},
        session ? {new: true, session} : {new: true}
      );
    }
  });

  await AuditLog.create({
    actorUserId: user._id,
    actorRole: 'student',
    action: 'EVENT_REGISTRATION_CANCELLED',
    targetUserId: event.ngoUserId,
    details: {
      registrationId: String(registration._id),
      eventId: String(event._id),
      previousStatus: currentStatus,
      wasApproved,
      cancellationReason,
    },
    ipAddress: req.ip || '',
  });

  await Notification.create({
    recipientUserId: event.ngoUserId,
    title: `Volunteer Cancelled Registration (${event.title})`,
    message: `A volunteer cancelled their registration for '${event.title}'.${
      cancellationReason ? ` Reason: ${cancellationReason}` : ''
    }`,
    type: 'event',
    relatedEntityId: String(event._id),
  });

  if (wasApproved) {
    try {
      await triggerPostWithdrawalHook(event._id);
    } catch {
      // Do not fail cancellation if waitlist/task hooks encounter unavailable models in legacy tests
    }
  }

  res.status(200).json({
    success: true,
    message: 'Event registration cancelled successfully.',
    registration: updatedReg,
  });
}

export async function listStudentTasks(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const {page, limit, skip} = parsePagination(req.query as Record<string, unknown>);
  const eventId = optionalPlainString(req.query.eventId);
  const statusParam = optionalPlainString(req.query.status);

  const filter: Record<string, unknown> = {assignedToStudentId: user._id};

  if (eventId) {
    if (!mongoose.isValidObjectId(eventId)) {
      res.status(400).json({success: false, error: 'Invalid eventId filter.'});
      return;
    }
    filter.eventId = eventId;
  }

  if (statusParam) {
    if (!ALLOWED_TASK_STATUSES.has(statusParam as TaskStatus)) {
      res.status(400).json({
        success: false,
        error: 'Invalid task status filter. Use assigned, in_progress, or completed.',
      });
      return;
    }
    filter.status = statusParam;
  }

  const [total, tasks] = await Promise.all([
    Task.countDocuments(filter),
    Task.find(filter)
      .sort({createdAt: -1})
      .skip(skip)
      .limit(limit)
      .lean(),
  ]);

  const eventIds = [...new Set(tasks.map((t) => String(t.eventId)))];
  const events =
    eventIds.length > 0
      ? await Event.find({_id: {$in: eventIds}})
          .select('title startDate endDate status location isRemote')
          .lean()
      : [];
  const eventMap = new Map(events.map((e) => [String(e._id), e]));

  const items = tasks.map((task) => ({
    ...serializeTaskForClient(
      task as unknown as Record<string, unknown> & {_id: unknown},
      'student'
    ),
    event: eventMap.get(String(task.eventId)) || null,
  }));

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

export async function updateStudentTaskStatus(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const {taskId} = req.params;

  if (!mongoose.isValidObjectId(taskId)) {
    res.status(400).json({success: false, error: 'Invalid task ID.'});
    return;
  }

  const nextStatus = assertPlainString(req.body?.status, 'Task status') as TaskStatus;
  if (!ALLOWED_TASK_STATUSES.has(nextStatus)) {
    res.status(400).json({
      success: false,
      error: 'Task status must be assigned, in_progress, or completed.',
    });
    return;
  }

  const completionNote = optionalPlainString(req.body?.completionNote);
  if (completionNote.length > 500) {
    res.status(400).json({
      success: false,
      error: 'Completion note cannot exceed 500 characters.',
    });
    return;
  }

  const task = await Task.findById(taskId);
  if (!task) {
    res.status(404).json({success: false, error: 'Task not found.'});
    return;
  }

  if (String(task.assignedToStudentId) !== String(user._id)) {
    res.status(403).json({
      success: false,
      error: 'Forbidden: you can only update tasks assigned to you.',
    });
    return;
  }

  const event = await Event.findById(task.eventId);
  if (!event) {
    res.status(404).json({success: false, error: 'Associated event not found.'});
    return;
  }

  if (event.status === 'cancelled') {
    res.status(400).json({
      success: false,
      error: 'Cannot update task status for a cancelled event.',
    });
    return;
  }

  if (
    task.proofConfig?.required &&
    nextStatus === 'completed' &&
    task.proofStatus !== 'approved'
  ) {
    res.status(400).json({
      success: false,
      code: 'PROOF_SUBMISSION_REQUIRED',
      error:
        'This task requires image proof. Upload the required proof images and wait for NGO approval to complete it.',
    });
    return;
  }

  if (
    task.proofConfig?.required &&
    task.status === 'completed' &&
    task.proofStatus === 'approved' &&
    nextStatus !== 'completed'
  ) {
    res.status(403).json({
      success: false,
      code: 'APPROVED_TASK_LOCKED',
      error:
        'This task completion has already been approved by the NGO and cannot be reopened by the volunteer.',
    });
    return;
  }

  const previousStatus = task.status;
  task.status = nextStatus;
  if ('completionNote' in (req.body || {})) {
    task.completionNote = completionNote;
  }
  task.completedAt = nextStatus === 'completed' ? task.completedAt || new Date() : null;
  await task.validate();
  await task.save();

  await AuditLog.create({
    actorUserId: user._id,
    actorRole: 'student',
    action: 'TASK_STATUS_UPDATED',
    targetUserId: task.ngoUserId,
    details: {
      taskId: String(task._id),
      eventId: String(task.eventId),
      previousStatus,
      newStatus: nextStatus,
      completionNote: task.completionNote || '',
    },
    ipAddress: req.ip || '',
  });

  if (nextStatus === 'completed' && previousStatus !== 'completed') {
    await Notification.create({
      recipientUserId: task.ngoUserId,
      title: `Task Completed (${event.title})`,
      message: `A volunteer marked task '${task.title}' as completed.`,
      type: 'task',
      relatedEntityId: String(task._id),
      eventId: task.eventId,
      deepLink: `/dashboard?tab=events&eventId=${encodeURIComponent(String(task.eventId))}&taskId=${encodeURIComponent(String(task._id))}`,
    });
  }

  res.status(200).json({
    success: true,
    message: 'Task status updated.',
    task: serializeTaskForClient(task, 'student'),
  });
}

export async function listStudentAttendance(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const {page, limit, skip} = parsePagination(req.query as Record<string, unknown>);
  const eventId = optionalPlainString(req.query.eventId);

  const filter: Record<string, unknown> = {studentUserId: user._id};
  if (eventId) {
    if (!mongoose.isValidObjectId(eventId)) {
      res.status(400).json({success: false, error: 'Invalid eventId filter.'});
      return;
    }
    filter.eventId = eventId;
  }

  const [total, records] = await Promise.all([
    Attendance.countDocuments(filter),
    Attendance.find(filter)
      .sort({markedAt: -1, createdAt: -1})
      .skip(skip)
      .limit(limit)
      .lean(),
  ]);

  const eventIds = [...new Set(records.map((r) => String(r.eventId)))];
  const [events, transactions] = await Promise.all([
    eventIds.length > 0
      ? Event.find({_id: {$in: eventIds}})
          .select('title category startDate endDate creditAwardMode creditsOffered maxCreditsPerEvent status')
          .lean()
      : [],
    eventIds.length > 0
      ? CreditTransaction.find({studentUserId: user._id, eventId: {$in: eventIds}}).lean()
      : [],
  ]);

  const eventMap = new Map(events.map((e) => [String(e._id), e]));
  const creditsByEvent = new Map<string, number>();
  for (const tx of transactions) {
    const key = String(tx.eventId);
    creditsByEvent.set(key, roundCredits((creditsByEvent.get(key) || 0) + Number(tx.credits || 0)));
  }

  const items = records.map((att) => ({
    ...att,
    verificationStatus: att.verificationStatus || 'marked',
    event: eventMap.get(String(att.eventId)) || null,
    netCreditsEarned: creditsByEvent.get(String(att.eventId)) || 0,
  }));

  res.status(200).json({
    success: true,
    attendance: items,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  });
}

export async function getStudentCredits(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const {page, limit, skip} = parsePagination(req.query as Record<string, unknown>);

  const [allTransactions, pagedTransactions, totalCount] = await Promise.all([
    CreditTransaction.find({studentUserId: user._id}).lean(),
    CreditTransaction.find({studentUserId: user._id})
      .sort({createdAt: -1})
      .skip(skip)
      .limit(limit)
      .lean(),
    CreditTransaction.countDocuments({studentUserId: user._id}),
  ]);

  let totalEarned = 0;
  let totalBonus = 0;
  let totalAdjustment = 0;
  let totalReversed = 0;
  let rawNet = 0;

  for (const tx of allTransactions) {
    const amount = Number(tx.credits || 0);
    rawNet += amount;
    if (tx.type === 'earned') totalEarned += amount;
    else if (tx.type === 'bonus') totalBonus += amount;
    else if (tx.type === 'adjustment') totalAdjustment += amount;
    else if (tx.type === 'reversal') totalReversed += Math.abs(amount);
  }

  const currentBalance = roundCredits(Math.max(0, rawNet));

  // Keep StudentProfile.totalCredits reconciled silently if needed
  const profile = await StudentProfile.findOne({userId: user._id}).lean();
  if (profile && roundCredits(profile.totalCredits) !== currentBalance) {
    await reconcileStudentTotalCredits(user._id).catch(() => undefined);
  }

  const eventIds = [...new Set(pagedTransactions.map((t) => String(t.eventId)))];
  const events =
    eventIds.length > 0
      ? await Event.find({_id: {$in: eventIds}})
          .select('title category startDate endDate creditAwardMode')
          .lean()
      : [];
  const eventMap = new Map(events.map((e) => [String(e._id), e]));

  const transactions = pagedTransactions.map((tx) => ({
    ...tx,
    event: eventMap.get(String(tx.eventId)) || null,
  }));

  res.status(200).json({
    success: true,
    summary: {
      totalCredits: currentBalance,
      totalEarned: roundCredits(totalEarned),
      totalBonus: roundCredits(totalBonus),
      totalAdjustment: roundCredits(totalAdjustment),
      totalReversed: roundCredits(totalReversed),
      transactionCount: totalCount,
    },
    transactions,
    pagination: {
      page,
      limit,
      total: totalCount,
      totalPages: Math.max(1, Math.ceil(totalCount / limit)),
    },
  });
}
