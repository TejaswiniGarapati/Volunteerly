import crypto from 'node:crypto';
import mongoose from 'mongoose';
import {CommunityProgramme, type ICommunityProgramme} from '../models/CommunityProgramme.ts';
import {ProgrammeApplication} from '../models/ProgrammeApplication.ts';
import {ProgrammeSession} from '../models/ProgrammeSession.ts';
import {StudentPreference, type IStudentPreference} from '../models/StudentPreference.ts';
import {StudentProfile} from '../models/StudentProfile.ts';
import {User} from '../models/User.ts';
import {enqueueNotification} from './notificationService.ts';
import {
  DEFAULT_SESSION_GENERATION_WINDOW_DAYS,
  formatProgrammeScheduleSummary,
  type ProgrammeDayOfWeek,
} from '../utils/programmeConstants.ts';
import {generateRecurringSessionSlots} from '../utils/programmeRecurrence.ts';
import {formatEventSectorDisplay} from '../utils/volunteeringSectors.ts';
import {
  evaluateApplicantEligibility,
  resolveEffectiveApplicantCategory,
} from '../utils/applicantEligibility.ts';
import {
  computeEducationClassification,
  getEducationClassificationDisplayLabel,
} from '../utils/graduationClassification.ts';
import {env} from '../config/env.ts';
import {isUnderPromotionalFrequencyCap} from './sectorNotificationService.ts';
import {escapeHtml} from '../utils/sanitize.ts';

export function generateProgrammeCode(now = new Date()): string {
  const year = now.getUTCFullYear();
  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `VOL-PRG-${year}-${suffix}`;
}

export function serializeProgrammeForClient(
  prog: Partial<ICommunityProgramme> & {_id?: unknown},
  options: {includePrivateDocMeta?: boolean; ngoName?: string | null; ngoVerified?: boolean} = {}
) {
  const rawDocs = prog.safeguarding?.permissionDocuments || [];
  const safeDocs = options.includePrivateDocMeta
    ? rawDocs.map((doc) => ({
        _id: String(doc._id),
        originalName: doc.originalName,
        mimeType: doc.mimeType,
        bytes: doc.bytes,
        description: doc.description || '',
        verificationStatus: doc.verificationStatus,
        reviewNote: doc.reviewNote || '',
        uploadedAt: doc.uploadedAt,
        reviewedAt: doc.reviewedAt || null,
      }))
    : [];

  return {
    _id: String(prog._id || ''),
    programmeCode: prog.programmeCode || '',
    ngoUserId: String(prog.ngoUserId || ''),
    ngoPlatformId: prog.ngoPlatformId || null,
    ngoName: options.ngoName || null,
    ngoVerified: options.ngoVerified ?? undefined,
    name: prog.name || '',
    description: prog.description || '',
    sector: prog.sector || '',
    sectorOtherDescription: prog.sectorOtherDescription || null,
    sectorDisplay: formatEventSectorDisplay(prog.sector, prog.sectorOtherDescription),
    ...(() => {
      const resolvedCat = resolveEffectiveApplicantCategory(prog);
      return {
        applicantCategory: resolvedCat.applicantCategory,
        applicantCategoryLabel: resolvedCat.applicantCategoryLabel,
        isLegacyApplicantCategory: resolvedCat.isLegacyDefaulted,
      };
    })(),
    eligibilityRejectionCount: Number(prog.eligibilityRejectionCount || 0),
    objectives: prog.objectives || '',
    institutionType: prog.institutionType || 'not_applicable',
    institutionName: prog.institutionName || '',
    location: prog.location || {village: '', mandal: '', district: '', state: ''},
    coordinatorName: prog.coordinatorName || '',
    coordinatorContact: options.includePrivateDocMeta ? prog.coordinatorContact || '' : '',
    involvesChildren: Boolean(prog.involvesChildren),
    educationDetails: prog.educationDetails || null,
    requirements: prog.requirements || {
      volunteersRequired: 1,
      skillsRequired: [],
      preferredExperience: '',
      qualificationsRequired: '',
      preferredVolunteerSectors: [],
      responsibilities: '',
      eligibilityRequirements: '',
    },
    schedule: prog.schedule || null,
    scheduleSummary: formatProgrammeScheduleSummary(prog.schedule || null),
    safeguarding: {
      declarationAccepted: Boolean(prog.safeguarding?.declarationAccepted),
      permissionObtained: Boolean(prog.safeguarding?.permissionObtained),
      supervisionArranged: Boolean(prog.safeguarding?.supervisionArranged),
      childProtectionFollowed: Boolean(prog.safeguarding?.childProtectionFollowed),
      noUnauthorisedContact: Boolean(prog.safeguarding?.noUnauthorisedContact),
      noUnnecessaryChildData: Boolean(prog.safeguarding?.noUnnecessaryChildData),
      mediaConsentFollowed: Boolean(prog.safeguarding?.mediaConsentFollowed),
      declaredAt: prog.safeguarding?.declaredAt || null,
      additionalNotes: options.includePrivateDocMeta
        ? prog.safeguarding?.additionalNotes || ''
        : '',
      permissionDocumentsCount: rawDocs.length,
      permissionDocuments: safeDocs,
    },
    status: prog.status || 'draft',
    reviewNote: options.includePrivateDocMeta ? prog.reviewNote || '' : '',
    submittedAt: prog.submittedAt || null,
    activatedAt: prog.activatedAt || null,
    pausedAt: prog.pausedAt || null,
    completedAt: prog.completedAt || null,
    cancelledAt: prog.cancelledAt || null,
    cancellationReason: prog.cancellationReason || '',
    reviewHistory: options.includePrivateDocMeta ? prog.reviewHistory || [] : [],
    approvedVolunteerCount: Number(prog.approvedVolunteerCount || 0),
    totalCompletedSessions: Number(prog.totalCompletedSessions || 0),
    totalVerifiedHours: Number(prog.totalVerifiedHours || 0),
    createdAt: prog.createdAt || null,
    updatedAt: prog.updatedAt || null,
  };
}

