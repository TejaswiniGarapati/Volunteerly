import bcrypt from 'bcryptjs';
import type {Response} from 'express';
import mongoose from 'mongoose';
import {fetchPrivateDocumentBuffer} from '../config/cloudinary.ts';
import {env} from '../config/env.ts';
import {
  checkMailerHealth,
  getActiveMailerProvider,
  isGmailConfigured,
  isMailerConfigured,
  sendTransactionalEmail,
} from '../config/mailer.ts';
import type {AuthenticatedRequest} from '../middleware/auth.ts';
import {sanitizeLogText} from '../middleware/errorHandler.ts';
import {AuditLog} from '../models/AuditLog.ts';
import {NgoProfile} from '../models/NgoProfile.ts';
import {Notification} from '../models/Notification.ts';
import {StudentProfile} from '../models/StudentProfile.ts';
import {User} from '../models/User.ts';
import {
  VerificationLog,
  type IVerificationLog,
  type VerificationResult,
  type VerificationSource,
} from '../models/VerificationLog.ts';
import {
  generateOpaqueToken,
  generateTemporaryPassword,
  generateUniquePlatformId,
  hashOpaqueToken,
} from '../utils/credentials.ts';
import {
  buildApprovalEmail,
  buildRejectionEmail,
  buildRequestDocsEmail,
} from '../utils/emailTemplates.ts';
import {runAutomatedNgoChecks} from '../utils/ngoValidation.ts';
import {
  buildVerificationLogDocument,
  evaluateNgoApprovalPolicy,
  mapManualResultToStandardStatus,
} from '../utils/verificationPolicy.ts';
import {
  runMultiSourceNgoVerification,
  runVerificationByAdapter,
} from '../services/verification/verificationOrchestrator.ts';
import type {VerificationAdapterKey} from '../services/verification/types.ts';
import {assertPlainString, escapeHtml, optionalPlainString} from '../utils/sanitize.ts';

const MANUAL_NGO_SOURCES = new Set<VerificationSource>([
  'MCA',
  'MCA (data.gov.in Dataset)',
  'MCA (Imported Official Dataset)',
  'NGO Darpan',
  'Andhra Pradesh IGRS Registry',
  'State Registrar of Societies',
  'Trust Registry / Sub-Registrar',
  'Charity Commissioner',
  'MHA FCRA Online',
  'Other',
]);

const MANUAL_NGO_RESULTS = new Set<VerificationResult>([
  'verified',
  'discrepancy_found',
  'additional_docs_requested',
  'rejected',
]);

const SOURCE_TO_ADAPTER_MAP: Record<string, VerificationAdapterKey> = {
  mca_datagovin: 'mcaRegistryService',
  mcaRegistryService: 'mcaRegistryService',
  state_society: 'stateSocietyRegistryService',
  ap_igrs_society: 'stateSocietyRegistryService',
  stateSocietyRegistryService: 'stateSocietyRegistryService',
  trust_registry: 'trustRegistryService',
  trustRegistryService: 'trustRegistryService',
  ngo_darpan: 'ngoDarpanService',
  ngoDarpanService: 'ngoDarpanService',
  fcra_registry: 'fcraRegistryService',
  fcraRegistryService: 'fcraRegistryService',
};

const TEMP_PASSWORD_TTL_MS = 48 * 60 * 60 * 1000; // 48 hours
const RESUBMIT_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

function parseAdminPagination(query: Record<string, unknown> | undefined) {
  const pageRaw = Number(query?.page);
  const limitRaw = Number(query?.limit);
  const page = Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.floor(pageRaw) : 1;
  const limit =
    Number.isFinite(limitRaw) && limitRaw >= 1
      ? Math.min(Math.floor(limitRaw), 100)
      : 20;
  return {page, limit, skip: (page - 1) * limit};
}

export async function listVerifications(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const roleFilter = optionalPlainString(req.query?.role) || 'all';
  const statusFilter = optionalPlainString(req.query?.status) || 'all';
  const {page, limit, skip} = parseAdminPagination(
    req.query as Record<string, unknown> | undefined
  );

  const query: Record<string, unknown> = {
    role: {$in: ['student', 'ngo']},
  };

  if (roleFilter === 'student' || roleFilter === 'ngo') {
    query.role = roleFilter;
  }

  if (
    statusFilter === 'pending' ||
    statusFilter === 'more_docs_needed' ||
    statusFilter === 'approved' ||
    statusFilter === 'rejected' ||
    statusFilter === 'suspended'
  ) {
    query.status = statusFilter;
  }

  const [users, total] = await Promise.all([
    User.find(query)
      .select('-passwordHash -tempPasswordHash -resubmitTokenHash')
      .sort({createdAt: -1})
      .skip(skip)
      .limit(limit)
      .lean(),
    User.countDocuments(query),
  ]);

  const studentUserIds = users
    .filter((u) => u.role === 'student')
    .map((u) => u._id);
  const ngoUserIds = users
    .filter((u) => u.role === 'ngo')
    .map((u) => u._id);

  const [studentProfiles, ngoProfiles, ngoLogs] = await Promise.all([
    StudentProfile.find({userId: {$in: studentUserIds}})
      .select('-documents.cloudinaryPublicId')
      .lean(),
    NgoProfile.find({userId: {$in: ngoUserIds}})
      .select('-documents.cloudinaryPublicId')
      .lean(),
    VerificationLog.find({ngoUserId: {$in: ngoUserIds}})
      .sort({createdAt: -1})
      .lean(),
  ]);

  const studentMap = new Map(
    studentProfiles.map((p) => [String(p.userId), p])
  );
  const ngoMap = new Map(ngoProfiles.map((p) => [String(p.userId), p]));
  const logMap = new Map<string, typeof ngoLogs>();

  for (const log of ngoLogs) {
    const key = String(log.ngoUserId);
    const list = logMap.get(key) || [];
    list.push(log);
    logMap.set(key, list);
  }

  const items = users.map((u) => {
    const id = String(u._id);
    const ngoProf = u.role === 'ngo' ? ngoMap.get(id) || null : null;
    const profile =
      u.role === 'student' ? studentMap.get(id) || null : ngoProf;
    const verificationLogs = u.role === 'ngo' ? logMap.get(id) || [] : [];
    const approvalEligibility =
      u.role === 'ngo' && ngoProf
        ? evaluateNgoApprovalPolicy({
            profile: ngoProf,
            logsNewestFirst: verificationLogs,
          })
        : null;

    return {
      user: {
        id,
        email: u.email,
        role: u.role,
        uniquePlatformId: u.uniquePlatformId || null,
        status: u.status,
        mustChangePassword: u.mustChangePassword,
        tempPasswordUsed: u.tempPasswordUsed,
        tempPasswordExpiresAt: u.tempPasswordExpiresAt || null,
        rejectionReason: u.rejectionReason || null,
        additionalDocsRequestedNote: u.additionalDocsRequestedNote || null,
        approvedAt: u.approvedAt || null,
        createdAt: u.createdAt,
      },
      profile,
      verificationLogs,
      approvalEligibility,
    };
  });

  res.status(200).json({
    success: true,
    count: items.length,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
    items,
  });
}

