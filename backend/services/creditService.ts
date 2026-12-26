import mongoose from 'mongoose';
import {Attendance, type IAttendance} from '../models/Attendance.ts';
import {AuditLog} from '../models/AuditLog.ts';
import {
  CreditTransaction,
  type ICreditTransaction,
} from '../models/CreditTransaction.ts';
import {Event} from '../models/Event.ts';
import {Notification} from '../models/Notification.ts';
import {Registration} from '../models/Registration.ts';
import {StudentProfile} from '../models/StudentProfile.ts';
import {
  calculateVolunteerCredits,
  roundCredits,
  type CreditCalculationOutput,
} from '../utils/creditCalculator.ts';
import {isApprovedRegistrationStatus} from '../utils/eventLifecycle.ts';
import {assertPlainString} from '../utils/sanitize.ts';
import {runOptionalTransaction} from '../utils/transaction.ts';
import type {ICertificate} from '../models/Certificate.ts';
import {
  recordCertificateRevocationSideEffects,
  revokeIssuedCertificateForReversalInSession,
} from './certificateService.ts';
import {enqueueEmailForExistingNotification} from './notificationService.ts';

function createServiceError(message: string, statusCode = 400): Error & {statusCode: number} {
  const err = new Error(message) as Error & {statusCode: number};
  err.statusCode = statusCode;
  return err;
}

function isDuplicateKeyError(err: unknown): boolean {
  const e = err as {code?: number};
  return e?.code === 11000;
}

export type CreditExecutionMode =
  | 'transaction'
  | 'recoverable_fallback'
  | 'idempotent_existing'
  | 'none';

export async function reconcileStudentTotalCredits(
  studentUserId: mongoose.Types.ObjectId | string,
  session: mongoose.ClientSession | null = null
): Promise<number> {
  const ledgerQuery = CreditTransaction.find({studentUserId});
  if (session) ledgerQuery.session(session);
  const transactions = await ledgerQuery.lean();

  const rawSum = transactions.reduce(
    (sum, tx) => sum + (Number.isFinite(Number(tx.credits)) ? Number(tx.credits) : 0),
    0
  );
  const ledgerTotal = roundCredits(Math.max(0, rawSum));

  const updatedProfile = await StudentProfile.findOneAndUpdate(
    {userId: studentUserId},
    {$set: {totalCredits: ledgerTotal}},
    session ? {new: true, session} : {new: true}
  );

  if (!updatedProfile) {
    throw createServiceError('Student profile not found while syncing credit balance.', 404);
  }

  return ledgerTotal;
}

export interface IssueCreditsParams {
  attendanceId: mongoose.Types.ObjectId | string;
  awardedByNgoId: mongoose.Types.ObjectId | string;
  ipAddress?: string;
}

export interface IssueCreditsResult {
  issued: boolean;
  alreadyIssued: boolean;
  transaction: ICreditTransaction | null;
  calculation: CreditCalculationOutput;
  totalCredits: number;
  executionMode: CreditExecutionMode;
}

