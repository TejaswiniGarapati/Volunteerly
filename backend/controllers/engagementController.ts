import type {Response} from 'express';
import mongoose from 'mongoose';
import type {AuthenticatedRequest} from '../middleware/auth.ts';
import {AuditLog} from '../models/AuditLog.ts';
import {Event, type IEvent} from '../models/Event.ts';
import {EventInvitation} from '../models/EventInvitation.ts';
import {EventResponse} from '../models/EventResponse.ts';
import {EventUpdate} from '../models/EventUpdate.ts';
import {NgoProfile} from '../models/NgoProfile.ts';
import {Registration} from '../models/Registration.ts';
import {StudentPreference} from '../models/StudentPreference.ts';
import {StudentProfile} from '../models/StudentProfile.ts';
import {StudentRecommendation} from '../models/StudentRecommendation.ts';
import {User} from '../models/User.ts';
import {
  acceptWaitlistSeatOffer,
  computeEventShortageReport,
  generateInvitationsForEvent,
  offerNextWaitlistedSeat,
  recordEventUpdate,
  recordInvitationResponse,
} from '../services/invitationService.ts';
import {
  enrichRecommendedEvents,
  recomputeRecommendationsForStudent,
} from '../services/matchingService.ts';
import {notifyEventUpdate} from '../services/notificationService.ts';
import {
  DAYS_OF_WEEK,
  DECLINE_REASON_LABELS,
  DEFAULT_QUIET_HOURS,
  INVITATION_STATUSES,
  NOTIFICATION_FREQUENCIES,
  TIMING_SLOTS,
  VOLUNTEERING_CATEGORIES,
  VOLUNTEERING_MODES,
  normalizeCategoryName,
  normalizeStringList,
  validateQuietHoursConfig,
  type DayOfWeek,
  type DeclineReason,
  type InvitationResponseOption,
  type NotificationFrequency,
  type TimingSlot,
  type VolunteeringCategory,
  type VolunteeringMode,
} from '../utils/engagementConstants.ts';
import {
  STUDENT_SECTOR_MAX,
  STUDENT_SECTOR_MIN,
  TEACHING_CLASS_GROUPS,
  TEACHING_EXPERIENCE_LABELS,
  TEACHING_EXPERIENCE_LEVELS,
  TEACHING_LANGUAGES,
  TEACHING_SUBJECTS,
  VOLUNTEERING_SECTORS,
  validateMandatoryStudentSectorsInput,
  validateTeachingPreferencesInput,
  type VolunteeringSector,
} from '../utils/volunteeringSectors.ts';
import {
  AVAILABILITY_VALIDITY_TYPES,
  EMPTY_WEEKLY_AVAILABILITY,
  VOLUNTEER_COMMITMENTS,
  VOLUNTEER_FREQUENCIES,
  getProfileCompletionStatus,
  validateWeeklyAvailabilityInput,
  type WeeklyAvailabilityConfig,
} from '../utils/volunteerAvailability.ts';
import {
  OFFLINE_EXTENSION_DAYS,
  addCalendarDaysInTimezone,
  normalizeEventTimezone,
} from '../utils/recruitmentTimeline.ts';
import {
  ACTIVE_REGISTRATION_STATUSES,
  APPROVED_REGISTRATION_STATUSES,
} from '../utils/eventLifecycle.ts';
import {assertPlainString, optionalPlainString} from '../utils/sanitize.ts';

const IMMUTABLE_PREFERENCE_FIELDS = [
  'studentUserId',
  'userId',
  'categoryAffinities',
  'lastDigestSentAt',
  'resetAt',
] as const;

function parsePagination(query: Record<string, unknown>): {
  page: number;
  limit: number;
  skip: number;
} {
  const rawPage = Number.parseInt(String(query.page ?? '1'), 10);
  const rawLimit = Number.parseInt(String(query.limit ?? '15'), 10);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? rawPage : 1;
  const limit =
    Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.min(50, rawLimit) : 15;
  return {page, limit, skip: (page - 1) * limit};
}

function serializeAffinities(
  affinities: Map<string, number> | Record<string, number> | undefined | null
): Record<string, number> {
  if (!affinities) return {};
  if (affinities instanceof Map) {
    return Object.fromEntries(affinities.entries());
  }
  return {...affinities};
}

function buildDefaultPreferencePayload() {
  return {
    preferredCategories: [] as VolunteeringCategory[],
    interestedSectors: [] as VolunteeringSector[],
    sectorOtherDescription: null as string | null,
    teachingPreferences: null as Record<string, unknown> | null,
    skills: [] as string[],
    qualifications: [] as string[],
    preferredLocations: [] as string[],
    preferredDays: [] as DayOfWeek[],
    preferredTimings: [] as TimingSlot[],
    weeklyAvailability: {...EMPTY_WEEKLY_AVAILABILITY, days: []},
    volunteeringMode: 'both' as VolunteeringMode,
    allowMaybeReminders: true,
    homeCity: '',
    homeArea: '',
    homePincode: '',
    maxTravelDistanceKm: null as number | null,
    notificationPreferences: {
      frequency: 'immediate' as NotificationFrequency,
      pausePromotional: false,
      emailEnabled: true,
      opportunityNotificationsEnabled: true,
      quietHours: {...DEFAULT_QUIET_HOURS},
    },
    resetAt: null as Date | null,
    updatedAt: null as Date | null,
  };
}