export async function previewVerificationDocument(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const {userId, docId} = req.params;
  if (
    !mongoose.isValidObjectId(userId) ||
    !mongoose.isValidObjectId(docId)
  ) {
    res.status(400).json({success: false, error: 'Invalid user or document ID.'});
    return;
  }

  const user = await User.findById(userId);
  if (!user || (user.role !== 'student' && user.role !== 'ngo')) {
    res.status(404).json({success: false, error: 'Applicant not found.'});
    return;
  }

  let matchedDoc:
    | {
        cloudinaryPublicId: string;
        resourceType: string;
        format: string;
        originalName: string;
        mimeType: string;
      }
    | undefined;

  if (user.role === 'student') {
    const profile = await StudentProfile.findOne({userId: user._id});
    matchedDoc = profile?.documents.find((d) => String(d._id) === docId);
  } else {
    const profile = await NgoProfile.findOne({userId: user._id});
    matchedDoc = profile?.documents.find((d) => String(d._id) === docId);
  }

  if (!matchedDoc) {
    res.status(404).json({success: false, error: 'Document not found.'});
    return;
  }

  const {buffer, contentType} = await fetchPrivateDocumentBuffer(
    matchedDoc.cloudinaryPublicId,
    matchedDoc.resourceType,
    matchedDoc.format
  );

  await AuditLog.create({
    actorUserId: req.authUser!._id,
    actorRole: 'admin',
    action: 'ADMIN_VIEWED_PRIVATE_DOCUMENT',
    targetUserId: user._id,
    details: {
      docId,
      originalName: matchedDoc.originalName,
    },
    ipAddress: req.ip || '',
  });

  const safeFilename = matchedDoc.originalName.replace(/[^a-zA-Z0-9._-]/g, '_');
  res.setHeader('Content-Type', matchedDoc.mimeType || contentType);
  res.setHeader('Content-Disposition', `inline; filename="${safeFilename}"`);
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.status(200).send(buffer);
}

export async function recordNgoVerificationLog(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const {userId} = req.params;
  if (!mongoose.isValidObjectId(userId)) {
    res.status(400).json({success: false, error: 'Invalid user ID.'});
    return;
  }

  const targetUser = await User.findById(userId);
  if (!targetUser || targetUser.role !== 'ngo') {
    res.status(404).json({success: false, error: 'NGO applicant not found.'});
    return;
  }

  const ngoProfile = await NgoProfile.findOne({userId: targetUser._id});
  if (!ngoProfile) {
    res.status(404).json({success: false, error: 'NGO profile not found.'});
    return;
  }

  const verificationSource = assertPlainString(
    req.body?.verificationSource,
    'Verification source'
  ) as VerificationSource;
  if (!MANUAL_NGO_SOURCES.has(verificationSource)) {
    res.status(400).json({
      success: false,
      error:
        'Verification source must be MCA, MCA (Imported Official Dataset), NGO Darpan, Andhra Pradesh IGRS Registry, State Registrar of Societies, Trust Registry / Sub-Registrar, Charity Commissioner, MHA FCRA Online, or Other.',
    });
    return;
  }

  const verificationResult = assertPlainString(
    req.body?.verificationResult,
    'Verification result'
  ) as VerificationResult;
  if (!MANUAL_NGO_RESULTS.has(verificationResult)) {
    res.status(400).json({
      success: false,
      error:
        'Verification result must be verified, discrepancy_found, additional_docs_requested, or rejected.',
    });
    return;
  }

  const referenceNumber = optionalPlainString(req.body?.referenceNumber);
  const rawReferenceDetails = optionalPlainString(req.body?.referenceDetails);
  const referenceDetails =
    rawReferenceDetails ||
    (referenceNumber
      ? `Official Reference No: ${referenceNumber}`
      : assertPlainString(req.body?.referenceDetails, 'Official reference details'));
  const adminRemarks = assertPlainString(
    req.body?.adminRemarks,
    'Administrator remarks'
  );
  const supportingEvidence = assertPlainString(
    req.body?.supportingEvidence,
    'Supporting evidence'
  );
  const searchedIdentifier =
    referenceNumber ||
    optionalPlainString(req.body?.searchedIdentifier) ||
    ngoProfile.registrationNumber;

  const dateCheckedRaw = optionalPlainString(req.body?.dateChecked);
  const dateChecked = dateCheckedRaw ? new Date(dateCheckedRaw) : new Date();
  if (Number.isNaN(dateChecked.getTime())) {
    res.status(400).json({success: false, error: 'Invalid dateChecked value.'});
    return;
  }

  const automatedChecks = runAutomatedNgoChecks({
    registrationNumber: ngoProfile.registrationNumber,
    duplicateRegFound: false,
    docsCount: ngoProfile.documents.length,
  });

  const standardStatus = mapManualResultToStandardStatus(verificationResult);

  const logEntry = await VerificationLog.create({
    ngoUserId: targetUser._id,
    ngoProfileId: ngoProfile._id,
    registrationNumber: ngoProfile.registrationNumber,
    searchedIdentifier,
    verificationSource,
    verificationMode: 'manual_fallback',
    sourceType: 'manual_fallback',
    verificationOrigin: 'manual_admin_review',
    isLiveVerification: false,
    sourceLabel: `Manual Admin Verification (${verificationSource})`,
    officialSourceUrl: '',
    sourceLastUpdatedAt: '',
    referenceDetails,
    supportingEvidence,
    errorDetailsSafe: '',
    automatedChecks,
    dateChecked,
    verificationResult,
    standardStatus,
    adminRemarks,
    checkedByAdminId: req.authUser!._id,
  });

  await AuditLog.create({
    actorUserId: req.authUser!._id,
    actorRole: 'admin',
    action: 'NGO_MANUAL_VERIFICATION_RECORDED',
    targetUserId: targetUser._id,
    details: {
      verificationLogId: String(logEntry._id),
      verificationSource,
      referenceNumber: searchedIdentifier,
      referenceDetails,
      dateChecked: dateChecked.toISOString(),
      verificationResult,
      standardStatus,
      searchedIdentifier,
      supportingEvidence,
      adminRemarks,
    },
    ipAddress: req.ip || '',
  });

  res.status(201).json({
    success: true,
    message: 'Manual verification decision and supporting evidence saved.',
    verificationLog: logEntry,
  });
}

