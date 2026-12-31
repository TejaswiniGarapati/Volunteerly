import type {Response} from 'express';
import mongoose from 'mongoose';
import {
  deletePrivateCloudinaryAsset,
  fetchPrivateDocumentBuffer,
  isCloudinaryConfigured,
  uploadPrivateBufferToCloudinary,
} from '../config/cloudinary.ts';
import type {AuthenticatedRequest} from '../middleware/auth.ts';
import {AuditLog} from '../models/AuditLog.ts';
import {CommunityProgramme} from '../models/CommunityProgramme.ts';
import {NgoProfile} from '../models/NgoProfile.ts';
import {ProgrammeApplication} from '../models/ProgrammeApplication.ts';
import {ProgrammeQrCheckIn, ProgrammeQrSession} from '../models/ProgrammeQr.ts';
import {ProgrammeReport, SafeguardingIncident} from '../models/ProgrammeReport.ts';
import {ProgrammeSession} from '../models/ProgrammeSession.ts';
import {StudentPreference} from '../models/StudentPreference.ts';
import {StudentProfile} from '../models/StudentProfile.ts';
import {User} from '../models/User.ts';
import {
  confirmProgrammeQrCheckIn,
  generateProgrammeSessionQr,
  revokeProgrammeSessionQr,
  scanProgrammeSessionQr,
} from '../services/programmeQrService.ts';
import {
  computeProgrammeMatchScore,
  ensureProgrammeSessionsGenerated,
  generateProgrammeCode,
  getStudentApplicantSummaryForNgo,
  notifyProgrammeAssignedVolunteers,
  notifyStudentsMatchingProgramme,
  serializeProgrammeForClient,
  syncVolunteerOnFutureSessions,
} from '../services/programmeService.ts';
import {enqueueNotification} from '../services/notificationService.ts';
import {
  INSTITUTION_TYPES,
  PROGRAMME_DAYS_OF_WEEK,
  PROGRAMME_REPORT_STATUSES,
  PROGRAMME_STATUSES,
  SAFEGUARDING_INCIDENT_STATUSES,
  areAllSafeguardingDeclarationsAccepted,
  isValidTimeHHMM,
  parseTimeToMinutes,
  requiresChildSafeguardingDeclaration,
  type InstitutionType,
  type ProgrammeDayOfWeek,
  type ProgrammeReportStatus,
  type ProgrammeStatus,
} from '../utils/programmeConstants.ts';
import {
  TEACHING_CLASS_GROUPS,
  TEACHING_EXPERIENCE_LEVELS,
  TEACHING_LANGUAGES,
  TEACHING_SUBJECTS,
  VOLUNTEERING_SECTORS,
  validateEventSectorInput,
  validateStudentInterestsInput,
  type TeachingClassGroup,
  type TeachingExperienceLevel,
  type TeachingLanguage,
  type TeachingSubject,
} from '../utils/volunteeringSectors.ts';
import {validateVerificationDocumentFile} from '../utils/fileSignatures.ts';
import {DEFAULT_EVENT_TIMEZONE, normalizeEventTimezone} from '../utils/recruitmentTimeline.ts';
import {resolveLocalDateTimeInTimezone} from '../utils/eventDays.ts';
import {assertPlainString, escapeHtml, optionalPlainString} from '../utils/sanitize.ts';
import {roundCredits} from '../utils/creditCalculator.ts';
import {env} from '../config/env.ts';
import {
  evaluateApplicantEligibility,
  isValidApplicantCategory,
  normalizeClassificationFilter,
  resolveEffectiveApplicantCategory,
  validateApplicantCategoryInput,
  type ApplicantCategory,
} from '../utils/applicantEligibility.ts';
import {computeEducationClassification} from '../utils/graduationClassification.ts';
import {
  DAY_DISPLAY_LABELS,
  getProfileCompletionStatus,
  normalizeDayOfWeek,
  resolveEffectiveProgrammeSchedule,
  validateCommitmentPolicyInput,
  validateProgrammeWeeklyScheduleInput,
} from '../utils/volunteerAvailability.ts';

function normalizeStringArray(raw: unknown, maxItems = 25, maxLen = 80): string[] {
  if (Array.isArray(raw)) {
    return raw
      .map((x) => (typeof x === 'string' ? x.trim().slice(0, maxLen) : ''))
      .filter(Boolean)
      .slice(0, maxItems);
  }
  if (typeof raw === 'string') {
    return raw
      .split(',')
      .map((x) => x.trim().slice(0, maxLen))
      .filter(Boolean)
      .slice(0, maxItems);
  }
  return [];
}

function parseProgrammeScheduleInput(
  raw: Record<string, unknown>,
  defaultVolunteersRequired = 1
) {
  const startDate = new Date(String(raw.startDate || ''));
  const endDate = new Date(String(raw.endDate || ''));
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
    return {ok: false as const, error: 'Valid programme startDate and endDate are required.'};
  }
  if (endDate.getTime() < startDate.getTime()) {
    return {ok: false as const, error: 'Programme endDate must be on or after startDate.'};
  }
  const timezone = normalizeEventTimezone(String(raw.timezone || DEFAULT_EVENT_TIMEZONE));

  // New per-day weeklySchedule mode (supports different times & volunteer counts per day)
  if (Array.isArray(raw.weeklySchedule) && raw.weeklySchedule.length > 0) {
    const wsCheck = validateProgrammeWeeklyScheduleInput(
      raw.weeklySchedule,
      defaultVolunteersRequired
    );
    if (!wsCheck.ok) {
      return {ok: false as const, error: wsCheck.error};
    }
    const first = wsCheck.value[0];
    return {
      ok: true as const,
      schedule: {
        startDate,
        endDate,
        recurringDays: wsCheck.value.map((s) => s.dayOfWeek),
        startTime: first.startTime,
        endTime: first.endTime,
        sessionDurationMinutes: first.sessionDurationMinutes,
        timezone,
        extendedUntil: null,
        weeklySchedule: wsCheck.value,
      },
    };
  }

  // Legacy uniform schedule mode (synthesizes per-day weeklySchedule cleanly)
  const rawDays = Array.isArray(raw.recurringDays)
    ? raw.recurringDays
    : typeof raw.recurringDays === 'string'
      ? raw.recurringDays.split(',')
      : [];
  const allowedDaySet = new Set<string>(PROGRAMME_DAYS_OF_WEEK);
  const recurringDays: ProgrammeDayOfWeek[] = [];
  for (const d of rawDays) {
    const clean = String(d || '').trim().toLowerCase();
    if (!clean) continue;
    if (!allowedDaySet.has(clean)) {
      return {ok: false as const, error: `Invalid recurring day: ${clean}.`};
    }
    if (!recurringDays.includes(clean as ProgrammeDayOfWeek)) {
      recurringDays.push(clean as ProgrammeDayOfWeek);
    }
  }
  if (recurringDays.length === 0) {
    return {ok: false as const, error: 'Select at least one recurring day (Monday–Sunday).'};
  }
  const startTime = String(raw.startTime || '').trim();
  const endTime = String(raw.endTime || '').trim();
  if (!isValidTimeHHMM(startTime) || !isValidTimeHHMM(endTime)) {
    return {ok: false as const, error: 'Session startTime and endTime must be valid HH:MM (24-hour).'};
  }
  const durationMinutes = parseTimeToMinutes(endTime) - parseTimeToMinutes(startTime);
  if (durationMinutes < 15 || durationMinutes > 720) {
    return {
      ok: false as const,
      error: 'Session duration must be between 15 minutes and 12 hours, with endTime after startTime.',
    };
  }
  return {
    ok: true as const,
    schedule: {
      startDate,
      endDate,
      recurringDays,
      startTime,
      endTime,
      sessionDurationMinutes: durationMinutes,
      timezone,
      extendedUntil: null,
      weeklySchedule: recurringDays.map((day) => ({
        dayOfWeek: day,
        startTime,
        endTime,
        sessionDurationMinutes: durationMinutes,
        volunteersRequired: Math.max(1, defaultVolunteersRequired),
      })),
    },
  };
}

function parseEducationDetailsInput(raw: unknown) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {ok: false as const, error: 'Education programme details are required when sector is Education.'};
  }
  const obj = raw as Record<string, unknown>;
  const subjSet = new Set<string>(TEACHING_SUBJECTS);
  const classSet = new Set<string>(TEACHING_CLASS_GROUPS);
  const langSet = new Set<string>(TEACHING_LANGUAGES);

  const subjects = normalizeStringArray(obj.subjects, 20, 60).filter((s) =>
    subjSet.has(s)
  ) as TeachingSubject[];
  const classGroups = normalizeStringArray(obj.classGroups, 10, 60).filter((c) => {
    const normalized = c.replace(/-/g, '–');
    return classSet.has(c) || classSet.has(normalized);
  }).map((c) => c.replace(/-/g, '–')) as TeachingClassGroup[];
  const languagesRequired = normalizeStringArray(obj.languagesRequired, 10, 40).filter((l) =>
    langSet.has(l)
  ) as TeachingLanguage[];

  if (subjects.length === 0) {
    return {ok: false as const, error: 'Select at least one subject to be taught for an Education programme.'};
  }
  if (classGroups.length === 0) {
    return {ok: false as const, error: 'Select at least one class or age group for an Education programme.'};
  }
  if (languagesRequired.length === 0) {
    return {ok: false as const, error: 'Select at least one required teaching language for an Education programme.'};
  }

  const aggregateBeneficiaries = Math.max(
    0,
    Math.min(100000, Math.round(Number(obj.aggregateBeneficiaries || 0)))
  );
  const rawExp = optionalPlainString(obj.preferredExperienceLevel).toLowerCase();
  const preferredExperienceLevel = (TEACHING_EXPERIENCE_LEVELS as readonly string[]).includes(rawExp)
    ? (rawExp as TeachingExperienceLevel)
    : null;

  return {
    ok: true as const,
    value: {
      subjects,
      otherSubjectDescription: optionalPlainString(obj.otherSubjectDescription).slice(0, 160),
      classGroups,
      aggregateBeneficiaries,
      languagesRequired,
      otherLanguageDescription: optionalPlainString(obj.otherLanguageDescription).slice(0, 120),
      preferredExperienceLevel,
      preferredQualifications: optionalPlainString(obj.preferredQualifications).slice(0, 400),
    },
  };
}

// ======================= NGO HANDLERS =======================