function serializePreferenceResponse(
  pref: {
    preferredCategories?: VolunteeringCategory[];
    interestedSectors?: VolunteeringSector[];
    sectorOtherDescription?: string | null;
    teachingPreferences?: {
      subjects?: string[];
      otherSubjectDescription?: string;
      classGroups?: string[];
      experienceLevel?: string | null;
      preferredLanguages?: string[];
      otherLanguageDescription?: string;
      additionalDetails?: string;
      selfDeclared?: boolean;
      reviewStatus?: string;
      updatedAt?: Date | null;
    } | null;
    skills?: string[];
    qualifications?: string[];
    preferredLocations?: string[];
    preferredDays?: DayOfWeek[];
    preferredTimings?: TimingSlot[];
    weeklyAvailability?: WeeklyAvailabilityConfig | null;
    volunteeringMode?: VolunteeringMode;
    allowMaybeReminders?: boolean;
    homeCity?: string;
    homeArea?: string;
    homePincode?: string;
    maxTravelDistanceKm?: number | null;
    notificationPreferences?: {
      frequency: NotificationFrequency;
      pausePromotional: boolean;
      emailEnabled: boolean;
      opportunityNotificationsEnabled?: boolean;
      quietHours: {
        enabled: boolean;
        startHour: number;
        endHour: number;
        timezone: string;
      };
    };
    categoryAffinities?: Map<string, number> | Record<string, number>;
    resetAt?: Date | null;
    updatedAt?: Date | null;
  } | null,
  profileSkills: string[]
) {
  const defaults = buildDefaultPreferencePayload();
  return {
    // Explicit student-controlled preferences
    preferences: pref
      ? {
          preferredCategories: pref.preferredCategories || [],
          interestedSectors: pref.interestedSectors || [],
          sectorOtherDescription: pref.sectorOtherDescription || null,
          teachingPreferences: pref.teachingPreferences
            ? {
                subjects: pref.teachingPreferences.subjects || [],
                otherSubjectDescription:
                  pref.teachingPreferences.otherSubjectDescription || '',
                classGroups: pref.teachingPreferences.classGroups || [],
                experienceLevel: pref.teachingPreferences.experienceLevel || null,
                preferredLanguages: pref.teachingPreferences.preferredLanguages || [],
                otherLanguageDescription:
                  pref.teachingPreferences.otherLanguageDescription || '',
                additionalDetails: pref.teachingPreferences.additionalDetails || '',
                selfDeclared: pref.teachingPreferences.selfDeclared !== false,
                reviewStatus: pref.teachingPreferences.reviewStatus || 'none',
                updatedAt: pref.teachingPreferences.updatedAt || null,
              }
            : null,
          skills: pref.skills || [],
          qualifications: pref.qualifications || [],
          preferredLocations: pref.preferredLocations || [],
          preferredDays: pref.preferredDays || [],
          preferredTimings: pref.preferredTimings || [],
          weeklyAvailability: pref.weeklyAvailability
            ? {
                configured: Boolean(pref.weeklyAvailability.configured),
                days: pref.weeklyAvailability.days || [],
                preferredFrequency: pref.weeklyAvailability.preferredFrequency || null,
                preferredCommitment: pref.weeklyAvailability.preferredCommitment || null,
                validityType: pref.weeklyAvailability.validityType || 'current',
                availableUntilDate: pref.weeklyAvailability.availableUntilDate || null,
                routineNote: pref.weeklyAvailability.routineNote || '',
                updatedAt: pref.weeklyAvailability.updatedAt || null,
              }
            : {...EMPTY_WEEKLY_AVAILABILITY, days: []},
          volunteeringMode: pref.volunteeringMode || 'both',
          allowMaybeReminders: pref.allowMaybeReminders !== false,
          homeCity: pref.homeCity || '',
          homeArea: pref.homeArea || '',
          homePincode: pref.homePincode || '',
          maxTravelDistanceKm: pref.maxTravelDistanceKm ?? null,
          notificationPreferences: {
            frequency: pref.notificationPreferences?.frequency || 'immediate',
            pausePromotional: Boolean(pref.notificationPreferences?.pausePromotional),
            emailEnabled: pref.notificationPreferences?.emailEnabled !== false,
            opportunityNotificationsEnabled:
              pref.notificationPreferences?.opportunityNotificationsEnabled !== false,
            quietHours: {
              enabled: Boolean(pref.notificationPreferences?.quietHours?.enabled),
              startHour:
                pref.notificationPreferences?.quietHours?.startHour ??
                DEFAULT_QUIET_HOURS.startHour,
              endHour:
                pref.notificationPreferences?.quietHours?.endHour ??
                DEFAULT_QUIET_HOURS.endHour,
              timezone:
                pref.notificationPreferences?.quietHours?.timezone ||
                DEFAULT_QUIET_HOURS.timezone,
            },
          },
          resetAt: pref.resetAt || null,
          updatedAt: pref.updatedAt || null,
        }
      : defaults,
    // Strictly separated soft learned affinities (read-only signal, never overwrites explicit choices)
    learnedAffinities: serializeAffinities(pref?.categoryAffinities),
    profileSkills,
    ...(() => {
      const pc = getProfileCompletionStatus(pref);
      return {
        missingSectorSelection: pc.missingSectorSelection,
        missingTeachingPreferences: pc.missingTeachingPreferences,
        missingAvailability: pc.missingAvailability,
        profileCompletion: pc,
      };
    })(),
    options: {
      categories: [...VOLUNTEERING_CATEGORIES],
      sectors: [...VOLUNTEERING_SECTORS],
      sectorMin: STUDENT_SECTOR_MIN,
      sectorMax: STUDENT_SECTOR_MAX,
      teachingSubjects: [...TEACHING_SUBJECTS],
      teachingClassGroups: [...TEACHING_CLASS_GROUPS],
      teachingExperienceLevels: TEACHING_EXPERIENCE_LEVELS.map((value) => ({
        value,
        label: TEACHING_EXPERIENCE_LABELS[value],
      })),
      teachingLanguages: [...TEACHING_LANGUAGES],
      daysOfWeek: [...DAYS_OF_WEEK],
      timingSlots: [...TIMING_SLOTS],
      volunteeringModes: [...VOLUNTEERING_MODES],
      notificationFrequencies: [...NOTIFICATION_FREQUENCIES],
      volunteerFrequencies: [...VOLUNTEER_FREQUENCIES],
      volunteerCommitments: [...VOLUNTEER_COMMITMENTS],
      availabilityValidityTypes: [...AVAILABILITY_VALIDITY_TYPES],
    },
  };
}

function validateEnumArray<T extends string>(
  raw: unknown,
  allowed: readonly T[],
  fieldLabel: string
): T[] {
  if (!Array.isArray(raw)) {
    const err = new Error(`${fieldLabel} must be an array.`) as Error & {
      statusCode?: number;
    };
    err.statusCode = 400;
    throw err;
  }
  const allowedMap = new Map(allowed.map((item) => [item.toLowerCase(), item]));
  const seen = new Set<T>();
  const out: T[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'string') {
      const err = new Error(`Each item in ${fieldLabel} must be a string.`) as Error & {
        statusCode?: number;
      };
      err.statusCode = 400;
      throw err;
    }
    const matched = allowedMap.get(entry.trim().toLowerCase());
    if (!matched) {
      const err = new Error(
        `Invalid value '${entry}' in ${fieldLabel}. Allowed: ${allowed.join(', ')}.`
      ) as Error & {statusCode?: number};
      err.statusCode = 400;
      throw err;
    }
    if (!seen.has(matched)) {
      seen.add(matched);
      out.push(matched);
    }
  }
  return out;
}

export async function getStudentPreferences(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const [pref, profile] = await Promise.all([
    StudentPreference.findOne({studentUserId: user._id}).lean(),
    StudentProfile.findOne({userId: user._id}).select('skills').lean(),
  ]);

  res.status(200).json({
    success: true,
    ...serializePreferenceResponse(
      pref as Parameters<typeof serializePreferenceResponse>[0],
      profile?.skills || []
    ),
  });
}