export async function triggerOfficialNgoVerification(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const {userId} = req.params;
  if (!mongoose.isValidObjectId(userId)) {
    res.status(400).json({success: false, error: 'Invalid user ID.'});
    return;
  }

  const targetUser = await User.findById(userId);
  if (!targetUser || targetUser.role !== 'ngo') {
    res.status(404).json({success: false, error: 'NGO applicant not found.'});
    return;
  }

  const ngoProfile = await NgoProfile.findOne({userId: targetUser._id});
  if (!ngoProfile) {
    res.status(404).json({success: false, error: 'NGO profile not found.'});
    return;
  }

  const requestedSource = optionalPlainString(req.body?.source) || 'all';
  const identifierOverride =
    optionalPlainString(req.body?.identifierOverride) ||
    optionalPlainString(req.body?.cin);

  const automatedChecks = runAutomatedNgoChecks({
    registrationNumber: identifierOverride || ngoProfile.registrationNumber,
    duplicateRegFound: false,
    docsCount: ngoProfile.documents.length,
  });

  const inputPayload = {
    organizationName: ngoProfile.organizationName,
    registrationNumber: ngoProfile.registrationNumber,
    organizationType: ngoProfile.organizationType,
    city: ngoProfile.city,
    state: ngoProfile.state,
    district: ngoProfile.district,
    address: ngoProfile.address,
    incorporationDate: ngoProfile.incorporationDate,
    registrationYear: ngoProfile.registrationYear,
    registeringAuthority: ngoProfile.registeringAuthority,
    additionalRegistrations: ngoProfile.additionalRegistrations,
    searchedIdentifierOverride: identifierOverride || undefined,
  };

  const createdLogs: Array<mongoose.HydratedDocument<IVerificationLog>> = [];

  if (requestedSource === 'all' || requestedSource === 'auto') {
    const multiRun = await runMultiSourceNgoVerification(inputPayload);
    const primaryLog = await VerificationLog.create(
      buildVerificationLogDocument({
        ngoUserId: targetUser._id,
        ngoProfileId: ngoProfile._id,
        registrationNumber: ngoProfile.registrationNumber,
        result: multiRun.primaryResult,
        automatedChecks,
        checkedByAdminId: req.authUser!._id,
      })
    );
    createdLogs.push(primaryLog);

    for (const secResult of multiRun.secondaryResults) {
      const secLog = await VerificationLog.create(
        buildVerificationLogDocument({
          ngoUserId: targetUser._id,
          ngoProfileId: ngoProfile._id,
          registrationNumber: ngoProfile.registrationNumber,
          result: secResult,
          automatedChecks,
          checkedByAdminId: req.authUser!._id,
        })
      );
      createdLogs.push(secLog);
    }

    const allLogs = await VerificationLog.find({ngoUserId: targetUser._id})
      .sort({createdAt: -1})
      .lean();
    const approvalEligibility = evaluateNgoApprovalPolicy({
      profile: ngoProfile,
      logsNewestFirst: allLogs,
    });

    await AuditLog.create({
      actorUserId: req.authUser!._id,
      actorRole: 'admin',
      action: 'NGO_MULTI_SOURCE_OFFICIAL_CHECK',
      targetUserId: targetUser._id,
      details: {
        primaryAdapter: multiRun.primaryResult.adapterKey,
        primaryStatus: multiRun.primaryResult.status,
        secondaryCount: multiRun.secondaryResults.length,
        secondaryStatuses: multiRun.secondaryResults.map((s) => ({
          adapterKey: s.adapterKey,
          status: s.status,
        })),
        eligible: approvalEligibility.eligible,
      },
      ipAddress: req.ip || '',
    });

    res.status(200).json({
      success: true,
      message: multiRun.primaryResult.summaryMessage,
      verificationLog: primaryLog,
      verificationLogs: createdLogs,
      approvalEligibility,
    });
    return;
  }

  const adapterKey = SOURCE_TO_ADAPTER_MAP[requestedSource];
  if (!adapterKey) {
    res.status(400).json({
      success: false,
      error:
        'Official verification source must be all, mca_datagovin, state_society, trust_registry, ngo_darpan, or fcra_registry.',
    });
    return;
  }

  const adapterResult = await runVerificationByAdapter(adapterKey, inputPayload);
  const singleLog = await VerificationLog.create(
    buildVerificationLogDocument({
      ngoUserId: targetUser._id,
      ngoProfileId: ngoProfile._id,
      registrationNumber: ngoProfile.registrationNumber,
      result: adapterResult,
      automatedChecks,
      checkedByAdminId: req.authUser!._id,
    })
  );

  const allLogs = await VerificationLog.find({ngoUserId: targetUser._id})
    .sort({createdAt: -1})
    .lean();
  const approvalEligibility = evaluateNgoApprovalPolicy({
    profile: ngoProfile,
    logsNewestFirst: allLogs,
  });

  await AuditLog.create({
    actorUserId: req.authUser!._id,
    actorRole: 'admin',
    action: 'NGO_OFFICIAL_ADAPTER_CHECK',
    targetUserId: targetUser._id,
    details: {
      verificationLogId: String(singleLog._id),
      adapterKey: adapterResult.adapterKey,
      standardStatus: adapterResult.status,
      httpStatus: adapterResult.httpStatus,
    },
    ipAddress: req.ip || '',
  });

  res.status(200).json({
    success: true,
    message: adapterResult.summaryMessage,
    verificationLog: singleLog,
    verificationLogs: [singleLog],
    approvalEligibility,
  });
}