export async function createNgoProgramme(req: AuthenticatedRequest, res: Response): Promise<void> {
  const user = req.authUser!;
  if (user.status !== 'approved') {
    res.status(403).json({
      success: false,
      error: 'Only verified NGOs can create Community Development Programmes.',
    });
    return;
  }

  const body = (req.body || {}) as Record<string, unknown>;
  const name = assertPlainString(body.name, 'Programme name');
  const description = assertPlainString(body.description, 'Programme description');
  const coordinatorName = assertPlainString(body.coordinatorName, 'Programme coordinator');

  const sectorCheck = validateEventSectorInput(body.sector, body.sectorOtherDescription, {
    required: true,
  });
  if (!sectorCheck.ok || !sectorCheck.sector) {
    res.status(400).json({success: false, code: 'INVALID_SECTOR', error: sectorCheck.error});
    return;
  }

  const rawInstType = optionalPlainString(body.institutionType || 'not_applicable').toLowerCase();
  const institutionType: InstitutionType = (INSTITUTION_TYPES as readonly string[]).includes(rawInstType)
    ? (rawInstType as InstitutionType)
    : 'not_applicable';

  const locObj = (body.location && typeof body.location === 'object' ? body.location : {}) as Record<
    string,
    unknown
  >;
  const district = assertPlainString(locObj.district || body.district, 'District');
  const state = assertPlainString(locObj.state || body.state, 'State');

  const scheduleCheck = parseProgrammeScheduleInput(
    (body.schedule && typeof body.schedule === 'object' ? body.schedule : body) as Record<
      string,
      unknown
    >
  );
  if (!scheduleCheck.ok) {
    res.status(400).json({success: false, code: 'INVALID_SCHEDULE', error: scheduleCheck.error});
    return;
  }

  const involvesChildren =
    Boolean(body.involvesChildren) ||
    requiresChildSafeguardingDeclaration({
      involvesChildren: Boolean(body.involvesChildren),
      institutionType,
      sector: sectorCheck.sector,
    });

  let educationDetails = null;
  if (sectorCheck.sector === 'Education') {
    const eduCheck = parseEducationDetailsInput(body.educationDetails);
    if (!eduCheck.ok) {
      res.status(400).json({
        success: false,
        code: 'INVALID_EDUCATION_DETAILS',
        error: eduCheck.error,
      });
      return;
    }
    educationDetails = eduCheck.value;
  }

  const reqObj = (body.requirements && typeof body.requirements === 'object'
    ? body.requirements
    : {}) as Record<string, unknown>;
  const volunteersRequired = Math.max(
    1,
    Math.min(500, Math.round(Number(reqObj.volunteersRequired ?? body.volunteersRequired ?? 1)))
  );
  const prefSectorsCheck = validateStudentInterestsInput(reqObj.preferredVolunteerSectors || []);
  const preferredVolunteerSectors = prefSectorsCheck.ok ? prefSectorsCheck.interests : [];

  const sgObj = (body.safeguarding && typeof body.safeguarding === 'object'
    ? body.safeguarding
    : {}) as Record<string, unknown>;
  const decl = {
    permissionObtained: Boolean(sgObj.permissionObtained),
    supervisionArranged: Boolean(sgObj.supervisionArranged),
    childProtectionFollowed: Boolean(sgObj.childProtectionFollowed),
    noUnauthorisedContact: Boolean(sgObj.noUnauthorisedContact),
    noUnnecessaryChildData: Boolean(sgObj.noUnnecessaryChildData),
    mediaConsentFollowed: Boolean(sgObj.mediaConsentFollowed),
  };
  const allAccepted = areAllSafeguardingDeclarationsAccepted(decl);
  const wantsSubmit = String(body.action || body.status || 'draft').toLowerCase() === 'pending_review';

  if (wantsSubmit && involvesChildren && !allAccepted) {
    res.status(400).json({
      success: false,
      code: 'SAFEGUARDING_DECLARATION_REQUIRED',
      error:
        'All six child-protection and permission declarations must be accepted before submitting this programme for Admin review.',
    });
    return;
  }

  const applicantCatCheck = validateApplicantCategoryInput(body.applicantCategory, {
    required: wantsSubmit,
  });
  if (!applicantCatCheck.ok) {
    res.status(400).json({
      success: false,
      code: 'APPLICANT_CATEGORY_REQUIRED',
      error: applicantCatCheck.error,
    });
    return;
  }
  const initialApplicantCategory: ApplicantCategory = applicantCatCheck.category ?? 'both';
  const applicantCategoryDefaulted = applicantCatCheck.category === null;

  const initialStatus: ProgrammeStatus = wantsSubmit ? 'pending_review' : 'draft';
  const now = new Date();
  const programme = await CommunityProgramme.create({
    programmeCode: generateProgrammeCode(now),
    ngoUserId: user._id,
    ngoPlatformId: user.uniquePlatformId || null,
    name: name.slice(0, 160),
    description: description.slice(0, 3000),
    sector: sectorCheck.sector,
    sectorOtherDescription: sectorCheck.sectorOtherDescription,
    applicantCategory: initialApplicantCategory,
    applicantCategoryDefaulted,
    applicantCategoryChangeHistory: applicantCatCheck.category
      ? [
          {
            previousCategory: null,
            newCategory: applicantCatCheck.category,
            changedByUserId: user._id,
            changedByRole: 'ngo',
            note: 'Initial applicant category selected during programme creation.',
            createdAt: now,
          },
        ]
      : [],
    eligibilityRejectionCount: 0,
    objectives: optionalPlainString(body.objectives).slice(0, 1500),
    institutionType,
    institutionName: optionalPlainString(body.institutionName).slice(0, 180),
    location: {
      village: optionalPlainString(locObj.village || body.village).slice(0, 120),
      mandal: optionalPlainString(locObj.mandal || body.mandal).slice(0, 120),
      district: district.slice(0, 120),
      state: state.slice(0, 120),
      pincode: optionalPlainString(locObj.pincode || body.pincode).slice(0, 12),
      addressNote: optionalPlainString(locObj.addressNote).slice(0, 240),
    },
    coordinatorName: coordinatorName.slice(0, 120),
    coordinatorContact: optionalPlainString(body.coordinatorContact).slice(0, 120),
    involvesChildren,
    educationDetails,
    requirements: {
      volunteersRequired,
      skillsRequired: normalizeStringArray(reqObj.skillsRequired, 25, 60),
      preferredExperience: optionalPlainString(reqObj.preferredExperience).slice(0, 400),
      qualificationsRequired: optionalPlainString(reqObj.qualificationsRequired).slice(0, 400),
      preferredVolunteerSectors,
      responsibilities: optionalPlainString(reqObj.responsibilities).slice(0, 1500),
      eligibilityRequirements: optionalPlainString(reqObj.eligibilityRequirements).slice(0, 800),
    },
    schedule: scheduleCheck.schedule,
    commitmentPolicy: (() => {
      const cpCheck = validateCommitmentPolicyInput(
        body.commitmentPolicy,
        scheduleCheck.schedule.weeklySchedule?.length ||
          scheduleCheck.schedule.recurringDays.length
      );
      return cpCheck.ok
        ? cpCheck.value
        : {
            mustAttendAllDays: false,
            allowDaySelection: true,
            minWeeklyDays: 1,
            requiredDaysPerWeek: 1,
            acceptFlexibleVolunteers: true,
          };
    })(),
    safeguarding: {
      ...decl,
      declarationAccepted: allAccepted,
      declaredAt: allAccepted ? now : null,
      declaredByUserId: allAccepted ? user._id : null,
      additionalNotes: optionalPlainString(sgObj.additionalNotes).slice(0, 800),
      permissionDocuments: [],
    },
    status: initialStatus,
    submittedAt: initialStatus === 'pending_review' ? now : null,
    reviewHistory: [
      {
        fromStatus: 'draft',
        toStatus: initialStatus,
        actorUserId: user._id,
        actorRole: 'ngo',
        reason: initialStatus === 'pending_review' ? 'Submitted for Admin review.' : 'Created as draft.',
        createdAt: now,
      },
    ],
  });

  await AuditLog.create({
    actorUserId: user._id,
    actorRole: 'ngo',
    action: 'PROGRAMME_CREATED',
    details: {
      programmeId: String(programme._id),
      programmeCode: programme.programmeCode,
      sector: programme.sector,
      status: programme.status,
      involvesChildren: programme.involvesChildren,
    },
    ipAddress: req.ip || '',
  }).catch(() => undefined);

  res.status(201).json({
    success: true,
    message:
      initialStatus === 'pending_review'
        ? 'Programme submitted for Admin review. It will become active only after Admin approval.'
        : 'Programme saved as draft.',
    programme: serializeProgrammeForClient(programme, {includePrivateDocMeta: true}),
  });
}

export async function listNgoProgrammes(req: AuthenticatedRequest, res: Response): Promise<void> {
  const user = req.authUser!;
  const statusFilter = optionalPlainString(req.query.status);
  const query: Record<string, unknown> = {ngoUserId: user._id};
  if (statusFilter && (PROGRAMME_STATUSES as readonly string[]).includes(statusFilter)) {
    query.status = statusFilter;
  }
  const items = await CommunityProgramme.find(query).sort({updatedAt: -1}).lean();
  res.status(200).json({
    success: true,
    programmes: items.map((p) => serializeProgrammeForClient(p, {includePrivateDocMeta: true})),
  });
}

export async function getNgoProgrammeDetail(req: AuthenticatedRequest, res: Response): Promise<void> {
  const user = req.authUser!;
  const {programmeId} = req.params;
  if (!mongoose.isValidObjectId(programmeId)) {
    res.status(400).json({success: false, error: 'Invalid programme ID.'});
    return;
  }
  const prog = await CommunityProgramme.findById(programmeId).lean();
  if (!prog) {
    res.status(404).json({success: false, error: 'Programme not found.'});
    return;
  }
  if (String(prog.ngoUserId) !== String(user._id)) {
    res.status(403).json({success: false, error: 'Access restricted to programme owner.'});
    return;
  }

  const [applications, sessions, reports, checkIns] = await Promise.all([
    ProgrammeApplication.find({programmeId: prog._id}).sort({matchScore: -1, createdAt: -1}).lean(),
    ProgrammeSession.find({programmeId: prog._id}).sort({startAt: 1}).limit(120).lean(),
    ProgrammeReport.find({programmeId: prog._id}).sort({periodStart: -1}).lean(),
    ProgrammeQrCheckIn.find({programmeId: prog._id}).sort({createdAt: -1}).limit(200).lean(),
  ]);

  const enrichedAll = await Promise.all(
    applications.map(async (app) => ({
      ...app,
      _id: String(app._id),
      programmeId: String(app.programmeId),
      studentUserId: String(app.studentUserId),
      volunteer: await getStudentApplicantSummaryForNgo(app.studentUserId),
    }))
  );

  const classificationCounts = {
    student: 0,
    graduate: 0,
    pending_graduation_info: 0,
  };
  for (const row of enrichedAll) {
    const key = row.volunteer?.educationClassification || 'pending_graduation_info';
    classificationCounts[key] += 1;
  }
  const classFilter = normalizeClassificationFilter(req.query.classification);
  const enrichedApps =
    classFilter && classFilter !== 'invalid'
      ? enrichedAll.filter(
          (row) =>
            (row.volunteer?.educationClassification || 'pending_graduation_info') ===
            classFilter
        )
      : enrichedAll;

  res.status(200).json({
    success: true,
    programme: serializeProgrammeForClient(prog, {includePrivateDocMeta: true}),
    applications: enrichedApps,
    classificationCounts,
    sessions,
    reports,
    qrCheckIns: checkIns,
  });
}