export async function updateStudentPreferences(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    res.status(400).json({
      success: false,
      error: 'Request body must be a JSON object.',
    });
    return;
  }

  const payload = body as Record<string, unknown>;
  for (const field of IMMUTABLE_PREFERENCE_FIELDS) {
    if (field in payload) {
      res.status(400).json({
        success: false,
        error: `Field '${field}' is system-managed and cannot be modified directly.`,
      });
      return;
    }
  }

  let pref = await StudentPreference.findOne({studentUserId: user._id});
  if (!pref) {
    pref = new StudentPreference({studentUserId: user._id});
  }

  const updatedFields: string[] = [];

  if ('preferredCategories' in payload) {
    if (!Array.isArray(payload.preferredCategories)) {
      res.status(400).json({
        success: false,
        error: 'preferredCategories must be an array.',
      });
      return;
    }
    const seen = new Set<VolunteeringCategory>();
    const cleanCats: VolunteeringCategory[] = [];
    for (const rawCat of payload.preferredCategories) {
      const canonical = normalizeCategoryName(rawCat);
      if (!canonical) {
        res.status(400).json({
          success: false,
          error: `Invalid category '${String(rawCat)}'. Allowed categories: ${VOLUNTEERING_CATEGORIES.join(', ')}.`,
        });
        return;
      }
      if (!seen.has(canonical)) {
        seen.add(canonical);
        cleanCats.push(canonical);
      }
    }
    pref.preferredCategories = cleanCats;
    updatedFields.push('preferredCategories');
  }

  if ('interestedSectors' in payload || 'sectorOtherDescription' in payload) {
    const nextRawSectors =
      'interestedSectors' in payload
        ? payload.interestedSectors
        : pref.interestedSectors || [];
    const nextRawOther =
      'sectorOtherDescription' in payload
        ? payload.sectorOtherDescription
        : pref.sectorOtherDescription;
    // Allow legacy non-sector updates without forcing sector edits; whenever sectors ARE sent, enforce 1–4.
    const enforceRequired = 'interestedSectors' in payload;
    const interestsCheck = validateMandatoryStudentSectorsInput(
      nextRawSectors,
      nextRawOther,
      {required: enforceRequired}
    );
    if (!interestsCheck.ok) {
      res.status(400).json({
        success: false,
        code: 'INVALID_INTERESTED_SECTORS',
        error: interestsCheck.error,
      });
      return;
    }
    pref.interestedSectors = interestsCheck.interests;
    pref.sectorOtherDescription = interestsCheck.sectorOtherDescription;
    updatedFields.push('interestedSectors');
  }

  // Education-specific teaching preferences (mandatory when Education is active and sectors/teaching are updated).
  // Historical teachingPreferences are preserved safely if Education is later removed!
  if ('teachingPreferences' in payload || 'interestedSectors' in payload) {
    const currentSectors = pref.interestedSectors || [];
    const hasEducation = currentSectors.includes('Education');
    const teachingProvided = 'teachingPreferences' in payload;
    if (teachingProvided || hasEducation) {
      const candidateTeaching = teachingProvided
        ? payload.teachingPreferences
        : pref.teachingPreferences;
      const teachingCheck = validateTeachingPreferencesInput(candidateTeaching, {
        required: hasEducation,
      });
      if (!teachingCheck.ok) {
        res.status(400).json({
          success: false,
          code: 'INVALID_TEACHING_PREFERENCES',
          error: teachingCheck.error,
        });
        return;
      }
      const hadExistingDetails = Boolean(
        pref.teachingPreferences?.additionalDetails &&
          pref.teachingPreferences.additionalDetails !==
            teachingCheck.value.additionalDetails
      );
      const existingReview =
        pref.teachingPreferences?.reviewStatus === 'reviewed' && hadExistingDetails
          ? 'pending_review'
          : pref.teachingPreferences?.reviewStatus || 'none';
      const hasNewData =
        teachingCheck.value.subjects.length > 0 ||
        teachingCheck.value.classGroups.length > 0 ||
        Boolean(teachingCheck.value.experienceLevel) ||
        teachingCheck.value.preferredLanguages.length > 0 ||
        Boolean(teachingCheck.value.additionalDetails);

      if (hasEducation || (teachingProvided && hasNewData)) {
        pref.teachingPreferences = {
          ...teachingCheck.value,
          selfDeclared: true,
          reviewStatus: existingReview,
          updatedAt: new Date(),
        };
        if (teachingProvided) {
          updatedFields.push('teachingPreferences');
        }
      }
    }
  }

  if ('skills' in payload) {
    pref.skills = normalizeStringList(payload.skills, {maxItems: 30, maxLength: 50});
    updatedFields.push('skills');
  }

  if ('qualifications' in payload) {
    pref.qualifications = normalizeStringList(payload.qualifications, {
      maxItems: 20,
      maxLength: 80,
    });
    updatedFields.push('qualifications');
  }

  if ('preferredLocations' in payload) {
    pref.preferredLocations = normalizeStringList(payload.preferredLocations, {
      maxItems: 15,
      maxLength: 100,
    });
    updatedFields.push('preferredLocations');
  }

  if ('preferredDays' in payload) {
    pref.preferredDays = validateEnumArray(
      payload.preferredDays,
      DAYS_OF_WEEK,
      'preferredDays'
    );
    updatedFields.push('preferredDays');
  }

  if ('preferredTimings' in payload) {
    pref.preferredTimings = validateEnumArray(
      payload.preferredTimings,
      TIMING_SLOTS,
      'preferredTimings'
    );
    updatedFields.push('preferredTimings');
  }

  if ('weeklyAvailability' in payload) {
    const availCheck = validateWeeklyAvailabilityInput(payload.weeklyAvailability, {
      required: false,
    });
    if (!availCheck.ok) {
      res.status(400).json({
        success: false,
        code: 'INVALID_WEEKLY_AVAILABILITY',
        error: availCheck.error,
      });
      return;
    }
    pref.weeklyAvailability = availCheck.value;
    // Keep legacy preferredDays/preferredTimings loosely synced for backward compatibility
    if (availCheck.value.days.length > 0) {
      pref.preferredDays = availCheck.value.days.map((d) => d.dayOfWeek) as DayOfWeek[];
      const slotSet = new Set<TimingSlot>();
      for (const d of availCheck.value.days) {
        if (d.morning) slotSet.add('morning');
        if (d.afternoon) slotSet.add('afternoon');
        if (d.evening) slotSet.add('evening');
      }
      if (slotSet.size > 0) pref.preferredTimings = Array.from(slotSet);
    }
    updatedFields.push('weeklyAvailability');
  }

  if ('volunteeringMode' in payload) {
    const modeRaw = optionalPlainString(payload.volunteeringMode).toLowerCase();
    if (!(VOLUNTEERING_MODES as readonly string[]).includes(modeRaw)) {
      res.status(400).json({
        success: false,
        error: `volunteeringMode must be one of: ${VOLUNTEERING_MODES.join(', ')}.`,
      });
      return;
    }
    pref.volunteeringMode = modeRaw as VolunteeringMode;
    updatedFields.push('volunteeringMode');
  }

  if ('allowMaybeReminders' in payload) {
    if (typeof payload.allowMaybeReminders !== 'boolean') {
      res.status(400).json({
        success: false,
        error: 'allowMaybeReminders must be a boolean.',
      });
      return;
    }
    pref.allowMaybeReminders = payload.allowMaybeReminders;
    updatedFields.push('allowMaybeReminders');
  }

  if ('notificationPreferences' in payload) {
    const np = payload.notificationPreferences;
    if (!np || typeof np !== 'object' || Array.isArray(np)) {
      res.status(400).json({
        success: false,
        error: 'notificationPreferences must be an object.',
      });
      return;
    }
    const npObj = np as Record<string, unknown>;
    const currentNp = pref.notificationPreferences || {
      frequency: 'immediate' as NotificationFrequency,
      pausePromotional: false,
      emailEnabled: true,
      quietHours: {...DEFAULT_QUIET_HOURS},
    };

    if ('frequency' in npObj) {
      const freq = optionalPlainString(npObj.frequency).toLowerCase();
      if (!(NOTIFICATION_FREQUENCIES as readonly string[]).includes(freq)) {
        res.status(400).json({
          success: false,
          error: `notificationPreferences.frequency must be one of: ${NOTIFICATION_FREQUENCIES.join(', ')}.`,
        });
        return;
      }
      currentNp.frequency = freq as NotificationFrequency;
    }
    if ('pausePromotional' in npObj) {
      if (typeof npObj.pausePromotional !== 'boolean') {
        res.status(400).json({
          success: false,
          error: 'notificationPreferences.pausePromotional must be a boolean.',
        });
        return;
      }
      currentNp.pausePromotional = npObj.pausePromotional;
    }
    if ('emailEnabled' in npObj) {
      if (typeof npObj.emailEnabled !== 'boolean') {
        res.status(400).json({
          success: false,
          error: 'notificationPreferences.emailEnabled must be a boolean.',
        });
        return;
      }
      currentNp.emailEnabled = npObj.emailEnabled;
    }
    if ('opportunityNotificationsEnabled' in npObj) {
      if (typeof npObj.opportunityNotificationsEnabled !== 'boolean') {
        res.status(400).json({
          success: false,
          error: 'notificationPreferences.opportunityNotificationsEnabled must be a boolean.',
        });
        return;
      }
      currentNp.opportunityNotificationsEnabled = npObj.opportunityNotificationsEnabled;
    }
    if ('quietHours' in npObj) {
      const qh = npObj.quietHours;
      if (!qh || typeof qh !== 'object' || Array.isArray(qh)) {
        res.status(400).json({
          success: false,
          error: 'notificationPreferences.quietHours must be an object.',
        });
        return;
      }
      const qhObj = qh as Record<string, unknown>;
      const nextQh = {
        enabled:
          'enabled' in qhObj
            ? Boolean(qhObj.enabled)
            : Boolean(currentNp.quietHours?.enabled),
        startHour:
          'startHour' in qhObj
            ? Number(qhObj.startHour)
            : currentNp.quietHours?.startHour ?? DEFAULT_QUIET_HOURS.startHour,
        endHour:
          'endHour' in qhObj
            ? Number(qhObj.endHour)
            : currentNp.quietHours?.endHour ?? DEFAULT_QUIET_HOURS.endHour,
        timezone:
          'timezone' in qhObj
            ? optionalPlainString(qhObj.timezone) || 'UTC'
            : currentNp.quietHours?.timezone || 'UTC',
      };
      const qhCheck = validateQuietHoursConfig(nextQh);
      if (!qhCheck.valid) {
        res.status(400).json({success: false, error: qhCheck.error});
        return;
      }
      currentNp.quietHours = nextQh;
    }
    pref.notificationPreferences = currentNp;
    updatedFields.push('notificationPreferences');
  }

  // Privacy-preserving coarse location updates (city, area, pincode, max travel distance)
  if ('homeCity' in body) {
    pref.homeCity = optionalPlainString(body.homeCity).slice(0, 80);
    updatedFields.push('homeCity');
  }
  if ('homeArea' in body) {
    pref.homeArea = optionalPlainString(body.homeArea).slice(0, 100);
    updatedFields.push('homeArea');
  }
  if ('homePincode' in body) {
    const rawPin = optionalPlainString(body.homePincode).replace(/\D/g, '');
    if (rawPin && rawPin.length !== 6) {
      res.status(400).json({
        success: false,
        error: 'homePincode must be a valid 6-digit pincode (or empty to clear).',
      });
      return;
    }
    pref.homePincode = rawPin;
    updatedFields.push('homePincode');
  }
  if ('maxTravelDistanceKm' in body) {
    if (body.maxTravelDistanceKm === null || body.maxTravelDistanceKm === '') {
      pref.maxTravelDistanceKm = null;
    } else {
      const dist = Number(body.maxTravelDistanceKm);
      if (!Number.isFinite(dist) || dist < 1 || dist > 500) {
        res.status(400).json({
          success: false,
          error: 'maxTravelDistanceKm must be between 1 and 500 km (or null to clear).',
        });
        return;
      }
      pref.maxTravelDistanceKm = Math.round(dist);
    }
    updatedFields.push('maxTravelDistanceKm');
  }

  if (updatedFields.length === 0) {
    res.status(400).json({
      success: false,
      error: 'Provide at least one preference field to update.',
    });
    return;
  }

  await pref.validate();
  await pref.save();

  await AuditLog.create({
    actorUserId: user._id,
    actorRole: 'student',
    action: 'STUDENT_PREFERENCES_UPDATED',
    targetUserId: user._id,
    details: {updatedFields},
    ipAddress: req.ip || '',
  });

  // Immediately refresh recommendation cache without dispatching invitations/notifications
  await recomputeRecommendationsForStudent(user._id).catch(() => undefined);

  const profile = await StudentProfile.findOne({userId: user._id})
    .select('skills')
    .lean();

  res.status(200).json({
    success: true,
    message: 'Student interest and notification preferences updated.',
    ...serializePreferenceResponse(
      pref as unknown as Parameters<typeof serializePreferenceResponse>[0],
      profile?.skills || []
    ),
  });
}