export async function approveApplication(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const {userId} = req.params;
  if (!mongoose.isValidObjectId(userId)) {
    res.status(400).json({success: false, error: 'Invalid user ID.'});
    return;
  }

  const user = await User.findById(userId);
  if (!user || (user.role !== 'student' && user.role !== 'ngo')) {
    res.status(404).json({success: false, error: 'Applicant not found.'});
    return;
  }

  if (user.status === 'approved') {
    res.status(409).json({
      success: false,
      error: 'Applicant is already approved.',
    });
    return;
  }

  let recipientName = user.email;

  if (user.role === 'ngo') {
    const ngoProfile = await NgoProfile.findOne({userId: user._id});
    if (!ngoProfile) {
      res.status(404).json({success: false, error: 'NGO profile not found.'});
      return;
    }
    recipientName = ngoProfile.organizationName;

    const logsNewestFirst = await VerificationLog.find({
      ngoUserId: user._id,
    })
      .sort({createdAt: -1})
      .lean();

    const policy = evaluateNgoApprovalPolicy({
      profile: ngoProfile,
      logsNewestFirst,
    });

    if (!policy.eligible) {
      res.status(400).json({
        success: false,
        error: policy.reason,
        approvalEligibility: policy,
      });
      return;
    }
  } else {
    const studentProfile = await StudentProfile.findOne({userId: user._id});
    if (!studentProfile) {
      res.status(404).json({success: false, error: 'Student profile not found.'});
      return;
    }
    recipientName = studentProfile.fullName;
  }

  const uniquePlatformId =
    user.uniquePlatformId || (await generateUniquePlatformId(user.role));
  const temporaryPassword = generateTemporaryPassword(12);
  const tempPasswordHash = await bcrypt.hash(temporaryPassword, 12);
  const tempPasswordExpiresAt = new Date(Date.now() + TEMP_PASSWORD_TTL_MS);

  user.uniquePlatformId = uniquePlatformId;
  user.status = 'approved';
  user.tempPasswordHash = tempPasswordHash;
  user.tempPasswordExpiresAt = tempPasswordExpiresAt;
  user.tempPasswordUsed = false;
  user.mustChangePassword = true;
  user.approvedAt = new Date();
  user.approvedByAdminId = req.authUser!._id;
  user.rejectionReason = null;
  user.additionalDocsRequestedNote = null;
  user.resubmitTokenHash = null;
  user.resubmitTokenExpiresAt = null;
  await user.save();

  const roleLabel =
    user.role === 'student' ? 'Student Volunteer' : 'NGO Organizer';
  const emailPayload = buildApprovalEmail({
    recipientName,
    roleLabel,
    uniquePlatformId,
    email: user.email,
    temporaryPassword,
    expiresAt: tempPasswordExpiresAt,
    loginUrl: env.appUrl,
  });

  const emailDelivery = await sendTransactionalEmail({
    to: user.email,
    ...emailPayload,
  });

  await Notification.create({
    recipientUserId: user._id,
    title: 'Account Approved',
    message: `Your ${roleLabel} application was approved. Assigned Unique Platform ID: ${uniquePlatformId}.`,
    type: 'verification',
    emailSent: emailDelivery.sent,
    emailError: emailDelivery.error || null,
    relatedEntityId: String(user._id),
  });

  await AuditLog.create({
    actorUserId: req.authUser!._id,
    actorRole: 'admin',
    action: 'APPLICATION_APPROVED',
    targetUserId: user._id,
    details: {
      role: user.role,
      uniquePlatformId,
      tempPasswordExpiresAt,
      emailSent: emailDelivery.sent,
      emailError: emailDelivery.error || null,
    },
    ipAddress: req.ip || '',
  });

  res.status(200).json({
    success: true,
    message: emailDelivery.sent
      ? `${roleLabel} approved and temporary credentials sent via email.`
      : `${roleLabel} approved with ID ${uniquePlatformId}, but email delivery failed (${emailDelivery.error}). Resolve email service configuration and click Reissue Temporary Password.`,
    uniquePlatformId,
    tempPasswordExpiresAt,
    emailDelivery,
  });
}