export async function updateNgoProgramme(req: AuthenticatedRequest, res: Response): Promise<void> {
  const user = req.authUser!;
  const {programmeId} = req.params;
  if (!mongoose.isValidObjectId(programmeId)) {
    res.status(400).json({success: false, error: 'Invalid programme ID.'});
    return;
  }
  const prog = await CommunityProgramme.findById(programmeId);
  if (!prog) {
    res.status(404).json({success: false, error: 'Programme not found.'});
    return;
  }
  if (String(prog.ngoUserId) !== String(user._id)) {
    res.status(403).json({success: false, error: 'Access restricted to programme owner.'});
    return;
  }
  if (prog.status === 'cancelled' || prog.status === 'completed') {
    res.status(400).json({success: false, error: `Cannot edit a ${prog.status} programme.`});
    return;
  }

  const body = (req.body || {}) as Record<string, unknown>;
  if ('name' in body) prog.name = assertPlainString(body.name, 'Programme name').slice(0, 160);
  if ('description' in body)
    prog.description = assertPlainString(body.description, 'Programme description').slice(0, 3000);
  if ('objectives' in body) prog.objectives = optionalPlainString(body.objectives).slice(0, 1500);
  if ('coordinatorName' in body)
    prog.coordinatorName = assertPlainString(body.coordinatorName, 'Coordinator').slice(0, 120);
  if ('coordinatorContact' in body)
    prog.coordinatorContact = optionalPlainString(body.coordinatorContact).slice(0, 120);

  let categoryChanged = false;
  const prevCategory = prog.applicantCategory ?? null;
  const prevDefaulted = Boolean(prog.applicantCategoryDefaulted);
  if ('applicantCategory' in body) {
    const catCheck = validateApplicantCategoryInput(body.applicantCategory, {
      required: ['pending_review', 'approved', 'active', 'paused'].includes(prog.status),
    });
    if (!catCheck.ok) {
      res.status(400).json({
        success: false,
        code: 'INVALID_APPLICANT_CATEGORY',
        error: catCheck.error,
      });
      return;
    }
    if (catCheck.category && (catCheck.category !== prevCategory || prevDefaulted)) {
      prog.applicantCategory = catCheck.category;
      prog.applicantCategoryDefaulted = false;
      const history = Array.isArray(prog.applicantCategoryChangeHistory)
        ? [...prog.applicantCategoryChangeHistory]
        : [];
      history.push({
        previousCategory: prevDefaulted ? null : prevCategory,
        newCategory: catCheck.category,
        changedByUserId: user._id,
        changedByRole: 'ngo',
        note: 'Applicant category updated by NGO. Existing applications preserved.',
        changedAt: new Date(),
      });
      prog.applicantCategoryChangeHistory = history.slice(-25);
      categoryChanged = true;
    }
  }

  if (body.safeguarding && typeof body.safeguarding === 'object') {
    const sg = body.safeguarding as Record<string, unknown>;
    const updatedDecl = {
      permissionObtained: Boolean(sg.permissionObtained ?? prog.safeguarding.permissionObtained),
      supervisionArranged: Boolean(sg.supervisionArranged ?? prog.safeguarding.supervisionArranged),
      childProtectionFollowed: Boolean(
        sg.childProtectionFollowed ?? prog.safeguarding.childProtectionFollowed
      ),
      noUnauthorisedContact: Boolean(
        sg.noUnauthorisedContact ?? prog.safeguarding.noUnauthorisedContact
      ),
      noUnnecessaryChildData: Boolean(
        sg.noUnnecessaryChildData ?? prog.safeguarding.noUnnecessaryChildData
      ),
      mediaConsentFollowed: Boolean(sg.mediaConsentFollowed ?? prog.safeguarding.mediaConsentFollowed),
    };
    const allOk = areAllSafeguardingDeclarationsAccepted(updatedDecl);
    Object.assign(prog.safeguarding, updatedDecl, {
      declarationAccepted: allOk,
      declaredAt: allOk ? prog.safeguarding.declaredAt || new Date() : null,
      declaredByUserId: allOk ? user._id : prog.safeguarding.declaredByUserId || null,
      additionalNotes: optionalPlainString(
        sg.additionalNotes ?? prog.safeguarding.additionalNotes
      ).slice(0, 800),
    });
  }

  if (body.schedule && typeof body.schedule === 'object') {
    const schedObj = body.schedule as Record<string, unknown>;
    const existingVol = prog.requirements?.volunteersRequired || 1;
    const schedCheck = parseProgrammeScheduleInput(schedObj, existingVol);
    if (!schedCheck.ok) {
      res.status(400).json({success: false, code: 'INVALID_SCHEDULE', error: schedCheck.error});
      return;
    }
    prog.schedule = {
      ...schedCheck.schedule,
      extendedUntil: prog.schedule?.extendedUntil || null,
    };
  }

  if (body.commitmentPolicy && typeof body.commitmentPolicy === 'object') {
    const dayCount =
      prog.schedule?.weeklySchedule?.length || prog.schedule?.recurringDays?.length || 1;
    const cpCheck = validateCommitmentPolicyInput(body.commitmentPolicy, dayCount);
    if (!cpCheck.ok) {
      res.status(400).json({success: false, error: cpCheck.error});
      return;
    }
    prog.commitmentPolicy = cpCheck.value;
  }

  if (body.extendedUntil) {
    const ext = new Date(String(body.extendedUntil));
    if (!Number.isNaN(ext.getTime()) && ext.getTime() > new Date(prog.schedule.endDate).getTime()) {
      prog.schedule.extendedUntil = ext;
    }
  }

  await prog.save();
  if (prog.status === 'active') {
    await ensureProgrammeSessionsGenerated(prog);
  }

  if (categoryChanged) {
    await AuditLog.create({
      actorUserId: user._id,
      actorRole: 'ngo',
      action: 'PROGRAMME_APPLICANT_CATEGORY_UPDATED',
      details: {
        programmeId: String(prog._id),
        programmeCode: prog.programmeCode,
        previousCategory: prevDefaulted ? null : prevCategory,
        newCategory: prog.applicantCategory ?? 'both',
        existingApplicationsPreserved: true,
      },
    }).catch(() => undefined);
  }

  await AuditLog.create({
    actorUserId: user._id,
    actorRole: 'ngo',
    action: 'PROGRAMME_UPDATED',
    details: {programmeId: String(prog._id)},
  }).catch(() => undefined);

  res.status(200).json({
    success: true,
    programme: serializeProgrammeForClient(prog, {includePrivateDocMeta: true}),
  });
}

export async function submitNgoProgrammeForReview(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const {programmeId} = req.params;
  const prog = await CommunityProgramme.findById(programmeId);
  if (!prog) {
    res.status(404).json({success: false, error: 'Programme not found.'});
    return;
  }
  if (String(prog.ngoUserId) !== String(user._id)) {
    res.status(403).json({success: false, error: 'Access restricted to programme owner.'});
    return;
  }
  if (!['draft', 'changes_requested'].includes(prog.status)) {
    res.status(400).json({
      success: false,
      error: `Programme in status '${prog.status}' cannot be submitted for review.`,
    });
    return;
  }
  if (
    prog.involvesChildren &&
    !areAllSafeguardingDeclarationsAccepted(prog.safeguarding)
  ) {
    res.status(400).json({
      success: false,
      code: 'SAFEGUARDING_DECLARATION_REQUIRED',
      error:
        'All six child-protection and permission declarations must be accepted before submitting for Admin review.',
    });
    return;
  }
  if (prog.applicantCategoryDefaulted === true || !isValidApplicantCategory(prog.applicantCategory)) {
    res.status(400).json({
      success: false,
      code: 'APPLICANT_CATEGORY_REQUIRED',
      error:
        'Please select "Who can apply for this programme?" (Students only, Non-students / Graduates only, or Both students and non-students) before submitting for review.',
    });
    return;
  }
  const prev = prog.status;
  prog.status = 'pending_review';
  prog.submittedAt = new Date();
  prog.reviewHistory.push({
    fromStatus: prev,
    toStatus: 'pending_review',
    actorUserId: user._id,
    actorRole: 'ngo',
    reason: 'Submitted for Admin review and approval.',
    createdAt: new Date(),
  });
  await prog.save();

  await AuditLog.create({
    actorUserId: user._id,
    actorRole: 'ngo',
    action: 'PROGRAMME_SUBMITTED_FOR_REVIEW',
    details: {programmeId: String(prog._id)},
  }).catch(() => undefined);

  res.status(200).json({
    success: true,
    message: 'Programme submitted for Admin review. Approval is required before activation.',
    programme: serializeProgrammeForClient(prog, {includePrivateDocMeta: true}),
  });
}

export async function uploadProgrammePermissionEvidence(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const {programmeId} = req.params;
  if (!isCloudinaryConfigured()) {
    res.status(503).json({
      success: false,
      error: 'Cloudinary private document storage is not configured.',
    });
    return;
  }
  const prog = await CommunityProgramme.findById(programmeId);
  if (!prog) {
    res.status(404).json({success: false, error: 'Programme not found.'});
    return;
  }
  if (String(prog.ngoUserId) !== String(user._id)) {
    res.status(403).json({success: false, error: 'Access restricted to programme owner.'});
    return;
  }
  const file = req.file;
  if (!file) {
    res.status(400).json({success: false, error: 'Please attach a PDF, JPG, or PNG permission document.'});
    return;
  }
  const validated = validateVerificationDocumentFile(file);
  const uploaded = await uploadPrivateBufferToCloudinary(
    file.buffer,
    'volunteerly/private-docs/programme-permissions',
    file.originalname
  );
  try {
    prog.safeguarding.permissionDocuments.push({
      _id: new mongoose.Types.ObjectId(),
      cloudinaryPublicId: uploaded.publicId,
      resourceType: uploaded.resourceType,
      format: uploaded.format,
      bytes: uploaded.bytes,
      accessMode: 'authenticated',
      originalName: file.originalname.slice(0, 200),
      mimeType: validated.canonicalMimeType,
      description: optionalPlainString(req.body?.description).slice(0, 240),
      uploadedByUserId: user._id,
      uploadedAt: new Date(),
      verificationStatus: 'pending',
      reviewNote: '',
      reviewedByAdminId: null,
      reviewedAt: null,
    });
    // Explicitly NEVER auto-approve when a document is uploaded
    await prog.save();
  } catch (err) {
    await deletePrivateCloudinaryAsset(uploaded.publicId, uploaded.resourceType);
    throw err;
  }

  await AuditLog.create({
    actorUserId: user._id,
    actorRole: 'ngo',
    action: 'PROGRAMME_PERMISSION_EVIDENCE_UPLOADED',
    details: {programmeId: String(prog._id), originalName: file.originalname},
  }).catch(() => undefined);

  res.status(201).json({
    success: true,
    message: 'Permission evidence uploaded privately for Admin review. Uploading does not auto-approve the programme.',
    programme: serializeProgrammeForClient(prog, {includePrivateDocMeta: true}),
  });
}