export async function resetStudentPreferences(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const clearLearnedAffinities =
    req.body?.clearLearnedAffinities !== false;

  const now = new Date();
  let pref = await StudentPreference.findOne({studentUserId: user._id});
  if (!pref) {
    pref = new StudentPreference({studentUserId: user._id});
  }

  pref.preferredCategories = [];
  pref.skills = [];
  pref.qualifications = [];
  pref.preferredLocations = [];
  pref.preferredDays = [];
  pref.preferredTimings = [];
  pref.volunteeringMode = 'both';
  pref.allowMaybeReminders = true;
  pref.homeCity = '';
  pref.homeArea = '';
  pref.homePincode = '';
  pref.maxTravelDistanceKm = null;
  pref.notificationPreferences = {
    frequency: 'immediate',
    pausePromotional: false,
    emailEnabled: true,
    quietHours: {...DEFAULT_QUIET_HOURS},
  };
  if (clearLearnedAffinities) {
    pref.categoryAffinities = new Map<string, number>();
  }
  pref.resetAt = now;

  await pref.validate();
  await pref.save();

  await AuditLog.create({
    actorUserId: user._id,
    actorRole: 'student',
    action: 'STUDENT_PREFERENCES_RESET',
    targetUserId: user._id,
    details: {clearLearnedAffinities},
    ipAddress: req.ip || '',
  });

  await recomputeRecommendationsForStudent(user._id, {now}).catch(() => undefined);

  const profile = await StudentProfile.findOne({userId: user._id})
    .select('skills')
    .lean();

  res.status(200).json({
    success: true,
    message: 'Student preferences have been reset to defaults.',
    ...serializePreferenceResponse(
      pref as unknown as Parameters<typeof serializePreferenceResponse>[0],
      profile?.skills || []
    ),
  });
}