export async function rejectApplication(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const {userId} = req.params;
  if (!mongoose.isValidObjectId(userId)) {
    res.status(400).json({success: false, error: 'Invalid user ID.'});
    return;
  }

  const reason = assertPlainString(req.body?.reason, 'Rejection reason');
  const user = await User.findById(userId);
  if (!user || (user.role !== 'student' && user.role !== 'ngo')) {
    res.status(404).json({success: false, error: 'Applicant not found.'});
    return;
  }

  let recipientName = user.email;

  if (user.role === 'ngo') {
    const ngoProfile = await NgoProfile.findOne({userId: user._id});
    if (ngoProfile) {
      recipientName = ngoProfile.organizationName;
      const automatedChecks = runAutomatedNgoChecks({
        registrationNumber: ngoProfile.registrationNumber,
        duplicateRegFound: false,
        docsCount: ngoProfile.documents.length,
      });
      await VerificationLog.create({
        ngoUserId: user._id,
        ngoProfileId: ngoProfile._id,
        registrationNumber: ngoProfile.registrationNumber,
        verificationSource:
          (optionalPlainString(req.body?.verificationSource) as VerificationSource) ||
          'Other',
        referenceDetails: optionalPlainString(req.body?.referenceDetails),
        automatedChecks,
        dateChecked: new Date(),
        verificationResult: 'rejected',
        adminRemarks: reason,
        checkedByAdminId: req.authUser!._id,
      });
    }
  } else {
    const studentProfile = await StudentProfile.findOne({userId: user._id});
    if (studentProfile) recipientName = studentProfile.fullName;
  }

  user.status = 'rejected';
  user.rejectionReason = reason;
  user.tempPasswordHash = null;
  user.tempPasswordExpiresAt = null;
  user.resubmitTokenHash = null;
  user.resubmitTokenExpiresAt = null;
  await user.save();

  const roleLabel =
    user.role === 'student' ? 'Student Volunteer' : 'NGO Organizer';
  const emailPayload = buildRejectionEmail({
    recipientName,
    roleLabel,
    reason,
  });

  const emailDelivery = await sendTransactionalEmail({
    to: user.email,
    ...emailPayload,
  });

  await Notification.create({
    recipientUserId: user._id,
    title: 'Application Rejected',
    message: `Your ${roleLabel} verification request was rejected: ${reason}`,
    type: 'verification',
    emailSent: emailDelivery.sent,
    emailError: emailDelivery.error || null,
    relatedEntityId: String(user._id),
  });

  await AuditLog.create({
    actorUserId: req.authUser!._id,
    actorRole: 'admin',
    action: 'APPLICATION_REJECTED',
    targetUserId: user._id,
    details: {role: user.role, reason, emailSent: emailDelivery.sent},
    ipAddress: req.ip || '',
  });

  res.status(200).json({
    success: true,
    message: 'Application marked as rejected.',
    emailDelivery,
  });
}

export async function requestAdditionalDocuments(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const {userId} = req.params;
  if (!mongoose.isValidObjectId(userId)) {
    res.status(400).json({success: false, error: 'Invalid user ID.'});
    return;
  }

  const remarks = assertPlainString(
    req.body?.remarks,
    'Requested document instructions'
  );
  const user = await User.findById(userId);
  if (!user || (user.role !== 'student' && user.role !== 'ngo')) {
    res.status(404).json({success: false, error: 'Applicant not found.'});
    return;
  }

  if (user.status === 'approved') {
    res.status(400).json({
      success: false,
      error: 'Cannot request registration documents for an already approved account.',
    });
    return;
  }

  let recipientName = user.email;
  if (user.role === 'ngo') {
    const ngoProfile = await NgoProfile.findOne({userId: user._id});
    if (ngoProfile) {
      recipientName = ngoProfile.organizationName;
      const automatedChecks = runAutomatedNgoChecks({
        registrationNumber: ngoProfile.registrationNumber,
        duplicateRegFound: false,
        docsCount: ngoProfile.documents.length,
      });
      await VerificationLog.create({
        ngoUserId: user._id,
        ngoProfileId: ngoProfile._id,
        registrationNumber: ngoProfile.registrationNumber,
        verificationSource:
          (optionalPlainString(req.body?.verificationSource) as VerificationSource) ||
          'Other',
        referenceDetails: optionalPlainString(req.body?.referenceDetails),
        automatedChecks,
        dateChecked: new Date(),
        verificationResult: 'additional_docs_requested',
        adminRemarks: remarks,
        checkedByAdminId: req.authUser!._id,
      });
    }
  } else {
    const studentProfile = await StudentProfile.findOne({userId: user._id});
    if (studentProfile) recipientName = studentProfile.fullName;
  }

  const rawResubmitToken = generateOpaqueToken();
  const expiresAt = new Date(Date.now() + RESUBMIT_TOKEN_TTL_MS);

  user.status = 'more_docs_needed';
  user.additionalDocsRequestedNote = remarks;
  user.resubmitTokenHash = hashOpaqueToken(rawResubmitToken);
  user.resubmitTokenExpiresAt = expiresAt;
  await user.save();

  const resubmitUrl = `${env.appUrl}?resubmitToken=${encodeURIComponent(
    rawResubmitToken
  )}&email=${encodeURIComponent(user.email)}`;

  const roleLabel =
    user.role === 'student' ? 'Student Volunteer' : 'NGO Organizer';
  const emailPayload = buildRequestDocsEmail({
    recipientName,
    roleLabel,
    remarks,
    resubmitUrl,
    expiresAt,
  });

  const emailDelivery = await sendTransactionalEmail({
    to: user.email,
    ...emailPayload,
  });

  await Notification.create({
    recipientUserId: user._id,
    title: 'Additional Documents Requested',
    message: remarks,
    type: 'verification',
    emailSent: emailDelivery.sent,
    emailError: emailDelivery.error || null,
    relatedEntityId: String(user._id),
  });

  await AuditLog.create({
    actorUserId: req.authUser!._id,
    actorRole: 'admin',
    action: 'ADDITIONAL_DOCUMENTS_REQUESTED',
    targetUserId: user._id,
    details: {role: user.role, remarks, emailSent: emailDelivery.sent},
    ipAddress: req.ip || '',
  });

  res.status(200).json({
    success: true,
    message: 'Additional document request recorded.',
    resubmitExpiresAt: expiresAt,
    emailDelivery,
  });
}