/**
 * Ensures recurring ProgrammeSession records exist inside a bounded rolling window.
 * Idempotent: relies on unique index (programmeId, sessionDateKey, startTime) and skips existing rows.
 * Never alters completed, cancelled, or historical sessions.
 */
export async function ensureProgrammeSessionsGenerated(
  programme: ICommunityProgramme,
  options: {windowStart?: Date; windowDays?: number} = {}
): Promise<{createdCount: number; skippedCount: number}> {
  const effectiveEnd = programme.schedule.extendedUntil
    ? new Date(programme.schedule.extendedUntil)
    : new Date(programme.schedule.endDate);

  const slots = generateRecurringSessionSlots({
    startDate: programme.schedule.startDate,
    endDate: effectiveEnd,
    recurringDays: programme.schedule.recurringDays as ProgrammeDayOfWeek[],
    startTime: programme.schedule.startTime,
    endTime: programme.schedule.endTime,
    timezone: programme.schedule.timezone,
    windowStart: options.windowStart ?? new Date(),
    windowDays: options.windowDays ?? DEFAULT_SESSION_GENERATION_WINDOW_DAYS,
  });

  if (slots.length === 0) return {createdCount: 0, skippedCount: 0};

  const approvedApps = await ProgrammeApplication.find({
    programmeId: programme._id,
    status: 'approved',
  })
    .select('studentUserId')
    .lean();
  const approvedIds = approvedApps.map((a) => a.studentUserId);

  const existing = await ProgrammeSession.find({
    programmeId: programme._id,
  })
    .select('sessionDateKey startTime sessionNumber')
    .lean();

  const existingKeys = new Set(existing.map((s) => `${s.sessionDateKey}|${s.startTime}`));
  let nextNum = existing.reduce((max, s) => Math.max(max, Number(s.sessionNumber || 0)), 0) + 1;

  let createdCount = 0;
  let skippedCount = 0;

  for (const slot of slots) {
    const key = `${slot.sessionDateKey}|${slot.startTime}`;
    if (existingKeys.has(key)) {
      skippedCount += 1;
      continue;
    }
    try {
      await ProgrammeSession.create({
        programmeId: programme._id,
        ngoUserId: programme.ngoUserId,
        sessionNumber: nextNum,
        sessionDateKey: slot.sessionDateKey,
        dayOfWeek: slot.dayOfWeek,
        startTime: slot.startTime,
        endTime: slot.endTime,
        durationMinutes: slot.durationMinutes,
        startAt: slot.startAt,
        endAt: slot.endAt,
        timezone: slot.timezone,
        status: 'scheduled',
        assignedVolunteerIds: approvedIds,
      });
      existingKeys.add(key);
      nextNum += 1;
      createdCount += 1;
    } catch (err: unknown) {
      const code = (err as {code?: number})?.code;
      if (code === 11000) {
        skippedCount += 1;
      } else {
        throw err;
      }
    }
  }

  return {createdCount, skippedCount};
}