export async function decideProgrammeApplication(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const {programmeId, applicationId} = req.params;
  const decision = String(req.body?.decision || '').toLowerCase();
  if (decision !== 'approved' && decision !== 'rejected') {
    res.status(400).json({success: false, error: 'Decision must be "approved" or "rejected".'});
    return;
  }
  const prog = await CommunityProgramme.findById(programmeId);
  if (!prog) {
    res.status(404).json({success: false, error: 'Programme not found.'});
    return;
  }
  if (String(prog.ngoUserId) !== String(user._id)) {
    res.status(403).json({success: false, error: 'Access restricted to programme owner.'});
    return;
  }
  const app = await ProgrammeApplication.findOne({_id: applicationId, programmeId: prog._id});
  if (!app) {
    res.status(404).json({success: false, error: 'Application not found.'});
    return;
  }
  if (app.status === 'withdrawn') {
    res.status(400).json({success: false, error: 'Cannot decide a withdrawn application.'});
    return;
  }

  const prevStatus = app.status;
  const resolvedSched = resolveEffectiveProgrammeSchedule(prog);
  const validProgDays = new Set(resolvedSched.weeklySchedule.map((s) => s.dayOfWeek));
  const now = new Date();

  app.status = decision;
  app.decisionNote = optionalPlainString(req.body?.decisionNote).slice(0, 600);
  if (decision === 'approved') {
    app.assignedResponsibilities = optionalPlainString(
      req.body?.assignedResponsibilities || prog.requirements.responsibilities
    ).slice(0, 1000);

    // Day-specific assignment (supports Volunteer A on Mon/Wed & Volunteer B on Fri)
    const rawAssignedDays = Array.isArray(req.body?.assignedDays)
      ? req.body.assignedDays
      : app.requestedDays && app.requestedDays.length > 0
        ? app.requestedDays
        : resolvedSched.weeklySchedule.map((s) => s.dayOfWeek);
    const assignedDays: ProgrammeDayOfWeek[] = [];
    for (const d of rawAssignedDays) {
      const norm = normalizeDayOfWeek(d);
      if (norm && validProgDays.has(norm) && !assignedDays.includes(norm)) {
        assignedDays.push(norm);
      }
    }
    if (assignedDays.length === 0) {
      res.status(400).json({
        success: false,
        code: 'INVALID_ASSIGNED_DAYS',
        error: 'Please assign at least one valid programme session day.',
      });
      return;
    }

    app.assignedDays = assignedDays;
    app.assignmentNote = optionalPlainString(req.body?.assignmentNote).slice(0, 600);
    app.expectedAttendanceFrequency = optionalPlainString(
      req.body?.expectedAttendanceFrequency ||
        `${assignedDays.length} day(s) per week`
    ).slice(0, 120);
    // Volunteer MUST explicitly confirm acceptance before being marked fully assigned to sessions
    app.assignmentStatus = 'pending_confirmation';
    app.assignedAt = now;
    app.assignmentRespondedAt = null;
    app.assignmentDeclineReason = '';
    app.assignmentHistory = [
      ...(app.assignmentHistory || []),
      {
        action: (prevStatus === 'approved' ? 'reassigned' : 'days_assigned') as
          | 'reassigned'
          | 'days_assigned',
        assignedDays,
        actorUserId: user._id,
        actorRole: 'ngo' as const,
        note: app.assignmentNote || 'NGO assigned weekly schedule days awaiting volunteer confirmation.',
        createdAt: now,
      },
    ].slice(-30);
  } else {
    app.assignmentStatus = 'none';
    app.assignedDays = [];
    app.assignmentHistory = [
      ...(app.assignmentHistory || []),
      {
        action: 'rejected' as const,
        assignedDays: [],
        actorUserId: user._id,
        actorRole: 'ngo' as const,
        note: app.decisionNote || 'Application rejected.',
        createdAt: now,
      },
    ].slice(-30);
  }
  app.decidedByUserId = user._id;
  app.decidedAt = now;
  await app.save();

  const approvedCount = await ProgrammeApplication.countDocuments({
    programmeId: prog._id,
    status: 'approved',
  });
  prog.approvedVolunteerCount = approvedCount;
  await prog.save();

  if (decision === 'rejected' && prevStatus === 'approved') {
    await syncVolunteerOnFutureSessions(prog._id, app.studentUserId, 'remove');
  } else if (decision === 'approved' && prevStatus === 'approved') {
    // Re-assignment invalidates prior session attachment until volunteer re-confirms
    await syncVolunteerOnFutureSessions(prog._id, app.studentUserId, 'remove');
  }

  const assignedDayTimes = resolvedSched.weeklySchedule
    .filter((s) => app.assignedDays.includes(s.dayOfWeek))
    .map((s) => `${DAY_DISPLAY_LABELS[s.dayOfWeek]} ${s.startTime}–${s.endTime}`)
    .join(', ');

  await enqueueNotification({
    recipientUserId: app.studentUserId,
    type: 'event_update',
    category: 'transactional',
    priority: 'important',
    title:
      decision === 'approved'
        ? `Confirm Volunteer Assignment: ${prog.name}`
        : `Programme Application Update: ${prog.name}`,
    message:
      decision === 'approved'
        ? `You have been approved and assigned to ${prog.name}! Assigned schedule: ${assignedDayTimes}. Expected frequency: ${app.expectedAttendanceFrequency}. Responsibilities: ${app.assignedResponsibilities || 'As assigned by the NGO.'} Coordinator: ${prog.coordinatorName || 'NGO Coordinator'}${prog.coordinatorContact ? ` (${prog.coordinatorContact})` : ''}. Please log in and accept or decline this assignment to confirm your participation.`
        : `Thank you for applying to ${prog.name}. Your application was not selected this time.${app.decisionNote ? ` Note: ${app.decisionNote}` : ''}`,
    relatedEntityId: String(prog._id),
    deepLink: `/student?section=programmes&programmeId=${String(prog._id)}`,
    dedupeKey: `prog-decision:${String(app._id)}:${decision}:${now.getTime()}`,
    email: {
      subject: `[Volunteerly] ${decision === 'approved' ? 'Confirm Volunteer Assignment' : 'Programme Application Update'}: ${prog.name}`,
      html: `<p>${escapeHtml(
        decision === 'approved'
          ? `You have been assigned to ${prog.name}. Schedule: ${assignedDayTimes}. Frequency: ${app.expectedAttendanceFrequency}. Coordinator: ${prog.coordinatorName || 'NGO Coordinator'}. Please accept or decline in your Volunteerly dashboard.`
          : `Update regarding your application to ${prog.name}.`
      )}</p>`,
      text:
        decision === 'approved'
          ? `You have been assigned to ${prog.name}. Schedule: ${assignedDayTimes}. Please confirm (accept/decline) in Volunteerly.`
          : `Update regarding your application to ${prog.name}.`,
      bypassDigest: true,
    },
  }).catch(() => undefined);

  await AuditLog.create({
    actorUserId: user._id,
    actorRole: 'ngo',
    action:
      decision === 'approved'
        ? 'PROGRAMME_APPLICATION_APPROVED_AWAITING_CONFIRMATION'
        : 'PROGRAMME_APPLICATION_REJECTED',
    targetUserId: app.studentUserId,
    details: {
      programmeId: String(prog._id),
      applicationId: String(app._id),
      assignedDays: app.assignedDays,
      assignmentStatus: app.assignmentStatus,
    },
  }).catch(() => undefined);

  res.status(200).json({success: true, application: app});
}

export async function respondToProgrammeAssignment(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const {applicationId} = req.params;
  if (!mongoose.isValidObjectId(applicationId)) {
    res.status(400).json({success: false, error: 'Invalid application ID.'});
    return;
  }
  const decision = String(req.body?.decision || '').toLowerCase();
  if (decision !== 'accept' && decision !== 'decline') {
    res.status(400).json({
      success: false,
      error: 'Decision must be "accept" or "decline".',
    });
    return;
  }

  const app = await ProgrammeApplication.findOne({
    _id: applicationId,
    studentUserId: user._id,
  });
  if (!app) {
    res.status(404).json({success: false, error: 'Application not found.'});
    return;
  }
  if (app.status !== 'approved' || app.assignmentStatus !== 'pending_confirmation') {
    res.status(400).json({
      success: false,
      error: 'There is no pending volunteer assignment awaiting your confirmation.',
    });
    return;
  }
  const prog = await CommunityProgramme.findById(app.programmeId).lean();
  if (!prog) {
    res.status(404).json({success: false, error: 'Programme not found.'});
    return;
  }

  const now = new Date();
  const reason = optionalPlainString(req.body?.reason).slice(0, 500);
  if (decision === 'accept') {
    app.assignmentStatus = 'accepted';
    app.assignmentRespondedAt = now;
    app.assignmentDeclineReason = '';
    app.assignmentHistory = [
      ...(app.assignmentHistory || []),
      {
        action: 'accepted' as const,
        assignedDays: app.assignedDays || [],
        actorUserId: user._id,
        actorRole: 'student' as const,
        note: 'Volunteer confirmed and accepted weekly schedule assignment.',
        createdAt: now,
      },
    ].slice(-30);
    await app.save();

    // Only attach volunteer to future sessions for their assignedDays AFTER acceptance!
    await syncVolunteerOnFutureSessions(prog._id, user._id, 'add', {
      now,
      assignedDays: app.assignedDays || [],
    });
  } else {
    app.assignmentStatus = 'declined';
    app.assignmentRespondedAt = now;
    app.assignmentDeclineReason = reason;
    app.assignmentHistory = [
      ...(app.assignmentHistory || []),
      {
        action: 'declined' as const,
        assignedDays: app.assignedDays || [],
        actorUserId: user._id,
        actorRole: 'student' as const,
        note: reason || 'Volunteer declined assigned schedule.',
        createdAt: now,
      },
    ].slice(-30);
    await app.save();

    await syncVolunteerOnFutureSessions(prog._id, user._id, 'remove', now);
  }

  const dayStr = (app.assignedDays || [])
    .map((d) => DAY_DISPLAY_LABELS[d] || d)
    .join(', ');

  await enqueueNotification({
    recipientUserId: prog.ngoUserId,
    type: 'event_update',
    category: 'transactional',
    priority: 'important',
    title:
      decision === 'accept'
        ? `Volunteer Confirmed Assignment: ${prog.name}`
        : `Volunteer Declined Assignment: ${prog.name}`,
    message:
      decision === 'accept'
        ? `Volunteer ${user.uniquePlatformId || ''} confirmed their schedule (${dayStr}) for ${prog.name}.`
        : `Volunteer ${user.uniquePlatformId || ''} declined the proposed schedule (${dayStr}) for ${prog.name}.${reason ? ` Reason: ${reason}` : ''}`,
    relatedEntityId: String(prog._id),
    deepLink: `/ngo?section=programmes&programmeId=${String(prog._id)}`,
    dedupeKey: `prog-assign-resp:${String(app._id)}:${decision}:${now.getTime()}`,
  }).catch(() => undefined);

  await AuditLog.create({
    actorUserId: user._id,
    actorRole: 'student',
    action:
      decision === 'accept'
        ? 'PROGRAMME_ASSIGNMENT_ACCEPTED'
        : 'PROGRAMME_ASSIGNMENT_DECLINED',
    details: {
      programmeId: String(prog._id),
      applicationId: String(app._id),
      assignedDays: app.assignedDays,
      reason,
    },
  }).catch(() => undefined);

  res.status(200).json({
    success: true,
    message:
      decision === 'accept'
        ? `Assignment confirmed for ${dayStr}. Your upcoming sessions are now on your schedule.`
        : 'Assignment declined. The NGO has been notified.',
    application: app,
  });
}