export async function reissueTempPassword(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const {userId} = req.params;
  if (!mongoose.isValidObjectId(userId)) {
    res.status(400).json({success: false, error: 'Invalid user ID.'});
    return;
  }

  const user = await User.findById(userId);
  if (!user || (user.role !== 'student' && user.role !== 'ngo')) {
    res.status(404).json({success: false, error: 'User not found.'});
    return;
  }

  if (user.status !== 'approved') {
    res.status(400).json({
      success: false,
      error:
        'Temporary password reissue applies only to approved accounts.',
    });
    return;
  }

  if (!isMailerConfigured()) {
    const emailDelivery = {
      sent: false,
      error:
        'Transactional email service is not configured on the server (configure Gmail API OAuth or Resend credentials).',
    };
    await AuditLog.create({
      actorUserId: req.authUser!._id,
      actorRole: 'admin',
      action: 'TEMP_PASSWORD_REISSUE_FAILED',
      targetUserId: user._id,
      details: {
        uniquePlatformId: user.uniquePlatformId,
        emailSent: false,
        emailError: emailDelivery.error,
        credentialsPreserved: true,
      },
      ipAddress: req.ip || '',
    });
    res.status(503).json({
      success: false,
      error:
        'Transactional email service is not configured on the server. Temporary password was not reissued and existing credentials remain active.',
      credentialsPreserved: true,
      emailDelivery,
    });
    return;
  }

  let recipientName = user.email;
  if (user.role === 'student') {
    const p = await StudentProfile.findOne({userId: user._id});
    if (p) recipientName = p.fullName;
  } else {
    const p = await NgoProfile.findOne({userId: user._id});
    if (p) recipientName = p.organizationName;
  }

  const temporaryPassword = generateTemporaryPassword(12);
  const tempPasswordHash = await bcrypt.hash(temporaryPassword, 12);
  const tempPasswordExpiresAt = new Date(Date.now() + TEMP_PASSWORD_TTL_MS);

  const roleLabel =
    user.role === 'student' ? 'Student Volunteer' : 'NGO Organizer';
  const emailPayload = buildApprovalEmail({
    recipientName,
    roleLabel,
    uniquePlatformId: user.uniquePlatformId || 'ASSIGNED',
    email: user.email,
    temporaryPassword,
    expiresAt: tempPasswordExpiresAt,
    loginUrl: env.appUrl,
  });

  const emailDelivery = await sendTransactionalEmail({
    to: user.email,
    ...emailPayload,
  });

  if (!emailDelivery.sent) {
    await AuditLog.create({
      actorUserId: req.authUser!._id,
      actorRole: 'admin',
      action: 'TEMP_PASSWORD_REISSUE_FAILED',
      targetUserId: user._id,
      details: {
        uniquePlatformId: user.uniquePlatformId,
        emailSent: false,
        emailError: emailDelivery.error || null,
        credentialsPreserved: true,
      },
      ipAddress: req.ip || '',
    });

    res.status(502).json({
      success: false,
      error: `Temporary password was not reissued because email delivery failed (${emailDelivery.error}). Existing credentials remain active.`,
      credentialsPreserved: true,
      emailDelivery,
    });
    return;
  }

  // Only invalidate prior credentials and active JWT sessions after email provider confirms delivery
  user.passwordHash = null;
  user.tempPasswordHash = tempPasswordHash;
  user.tempPasswordExpiresAt = tempPasswordExpiresAt;
  user.tempPasswordUsed = false;
  user.mustChangePassword = true;
  user.tokenVersion = Number(user.tokenVersion ?? 0) + 1;
  await user.save();

  await Notification.create({
    recipientUserId: user._id,
    title: 'Temporary Password Reissued',
    message: `An administrator reissued a 48-hour single-use temporary password for ${user.uniquePlatformId || user.email}. Previous temporary credentials have been invalidated.`,
    type: 'verification',
    emailSent: true,
    emailError: null,
    relatedEntityId: String(user._id),
  });

  await AuditLog.create({
    actorUserId: req.authUser!._id,
    actorRole: 'admin',
    action: 'TEMP_PASSWORD_REISSUED',
    targetUserId: user._id,
    details: {
      uniquePlatformId: user.uniquePlatformId,
      tempPasswordExpiresAt,
      emailSent: true,
      messageId: emailDelivery.messageId || null,
      emailError: null,
    },
    ipAddress: req.ip || '',
  });

  res.status(200).json({
    success: true,
    message:
      'Fresh 48-hour single-use temporary password sent via email (previous credentials invalidated).',
    tempPasswordExpiresAt,
    emailDelivery,
  });
}

const ALLOWED_AUDIT_ROLES = new Set([
  'admin',
  'ngo',
  'student',
  'system',
  'public',
]);