/**
 * Attaches or detaches an approved volunteer from FUTURE non-completed/non-cancelled sessions only.
 * Historical and completed session records are strictly preserved.
 */
export async function syncVolunteerOnFutureSessions(
  programmeId: mongoose.Types.ObjectId | string,
  studentUserId: mongoose.Types.ObjectId | string,
  action: 'add' | 'remove',
  now = new Date()
): Promise<void> {
  const filter = {
    programmeId:
      typeof programmeId === 'string' ? new mongoose.Types.ObjectId(programmeId) : programmeId,
    startAt: {$gte: now},
    status: {$in: ['scheduled', 'open', 'rescheduled']},
  };
  const studentObjId =
    typeof studentUserId === 'string' ? new mongoose.Types.ObjectId(studentUserId) : studentUserId;
  const update =
    action === 'add'
      ? {$addToSet: {assignedVolunteerIds: studentObjId}}
      : {$pull: {assignedVolunteerIds: studentObjId}};
  await ProgrammeSession.updateMany(filter as any, update as any);
}

export interface ProgrammeMatchResult {
  score: number;
  breakdown: {
    sectorMatch: number;
    subjectMatch: number;
    classGroupMatch: number;
    languageMatch: number;
    locationMatch: number;
    skillsMatch: number;
    availabilityMatch: number;
    experienceBonus: number;
    reasons: string[];
  };
}

function intersectCount(a: string[] = [], b: string[] = []): number {
  const setB = new Set(b.map((x) => x.trim().toLowerCase()));
  return a.filter((x) => setB.has(x.trim().toLowerCase())).length;
}

/**
 * Computes transparent, advisory-only matching score (0–100) for ranking ongoing programmes
 * and applicants. NEVER auto-approves applications; beginners are never rejected.
 */
