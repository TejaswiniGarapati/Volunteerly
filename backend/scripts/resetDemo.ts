import path from 'path';
import {fileURLToPath} from 'url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import {Attendance} from '../models/Attendance.ts';
import {AuditLog} from '../models/AuditLog.ts';
import {Certificate} from '../models/Certificate.ts';
import {CreditTransaction} from '../models/CreditTransaction.ts';
import {Event} from '../models/Event.ts';
import {McaDatasetImport} from '../models/McaDatasetImport.ts';
import {McaDatasetRecord} from '../models/McaDatasetRecord.ts';
import {NgoProfile} from '../models/NgoProfile.ts';
import {Notification} from '../models/Notification.ts';
import {Registration} from '../models/Registration.ts';
import {StudentProfile} from '../models/StudentProfile.ts';
import {Task} from '../models/Task.ts';
import {User} from '../models/User.ts';
import {VerificationLog} from '../models/VerificationLog.ts';
import {sanitizeLogText} from '../middleware/errorHandler.ts';
import {DEMO_EMAIL_DOMAIN, validateDemoEnvConfig} from './demoSafety.ts';

dotenv.config();

export interface DemoResetSummary {
  databaseName: string;
  deleted: Record<string, number>;
}

export async function runDemoReset(options?: {
  envSource?: Record<string, string | undefined>;
  skipConnect?: boolean;
  logger?: (msg: string) => void;
}): Promise<DemoResetSummary> {
  const log = options?.logger ?? ((msg: string) => console.log(msg));
  const config = validateDemoEnvConfig(options?.envSource ?? process.env);

  const shouldConnect = !options?.skipConnect;
  if (shouldConnect && mongoose.connection.readyState !== 1) {
    await mongoose.connect(config.demoMongoUri, {
      dbName: config.databaseName,
      serverSelectionTimeoutMS: 5000,
      connectTimeoutMS: 5000,
    });
  }

  try {
    const db = mongoose.connection.db;
    if (!db) {
      throw new Error('MongoDB native driver handle unavailable after connection.');
    }

    const demoEmailRegex = new RegExp(`@${DEMO_EMAIL_DOMAIN.replace('.', '\\.')}$`, 'i');
    const demoUsers = await User.find({email: demoEmailRegex}).select('_id').lean();
    const demoUserIds = demoUsers.map((u) => u._id);

    const demoEvents =
      demoUserIds.length > 0
        ? await Event.find({ngoUserId: {$in: demoUserIds}}).select('_id').lean()
        : [];
    const demoEventIds = demoEvents.map((e) => e._id);

    const demoMcaImports = await McaDatasetImport.find({
      sourceLabel: /^\[DEMO\]/,
    })
      .select('_id')
      .lean();
    const demoImportIds = demoMcaImports.map((imp) => imp._id);

    const deleted: Record<string, number> = {};

    // Immutable collections must be selectively cleaned via native collection handle
    // strictly after validateDemoEnvConfig() verifies the non-production *_demo target.
    const certFilter =
      demoUserIds.length > 0 || demoEventIds.length > 0
        ? {
            $or: [
              ...(demoUserIds.length > 0
                ? [
                    {studentUserId: {$in: demoUserIds}},
                    {ngoUserId: {$in: demoUserIds}},
                  ]
                : []),
              ...(demoEventIds.length > 0 ? [{eventId: {$in: demoEventIds}}] : []),
            ],
          }
        : null;

    deleted.certificates = certFilter
      ? (await db.collection(Certificate.collection.name).deleteMany(certFilter))
          .deletedCount || 0
      : 0;

    deleted.creditTransactions = certFilter
      ? (
          await db
            .collection(CreditTransaction.collection.name)
            .deleteMany(certFilter)
        ).deletedCount || 0
      : 0;

    const auditOrClauses: Record<string, unknown>[] = [{'details.demoSeed': true}];
    if (demoUserIds.length > 0) {
      auditOrClauses.push(
        {actorUserId: {$in: demoUserIds}},
        {targetUserId: {$in: demoUserIds}}
      );
    }
    deleted.auditLogs =
      (
        await db
          .collection(AuditLog.collection.name)
          .deleteMany({$or: auditOrClauses})
      ).deletedCount || 0;

    // Mutable dependent collections
    if (demoUserIds.length > 0 || demoEventIds.length > 0) {
      const attendanceDel = await Attendance.deleteMany({
        $or: [
          ...(demoUserIds.length > 0 ? [{studentUserId: {$in: demoUserIds}}] : []),
          ...(demoEventIds.length > 0 ? [{eventId: {$in: demoEventIds}}] : []),
        ],
      });
      deleted.attendance = attendanceDel.deletedCount || 0;

      const taskDel = await Task.deleteMany({
        $or: [
          ...(demoUserIds.length > 0
            ? [
                {assignedToStudentId: {$in: demoUserIds}},
                {ngoUserId: {$in: demoUserIds}},
              ]
            : []),
          ...(demoEventIds.length > 0 ? [{eventId: {$in: demoEventIds}}] : []),
        ],
      });
      deleted.tasks = taskDel.deletedCount || 0;

      const regDel = await Registration.deleteMany({
        $or: [
          ...(demoUserIds.length > 0 ? [{studentUserId: {$in: demoUserIds}}] : []),
          ...(demoEventIds.length > 0 ? [{eventId: {$in: demoEventIds}}] : []),
        ],
      });
      deleted.registrations = regDel.deletedCount || 0;
    } else {
      deleted.attendance = 0;
      deleted.tasks = 0;
      deleted.registrations = 0;
    }

    deleted.events =
      demoEventIds.length > 0
        ? (await Event.deleteMany({_id: {$in: demoEventIds}})).deletedCount || 0
        : 0;

    deleted.notifications =
      demoUserIds.length > 0
        ? (await Notification.deleteMany({recipientUserId: {$in: demoUserIds}}))
            .deletedCount || 0
        : 0;

    deleted.verificationLogs =
      demoUserIds.length > 0
        ? (await VerificationLog.deleteMany({ngoUserId: {$in: demoUserIds}}))
            .deletedCount || 0
        : 0;

    deleted.mcaDatasetRecords =
      demoImportIds.length > 0
        ? (await McaDatasetRecord.deleteMany({importId: {$in: demoImportIds}}))
            .deletedCount || 0
        : 0;

    deleted.mcaDatasetImports =
      demoImportIds.length > 0
        ? (await McaDatasetImport.deleteMany({_id: {$in: demoImportIds}}))
            .deletedCount || 0
        : 0;

    deleted.studentProfiles =
      demoUserIds.length > 0
        ? (await StudentProfile.deleteMany({userId: {$in: demoUserIds}}))
            .deletedCount || 0
        : 0;

    deleted.ngoProfiles =
      demoUserIds.length > 0
        ? (await NgoProfile.deleteMany({userId: {$in: demoUserIds}}))
            .deletedCount || 0
        : 0;

    deleted.users =
      demoUserIds.length > 0
        ? (await User.deleteMany({_id: {$in: demoUserIds}})).deletedCount || 0
        : 0;

    log(
      `[VOLUNTEERLY Demo Reset] Removed synthetic demo records from '${config.databaseName}': ${JSON.stringify(deleted)}`
    );

    return {
      databaseName: config.databaseName,
      deleted,
    };
  } finally {
    if (shouldConnect && mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
  }
}

const isCliEntry =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCliEntry) {
  runDemoReset().catch((err) => {
    const rawMsg = err instanceof Error ? err.message : String(err);
    console.error('[VOLUNTEERLY Demo Reset] Failed:', sanitizeLogText(rawMsg));
    process.exit(1);
  });
}