export async function listAuditLogs(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const {page, limit, skip} = parseAdminPagination(
    req.query as Record<string, unknown> | undefined
  );
  const action = optionalPlainString(req.query?.action);
  const actorRole = optionalPlainString(req.query?.actorRole);
  const targetUserId = optionalPlainString(req.query?.targetUserId);
  const startDateRaw = optionalPlainString(req.query?.startDate);
  const endDateRaw = optionalPlainString(req.query?.endDate);

  const filter: Record<string, unknown> = {};

  if (action) {
    filter.action = action;
  }

  if (actorRole) {
    if (!ALLOWED_AUDIT_ROLES.has(actorRole)) {
      res.status(400).json({
        success: false,
        error: 'Invalid audit actorRole filter.',
      });
      return;
    }
    filter.actorRole = actorRole;
  }

  if (targetUserId) {
    if (!mongoose.isValidObjectId(targetUserId)) {
      res.status(400).json({
        success: false,
        error: 'Invalid targetUserId filter.',
      });
      return;
    }
    filter.targetUserId = targetUserId;
  }

  if (startDateRaw || endDateRaw) {
    const createdAtFilter: Record<string, Date> = {};
    if (startDateRaw) {
      const start = new Date(startDateRaw);
      if (Number.isNaN(start.getTime())) {
        res.status(400).json({success: false, error: 'Invalid startDate filter.'});
        return;
      }
      createdAtFilter.$gte = start;
    }
    if (endDateRaw) {
      const end = new Date(endDateRaw);
      if (Number.isNaN(end.getTime())) {
        res.status(400).json({success: false, error: 'Invalid endDate filter.'});
        return;
      }
      createdAtFilter.$lte = end;
    }
    filter.createdAt = createdAtFilter;
  }

  const [logs, total] = await Promise.all([
    AuditLog.find(filter)
      .sort({createdAt: -1})
      .skip(skip)
      .limit(limit)
      .lean(),
    AuditLog.countDocuments(filter),
  ]);

  res.status(200).json({
    success: true,
    count: logs.length,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
    logs,
  });
}

export async function updateNgoSignatoryAuthorization(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const {userId} = req.params;
  if (!mongoose.isValidObjectId(userId)) {
    res.status(400).json({success: false, error: 'Invalid user ID.'});
    return;
  }

  const user = await User.findById(userId);
  if (!user || user.role !== 'ngo') {
    res.status(404).json({success: false, error: 'NGO account not found.'});
    return;
  }

  const ngoProfile = await NgoProfile.findOne({userId: user._id});
  if (!ngoProfile) {
    res.status(404).json({success: false, error: 'NGO profile not found.'});
    return;
  }

  const body = (req.body || {}) as Record<string, unknown>;
  const hasAuthFlag = typeof body.certificateIssuanceAuthorized === 'boolean';
  const nextAuthorized = hasAuthFlag
    ? Boolean(body.certificateIssuanceAuthorized)
    : ngoProfile.certificateIssuanceAuthorized;

  const reason = optionalPlainString(body.reason);
  if (hasAuthFlag && !nextAuthorized && reason.length < 5) {
    res.status(400).json({
      success: false,
      error:
        'A mandatory reason (at least 5 characters) is required when disabling NGO certificate issuance authorization.',
    });
    return;
  }

  if (body.authorizedSignatoryName !== undefined) {
    const sigName = assertPlainString(
      body.authorizedSignatoryName,
      'Authorized signatory name'
    );
    if (sigName.length < 2 || sigName.length > 120) {
      res.status(400).json({
        success: false,
        error: 'Authorized signatory name must be between 2 and 120 characters.',
      });
      return;
    }
    ngoProfile.authorizedSignatoryName = sigName;
  }

  if (body.authorizedSignatoryDesignation !== undefined) {
    const sigDesignation = assertPlainString(
      body.authorizedSignatoryDesignation,
      'Authorized signatory designation'
    );
    if (sigDesignation.length < 2 || sigDesignation.length > 120) {
      res.status(400).json({
        success: false,
        error:
          'Authorized signatory designation must be between 2 and 120 characters.',
      });
      return;
    }
    ngoProfile.authorizedSignatoryDesignation = sigDesignation;
  }

  const previousAuthorized = ngoProfile.certificateIssuanceAuthorized !== false;
  ngoProfile.certificateIssuanceAuthorized = nextAuthorized;
  ngoProfile.signatoryUpdatedAt = new Date();
  ngoProfile.signatoryUpdatedByUserId = req.authUser!._id;
  await ngoProfile.save();

  await AuditLog.create({
    actorUserId: req.authUser!._id,
    actorRole: 'admin',
    action: 'NGO_SIGNATORY_UPDATED',
    targetUserId: user._id,
    details: {
      previousCertificateIssuanceAuthorized: previousAuthorized,
      certificateIssuanceAuthorized: nextAuthorized,
      authorizedSignatoryName: ngoProfile.authorizedSignatoryName,
      authorizedSignatoryDesignation: ngoProfile.authorizedSignatoryDesignation,
      reason: reason || null,
    },
    ipAddress: req.ip || '',
  });

  if (hasAuthFlag && previousAuthorized !== nextAuthorized) {
    await Notification.create({
      recipientUserId: user._id,
      title: nextAuthorized
        ? 'Certificate Issuance Authorized'
        : 'Certificate Issuance Suspended',
      message: nextAuthorized
        ? 'An administrator has enabled volunteer certificate issuance authorization for your NGO.'
        : `An administrator has suspended volunteer certificate issuance for your NGO. Reason: ${reason}`,
      type: 'verification',
      emailSent: false,
      relatedEntityId: String(user._id),
    });
  }

  res.status(200).json({
    success: true,
    message: nextAuthorized
      ? 'NGO signatory and certificate issuance authorization updated.'
      : 'NGO certificate issuance authorization suspended.',
    profile: {
      _id: ngoProfile._id,
      authorizedSignatoryName: ngoProfile.authorizedSignatoryName,
      authorizedSignatoryDesignation: ngoProfile.authorizedSignatoryDesignation,
      certificateIssuanceAuthorized: ngoProfile.certificateIssuanceAuthorized,
      signatoryUpdatedAt: ngoProfile.signatoryUpdatedAt,
    },
  });
}