export async function updateNgoProgrammeSession(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const {programmeId, sessionId} = req.params;
  const session = await ProgrammeSession.findOne({_id: sessionId, programmeId});
  if (!session) {
    res.status(404).json({success: false, error: 'Session not found.'});
    return;
  }
  if (String(session.ngoUserId) !== String(user._id)) {
    res.status(403).json({success: false, error: 'Access restricted to programme owner.'});
    return;
  }
  const prog = await CommunityProgramme.findById(programmeId);
  if (!prog) {
    res.status(404).json({success: false, error: 'Programme not found.'});
    return;
  }

  const body = (req.body || {}) as Record<string, unknown>;
  const action = String(body.action || '').toLowerCase();

  if (action === 'cancel') {
    if (session.status === 'completed') {
      res.status(400).json({success: false, error: 'Cannot cancel a completed session.'});
      return;
    }
    const reason = assertPlainString(body.reason, 'Cancellation reason').slice(0, 500);
    session.status = 'cancelled';
    session.cancellationReason = reason;
    session.cancelledAt = new Date();
    await session.save();

    await notifyProgrammeAssignedVolunteers({
      programmeId: prog._id,
      volunteerIds: session.assignedVolunteerIds,
      title: `Session Cancelled: ${prog.name} (${session.sessionDateKey})`,
      message: `Session #${session.sessionNumber} scheduled for ${session.sessionDateKey} (${session.startTime}–${session.endTime}) has been cancelled. Reason: ${reason}`,
      dedupeKeyPrefix: `prog-sess-cancel:${String(session._id)}`,
    }).catch(() => undefined);

    await AuditLog.create({
      actorUserId: user._id,
      actorRole: 'ngo',
      action: 'PROGRAMME_SESSION_CANCELLED',
      details: {programmeId: String(prog._id), sessionId: String(session._id), reason},
    }).catch(() => undefined);
  } else if (action === 'reschedule') {
    if (session.status === 'completed') {
      res.status(400).json({success: false, error: 'Cannot reschedule a completed session.'});
      return;
    }
    const newDateKey = assertPlainString(body.newDateKey, 'New session date (YYYY-MM-DD)');
    const newStartTime = assertPlainString(body.newStartTime, 'New start time (HH:MM)');
    const newEndTime = assertPlainString(body.newEndTime, 'New end time (HH:MM)');
    const reason = assertPlainString(body.reason, 'Reschedule reason').slice(0, 500);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(newDateKey) || !isValidTimeHHMM(newStartTime) || !isValidTimeHHMM(newEndTime)) {
      res.status(400).json({success: false, error: 'Invalid date or time format for reschedule.'});
      return;
    }
    const sMin = parseTimeToMinutes(newStartTime);
    const eMin = parseTimeToMinutes(newEndTime);
    if (eMin <= sMin) {
      res.status(400).json({success: false, error: 'New end time must be after start time.'});
      return;
    }
    session.scheduleChangeHistory = [
      ...(session.scheduleChangeHistory || []),
      {
        previousDateKey: session.sessionDateKey,
        previousStartTime: session.startTime,
        previousEndTime: session.endTime,
        newDateKey,
        newStartTime,
        newEndTime,
        reason,
        changedAt: new Date(),
        changedByUserId: user._id,
      },
    ].slice(-20);
    session.rescheduledFrom = {
      sessionDateKey: session.sessionDateKey,
      startTime: session.startTime,
      endTime: session.endTime,
      startAt: session.startAt,
      endAt: session.endAt,
      reason,
      changedAt: new Date(),
      changedByUserId: user._id,
    };
    session.sessionDateKey = newDateKey;
    session.startTime = newStartTime;
    session.endTime = newEndTime;
    session.durationMinutes = eMin - sMin;
    session.startAt = resolveLocalDateTimeInTimezone(
      newDateKey,
      Math.floor(sMin / 60),
      sMin % 60,
      0,
      0,
      session.timezone
    );
    session.endAt = resolveLocalDateTimeInTimezone(
      newDateKey,
      Math.floor(eMin / 60),
      eMin % 60,
      0,
      0,
      session.timezone
    );
    session.status = 'rescheduled';
    await session.save();

    await notifyProgrammeAssignedVolunteers({
      programmeId: prog._id,
      volunteerIds: session.assignedVolunteerIds,
      title: `Session Rescheduled: ${prog.name}`,
      message: `Session #${session.sessionNumber} has been rescheduled to ${newDateKey} (${newStartTime}–${newEndTime} ${session.timezone}). Reason: ${reason}`,
      dedupeKeyPrefix: `prog-sess-resched:${String(session._id)}:${newDateKey}`,
    }).catch(() => undefined);

    await AuditLog.create({
      actorUserId: user._id,
      actorRole: 'ngo',
      action: 'PROGRAMME_SESSION_RESCHEDULED',
      details: {programmeId: String(prog._id), sessionId: String(session._id), newDateKey, newStartTime, newEndTime},
    }).catch(() => undefined);
  } else if (action === 'complete') {
    if (session.status === 'cancelled') {
      res.status(400).json({success: false, error: 'Cannot complete a cancelled session.'});
      return;
    }
    const wasCompleted = session.status === 'completed';
    session.status = 'completed';
    session.completedAt = new Date();
    session.completedByUserId = user._id;
    if ('activityReport' in body)
      session.activityReport = optionalPlainString(body.activityReport).slice(0, 2000);
    if ('progressObservations' in body)
      session.progressObservations = optionalPlainString(body.progressObservations).slice(0, 1500);
    await session.save();
    if (!wasCompleted) {
      await CommunityProgramme.updateOne({_id: prog._id}, {$inc: {totalCompletedSessions: 1}});
    }
    await AuditLog.create({
      actorUserId: user._id,
      actorRole: 'ngo',
      action: 'PROGRAMME_SESSION_COMPLETED',
      details: {programmeId: String(prog._id), sessionId: String(session._id)},
    }).catch(() => undefined);
  } else if (action === 'report_absence') {
    const studentUserId = assertPlainString(body.studentUserId, 'Volunteer user ID');
    if (!mongoose.isValidObjectId(studentUserId)) {
      res.status(400).json({success: false, error: 'Invalid volunteer user ID.'});
      return;
    }
    session.absences.push({
      studentUserId: new mongoose.Types.ObjectId(studentUserId),
      reason: optionalPlainString(body.reason).slice(0, 400),
      reportedByUserId: user._id,
      reportedAt: new Date(),
    });
    session.replacementNeededCount = Math.max(
      0,
      Number(body.replacementNeededCount ?? session.replacementNeededCount)
    );
    if ('replacementNote' in body)
      session.replacementNote = optionalPlainString(body.replacementNote).slice(0, 400);
    await session.save();
    await AuditLog.create({
      actorUserId: user._id,
      actorRole: 'ngo',
      action: 'PROGRAMME_VOLUNTEER_ABSENCE_REPORTED',
      targetUserId: new mongoose.Types.ObjectId(studentUserId),
      details: {programmeId: String(prog._id), sessionId: String(session._id)},
    }).catch(() => undefined);
  } else {
    if ('activityReport' in body)
      session.activityReport = optionalPlainString(body.activityReport).slice(0, 2000);
    if ('progressObservations' in body)
      session.progressObservations = optionalPlainString(body.progressObservations).slice(0, 1500);
    if ('replacementNeededCount' in body)
      session.replacementNeededCount = Math.max(0, Number(body.replacementNeededCount || 0));
    if ('replacementNote' in body)
      session.replacementNote = optionalPlainString(body.replacementNote).slice(0, 400);
    await session.save();
  }

  res.status(200).json({success: true, session});
}

export async function createNgoProgrammeQrSession(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const {programmeId, sessionId} = req.params;
  const purpose = req.body?.purpose === 'check_out' ? 'check_out' : 'check_in';
  const result = await generateProgrammeSessionQr({
    programmeId,
    sessionId,
    ngoUserId: user._id,
    purpose,
    ttlMinutes: Number(req.body?.ttlMinutes || 90),
  });
  if (!result.ok) {
    res.status(result.status).json({
      success: false,
      code: result.errorCode,
      error: result.error,
    });
    return;
  }
  res.status(201).json({success: true, qrSession: result.qrSession});
}

export async function revokeNgoProgrammeQrSession(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const result = await revokeProgrammeSessionQr({
    qrSessionId: req.params.qrSessionId,
    ngoUserId: user._id,
    reason: optionalPlainString(req.body?.reason),
  });
  if (!result.ok) {
    res.status(result.status).json({success: false, error: result.error});
    return;
  }
  res.status(200).json({success: true, qrSession: result.qrSession});
}