export async function listStudentRecommendations(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const {page, limit, skip} = parsePagination(req.query as Record<string, unknown>);
  const minScoreRaw = optionalPlainString(req.query?.minScore);
  const categoryParam = optionalPlainString(req.query?.category);
  const refreshRequested = optionalPlainString(req.query?.refresh) === 'true';
  const now = new Date();

  let minScore = 0;
  if (minScoreRaw) {
    const parsed = Number(minScoreRaw);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
      res.status(400).json({
        success: false,
        error: 'minScore query parameter must be between 0 and 100.',
      });
      return;
    }
    minScore = parsed;
  }

  // Recompute automatically when explicitly requested or when no cache exists yet
  const cachedCount = await StudentRecommendation.countDocuments({
    studentUserId: user._id,
  });
  if (refreshRequested || cachedCount === 0) {
    await recomputeRecommendationsForStudent(user._id, {now});
  }

  // Exclude events where student already has an active or rejected registration
  const existingRegs = await Registration.find({
    studentUserId: user._id,
    status: {$in: [...ACTIVE_REGISTRATION_STATUSES, 'rejected'] as unknown as string[]},
  } as Record<string, unknown>)
    .select('eventId')
    .lean();
  const excludedEventIds = existingRegs.map((r) => r.eventId);

  const eventFilter: Record<string, unknown> = {
    status: 'published',
    registrationDeadline: {$gte: now},
    endDate: {$gt: now},
    $expr: {$lt: ['$registeredCount', '$maxVolunteers']},
  };
  if (excludedEventIds.length > 0) {
    eventFilter._id = {$nin: excludedEventIds};
  }
  if (categoryParam) {
    const canonical = normalizeCategoryName(categoryParam);
    eventFilter.category = canonical
      ? new RegExp(`^${canonical.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i')
      : new RegExp(`^${categoryParam.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
  }

  const eligibleOpenEvents = await Event.find(eventFilter).select('_id').lean();
  const eligibleOpenIds = eligibleOpenEvents.map((e) => e._id);

  if (eligibleOpenIds.length === 0) {
    res.status(200).json({
      success: true,
      recommendations: [],
      pagination: {page, limit, total: 0, totalPages: 1},
    });
    return;
  }

  const recFilter: Record<string, unknown> = {
    studentUserId: user._id,
    eventId: {$in: eligibleOpenIds},
    eligibilityPassed: true,
    isDismissed: false,
    score: {$gte: minScore},
  };

  const [total, rawRecs] = await Promise.all([
    StudentRecommendation.countDocuments(recFilter),
    StudentRecommendation.find(recFilter)
      .sort({score: -1, computedAt: -1})
      .skip(skip)
      .limit(limit)
      .lean(),
  ]);

  const enriched = await enrichRecommendedEvents(
    rawRecs as Parameters<typeof enrichRecommendedEvents>[0],
    now
  );

  res.status(200).json({
    success: true,
    recommendations: enriched,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  });
}

// ============================================================================
// Phase 4: Shared Ownership Helper
// ============================================================================

async function loadOwnedEventForEngagement(
  eventId: string,
  ngoUserId: mongoose.Types.ObjectId
): Promise<IEvent> {
  if (!mongoose.isValidObjectId(eventId)) {
    const err = new Error('Invalid event ID.') as Error & {statusCode?: number};
    err.statusCode = 400;
    throw err;
  }
  const event = await Event.findById(eventId);
  if (!event) {
    const err = new Error('Event not found.') as Error & {statusCode?: number};
    err.statusCode = 404;
    throw err;
  }
  if (String(event.ngoUserId) !== String(ngoUserId)) {
    const err = new Error('Forbidden: you do not own this event.') as Error & {
      statusCode?: number;
    };
    err.statusCode = 403;
    throw err;
  }
  return event;
}

// ============================================================================
// Phase 4: Student Invitations, Responses, Engagement History & Waitlist Offer
// ============================================================================

export async function listStudentInvitations(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const {page, limit, skip} = parsePagination(req.query as Record<string, unknown>);
  const statusParam = optionalPlainString(req.query?.status).toLowerCase();

  const filter: Record<string, unknown> = {studentUserId: user._id};
  if (statusParam) {
    if (!(INVITATION_STATUSES as readonly string[]).includes(statusParam)) {
      res.status(400).json({
        success: false,
        error: `Invalid status filter. Allowed: ${INVITATION_STATUSES.join(', ')}.`,
      });
      return;
    }
    filter.status = statusParam;
  }

  const [total, invitations] = await Promise.all([
    EventInvitation.countDocuments(filter),
    EventInvitation.find(filter)
      .sort({invitedAt: -1, createdAt: -1})
      .skip(skip)
      .limit(limit)
      .lean(),
  ]);

  const eventIds = [...new Set(invitations.map((inv) => String(inv.eventId)))];
  const ngoIds = [...new Set(invitations.map((inv) => String(inv.ngoUserId)))];
  const invitationIds = invitations.map((inv) => inv._id);

  const [events, ngoProfiles, responses, registrations] = await Promise.all([
    eventIds.length > 0
      ? Event.find({_id: {$in: eventIds}})
          .select(
            'title description category location isRemote startDate endDate registrationDeadline maxVolunteers minVolunteers registeredCount status timingSlot creditAwardMode creditsOffered waitlistEnabled'
          )
          .lean()
      : [],
    ngoIds.length > 0
      ? NgoProfile.find({userId: {$in: ngoIds}})
          .select('userId organizationName organizationType city state')
          .lean()
      : [],
    invitationIds.length > 0
      ? EventResponse.find({invitationId: {$in: invitationIds}}).lean()
      : [],
    eventIds.length > 0
      ? Registration.find({
          studentUserId: user._id,
          eventId: {$in: eventIds},
        } as Record<string, unknown>)
          .select('eventId status waitlistPosition seatOfferExpiresAt')
          .lean()
      : [],
  ]);

  const eventMap = new Map(events.map((e) => [String(e._id), e]));
  const ngoMap = new Map(ngoProfiles.map((n) => [String(n.userId), n]));
  const responseMap = new Map(responses.map((r) => [String(r.invitationId), r]));
  const regMap = new Map(registrations.map((r) => [String(r.eventId), r]));

  const items = invitations.map((inv) => {
    const ev = eventMap.get(String(inv.eventId)) || null;
    const ngo = ngoMap.get(String(inv.ngoUserId)) || null;
    const resp = responseMap.get(String(inv._id)) || null;
    const reg = regMap.get(String(inv.eventId)) || null;

    return {
      ...inv,
      event: ev
        ? {
            ...ev,
            spotsRemaining: Math.max(0, ev.maxVolunteers - ev.registeredCount),
            isFull: ev.registeredCount >= ev.maxVolunteers,
          }
        : null,
      ngo: ngo
        ? {
            organizationName: ngo.organizationName,
            organizationType: ngo.organizationType,
            city: ngo.city,
            state: ngo.state,
          }
        : null,
      myResponse: resp
        ? {
            response: resp.response,
            declineReason: resp.declineReason || '',
            declineNote: resp.declineNote || '',
            reminderRequested: Boolean(resp.reminderRequested),
            respondedAt: resp.respondedAt,
            historyCount: Array.isArray(resp.history) ? resp.history.length : 0,
          }
        : null,
      registration: reg
        ? {
            _id: reg._id,
            status: reg.status,
            waitlistPosition: reg.waitlistPosition ?? null,
            seatOfferExpiresAt: reg.seatOfferExpiresAt ?? null,
          }
        : null,
    };
  });

  res.status(200).json({
    success: true,
    invitations: items,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  });
}

export async function respondToInvitation(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    res.status(400).json({
      success: false,
      error: 'Request body must be a JSON object.',
    });
    return;
  }

  const payload = body as Record<string, unknown>;
  const response = assertPlainString(
    payload.response,
    'response'
  ).toLowerCase() as InvitationResponseOption;
  const declineReason = optionalPlainString(payload.declineReason);
  const declineNote = optionalPlainString(payload.declineNote);
  const reminderRequested = payload.reminderRequested === true;

  const result = await recordInvitationResponse({
    invitationId: req.params.invitationId,
    studentUserId: user._id,
    response,
    declineReason,
    declineNote,
    reminderRequested,
    ipAddress: req.ip || '',
  });

  res.status(200).json({
    success: true,
    message: `Invitation response recorded as '${result.eventResponse.response}'.`,
    invitation: result.invitation,
    response: result.eventResponse,
    nextStep: result.nextStep || null,
  });
}