const TEST_EMAIL_ALLOWED_KEYS = new Set(['to', 'subject', 'text']);
const SINGLE_EMAIL_REGEX =
  /^[^\s@,;<>()[\]\\"]+@[^\s@,;<>()[\]\\"]+\.[^\s@,;<>()[\]\\"]{2,}$/;
const DEFAULT_TEST_EMAIL_SUBJECT = 'VOLUNTEERLY Gmail API Test';
const DEFAULT_TEST_EMAIL_TEXT = 'This is a test email from VOLUNTEERLY.';
const MAX_TEST_EMAIL_LENGTH = 254;
const MAX_TEST_SUBJECT_LENGTH = 150;
const MAX_TEST_TEXT_LENGTH = 2000;

export async function sendAdminTestEmail(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  if (!req.authUser || req.authUser.role !== 'admin') {
    res.status(403).json({
      success: false,
      error: 'Forbidden: administrator access required.',
    });
    return;
  }

  const rawBody = req.body;
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    res.status(400).json({
      success: false,
      error: 'Request body must be a JSON object.',
    });
    return;
  }

  const body = rawBody as Record<string, unknown>;
  const unexpectedKeys = Object.keys(body).filter(
    (key) => !TEST_EMAIL_ALLOWED_KEYS.has(key)
  );
  if (unexpectedKeys.length > 0) {
    res.status(400).json({
      success: false,
      error: `Unexpected request field(s): ${unexpectedKeys.join(', ')}. Only 'to', 'subject', and 'text' are allowed.`,
    });
    return;
  }

  if (typeof body.to !== 'string') {
    res.status(400).json({
      success: false,
      error: 'Recipient email (to) is required and must be a single email string.',
    });
    return;
  }

  if (/[\r\n\0]/.test(body.to)) {
    res.status(400).json({
      success: false,
      error: 'Recipient email (to) contains invalid control characters.',
    });
    return;
  }

  const to = body.to.trim();
  if (!to) {
    res.status(400).json({
      success: false,
      error: 'Recipient email (to) is required.',
    });
    return;
  }

  if (
    to.length > MAX_TEST_EMAIL_LENGTH ||
    /[,;\s<>]/.test(to) ||
    !SINGLE_EMAIL_REGEX.test(to)
  ) {
    res.status(400).json({
      success: false,
      error: 'Recipient email (to) must be a single valid email address.',
    });
    return;
  }

  let subject = DEFAULT_TEST_EMAIL_SUBJECT;
  if (body.subject !== undefined) {
    if (typeof body.subject !== 'string') {
      res.status(400).json({
        success: false,
        error: 'Subject must be a plain string.',
      });
      return;
    }
    if (/[\r\n\0]/.test(body.subject)) {
      res.status(400).json({
        success: false,
        error: 'Subject contains invalid control characters.',
      });
      return;
    }
    const trimmedSubject = body.subject.trim();
    if (trimmedSubject.length > MAX_TEST_SUBJECT_LENGTH) {
      res.status(400).json({
        success: false,
        error: `Subject must not exceed ${MAX_TEST_SUBJECT_LENGTH} characters.`,
      });
      return;
    }
    if (trimmedSubject) {
      subject = trimmedSubject;
    }
  }

  let text = DEFAULT_TEST_EMAIL_TEXT;
  if (body.text !== undefined) {
    if (typeof body.text !== 'string') {
      res.status(400).json({
        success: false,
        error: 'Text body must be a plain string.',
      });
      return;
    }
    if (body.text.includes('\0')) {
      res.status(400).json({
        success: false,
        error: 'Text body contains invalid null characters.',
      });
      return;
    }
    const trimmedText = body.text.trim();
    if (trimmedText.length > MAX_TEST_TEXT_LENGTH) {
      res.status(400).json({
        success: false,
        error: `Text body must not exceed ${MAX_TEST_TEXT_LENGTH} characters.`,
      });
      return;
    }
    if (trimmedText) {
      text = trimmedText;
    }
  }

  // Strictly enforce Gmail API as active provider — never silently fall back to Resend.
  const activeProvider = getActiveMailerProvider();
  if (activeProvider !== 'gmail_api' || !isGmailConfigured()) {
    res.status(503).json({
      success: false,
      sent: false,
      provider: activeProvider,
      error:
        'Gmail API is not active or fully configured on the server. Refusing to fall back to another email provider for this test endpoint.',
    });
    return;
  }

  const healthReport = await checkMailerHealth();
  if (
    healthReport.provider !== 'gmail_api' ||
    !healthReport.accessTokenObtained ||
    healthReport.status !== 'verified'
  ) {
    res.status(502).json({
      success: false,
      sent: false,
      provider: 'gmail_api',
      error: sanitizeLogText(
        healthReport.message || 'Gmail API OAuth authentication check failed.'
      ),
    });
    return;
  }

  // Re-verify active provider immediately before dispatch
  if (getActiveMailerProvider() !== 'gmail_api' || !isGmailConfigured()) {
    res.status(503).json({
      success: false,
      sent: false,
      provider: getActiveMailerProvider(),
      error: 'Gmail API became unavailable before sending.',
    });
    return;
  }

  const html = `<p>${escapeHtml(text).replace(/\r?\n/g, '<br />')}</p>`;
  const delivery = await sendTransactionalEmail({
    to,
    subject,
    text,
    html,
  });

  if (!delivery.sent || !delivery.messageId) {
    res.status(502).json({
      success: false,
      sent: false,
      provider: 'gmail_api',
      error: sanitizeLogText(
        delivery.error || 'Failed to send test email via Gmail API.'
      ),
    });
    return;
  }

  res.status(200).json({
    success: true,
    sent: true,
    provider: 'gmail_api',
    messageId: delivery.messageId,
  });
}