export async function issueCreditsForVerifiedAttendance(
  params: IssueCreditsParams
): Promise<IssueCreditsResult> {
  const attendance = await Attendance.findById(params.attendanceId);
  if (!attendance) {
    throw createServiceError('Attendance record not found.', 404);
  }

  const event = await Event.findById(attendance.eventId);
  if (!event) {
    throw createServiceError('Associated event not found.', 404);
  }

  if (String(event.ngoUserId) !== String(params.awardedByNgoId)) {
    throw createServiceError(
      'Forbidden: only the organizing NGO can issue credits for this attendance record.',
      403
    );
  }

  if (event.status === 'draft' || event.status === 'cancelled') {
    throw createServiceError(
      `Cannot issue credits for an event in '${event.status}' status.`,
      400
    );
  }

  const registration = await Registration.findOne({
    eventId: event._id,
    studentUserId: attendance.studentUserId,
  });
  if (!registration || !isApprovedRegistrationStatus(registration.status)) {
    throw createServiceError(
      'Credits can only be awarded to volunteers with an approved registration for the event.',
      400
    );
  }

  const studentProfile = await StudentProfile.findOne({
    userId: attendance.studentUserId,
  });
  if (!studentProfile) {
    throw createServiceError('Student profile not found.', 404);
  }

  const calculation = calculateVolunteerCredits({
    creditAwardMode: event.creditAwardMode,
    creditsOffered: event.creditsOffered,
    maxCreditsPerEvent: event.maxCreditsPerEvent,
    attendanceStatus: attendance.status,
    hoursServed: attendance.hoursServed,
    verificationStatus: attendance.verificationStatus,
  });

  if (!calculation.eligible || calculation.credits <= 0) {
    return {
      issued: false,
      alreadyIssued: false,
      transaction: null,
      calculation,
      totalCredits: studentProfile.totalCredits,
      executionMode: 'none',
    };
  }

  // Idempotency check before creating a new 'earned' ledger transaction
  const existingEarned = await CreditTransaction.findOne({
    eventId: event._id,
    studentUserId: attendance.studentUserId,
    type: 'earned',
  });
  if (existingEarned) {
    const existingReversal = await CreditTransaction.findOne({
      type: 'reversal',
      reversedTransactionId: existingEarned._id,
    });
    if (!existingReversal) {
      const syncedTotal = await reconcileStudentTotalCredits(attendance.studentUserId);
      return {
        issued: false,
        alreadyIssued: true,
        transaction: existingEarned,
        calculation,
        totalCredits: syncedTotal,
        executionMode: 'idempotent_existing',
      };
    }

    // If an earlier earned tx was reversed (e.g. compensation or prior correction), check for an active re-award adjustment
    const allEventTxs = await CreditTransaction.find({
      eventId: event._id,
      studentUserId: attendance.studentUserId,
    }).lean();
    const netEventCredits = roundCredits(
      allEventTxs.reduce((sum, tx) => sum + Number(tx.credits || 0), 0)
    );
    if (netEventCredits > 0) {
      const syncedTotal = await reconcileStudentTotalCredits(attendance.studentUserId);
      return {
        issued: false,
        alreadyIssued: true,
        transaction: allEventTxs[allEventTxs.length - 1] as unknown as ICreditTransaction,
        calculation,
        totalCredits: syncedTotal,
        executionMode: 'idempotent_existing',
      };
    }
  }

  let createdTx: ICreditTransaction | null = null;
  let totalCredits = studentProfile.totalCredits;
  let duplicateConcurrent = false;
  let executionMode: 'transaction' | 'recoverable_fallback' = 'recoverable_fallback';
  const txTypeToCreate = existingEarned ? 'adjustment' : 'earned';

  try {
    executionMode = await runOptionalTransaction(async (session) => {
      createdTx = null;
      duplicateConcurrent = false;

      try {
        const [inserted] = await CreditTransaction.create(
          [
            {
              studentUserId: attendance.studentUserId,
              eventId: event._id,
              attendanceId: attendance._id,
              awardedByNgoId: params.awardedByNgoId,
              credits: calculation.credits,
              type: txTypeToCreate,
              reversedTransactionId: null,
              ruleApplied: calculation.ruleApplied,
              reason: `${event.title}: ${calculation.reason}`,
            },
          ],
          session ? {session} : undefined
        );
        createdTx = inserted;
      } catch (err) {
        if (isDuplicateKeyError(err)) {
          duplicateConcurrent = true;
          return;
        }
        throw err;
      }

      try {
        totalCredits = await reconcileStudentTotalCredits(
          attendance.studentUserId,
          session
        );
      } catch (syncErr) {
        // Append-only compensation when running without multi-document MongoDB transactions:
        // record a compensating reversal instead of mutating or deleting ledger history.
        if (!session && createdTx) {
          const compensationTarget = createdTx;
          createdTx = null;
          await CreditTransaction.create({
            studentUserId: attendance.studentUserId,
            eventId: event._id,
            attendanceId: attendance._id,
            awardedByNgoId: params.awardedByNgoId,
            credits: -roundCredits(Math.abs(compensationTarget.credits)),
            type: 'reversal',
            reversedTransactionId: compensationTarget._id,
            ruleApplied: `compensating_reversal_of_${txTypeToCreate}_tx:${String(compensationTarget._id)}`,
            reason: 'Automatic compensating reversal after StudentProfile balance sync failure.',
          }).catch(() => undefined);
        }
        throw syncErr;
      }
    });
  } catch (err) {
    throw err;
  }

  if (duplicateConcurrent || !createdTx) {
    const existing = await CreditTransaction.findOne({
      eventId: event._id,
      studentUserId: attendance.studentUserId,
      type: 'earned',
    });
    const syncedTotal = await reconcileStudentTotalCredits(attendance.studentUserId);
    return {
      issued: false,
      alreadyIssued: true,
      transaction: existing,
      calculation,
      totalCredits: syncedTotal,
      executionMode: 'idempotent_existing',
    };
  }

  const finalTx: ICreditTransaction = createdTx;

  await AuditLog.create({
    actorUserId: params.awardedByNgoId,
    actorRole: 'ngo',
    action: 'CREDITS_AWARDED',
    targetUserId: attendance.studentUserId,
    details: {
      transactionId: String(finalTx._id),
      eventId: String(event._id),
      attendanceId: String(attendance._id),
      credits: finalTx.credits,
      ruleApplied: finalTx.ruleApplied,
      totalCreditsAfter: totalCredits,
      executionMode,
    },
    ipAddress: params.ipAddress || '',
  });

  const notif = await Notification.create({
    recipientUserId: attendance.studentUserId,
    title: `Earned ${finalTx.credits} Volunteer Credits`,
    message: `You were awarded ${finalTx.credits} volunteer credits for '${event.title}' (${finalTx.ruleApplied}). Total balance: ${totalCredits}.`,
    type: 'credit',
    relatedEntityId: String(finalTx._id),
  });

  await enqueueEmailForExistingNotification({
    recipientUserId: attendance.studentUserId,
    notificationId: notif?._id || null,
    type: 'credit',
    category: 'transactional',
    priority: 'important',
    eventId: event._id,
    title: `Earned ${finalTx.credits} Volunteer Credits`,
    message: `You were awarded ${finalTx.credits} volunteer credits for '${event.title}' (${finalTx.ruleApplied}). Total balance: ${totalCredits}.`,
    dedupeKey: `credit:earned:${String(finalTx._id)}`,
    deepLink: '/dashboard?tab=credits',
    badgeText: 'Credit Update',
  });

  return {
    issued: true,
    alreadyIssued: false,
    transaction: finalTx,
    calculation,
    totalCredits,
    executionMode,
  };
}