export async function getStudentEngagementHistory(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const {page, limit, skip} = parsePagination(req.query as Record<string, unknown>);

  const [totalResponses, responses, approvedRegs] = await Promise.all([
    EventResponse.countDocuments({studentUserId: user._id}),
    EventResponse.find({studentUserId: user._id})
      .sort({respondedAt: -1, updatedAt: -1})
      .skip(skip)
      .limit(limit)
      .lean(),
    Registration.find({
      studentUserId: user._id,
      status: {$in: [...APPROVED_REGISTRATION_STATUSES] as unknown as string[]},
    } as Record<string, unknown>)
      .sort({registeredAt: -1})
      .limit(50)
      .lean(),
  ]);

  const allEventIds = [
    ...new Set([
      ...responses.map((r) => String(r.eventId)),
      ...approvedRegs.map((r) => String(r.eventId)),
    ]),
  ];

  const events =
    allEventIds.length > 0
      ? await Event.find({_id: {$in: allEventIds}})
          .select('title category location isRemote startDate endDate status')
          .lean()
      : [];
  const eventMap = new Map(events.map((e) => [String(e._id), e]));

  const completedVolunteering = approvedRegs
    .map((reg) => ({
      registrationId: reg._id,
      status: reg.status,
      registeredAt: reg.registeredAt,
      event: eventMap.get(String(reg.eventId)) || null,
    }))
    .filter((item) => item.event && item.event.status === 'completed');

  const responseItems = responses.map((resp) => ({
    ...resp,
    event: eventMap.get(String(resp.eventId)) || null,
  }));

  res.status(200).json({
    success: true,
    responses: responseItems,
    completedVolunteering,
    pagination: {
      page,
      limit,
      total: totalResponses,
      totalPages: Math.max(1, Math.ceil(totalResponses / limit)),
    },
  });
}

export async function acceptStudentWaitlistOffer(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const result = await acceptWaitlistSeatOffer({
    registrationId: req.params.registrationId,
    studentUserId: user._id,
    ipAddress: req.ip || '',
  });

  res.status(200).json({
    success: true,
    message: 'Waitlist seat offer accepted. Your volunteer seat is now approved.',
    registration: result.registration,
    registeredCount: result.registeredCount,
  });
}

// ============================================================================
// Phase 4: NGO Event Invitations, Shortage Management, Waitlist & Updates
// (Strictly scoped to NGO-owned events; NEVER exposes private student preferences)
// ============================================================================

export async function listNgoEventInvitations(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
  const event = await loadOwnedEventForEngagement(req.params.eventId, ngoUser._id);
  const {page, limit, skip} = parsePagination(req.query as Record<string, unknown>);
  const statusParam = optionalPlainString(req.query?.status).toLowerCase();

  const filter: Record<string, unknown> = {eventId: event._id};
  if (statusParam) {
    if (!(INVITATION_STATUSES as readonly string[]).includes(statusParam)) {
      res.status(400).json({
        success: false,
        error: `Invalid status filter. Allowed: ${INVITATION_STATUSES.join(', ')}.`,
      });
      return;
    }
    filter.status = statusParam;
  }

  const [total, pagedInvitations, allInvitations, allResponses] = await Promise.all([
    EventInvitation.countDocuments(filter),
    EventInvitation.find(filter)
      .sort({matchScore: -1, invitedAt: -1})
      .skip(skip)
      .limit(limit)
      .lean(),
    EventInvitation.find({eventId: event._id}).select('status').lean(),
    EventResponse.find({eventId: event._id})
      .select('invitationId response declineReason reminderRequested respondedAt')
      .lean(),
  ]);

  const studentIds = pagedInvitations.map((inv) => inv.studentUserId);
  const [profiles, users] = await Promise.all([
    studentIds.length > 0
      ? StudentProfile.find({userId: {$in: studentIds}})
          .select('userId fullName institution department yearOfStudy skills totalCredits')
          .lean()
      : [],
    studentIds.length > 0
      ? User.find({_id: {$in: studentIds}}).select('uniquePlatformId').lean()
      : [],
  ]);

  const profileMap = new Map(profiles.map((p) => [String(p.userId), p]));
  const userMap = new Map(users.map((u) => [String(u._id), u]));
  const responseByInvite = new Map(
    allResponses.map((r) => [String(r.invitationId), r])
  );

  const statusCounts = {
    total: allInvitations.length,
    unanswered: 0,
    yes: 0,
    no: 0,
    maybe: 0,
    expired: 0,
  };
  for (const inv of allInvitations) {
    if (inv.status in statusCounts) {
      statusCounts[inv.status as keyof typeof statusCounts] += 1;
    }
  }

  const declineReasonCounts: Record<string, number> = {};
  for (const resp of allResponses) {
    if (resp.response === 'no' && resp.declineReason) {
      declineReasonCounts[resp.declineReason] =
        (declineReasonCounts[resp.declineReason] || 0) + 1;
    }
  }

  const items = pagedInvitations.map((inv) => {
    const profile = profileMap.get(String(inv.studentUserId)) || null;
    const u = userMap.get(String(inv.studentUserId)) || null;
    const resp = responseByInvite.get(String(inv._id)) || null;
    return {
      _id: inv._id,
      eventId: inv.eventId,
      matchScore: inv.matchScore,
      matchReasons: inv.matchReasons,
      status: inv.status,
      round: inv.round,
      source: inv.source,
      invitedAt: inv.invitedAt,
      respondedAt: inv.respondedAt || null,
      expiresAt: inv.expiresAt || null,
      responseSummary: resp
        ? {
            response: resp.response,
            declineReason: resp.declineReason || '',
            reminderRequested: Boolean(resp.reminderRequested),
            respondedAt: resp.respondedAt,
          }
        : null,
      // Privacy guard: only basic volunteer profile & platform ID (never private preferences or history)
      volunteer: profile
        ? {
            studentUserId: inv.studentUserId,
            uniquePlatformId: u?.uniquePlatformId || null,
            fullName: profile.fullName,
            institution: profile.institution,
            department: profile.department,
            yearOfStudy: profile.yearOfStudy,
            skills: profile.skills,
            totalCredits: profile.totalCredits,
          }
        : null,
    };
  });

  res.status(200).json({
    success: true,
    summary: {
      statusCounts,
      declineReasonCounts,
      declineReasonLabels: DECLINE_REASON_LABELS,
    },
    invitations: items,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  });
}

export async function getNgoEventShortage(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const event = await loadOwnedEventForEngagement(req.params.eventId, req.authUser!._id);
  const report = await computeEventShortageReport(event);
  res.status(200).json({
    success: true,
    shortage: report,
  });
}

export async function sendNgoTargetedInvitations(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
  const event = await loadOwnedEventForEngagement(req.params.eventId, ngoUser._id);

  if (event.status !== 'published') {
    res.status(400).json({
      success: false,
      error: `Targeted invitations can only be sent for published events (current status: '${event.status}').`,
    });
    return;
  }

  let limit: number | undefined;
  if (req.body?.limit !== undefined && req.body?.limit !== null && req.body?.limit !== '') {
    const parsed = Number(req.body.limit);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 200) {
      res.status(400).json({
        success: false,
        error: 'limit must be an integer between 1 and 200.',
      });
      return;
    }
    limit = parsed;
  }

  const result = await generateInvitationsForEvent({
    event,
    source: 'shortage_followup',
    limit,
  });

  if (event.registeredCount < event.maxVolunteers) {
    event.isRecruitingShortage = true;
    await event.save();
  }

  await AuditLog.create({
    actorUserId: ngoUser._id,
    actorRole: 'ngo',
    action: 'SHORTAGE_INVITATIONS_SENT',
    targetUserId: ngoUser._id,
    details: {
      eventId: String(event._id),
      round: result.round,
      invitedCount: result.invitedCount,
      skippedDuplicateCount: result.skippedDuplicateCount,
    },
    ipAddress: req.ip || '',
  });

  res.status(200).json({
    success: true,
    message: `Shortage recruitment round ${result.round} completed (${result.invitedCount} new invitation(s) created).`,
    round: result.round,
    source: result.source,
    invitedCount: result.invitedCount,
    skippedDuplicateCount: result.skippedDuplicateCount,
  });
}