export async function confirmNgoProgrammeCheckIn(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const result = await confirmProgrammeQrCheckIn({
    checkInId: req.params.checkInId,
    ngoUserId: user._id,
  });
  if (!result.ok) {
    res.status(result.status).json({success: false, error: result.error});
    return;
  }
  res.status(200).json({success: true, checkIn: result.checkIn});
}

export async function submitNgoProgrammeReport(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const {programmeId} = req.params;
  const prog = await CommunityProgramme.findById(programmeId).lean();
  if (!prog) {
    res.status(404).json({success: false, error: 'Programme not found.'});
    return;
  }
  if (String(prog.ngoUserId) !== String(user._id)) {
    res.status(403).json({success: false, error: 'Access restricted to programme owner.'});
    return;
  }

  const body = (req.body || {}) as Record<string, unknown>;
  const periodLabel = assertPlainString(body.periodLabel, 'Reporting period label').slice(0, 100);
  const periodStart = new Date(String(body.periodStart || prog.schedule.startDate));
  const periodEnd = new Date(String(body.periodEnd || new Date()));
  const activitiesCovered = assertPlainString(body.activitiesCovered, 'Activities covered').slice(0, 2000);

  const sessionsInPeriod = await ProgrammeSession.find({
    programmeId: prog._id,
    startAt: {$gte: periodStart, $lte: periodEnd},
  }).lean();
  const completedCount = sessionsInPeriod.filter((s) => s.status === 'completed').length;
  const scheduledCount = sessionsInPeriod.length;

  const confirmedCheckIns = await ProgrammeQrCheckIn.find({
    programmeId: prog._id,
    status: 'confirmed',
    checkInAt: {$gte: periodStart, $lte: periodEnd},
  }).lean();
  const verifiedHours = roundCredits(
    confirmedCheckIns.reduce((sum, c) => sum + Number(c.calculatedHours || 0), 0)
  );
  const uniqueVolunteers = new Set(confirmedCheckIns.map((c) => String(c.studentUserId))).size;
  const consistency = scheduledCount > 0 ? Math.round((completedCount / scheduledCount) * 100) : 0;

  const report = await ProgrammeReport.create({
    programmeId: prog._id,
    ngoUserId: user._id,
    periodLabel,
    periodStart,
    periodEnd,
    sessionsScheduled: scheduledCount,
    sessionsCompleted: completedCount,
    volunteerParticipationCount: uniqueVolunteers,
    verifiedVolunteerHours: verifiedHours,
    aggregateBeneficiaries: Math.max(0, Math.round(Number(body.aggregateBeneficiaries || 0))),
    activitiesCovered,
    attendanceConsistencyPercent: consistency,
    challengesFaced: optionalPlainString(body.challengesFaced).slice(0, 1200),
    achievements: optionalPlainString(body.achievements).slice(0, 1200),
    educationObservations: optionalPlainString(body.educationObservations).slice(0, 1200),
    learningOutcomeEvidenceNote: optionalPlainString(body.learningOutcomeEvidenceNote).slice(0, 800),
    nextPeriodObjectives: optionalPlainString(body.nextPeriodObjectives).slice(0, 1200),
    evidenceNotes: optionalPlainString(body.evidenceNotes).slice(0, 1200),
    verificationStatus: 'ngo_reported',
    version: 1,
    revisionHistory: [
      {
        version: 1,
        periodLabel,
        sessionsScheduled: scheduledCount,
        sessionsCompleted: completedCount,
        volunteerParticipationCount: uniqueVolunteers,
        verifiedVolunteerHours: verifiedHours,
        aggregateBeneficiaries: Math.max(0, Math.round(Number(body.aggregateBeneficiaries || 0))),
        activitiesCovered,
        attendanceConsistencyPercent: consistency,
        challengesFaced: optionalPlainString(body.challengesFaced).slice(0, 1200),
        achievements: optionalPlainString(body.achievements).slice(0, 1200),
        educationObservations: optionalPlainString(body.educationObservations).slice(0, 1200),
        nextPeriodObjectives: optionalPlainString(body.nextPeriodObjectives).slice(0, 1200),
        evidenceNotes: optionalPlainString(body.evidenceNotes).slice(0, 1200),
        submittedAt: new Date(),
      },
    ],
    reviewHistory: [],
  });

  await AuditLog.create({
    actorUserId: user._id,
    actorRole: 'ngo',
    action: 'PROGRAMME_REPORT_SUBMITTED',
    details: {programmeId: String(prog._id), reportId: String(report._id), periodLabel},
  }).catch(() => undefined);

  res.status(201).json({
    success: true,
    message: 'Progress report submitted as NGO-reported data pending Admin review.',
    report,
  });
}

// ======================= STUDENT HANDLERS =======================

export async function listStudentProgrammes(req: AuthenticatedRequest, res: Response): Promise<void> {
  const user = req.authUser!;
  const [pref, profile, programmes, myApps] = await Promise.all([
    StudentPreference.findOne({studentUserId: user._id}).lean(),
    StudentProfile.findOne({userId: user._id})
      .select('skills graduationMonth graduationYear')
      .lean(),
    CommunityProgramme.find({status: 'active'}).sort({activatedAt: -1, createdAt: -1}).lean(),
    ProgrammeApplication.find({studentUserId: user._id}).lean(),
  ]);

  const viewerClassification = computeEducationClassification(
    profile?.graduationMonth ?? null,
    profile?.graduationYear ?? null,
    new Date(),
    env.platformTimezone
  );

  const ngoIds = [...new Set(programmes.map((p) => String(p.ngoUserId)))];
  const ngoProfiles = await NgoProfile.find({userId: {$in: ngoIds}})
    .select('userId organizationName verificationStatus')
    .lean();
  const ngoMap = new Map(ngoProfiles.map((n) => [String(n.userId), n]));
  const appMap = new Map(myApps.map((a) => [String(a.programmeId), a]));

  const profileCompletion = getProfileCompletionStatus(pref);
  const ranked = programmes
    .map((prog) => {
      const match = computeProgrammeMatchScore(prog, pref, profile?.skills || [], {
        viewerClassification,
      });
      const ngo = ngoMap.get(String(prog.ngoUserId));
      const myApp = appMap.get(String(prog._id));
      const resolvedCat = resolveEffectiveApplicantCategory(prog);
      const myEligibility = evaluateApplicantEligibility(
        resolvedCat.applicantCategory,
        viewerClassification
      );
      return {
        ...serializeProgrammeForClient(prog, {
          includePrivateDocMeta: false,
          ngoName: ngo?.organizationName || 'Verified NGO',
          ngoVerified: Boolean(ngo),
        }),
        matchScore: match.score,
        matchReasons: match.breakdown.reasons,
        scheduleMatchStatus: match.scheduleMatchStatus,
        matchingDays: match.breakdown.matchingDays,
        missingDays: match.breakdown.missingDays,
        meetsCommitment: match.breakdown.meetsCommitment,
        myEligibility,
        myApplication: myApp
          ? {
              _id: String(myApp._id),
              status: myApp.status,
              requestedDays: myApp.requestedDays || [],
              assignedDays: myApp.assignedDays || [],
              scheduleMatchStatus: myApp.scheduleMatchStatus || match.scheduleMatchStatus,
              assignmentStatus: myApp.assignmentStatus || 'none',
              assignmentNote: myApp.assignmentNote || '',
              expectedAttendanceFrequency: myApp.expectedAttendanceFrequency || '',
              assignmentDeclineReason: myApp.assignmentDeclineReason || '',
              assignedResponsibilities: myApp.assignedResponsibilities || '',
              totalVerifiedHours: myApp.totalVerifiedHours || 0,
              sessionsAttendedCount: myApp.sessionsAttendedCount || 0,
              createdAt: myApp.createdAt,
            }
          : null,
      };
    })
    .sort((a, b) => b.matchScore - a.matchScore);

  res.status(200).json({
    success: true,
    programmes: ranked,
    viewerClassification,
    missingSectorSelection: profileCompletion.missingSectorSelection,
    missingTeachingPreferences: profileCompletion.missingTeachingPreferences,
    missingAvailability: profileCompletion.missingAvailability,
    profileCompletion,
  });
}