export function computeProgrammeMatchScore(
  programme: Pick<
    ICommunityProgramme,
    'sector' | 'location' | 'educationDetails' | 'requirements' | 'schedule'
  >,
  pref: Partial<IStudentPreference> | null | undefined,
  profileSkills: string[] = []
): ProgrammeMatchResult {
  const reasons: string[] = [];
  const sectors = pref?.interestedSectors || [];
  const prefSectors = new Set([
    programme.sector,
    ...(programme.requirements?.preferredVolunteerSectors || []),
  ]);

  let sectorMatch = 0;
  if (sectors.includes(programme.sector)) {
    sectorMatch = 25;
    reasons.push(`Matches your selected sector: ${programme.sector}`);
  } else if (sectors.some((s) => prefSectors.has(s))) {
    sectorMatch = 15;
    reasons.push('Matches a preferred volunteer sector');
  }

  let subjectMatch = 0;
  let classGroupMatch = 0;
  let languageMatch = 0;
  let experienceBonus = 0;
  const teaching = pref?.teachingPreferences;
  const isEdu = programme.sector === 'Education' && programme.educationDetails;

  if (isEdu && teaching) {
    const reqSubjects = programme.educationDetails!.subjects || [];
    const stuSubjects = teaching.subjects || [];
    if (reqSubjects.length > 0 && stuSubjects.length > 0) {
      const hits = intersectCount(reqSubjects, stuSubjects);
      subjectMatch = Math.round((hits / reqSubjects.length) * 20);
      if (hits > 0) reasons.push(`Teaching subject match (${hits}/${reqSubjects.length})`);
    }
    const reqClasses = programme.educationDetails!.classGroups || [];
    const stuClasses = teaching.classGroups || [];
    if (reqClasses.length > 0 && stuClasses.length > 0) {
      const hits = intersectCount(reqClasses, stuClasses);
      classGroupMatch = Math.round((hits / reqClasses.length) * 12);
      if (hits > 0) reasons.push(`Age/class group match (${hits}/${reqClasses.length})`);
    }
    const reqLangs = programme.educationDetails!.languagesRequired || [];
    const stuLangs = teaching.preferredLanguages || [];
    if (reqLangs.length > 0 && stuLangs.length > 0) {
      const hits = intersectCount(reqLangs, stuLangs);
      languageMatch = Math.round((hits / reqLangs.length) * 10);
      if (hits > 0) reasons.push(`Teaching language match (${hits}/${reqLangs.length})`);
    }
    if (teaching.experienceLevel === 'experienced') {
      experienceBonus = 5;
    } else if (teaching.experienceLevel === 'some_experience') {
      experienceBonus = 3;
    } else if (teaching.experienceLevel === 'beginner') {
      experienceBonus = 1; // Beginners welcomed and never penalized to exclusion
    }
  }

  let locationMatch = 0;
  const homeCity = (pref?.homeCity || '').trim().toLowerCase();
  const prefLocs = (pref?.preferredLocations || []).map((l) => l.trim().toLowerCase());
  const district = (programme.location?.district || '').trim().toLowerCase();
  const state = (programme.location?.state || '').trim().toLowerCase();
  const village = (programme.location?.village || '').trim().toLowerCase();

  if (
    (homeCity && (homeCity === district || homeCity === village)) ||
    prefLocs.some((l) => l && (l.includes(district) || (village && l.includes(village))))
  ) {
    locationMatch = 15;
    reasons.push(`Near your location (${programme.location.district})`);
  } else if (
    (homeCity && state && homeCity.includes(state)) ||
    prefLocs.some((l) => l && state && l.includes(state))
  ) {
    locationMatch = 8;
    reasons.push(`Within your state (${programme.location.state})`);
  }

  let skillsMatch = 0;
  const reqSkills = programme.requirements?.skillsRequired || [];
  const combinedSkills = [...new Set([...(pref?.skills || []), ...profileSkills])];
  if (reqSkills.length > 0 && combinedSkills.length > 0) {
    const hits = intersectCount(reqSkills, combinedSkills);
    skillsMatch = Math.round((hits / reqSkills.length) * (isEdu ? 8 : 25));
    if (hits > 0) reasons.push(`Matches ${hits} required skill(s)`);
  }

  let availabilityMatch = 0;
  const prefDays = pref?.preferredDays || [];
  const progDays = programme.schedule?.recurringDays || [];
  if (prefDays.length > 0 && progDays.length > 0) {
    const hits = intersectCount(progDays, prefDays);
    availabilityMatch = Math.round((hits / progDays.length) * (isEdu ? 5 : 15));
    if (hits > 0) reasons.push(`Fits ${hits} of your preferred day(s)`);
  }

  const score = Math.min(
    100,
    sectorMatch +
      subjectMatch +
      classGroupMatch +
      languageMatch +
      locationMatch +
      skillsMatch +
      availabilityMatch +
      experienceBonus
  );

  return {
    score,
    breakdown: {
      sectorMatch,
      subjectMatch,
      classGroupMatch,
      languageMatch,
      locationMatch,
      skillsMatch,
      availabilityMatch,
      experienceBonus,
      reasons,
    },
  };
}

/**
 * Notifies opted-in approved students matching a newly active programme's sector.
 * Deduplicated per (programmeId, studentUserId); respects opportunityNotificationsEnabled & pausePromotional.
 */