export interface ReverseCreditsParams {
  attendanceId: mongoose.Types.ObjectId | string;
  reversedByNgoId: mongoose.Types.ObjectId | string;
  reason: string;
  ipAddress?: string;
}

export interface ReverseCreditsResult {
  reversed: boolean;
  alreadyReversed: boolean;
  reversalTransaction: ICreditTransaction | null;
  originalTransaction: ICreditTransaction | null;
  totalCredits: number;
  executionMode: CreditExecutionMode;
  revokedCertificate?: ICertificate | null;
}

export async function reverseCreditsForAttendance(
  params: ReverseCreditsParams
): Promise<ReverseCreditsResult> {
  const cleanReason = assertPlainString(params.reason, 'Credit reversal reason');

  const attendance: IAttendance | null = await Attendance.findById(params.attendanceId);
  if (!attendance) {
    throw createServiceError('Attendance record not found.', 404);
  }

  const event = await Event.findById(attendance.eventId);
  if (!event) {
    throw createServiceError('Associated event not found.', 404);
  }

  if (String(event.ngoUserId) !== String(params.reversedByNgoId)) {
    throw createServiceError(
      'Forbidden: only the organizing NGO can reverse credits for this attendance record.',
      403
    );
  }

  const studentProfile = await StudentProfile.findOne({
    userId: attendance.studentUserId,
  });
  if (!studentProfile) {
    throw createServiceError('Student profile not found.', 404);
  }

  const eventTxs = await CreditTransaction.find({
    eventId: event._id,
    studentUserId: attendance.studentUserId,
  }).lean();

  if (eventTxs.length === 0) {
    return {
      reversed: false,
      alreadyReversed: false,
      reversalTransaction: null,
      originalTransaction: null,
      totalCredits: studentProfile.totalCredits,
      executionMode: 'none',
    };
  }

  const reversedIds = new Set(
    eventTxs
      .filter((tx) => tx.type === 'reversal' && tx.reversedTransactionId)
      .map((tx) => String(tx.reversedTransactionId))
  );

  const unreversedPositive = [...eventTxs]
    .reverse()
    .find(
      (tx) =>
        (tx.type === 'earned' || tx.type === 'adjustment') &&
        Number(tx.credits) > 0 &&
        !reversedIds.has(String(tx._id))
    );

  if (!unreversedPositive) {
    const existingReversal = [...eventTxs]
      .reverse()
      .find((tx) => tx.type === 'reversal') as ICreditTransaction | undefined;
    const syncedTotal = await reconcileStudentTotalCredits(attendance.studentUserId);

    // Ensure no orphaned active certificate remains if credits were already reversed earlier
    let postRevokedCert: ICertificate | null = null;
    let postRevokedNow = false;
    let postRevokeReason = '';
    const postMode = await runOptionalTransaction(async (session) => {
      const revOutcome = await revokeIssuedCertificateForReversalInSession({
        eventId: event._id,
        studentUserId: attendance.studentUserId,
        revokedByNgoId: params.reversedByNgoId,
        reason: cleanReason,
        session,
      });
      postRevokedCert = revOutcome.revokedCertificate;
      postRevokedNow = revOutcome.wasRevokedNow;
      postRevokeReason = revOutcome.reason;
    });
    if (postRevokedNow && postRevokedCert) {
      await recordCertificateRevocationSideEffects({
        certificate: postRevokedCert,
        revokedByUserId: String(params.reversedByNgoId),
        actorRole: 'ngo',
        reason: postRevokeReason,
        executionMode: postMode,
        ipAddress: params.ipAddress,
        trigger: 'attendance_or_credit_reversal',
      });
    }

    return {
      reversed: false,
      alreadyReversed: Boolean(existingReversal),
      reversalTransaction: existingReversal || null,
      originalTransaction: null,
      totalCredits: syncedTotal,
      executionMode: existingReversal ? 'idempotent_existing' : 'none',
      revokedCertificate: postRevokedCert,
    };
  }

  const originalTx = unreversedPositive as unknown as ICreditTransaction;

  let reversalTx: ICreditTransaction | null = null;
  let totalCredits = studentProfile.totalCredits;
  let duplicateConcurrent = false;
  let revokedCertificate: ICertificate | null = null;
  let wasRevokedNow = false;
  let autoRevokeReason = '';

  const executionMode = await runOptionalTransaction(async (session) => {
    reversalTx = null;
    duplicateConcurrent = false;
    revokedCertificate = null;
    wasRevokedNow = false;
    autoRevokeReason = '';

    try {
      const [inserted] = await CreditTransaction.create(
        [
          {
            studentUserId: attendance.studentUserId,
            eventId: event._id,
            attendanceId: attendance._id,
            awardedByNgoId: params.reversedByNgoId,
            credits: -roundCredits(Math.abs(originalTx.credits)),
            type: 'reversal',
            reversedTransactionId: originalTx._id,
            ruleApplied: `reversal_of_earned_tx:${String(originalTx._id)}`,
            reason: cleanReason,
          },
        ],
        session ? {session} : undefined
      );
      reversalTx = inserted;
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        duplicateConcurrent = true;
        return;
      }
      throw err;
    }

    try {
      totalCredits = await reconcileStudentTotalCredits(
        attendance.studentUserId,
        session
      );
      const revOutcome = await revokeIssuedCertificateForReversalInSession({
        eventId: event._id,
        studentUserId: attendance.studentUserId,
        revokedByNgoId: params.reversedByNgoId,
        reason: cleanReason,
        session,
      });
      revokedCertificate = revOutcome.revokedCertificate;
      wasRevokedNow = revOutcome.wasRevokedNow;
      autoRevokeReason = revOutcome.reason;
    } catch (syncErr) {
      // Never delete immutable CreditTransaction records; if balance sync or revocation failed in fallback mode,
      // clear reference so caller receives the failure cleanly.
      if (!session && reversalTx) {
        reversalTx = null;
      }
      throw syncErr;
    }
  });

  if (duplicateConcurrent || !reversalTx) {
    const existing = await CreditTransaction.findOne({
      type: 'reversal',
      reversedTransactionId: originalTx._id,
    });
    const syncedTotal = await reconcileStudentTotalCredits(attendance.studentUserId);
    return {
      reversed: false,
      alreadyReversed: true,
      reversalTransaction: existing,
      originalTransaction: originalTx,
      totalCredits: syncedTotal,
      executionMode: 'idempotent_existing',
      revokedCertificate,
    };
  }

  const finalReversal: ICreditTransaction = reversalTx;

  await AuditLog.create({
    actorUserId: params.reversedByNgoId,
    actorRole: 'ngo',
    action: 'CREDITS_REVERSED',
    targetUserId: attendance.studentUserId,
    details: {
      reversalTransactionId: String(finalReversal._id),
      reversedTransactionId: String(originalTx._id),
      eventId: String(event._id),
      attendanceId: String(attendance._id),
      creditsReversed: Math.abs(finalReversal.credits),
      reason: cleanReason,
      totalCreditsAfter: totalCredits,
      revokedCertificateCode: revokedCertificate
        ? (revokedCertificate as ICertificate).certificateCode
        : null,
      executionMode,
    },
    ipAddress: params.ipAddress || '',
  });

  const revNotif = await Notification.create({
    recipientUserId: attendance.studentUserId,
    title: `Volunteer Credit Adjustment (${event.title})`,
    message: `${Math.abs(finalReversal.credits)} volunteer credits from '${event.title}' were reversed. Reason: ${cleanReason}. Updated balance: ${totalCredits}.`,
    type: 'credit',
    relatedEntityId: String(finalReversal._id),
  });

  await enqueueEmailForExistingNotification({
    recipientUserId: attendance.studentUserId,
    notificationId: revNotif?._id || null,
    type: 'credit',
    category: 'transactional',
    priority: 'important',
    eventId: event._id,
    title: `Volunteer Credit Adjustment (${event.title})`,
    message: `${Math.abs(finalReversal.credits)} volunteer credits from '${event.title}' were reversed. Reason: ${cleanReason}. Updated balance: ${totalCredits}.`,
    dedupeKey: `credit:reversal:${String(finalReversal._id)}`,
    deepLink: '/dashboard?tab=credits',
    badgeText: 'Credit Adjustment',
  });

  if (wasRevokedNow && revokedCertificate) {
    await recordCertificateRevocationSideEffects({
      certificate: revokedCertificate,
      revokedByUserId: String(params.reversedByNgoId),
      actorRole: 'ngo',
      reason: autoRevokeReason,
      executionMode,
      ipAddress: params.ipAddress,
      trigger: 'attendance_or_credit_reversal',
    });
  }

  return {
    reversed: true,
    alreadyReversed: false,
    reversalTransaction: finalReversal,
    originalTransaction: originalTx,
    totalCredits,
    executionMode,
    revokedCertificate,
  };
}