export async function applyToProgramme(req: AuthenticatedRequest, res: Response): Promise<void> {
  const user = req.authUser!;
  if (user.status !== 'approved') {
    res.status(403).json({
      success: false,
      error: 'Your student account must be approved before applying to programmes.',
    });
    return;
  }
  const {programmeId} = req.params;
  if (!mongoose.isValidObjectId(programmeId)) {
    res.status(400).json({success: false, error: 'Invalid programme ID.'});
    return;
  }
  const prog = await CommunityProgramme.findById(programmeId).lean();
  if (!prog || prog.status !== 'active') {
    res.status(404).json({success: false, error: 'Active programme not found.'});
    return;
  }

  const [pref, profile, existing] = await Promise.all([
    StudentPreference.findOne({studentUserId: user._id}).lean(),
    StudentProfile.findOne({userId: user._id})
      .select('skills graduationMonth graduationYear')
      .lean(),
    ProgrammeApplication.findOne({programmeId: prog._id, studentUserId: user._id}),
  ]);

  // Strictly enforce programme applicantCategory server-side (never trust client body)
  const resolvedCat = resolveEffectiveApplicantCategory(prog);
  const serverClassification = computeEducationClassification(
    profile?.graduationMonth ?? null,
    profile?.graduationYear ?? null,
    new Date(),
    env.platformTimezone
  );
  const eligibilityCheck = evaluateApplicantEligibility(
    resolvedCat.applicantCategory,
    serverClassification
  );
  if (!eligibilityCheck.eligible) {
    await CommunityProgramme.updateOne(
      {_id: prog._id},
      {$inc: {eligibilityRejectionCount: 1}}
    ).catch(() => undefined);
    await AuditLog.create({
      actorUserId: user._id,
      actorRole: 'student',
      action: 'PROGRAMME_ELIGIBILITY_REJECTED',
      targetUserId: user._id,
      details: {
        programmeId: String(prog._id),
        programmeCode: prog.programmeCode,
        applicantCategory: resolvedCat.applicantCategory,
        serverClassification,
        reasonCode: eligibilityCheck.code,
      },
      ipAddress: req.ip || '',
    }).catch(() => undefined);

    res.status(403).json({
      success: false,
      code: 'APPLICANT_CATEGORY_INELIGIBLE',
      eligibilityCode: eligibilityCheck.code,
      applicantCategory: resolvedCat.applicantCategory,
      applicantCategoryLabel: resolvedCat.applicantCategoryLabel,
      educationClassification: serverClassification,
      educationClassificationLabel: eligibilityCheck.classificationLabel,
      error: eligibilityCheck.reason,
    });
    return;
  }

  // Require completed sectors (+ teaching prefs if Education) AND declared weekly availability for recurring programmes
  const completion = getProfileCompletionStatus(pref);
  if (completion.missingSectorSelection) {
    res.status(403).json({
      success: false,
      code: 'SECTOR_COMPLETION_REQUIRED',
      profileCompletion: completion,
      error: 'Please select 1 to 4 volunteering sectors in your profile before applying.',
    });
    return;
  }
  if (completion.missingTeachingPreferences) {
    res.status(403).json({
      success: false,
      code: 'TEACHING_PREFERENCES_REQUIRED',
      profileCompletion: completion,
      error: 'Please complete your Education teaching preferences before applying.',
    });
    return;
  }
  if (completion.missingAvailability) {
    res.status(403).json({
      success: false,
      code: 'AVAILABILITY_REQUIRED',
      profileCompletion: completion,
      error:
        'Please declare your weekly volunteering availability before applying to a recurring programme.',
    });
    return;
  }

  if (existing && existing.status !== 'withdrawn') {
    res.status(409).json({
      success: false,
      error: 'You have already applied to this programme.',
    });
    return;
  }

  const resolvedSched = resolveEffectiveProgrammeSchedule(prog);
  const validProgDays = new Set(resolvedSched.weeklySchedule.map((s) => s.dayOfWeek));
  const rawReqDays = Array.isArray(req.body?.requestedDays) ? req.body.requestedDays : [];
  const requestedDays: ProgrammeDayOfWeek[] = [];
  for (const d of rawReqDays) {
    const norm = normalizeDayOfWeek(d);
    if (norm && validProgDays.has(norm) && !requestedDays.includes(norm)) {
      requestedDays.push(norm);
    }
  }

  const match = computeProgrammeMatchScore(prog, pref, profile?.skills || [], {
    viewerClassification: serverClassification,
  });

  // Respect programme commitment policy for requestedDays when provided
  if (resolvedSched.commitmentPolicy.mustAttendAllDays) {
    if (
      requestedDays.length > 0 &&
      requestedDays.length < resolvedSched.weeklySchedule.length
    ) {
      res.status(400).json({
        success: false,
        code: 'COMMITMENT_POLICY_ALL_DAYS_REQUIRED',
        error: 'This programme requires volunteers to commit to all scheduled weekly days.',
      });
      return;
    }
  } else if (
    requestedDays.length > 0 &&
    requestedDays.length < resolvedSched.commitmentPolicy.minWeeklyDays
  ) {
    res.status(400).json({
      success: false,
      code: 'COMMITMENT_POLICY_MIN_DAYS_REQUIRED',
      error: `Please select at least ${resolvedSched.commitmentPolicy.minWeeklyDays} day(s) per week to apply for this programme.`,
    });
    return;
  }

  const finalRequestedDays =
    requestedDays.length > 0
      ? requestedDays
      : match.breakdown.matchingDays.length > 0
        ? match.breakdown.matchingDays
        : resolvedSched.weeklySchedule.map((s) => s.dayOfWeek);

  const motivationNote = optionalPlainString(req.body?.motivationNote).slice(0, 1000);
  const availabilityNote = optionalPlainString(req.body?.availabilityNote).slice(0, 400);

  let application;
  if (existing && existing.status === 'withdrawn') {
    existing.status = 'pending';
    existing.motivationNote = motivationNote;
    existing.availabilityNote = availabilityNote;
    existing.requestedDays = finalRequestedDays;
    existing.assignedDays = [];
    existing.scheduleMatchStatus = match.scheduleMatchStatus;
    existing.assignmentStatus = 'none';
    existing.matchScore = match.score;
    existing.matchBreakdown = match.breakdown;
    existing.withdrawnAt = null;
    existing.withdrawalReason = '';
    await existing.save();
    application = existing;
  } else {
    application = await ProgrammeApplication.create({
      programmeId: prog._id,
      ngoUserId: prog.ngoUserId,
      studentUserId: user._id,
      studentPlatformId: user.uniquePlatformId || null,
      status: 'pending',
      motivationNote,
      availabilityNote,
      requestedDays: finalRequestedDays,
      assignedDays: [],
      scheduleMatchStatus: match.scheduleMatchStatus,
      assignmentStatus: 'none',
      matchScore: match.score,
      matchBreakdown: match.breakdown,
    });
  }

  await enqueueNotification({
    recipientUserId: user._id,
    type: 'event_update',
    category: 'transactional',
    priority: 'normal',
    title: `Application Received: ${prog.name}`,
    message: `Your application to ${prog.name} has been received. Note: applying alone does not grant programme participation; the NGO will review and select volunteers.`,
    relatedEntityId: String(prog._id),
    deepLink: `/student?section=programmes&programmeId=${String(prog._id)}`,
    dedupeKey: `prog-apply:${String(application._id)}`,
  }).catch(() => undefined);

  await enqueueNotification({
    recipientUserId: prog.ngoUserId,
    type: 'event_update',
    category: 'transactional',
    priority: 'normal',
    title: `New Programme Application: ${prog.name}`,
    message: `A volunteer (${user.uniquePlatformId || 'Student'}) applied to ${prog.name} (Advisory Match: ${match.score}/100). Review in Community Development Programmes.`,
    relatedEntityId: String(prog._id),
    deepLink: `/ngo?section=programmes&programmeId=${String(prog._id)}`,
    dedupeKey: `prog-apply-ngo:${String(application._id)}`,
  }).catch(() => undefined);

  res.status(201).json({
    success: true,
    message: 'Application submitted. Selection will be decided by the NGO.',
    application,
  });
}

export async function withdrawProgrammeApplication(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const {applicationId} = req.params;
  const app = await ProgrammeApplication.findOne({_id: applicationId, studentUserId: user._id});
  if (!app) {
    res.status(404).json({success: false, error: 'Application not found.'});
    return;
  }
  if (app.status === 'withdrawn') {
    res.status(400).json({success: false, error: 'Application is already withdrawn.'});
    return;
  }
  const wasApproved = app.status === 'approved';
  app.status = 'withdrawn';
  app.withdrawnAt = new Date();
  app.withdrawalReason = optionalPlainString(req.body?.reason).slice(0, 400);
  await app.save();

  if (wasApproved) {
    await syncVolunteerOnFutureSessions(app.programmeId, user._id, 'remove');
    const approvedCount = await ProgrammeApplication.countDocuments({
      programmeId: app.programmeId,
      status: 'approved',
    });
    await CommunityProgramme.updateOne(
      {_id: app.programmeId},
      {$set: {approvedVolunteerCount: approvedCount}}
    );
  }

  await enqueueNotification({
    recipientUserId: app.ngoUserId,
    type: 'event_update',
    category: 'transactional',
    priority: 'important',
    title: 'Volunteer Withdrew from Programme',
    message: `Volunteer ${user.uniquePlatformId || ''} withdrew from your programme.`,
    relatedEntityId: String(app.programmeId),
    deepLink: `/ngo?section=programmes&programmeId=${String(app.programmeId)}`,
    dedupeKey: `prog-withdraw:${String(app._id)}:${Date.now()}`,
  }).catch(() => undefined);

  res.status(200).json({success: true, application: app});
}

export async function getStudentProgrammeScheduleAndAttendance(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const [applications, sessions, checkIns] = await Promise.all([
    ProgrammeApplication.find({studentUserId: user._id}).sort({updatedAt: -1}).lean(),
    ProgrammeSession.find({assignedVolunteerIds: user._id}).sort({startAt: 1}).limit(100).lean(),
    ProgrammeQrCheckIn.find({studentUserId: user._id}).sort({checkInAt: -1}).limit(100).lean(),
  ]);

  const progIds = [...new Set([
    ...applications.map((a) => String(a.programmeId)),
    ...sessions.map((s) => String(s.programmeId)),
  ])];
  const progs = await CommunityProgramme.find({_id: {$in: progIds}})
    .select('name programmeCode sector location schedule status involvesChildren')
    .lean();
  const progMap = new Map(progs.map((p) => [String(p._id), p]));

  res.status(200).json({
    success: true,
    applications: applications.map((a) => ({
      ...a,
      _id: String(a._id),
      programmeId: String(a.programmeId),
      programme: progMap.get(String(a.programmeId)) || null,
    })),
    sessions: sessions.map((s) => ({
      ...s,
      _id: String(s._id),
      programmeId: String(s.programmeId),
      programmeName: progMap.get(String(s.programmeId))?.name || 'Programme',
    })),
    attendance: checkIns,
    totalVerifiedHours: roundCredits(
      applications.reduce((sum, a) => sum + Number(a.totalVerifiedHours || 0), 0)
    ),
  });
}

export async function scanStudentProgrammeQr(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const token = assertPlainString(req.body?.token, 'QR token');
  const result = await scanProgrammeSessionQr({
    token,
    studentUserId: user._id,
    studentPlatformId: user.uniquePlatformId || null,
  });
  if (!result.ok) {
    res.status(result.status).json({
      success: false,
      code: result.errorCode,
      error: result.error,
    });
    return;
  }
  res.status(200).json({
    success: true,
    purpose: result.purpose,
    checkIn: result.checkIn,
  });
}

export async function reportSafeguardingIncident(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const {programmeId} = req.params;
  if (!mongoose.isValidObjectId(programmeId)) {
    res.status(400).json({success: false, error: 'Invalid programme ID.'});
    return;
  }
  const prog = await CommunityProgramme.findById(programmeId).select('_id name').lean();
  if (!prog) {
    res.status(404).json({success: false, error: 'Programme not found.'});
    return;
  }
  const summary = assertPlainString(req.body?.summary, 'Incident summary').slice(0, 200);
  const details = assertPlainString(req.body?.details, 'Incident details').slice(0, 2000);
  type IncidentCategory =
    | 'safeguarding_concern'
    | 'supervision_gap'
    | 'unauthorized_contact'
    | 'media_consent_issue'
    | 'attendance_irregularity'
    | 'complaint'
    | 'other';
  type IncidentSeverity = 'low' | 'medium' | 'high' | 'critical';

  const allowedCategories = new Set<IncidentCategory>([
    'safeguarding_concern',
    'supervision_gap',
    'unauthorized_contact',
    'media_consent_issue',
    'attendance_irregularity',
    'complaint',
    'other',
  ]);
  const rawCategory = String(req.body?.category) as IncidentCategory;
  const category: IncidentCategory = allowedCategories.has(rawCategory)
    ? rawCategory
    : 'safeguarding_concern';
  const allowedSeverity = new Set<IncidentSeverity>(['low', 'medium', 'high', 'critical']);
  const rawSeverity = String(req.body?.severity) as IncidentSeverity;
  const severity: IncidentSeverity = allowedSeverity.has(rawSeverity)
    ? rawSeverity
    : 'medium';

  const incident = await SafeguardingIncident.create({
    programmeId: prog._id,
    programmeSessionId: mongoose.isValidObjectId(req.body?.programmeSessionId)
      ? new mongoose.Types.ObjectId(String(req.body.programmeSessionId))
      : null,
    reportedByUserId: user._id,
    reportedByRole: user.role === 'admin' ? 'admin' : user.role === 'ngo' ? 'ngo' : 'student',
    category,
    severity,
    summary,
    details,
    status: severity === 'critical' || severity === 'high' ? 'escalated' : 'open',
  });

  await AuditLog.create({
    actorUserId: user._id,
    actorRole: user.role,
    action: 'SAFEGUARDING_INCIDENT_REPORTED',
    details: {
      programmeId: String(prog._id),
      incidentId: String(incident._id),
      category,
      severity,
    },
  }).catch(() => undefined);

  res.status(201).json({
    success: true,
    message: 'Safeguarding concern recorded and escalated for Admin review.',
    incident,
  });
}