export async function notifyStudentsMatchingProgramme(
  programme: ICommunityProgramme,
  ngoName: string,
  now: Date = new Date()
): Promise<{
  notifiedCount: number;
  graduateNotifiedCount: number;
  studentNotifiedCount: number;
  skippedOptOut: number;
  skippedIneligible: number;
  skippedFrequencyCap: number;
}> {
  if (programme.status !== 'active') {
    return {
      notifiedCount: 0,
      graduateNotifiedCount: 0,
      studentNotifiedCount: 0,
      skippedOptOut: 0,
      skippedIneligible: 0,
      skippedFrequencyCap: 0,
    };
  }

  // Never notify for expired programmes
  const effectiveEnd = programme.schedule?.extendedUntil
    ? new Date(programme.schedule.extendedUntil)
    : programme.schedule?.endDate
      ? new Date(programme.schedule.endDate)
      : null;
  if (effectiveEnd && effectiveEnd.getTime() < now.getTime()) {
    return {
      notifiedCount: 0,
      graduateNotifiedCount: 0,
      studentNotifiedCount: 0,
      skippedOptOut: 0,
      skippedIneligible: 0,
      skippedFrequencyCap: 0,
    };
  }

  const resolvedCat = resolveEffectiveApplicantCategory(programme);

  const prefs = await StudentPreference.find({
    interestedSectors: programme.sector,
  })
    .select('studentUserId interestedSectors teachingPreferences homeCity preferredLocations preferredDays skills notificationPreferences')
    .lean();

  if (prefs.length === 0) {
    return {
      notifiedCount: 0,
      graduateNotifiedCount: 0,
      studentNotifiedCount: 0,
      skippedOptOut: 0,
      skippedIneligible: 0,
      skippedFrequencyCap: 0,
    };
  }

  const userIds = prefs.map((p) => p.studentUserId);
  const [approvedUsers, profiles] = await Promise.all([
    User.find({
      _id: {$in: userIds},
      role: 'student',
      status: 'approved',
    })
      .select('_id email')
      .lean(),
    StudentProfile.find({userId: {$in: userIds}})
      .select('userId graduationMonth graduationYear skills')
      .lean()
      .catch(() => []),
  ]);
  const approvedSet = new Set(approvedUsers.map((u) => String(u._id)));
  const profileMap = new Map(profiles.map((p) => [String(p.userId), p]));

  let notifiedCount = 0;
  let graduateNotifiedCount = 0;
  let studentNotifiedCount = 0;
  let skippedOptOut = 0;
  let skippedIneligible = 0;
  let skippedFrequencyCap = 0;

  for (const pref of prefs) {
    const uid = String(pref.studentUserId);
    if (!approvedSet.has(uid)) continue;
    const declaredSectors = Array.isArray(pref.interestedSectors) ? pref.interestedSectors : [];
    if (!declaredSectors.includes(programme.sector)) continue;

    if (
      pref.notificationPreferences?.opportunityNotificationsEnabled === false ||
      pref.notificationPreferences?.pausePromotional === true
    ) {
      skippedOptOut += 1;
      continue;
    }

    const profile = profileMap.get(uid) || null;
    const classification = computeEducationClassification(
      profile?.graduationMonth ?? null,
      profile?.graduationYear ?? null,
      now,
      env.platformTimezone
    );
    const eligCheck = evaluateApplicantEligibility(
      resolvedCat.applicantCategory,
      classification
    );
    if (!eligCheck.eligible) {
      skippedIneligible += 1;
      continue;
    }

    const underCap = await isUnderPromotionalFrequencyCap(uid, now);
    if (!underCap) {
      skippedFrequencyCap += 1;
      continue;
    }

    const match = computeProgrammeMatchScore(programme, pref, profile?.skills || []);
    const isGraduateEducation =
      programme.sector === 'Education' && classification === 'graduate';

    const title = isGraduateEducation
      ? `Education Programme for Graduates: ${programme.name}`
      : `New ${programme.sector} Programme: ${programme.name}`;
    const message = isGraduateEducation
      ? `Graduates welcome! ${ngoName} launched an ongoing Education programme in ${programme.location.district}, ${programme.location.state} (${formatProgrammeScheduleSummary(
          programme.schedule
        )}) for teaching, mentoring, literacy, and community learning.${match.breakdown.reasons.length ? ` Match highlights: ${match.breakdown.reasons.slice(0, 2).join('; ')}.` : ''}`
      : `${ngoName} has launched an ongoing ${programme.sector} programme in ${programme.location.district}, ${programme.location.state} (${formatProgrammeScheduleSummary(
          programme.schedule
        )}). Open to: ${resolvedCat.applicantCategoryLabel}.${match.breakdown.reasons.length ? ` Match highlights: ${match.breakdown.reasons.slice(0, 2).join('; ')}.` : ''}`;

    const result = await enqueueNotification({
      recipientUserId: pref.studentUserId,
      type: 'invitation',
      category: 'promotional',
      priority: 'normal',
      title,
      message,
      relatedEntityId: String(programme._id),
      deepLink: `/student?section=programmes&programmeId=${String(programme._id)}`,
      dedupeKey: `prog-opp:${String(programme._id)}:${uid}`,
      email: {
        subject: `[Volunteerly] ${title}`,
        html: `<p>${escapeHtml(message)}</p><p>Log in to Volunteerly to review details and apply.</p>`,
        text: `${message}\n\nLog in to Volunteerly to review details and apply.`,
      },
      metadata: {
        kind: isGraduateEducation
          ? 'graduate_education_programme_campaign'
          : 'programme_sector_match',
        programmeId: String(programme._id),
        sector: programme.sector,
        applicantCategory: resolvedCat.applicantCategory,
        recipientClassification: classification,
        matchScore: match.score,
      },
      now,
    });
    if (!result.skippedDuplicate && result.notification) {
      notifiedCount += 1;
      if (classification === 'graduate') graduateNotifiedCount += 1;
      else if (classification === 'student') studentNotifiedCount += 1;
    }
  }

  await CommunityProgramme.updateOne(
    {_id: programme._id},
    {$set: {opportunityNotificationsSentAt: now}}
  ).catch(() => undefined);

  return {
    notifiedCount,
    graduateNotifiedCount,
    studentNotifiedCount,
    skippedOptOut,
    skippedIneligible,
    skippedFrequencyCap,
  };
}