export async function extendNgoEventDeadline(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
  const event = await loadOwnedEventForEngagement(req.params.eventId, ngoUser._id);

  if (event.status === 'completed' || event.status === 'cancelled') {
    res.status(400).json({
      success: false,
      error: `Cannot extend deadline for an event in '${event.status}' status.`,
    });
    return;
  }

  const rawDeadline = assertPlainString(
    req.body?.registrationDeadline,
    'registrationDeadline'
  );
  const nextDeadline = new Date(rawDeadline);
  if (Number.isNaN(nextDeadline.getTime())) {
    res.status(400).json({
      success: false,
      error: 'registrationDeadline must be a valid ISO date.',
    });
    return;
  }

  const previousDeadline = new Date(
    event.extendedApplicationCloseAt ||
      event.applicationCloseAt ||
      event.registrationDeadline
  );
  if (nextDeadline.getTime() <= previousDeadline.getTime()) {
    res.status(400).json({
      success: false,
      error: 'New registrationDeadline must be later than the current deadline.',
    });
    return;
  }

  // All newly created & newly published events are always persisted as 'enforced'.
  // Historical pre-policy events may have 'legacy' or unset applicationScheduleMode.
  const isLegacyEvent = event.applicationScheduleMode !== 'enforced';
  if (!isLegacyEvent) {
    if ((event.extensionCount || 0) >= 1) {
      res.status(403).json({
        success: false,
        code: 'EXTENSION_LIMIT_REACHED',
        error:
          'The application deadline can only be extended once by 2 calendar days. No further extensions are permitted.',
      });
      return;
    }

    const tz = normalizeEventTimezone(event.eventTimezone);
    const maxAllowed = addCalendarDaysInTimezone(
      new Date(Math.max(previousDeadline.getTime(), Date.now())),
      OFFLINE_EXTENSION_DAYS,
      tz
    );
    // Allow sub-second ms remainder since timezone wall-clock calculation truncates to whole seconds
    if (nextDeadline.getTime() > maxAllowed.getTime() + 999) {
      res.status(400).json({
        success: false,
        code: 'STRICT_EXTENSION_LIMIT',
        maxAllowedDeadline: maxAllowed,
        error: `Applications can only be extended once by up to ${OFFLINE_EXTENSION_DAYS} calendar days (${tz}), ending no later than ${maxAllowed.toUTCString()}.`,
      });
      return;
    }

    if (nextDeadline.getTime() > new Date(event.startDate).getTime()) {
      res.status(400).json({
        success: false,
        code: 'BEYOND_EVENT_DATE',
        error: 'Cannot extend the application deadline beyond the scheduled event start date.',
      });
      return;
    }

    if (!event.originalApplicationCloseAt) {
      event.originalApplicationCloseAt = new Date(
        event.applicationCloseAt || event.registrationDeadline
      );
    }
    event.extendedApplicationCloseAt = nextDeadline;
    event.applicationCloseAt = nextDeadline;
    event.extensionCount = (event.extensionCount || 0) + 1;
    event.lastExtendedAt = new Date();
    event.recruitmentStatus = 'extended';
  }

  if (nextDeadline.getTime() > new Date(event.endDate).getTime()) {
    res.status(400).json({
      success: false,
      error: 'registrationDeadline cannot be after the event end date.',
    });
    return;
  }

  event.registrationDeadline = nextDeadline;
  await event.validate();
  await event.save();

  const affectedCount = await Registration.countDocuments({
    eventId: event._id,
    status: {$in: [...ACTIVE_REGISTRATION_STATUSES] as unknown as string[]},
  } as Record<string, unknown>);

  await recordEventUpdate({
    eventId: event._id,
    ngoUserId: ngoUser._id,
    changeType: 'deadline_extended',
    summary: `Registration deadline extended to ${nextDeadline.toISOString()}.`,
    previousValues: {registrationDeadline: previousDeadline.toISOString()},
    newValues: {registrationDeadline: nextDeadline.toISOString()},
    affectedCount,
  });

  await notifyEventUpdate({
    event,
    changeType: 'deadline_extended',
    summary: `Registration deadline for '${event.title}' was extended to ${nextDeadline.toUTCString()}.`,
    previousValues: {registrationDeadline: previousDeadline.toISOString()},
    newValues: {registrationDeadline: nextDeadline.toISOString()},
  }).catch(() => undefined);

  await AuditLog.create({
    actorUserId: ngoUser._id,
    actorRole: 'ngo',
    action: 'EVENT_DEADLINE_EXTENDED',
    targetUserId: ngoUser._id,
    details: {
      eventId: String(event._id),
      previousDeadline: previousDeadline.toISOString(),
      newDeadline: nextDeadline.toISOString(),
    },
    ipAddress: req.ip || '',
  });

  res.status(200).json({
    success: true,
    message: 'Event registration deadline extended.',
    event,
  });
}