// ======================= ADMIN HANDLERS =======================

export async function listAdminProgrammesOverview(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const statusFilter = optionalPlainString(req.query.status);
  const query: Record<string, unknown> = {};
  if (statusFilter && (PROGRAMME_STATUSES as readonly string[]).includes(statusFilter)) {
    query.status = statusFilter;
  }

  const [programmes, pendingReports, openIncidents, flaggedCheckIns] = await Promise.all([
    CommunityProgramme.find(query).sort({updatedAt: -1}).limit(150).lean(),
    ProgrammeReport.find({}).sort({createdAt: -1}).limit(100).lean(),
    SafeguardingIncident.find({}).sort({createdAt: -1}).limit(100).lean(),
    ProgrammeQrCheckIn.find({flaggedIrregularity: {$ne: ''}}).sort({createdAt: -1}).limit(50).lean(),
  ]);

  const ngoIds = [...new Set(programmes.map((p) => String(p.ngoUserId)))];
  const ngos = await NgoProfile.find({userId: {$in: ngoIds}})
    .select('userId organizationName')
    .lean();
  const ngoMap = new Map(ngos.map((n) => [String(n.userId), n.organizationName]));

  const statusCounts: Record<string, number> = {};
  for (const s of PROGRAMME_STATUSES) statusCounts[s] = 0;
  for (const p of programmes) statusCounts[p.status] = (statusCounts[p.status] || 0) + 1;

  res.status(200).json({
    success: true,
    statusCounts,
    programmes: programmes.map((p) =>
      serializeProgrammeForClient(p, {
        includePrivateDocMeta: true,
        ngoName: ngoMap.get(String(p.ngoUserId)) || null,
      })
    ),
    reports: pendingReports,
    incidents: openIncidents,
    flaggedCheckIns,
  });
}

export async function reviewAdminProgramme(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const admin = req.authUser!;
  const {programmeId} = req.params;
  const action = String(req.body?.action || '').toLowerCase();
  const reason = optionalPlainString(req.body?.reason).slice(0, 600);

  const actionToStatus: Record<string, ProgrammeStatus> = {
    approve: 'active',
    reject: 'rejected',
    request_documents: 'changes_requested',
    pause: 'paused',
    resume: 'active',
    complete: 'completed',
    cancel: 'cancelled',
  };
  const nextStatus = actionToStatus[action];
  if (!nextStatus) {
    res.status(400).json({
      success: false,
      error: 'Action must be one of: approve, reject, request_documents, pause, resume, complete, cancel.',
    });
    return;
  }

  const prog = await CommunityProgramme.findById(programmeId);
  if (!prog) {
    res.status(404).json({success: false, error: 'Programme not found.'});
    return;
  }

  if (
    nextStatus === 'active' &&
    prog.involvesChildren &&
    !areAllSafeguardingDeclarationsAccepted(prog.safeguarding)
  ) {
    res.status(400).json({
      success: false,
      code: 'SAFEGUARDING_DECLARATION_REQUIRED',
      error: 'Cannot activate a child-facing programme without completed safeguarding declarations.',
    });
    return;
  }

  const prevStatus = prog.status;
  const now = new Date();
  prog.status = nextStatus;
  prog.reviewNote = reason || prog.reviewNote;
  prog.reviewedByAdminId = admin._id;
  prog.reviewedAt = now;
  if (nextStatus === 'active' && !prog.activatedAt) prog.activatedAt = now;
  if (nextStatus === 'paused') prog.pausedAt = now;
  if (nextStatus === 'completed') prog.completedAt = now;
  if (nextStatus === 'cancelled') {
    prog.cancelledAt = now;
    prog.cancellationReason = reason;
  }
  prog.reviewHistory.push({
    fromStatus: prevStatus,
    toStatus: nextStatus,
    actorUserId: admin._id,
    actorRole: 'admin',
    reason: reason || `Admin action: ${action}`,
    createdAt: now,
  });
  await prog.save();

  let sessionsCreated = 0;
  let notifiedCount = 0;
  if (nextStatus === 'active') {
    const gen = await ensureProgrammeSessionsGenerated(prog);
    sessionsCreated = gen.createdCount;
    const ngo = await NgoProfile.findOne({userId: prog.ngoUserId})
      .select('organizationName')
      .lean();
    const notify = await notifyStudentsMatchingProgramme(
      prog,
      ngo?.organizationName || 'Verified NGO'
    ).catch(() => ({notifiedCount: 0, skippedOptOut: 0}));
    notifiedCount = notify.notifiedCount;
  }

  await enqueueNotification({
    recipientUserId: prog.ngoUserId,
    type: 'verification',
    category: 'transactional',
    priority: 'important',
    title: `Programme ${action.replace('_', ' ')}: ${prog.name}`,
    message: `Admin updated ${prog.name} (${prog.programmeCode}) from ${prevStatus} to ${nextStatus}.${reason ? ` Note: ${reason}` : ''}`,
    relatedEntityId: String(prog._id),
    deepLink: `/ngo?section=programmes&programmeId=${String(prog._id)}`,
    dedupeKey: `prog-admin:${String(prog._id)}:${nextStatus}:${now.getTime()}`,
    email: {
      subject: `[Volunteerly] Programme Status Update: ${prog.name}`,
      html: `<p>Your programme <strong>${escapeHtml(prog.name)}</strong> is now <strong>${escapeHtml(nextStatus)}</strong>.</p>${reason ? `<p>Admin note: ${escapeHtml(reason)}</p>` : ''}`,
      text: `Your programme ${prog.name} is now ${nextStatus}. ${reason}`,
      bypassDigest: true,
    },
  }).catch(() => undefined);

  await AuditLog.create({
    actorUserId: admin._id,
    actorRole: 'admin',
    action: `ADMIN_PROGRAMME_${action.toUpperCase()}`,
    targetUserId: prog.ngoUserId,
    details: {
      programmeId: String(prog._id),
      fromStatus: prevStatus,
      toStatus: nextStatus,
      reason,
      sessionsCreated,
      notifiedCount,
    },
  }).catch(() => undefined);

  res.status(200).json({
    success: true,
    programme: serializeProgrammeForClient(prog, {includePrivateDocMeta: true}),
    sessionsCreated,
    notifiedCount,
  });
}

export async function streamAdminProgrammePermissionDoc(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const {programmeId, docId} = req.params;
  const prog = await CommunityProgramme.findById(programmeId).lean();
  if (!prog) {
    res.status(404).json({success: false, error: 'Programme not found.'});
    return;
  }
  const doc = (prog.safeguarding?.permissionDocuments || []).find(
    (d) => String(d._id) === String(docId)
  );
  if (!doc) {
    res.status(404).json({success: false, error: 'Permission document not found.'});
    return;
  }
  const {buffer, contentType} = await fetchPrivateDocumentBuffer(
    doc.cloudinaryPublicId,
    doc.resourceType,
    doc.format
  );
  res.setHeader('Content-Type', doc.mimeType || contentType);
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('Content-Disposition', `inline; filename="${doc.originalName.replace(/"/g, '')}"`);
  res.status(200).send(buffer);
}

export async function reviewAdminProgrammeReport(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const admin = req.authUser!;
  const {reportId} = req.params;
  const nextStatus = String(req.body?.status || '').toLowerCase() as ProgrammeReportStatus;
  if (!(PROGRAMME_REPORT_STATUSES as readonly string[]).includes(nextStatus)) {
    res.status(400).json({success: false, error: 'Invalid report verification status.'});
    return;
  }
  const note = optionalPlainString(req.body?.note).slice(0, 600);
  const report = await ProgrammeReport.findById(reportId);
  if (!report) {
    res.status(404).json({success: false, error: 'Programme report not found.'});
    return;
  }
  const prevStatus = report.verificationStatus;
  report.verificationStatus = nextStatus;
  report.verificationNote = note;
  if (nextStatus === 'admin_verified' || nextStatus === 'admin_reviewed') {
    report.verifiedByUserId = admin._id;
    report.verifiedAt = new Date();
  }
  report.reviewHistory.push({
    fromStatus: prevStatus,
    toStatus: nextStatus,
    note,
    actorUserId: admin._id,
    actorPlatformId: admin.uniquePlatformId || null,
    reviewedAt: new Date(),
  });
  await report.save();

  await AuditLog.create({
    actorUserId: admin._id,
    actorRole: 'admin',
    action: 'ADMIN_PROGRAMME_REPORT_REVIEWED',
    targetUserId: report.ngoUserId,
    details: {reportId: String(report._id), fromStatus: prevStatus, toStatus: nextStatus},
  }).catch(() => undefined);

  res.status(200).json({success: true, report});
}

export async function updateAdminSafeguardingIncident(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const admin = req.authUser!;
  const {incidentId} = req.params;
  const nextStatus = String(req.body?.status || '').toLowerCase();
  if (!(SAFEGUARDING_INCIDENT_STATUSES as readonly string[]).includes(nextStatus)) {
    res.status(400).json({success: false, error: 'Invalid incident status.'});
    return;
  }
  const incident = await SafeguardingIncident.findById(incidentId);
  if (!incident) {
    res.status(404).json({success: false, error: 'Incident not found.'});
    return;
  }
  incident.status = nextStatus as typeof incident.status;
  incident.resolutionNote = optionalPlainString(req.body?.resolutionNote).slice(0, 1000);
  incident.assignedAdminId = admin._id;
  if (nextStatus === 'resolved') incident.resolvedAt = new Date();
  await incident.save();

  await AuditLog.create({
    actorUserId: admin._id,
    actorRole: 'admin',
    action: 'ADMIN_SAFEGUARDING_INCIDENT_UPDATED',
    details: {incidentId: String(incident._id), status: nextStatus},
  }).catch(() => undefined);

  res.status(200).json({success: true, incident});
}