/**
 * Mandatory transactional alert helper for programme/session schedule changes.
 * Not affected by promotional opt-outs.
 */
export async function notifyProgrammeAssignedVolunteers(params: {
  programmeId: mongoose.Types.ObjectId | string;
  volunteerIds: Array<mongoose.Types.ObjectId | string>;
  title: string;
  message: string;
  dedupeKeyPrefix: string;
}): Promise<number> {
  let sent = 0;
  for (const rawId of params.volunteerIds) {
    const uid = String(rawId);
    const res = await enqueueNotification({
      recipientUserId: uid,
      type: 'event_update',
      category: 'transactional',
      priority: 'important',
      title: params.title,
      message: params.message,
      relatedEntityId: String(params.programmeId),
      deepLink: `/student?section=programmes&programmeId=${String(params.programmeId)}`,
      dedupeKey: `${params.dedupeKeyPrefix}:${uid}`,
      email: {
        subject: `[Volunteerly] ${params.title}`,
        html: `<p>${escapeHtml(params.message)}</p>`,
        text: params.message,
        bypassDigest: true,
      },
      metadata: {programmeId: String(params.programmeId)},
    });
    if (!res.skippedDuplicate && res.notification) sent += 1;
  }
  return sent;
}

/**
 * Periodic worker hook (reuses notificationWorker digestTimer) to keep rolling session windows populated.
 */
export async function extendActiveProgrammeSessionWindows(
  now = new Date()
): Promise<{programmesChecked: number; sessionsCreated: number}> {
  const active = await CommunityProgramme.find({status: 'active'}).limit(100);
  let sessionsCreated = 0;
  for (const prog of active) {
    const res = await ensureProgrammeSessionsGenerated(prog, {windowStart: now});
    sessionsCreated += res.createdCount;
  }
  return {programmesChecked: active.length, sessionsCreated};
}

export async function getStudentApplicantSummaryForNgo(studentUserId: mongoose.Types.ObjectId) {
  const [user, profile, pref] = await Promise.all([
    User.findById(studentUserId).select('uniquePlatformId status').lean(),
    StudentProfile.findOne({userId: studentUserId})
      .select('fullName institution department yearOfStudy skills educationClassification graduationMonth graduationYear')
      .lean(),
    StudentPreference.findOne({studentUserId})
      .select('interestedSectors teachingPreferences homeCity preferredDays')
      .lean(),
  ]);

  // STRICT PRIVACY: zero private identity documents, zero Aadhaar/phone/email leaked
  const computedClassification = computeEducationClassification(
    profile?.graduationMonth ?? null,
    profile?.graduationYear ?? null,
    new Date(),
    env.platformTimezone
  );
  return {
    userId: String(studentUserId),
    platformId: user?.uniquePlatformId || null,
    fullName: profile?.fullName || 'Volunteer',
    institution: profile?.institution || '',
    department: profile?.department || '',
    yearOfStudy: profile?.yearOfStudy || '',
    skills: profile?.skills || [],
    educationClassification: computedClassification,
    educationClassificationLabel: getEducationClassificationDisplayLabel(computedClassification),
    interestedSectors: pref?.interestedSectors || [],
    teachingPreferences: pref?.teachingPreferences
      ? {
          subjects: pref.teachingPreferences.subjects || [],
          otherSubjectDescription: pref.teachingPreferences.otherSubjectDescription || '',
          classGroups: pref.teachingPreferences.classGroups || [],
          experienceLevel: pref.teachingPreferences.experienceLevel || null,
          preferredLanguages: pref.teachingPreferences.preferredLanguages || [],
          otherLanguageDescription: pref.teachingPreferences.otherLanguageDescription || '',
          additionalDetails: pref.teachingPreferences.additionalDetails || '',
          selfDeclared: true,
          reviewStatus: pref.teachingPreferences.reviewStatus || 'none',
        }
      : null,
  };
}