export async function adjustNgoEventCapacity(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
  const event = await loadOwnedEventForEngagement(req.params.eventId, ngoUser._id);

  if (event.status === 'completed' || event.status === 'cancelled') {
    res.status(400).json({
      success: false,
      error: `Cannot adjust capacity for an event in '${event.status}' status.`,
    });
    return;
  }

  const body = (req.body || {}) as Record<string, unknown>;
  const hasMax = 'maxVolunteers' in body;
  const hasMin = 'minVolunteers' in body;
  if (!hasMax && !hasMin) {
    res.status(400).json({
      success: false,
      error: 'Provide maxVolunteers and/or minVolunteers to adjust.',
    });
    return;
  }

  const prevMax = event.maxVolunteers;
  const prevMin = event.minVolunteers ?? null;

  if (hasMax) {
    const nextMax = Number(body.maxVolunteers);
    if (!Number.isInteger(nextMax) || nextMax < 1 || nextMax > 5000) {
      res.status(400).json({
        success: false,
        error: 'maxVolunteers must be an integer between 1 and 5000.',
      });
      return;
    }
    if (nextMax < event.registeredCount) {
      res.status(400).json({
        success: false,
        error: `maxVolunteers cannot be reduced below current approved volunteer count (${event.registeredCount}).`,
      });
      return;
    }
    event.maxVolunteers = nextMax;
  }

  if (hasMin) {
    if (body.minVolunteers === null || body.minVolunteers === '') {
      event.minVolunteers = null;
    } else {
      const nextMin = Number(body.minVolunteers);
      if (!Number.isInteger(nextMin) || nextMin < 1 || nextMin > 5000) {
        res.status(400).json({
          success: false,
          error: 'minVolunteers must be an integer between 1 and 5000, or null.',
        });
        return;
      }
      event.minVolunteers = nextMin;
    }
  }

  if (
    typeof event.minVolunteers === 'number' &&
    event.minVolunteers > event.maxVolunteers
  ) {
    res.status(400).json({
      success: false,
      error: 'minVolunteers cannot exceed maxVolunteers.',
    });
    return;
  }

  await event.validate();
  await event.save();

  const affectedCount = await Registration.countDocuments({
    eventId: event._id,
    status: {$in: [...ACTIVE_REGISTRATION_STATUSES] as unknown as string[]},
  } as Record<string, unknown>);

  await recordEventUpdate({
    eventId: event._id,
    ngoUserId: ngoUser._id,
    changeType: 'capacity_adjusted',
    summary: `Capacity updated from ${prevMax} to ${event.maxVolunteers} volunteer(s).`,
    previousValues: {maxVolunteers: prevMax, minVolunteers: prevMin},
    newValues: {maxVolunteers: event.maxVolunteers, minVolunteers: event.minVolunteers ?? null},
    affectedCount,
  });

  await notifyEventUpdate({
    event,
    changeType: 'capacity_adjusted',
    summary: `Volunteer capacity for '${event.title}' was updated from ${prevMax} to ${event.maxVolunteers}.`,
    previousValues: {maxVolunteers: prevMax, minVolunteers: prevMin},
    newValues: {maxVolunteers: event.maxVolunteers, minVolunteers: event.minVolunteers ?? null},
  }).catch(() => undefined);

  await AuditLog.create({
    actorUserId: ngoUser._id,
    actorRole: 'ngo',
    action: 'EVENT_CAPACITY_ADJUSTED',
    targetUserId: ngoUser._id,
    details: {
      eventId: String(event._id),
      previousMaxVolunteers: prevMax,
      newMaxVolunteers: event.maxVolunteers,
      previousMinVolunteers: prevMin,
      newMinVolunteers: event.minVolunteers ?? null,
    },
    ipAddress: req.ip || '',
  });

  let waitlistOffer = null;
  if (event.maxVolunteers > prevMax) {
    try {
      const promoted = await offerNextWaitlistedSeat({eventId: event._id});
      waitlistOffer = promoted.offeredRegistration;
    } catch {
      waitlistOffer = null;
    }
  }

  res.status(200).json({
    success: true,
    message: 'Event volunteer capacity updated.',
    event,
    waitlistOffer,
  });
}

export async function listNgoEventWaitlist(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const event = await loadOwnedEventForEngagement(req.params.eventId, req.authUser!._id);
  const {page, limit, skip} = parsePagination(req.query as Record<string, unknown>);
  const now = new Date();

  const filter: Record<string, unknown> = {eventId: event._id, status: 'waitlisted'};
  const [total, waitlisted] = await Promise.all([
    Registration.countDocuments(filter),
    Registration.find(filter)
      .sort({waitlistPosition: 1, waitlistedAt: 1, createdAt: 1})
      .skip(skip)
      .limit(limit)
      .lean(),
  ]);

  const studentIds = waitlisted.map((r) => r.studentUserId);
  const [profiles, users] = await Promise.all([
    studentIds.length > 0
      ? StudentProfile.find({userId: {$in: studentIds}})
          .select('userId fullName institution department yearOfStudy skills totalCredits')
          .lean()
      : [],
    studentIds.length > 0
      ? User.find({_id: {$in: studentIds}}).select('uniquePlatformId').lean()
      : [],
  ]);

  const profileMap = new Map(profiles.map((p) => [String(p.userId), p]));
  const userMap = new Map(users.map((u) => [String(u._id), u]));

  const items = waitlisted.map((reg) => {
    const profile = profileMap.get(String(reg.studentUserId)) || null;
    const u = userMap.get(String(reg.studentUserId)) || null;
    const hasOffer = Boolean(reg.seatOfferedAt && reg.seatOfferExpiresAt);
    const offerActive =
      hasOffer &&
      new Date(reg.seatOfferExpiresAt as Date).getTime() >= now.getTime();
    const offerExpired =
      hasOffer &&
      new Date(reg.seatOfferExpiresAt as Date).getTime() < now.getTime();

    return {
      _id: reg._id,
      waitlistPosition: reg.waitlistPosition ?? null,
      waitlistedAt: reg.waitlistedAt ?? reg.registeredAt,
      seatOfferedAt: reg.seatOfferedAt ?? null,
      seatOfferExpiresAt: reg.seatOfferExpiresAt ?? null,
      offerStatus: offerActive ? 'active' : offerExpired ? 'expired' : 'none',
      volunteer: profile
        ? {
            studentUserId: reg.studentUserId,
            uniquePlatformId: u?.uniquePlatformId || null,
            fullName: profile.fullName,
            institution: profile.institution,
            department: profile.department,
            yearOfStudy: profile.yearOfStudy,
            skills: profile.skills,
            totalCredits: profile.totalCredits,
          }
        : null,
    };
  });

  res.status(200).json({
    success: true,
    waitlist: items,
    capacity: {
      maxVolunteers: event.maxVolunteers,
      registeredCount: event.registeredCount,
      spotsRemaining: Math.max(0, event.maxVolunteers - event.registeredCount),
    },
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  });
}

export async function promoteNgoEventWaitlist(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
  const event = await loadOwnedEventForEngagement(req.params.eventId, ngoUser._id);

  if (event.status !== 'published' && event.status !== 'ongoing') {
    res.status(400).json({
      success: false,
      error: `Cannot offer waitlist seats while event status is '${event.status}'.`,
    });
    return;
  }

  let count = 1;
  if (req.body?.count !== undefined && req.body?.count !== null && req.body?.count !== '') {
    const parsed = Number(req.body.count);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 20) {
      res.status(400).json({
        success: false,
        error: 'count must be an integer between 1 and 20.',
      });
      return;
    }
    count = parsed;
  }

  let totalExpiredCleared = 0;
  const offered: unknown[] = [];
  for (let i = 0; i < count; i += 1) {
    const result = await offerNextWaitlistedSeat({eventId: event._id});
    totalExpiredCleared += result.expiredClearedCount;
    if (!result.offeredRegistration) break;
    offered.push(result.offeredRegistration);
  }

  await AuditLog.create({
    actorUserId: ngoUser._id,
    actorRole: 'ngo',
    action: 'WAITLIST_PROMOTION_TRIGGERED',
    targetUserId: ngoUser._id,
    details: {
      eventId: String(event._id),
      offeredCount: offered.length,
      expiredClearedCount: totalExpiredCleared,
    },
    ipAddress: req.ip || '',
  });

  res.status(200).json({
    success: true,
    message:
      offered.length > 0
        ? `Offered ${offered.length} available seat(s) to the next eligible waitlisted student(s).`
        : 'No new waitlist seat offers could be issued (event may be full, have active offers, or have no eligible waitlisted candidates).',
    offeredCount: offered.length,
    expiredClearedCount: totalExpiredCleared,
    offeredRegistrations: offered,
  });
}

export async function listNgoEventUpdates(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const event = await loadOwnedEventForEngagement(req.params.eventId, req.authUser!._id);
  const {page, limit, skip} = parsePagination(req.query as Record<string, unknown>);

  const filter = {eventId: event._id};
  const [total, updates] = await Promise.all([
    EventUpdate.countDocuments(filter),
    EventUpdate.find(filter)
      .sort({createdAt: -1})
      .skip(skip)
      .limit(limit)
      .lean(),
  ]);

  res.status(200).json({
    success: true,
    updates,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  });
}
