import mongoose from 'mongoose';
import {Event, type IEvent} from '../models/Event.ts';
import {EventResponse} from '../models/EventResponse.ts';
import {NgoProfile} from '../models/NgoProfile.ts';
import {Registration} from '../models/Registration.ts';
import {StudentPreference, type IStudentPreference} from '../models/StudentPreference.ts';
import {StudentProfile, type IStudentProfile} from '../models/StudentProfile.ts';
import {StudentRecommendation} from '../models/StudentRecommendation.ts';
import {User} from '../models/User.ts';
import {
  DEFAULT_MATCHING_CONFIG,
  clampCategoryAffinity,
  deriveDayOfWeekUtc,
  deriveEventTimingSlot,
  normalizeCategoryName,
  type DayOfWeek,
  type MatchingConfig,
  type TimingSlot,
  type VolunteeringMode,
} from '../utils/engagementConstants.ts';
import {ACTIVE_REGISTRATION_STATUSES} from '../utils/eventLifecycle.ts';

import {
  distanceEstimateToRatio,
  estimateApproximateDistance,
} from './locationService.ts';

export interface PreferenceSnapshot {
  preferredCategories: string[];
  skills: string[];
  qualifications: string[];
  preferredLocations: string[];
  preferredDays: DayOfWeek[];
  preferredTimings: TimingSlot[];
  volunteeringMode: VolunteeringMode;
  homeCity?: string;
  homeArea?: string;
  homePincode?: string;
  maxTravelDistanceKm?: number | null;
  categoryAffinities: Map<string, number> | Record<string, number>;
}

export interface StudentMatchHistorySignals {
  categoryCounts?: {
    yes?: Record<string, number>;
    noNotInterested?: Record<string, number>;
    completed?: Record<string, number>;
    feedbackAvg?: Record<string, number>;
  };
}

export interface EventMatchEvaluation {
  available: boolean;
  unavailableReason?: string;
  eligibilityPassed: boolean;
  ineligibilityReasons: string[];
  score: number;
  meetsThreshold: boolean;
  minMatchScore: number;
  breakdown: {
    categoryScore: number;
    skillsScore: number;
    locationScore: number;
    modeScore: number;
    scheduleScore: number;
    historyAdjustment: number;
  };
  matchReasons: string[];
}

function normalizeToken(value: unknown): string {
  return typeof value === 'string'
    ? value.trim().toLowerCase().replace(/\s+/g, ' ')
    : '';
}

function toNormalizedSet(values: unknown): Set<string> {
  if (!Array.isArray(values)) return new Set();
  const out = new Set<string>();
  for (const item of values) {
    const token = normalizeToken(item);
    if (token) out.add(token);
  }
  return out;
}

function mergeMatchingConfig(raw?: Partial<MatchingConfig> | null): MatchingConfig {
  if (!raw) return {...DEFAULT_MATCHING_CONFIG};
  return {
    categoryWeight:
      raw.categoryWeight !== undefined ? Number(raw.categoryWeight) : DEFAULT_MATCHING_CONFIG.categoryWeight,
    skillsWeight:
      raw.skillsWeight !== undefined ? Number(raw.skillsWeight) : DEFAULT_MATCHING_CONFIG.skillsWeight,
    locationWeight:
      raw.locationWeight !== undefined ? Number(raw.locationWeight) : DEFAULT_MATCHING_CONFIG.locationWeight,
    modeWeight:
      raw.modeWeight !== undefined ? Number(raw.modeWeight) : DEFAULT_MATCHING_CONFIG.modeWeight,
    scheduleWeight:
      raw.scheduleWeight !== undefined ? Number(raw.scheduleWeight) : DEFAULT_MATCHING_CONFIG.scheduleWeight,
    historyBonusMax:
      raw.historyBonusMax !== undefined ? Number(raw.historyBonusMax) : DEFAULT_MATCHING_CONFIG.historyBonusMax,
    minMatchScore:
      raw.minMatchScore !== undefined ? Number(raw.minMatchScore) : DEFAULT_MATCHING_CONFIG.minMatchScore,
  };
}

function readStoredAffinity(
  affinities: Map<string, number> | Record<string, number> | undefined,
  categoryKey: string
): number {
  if (!affinities) return 0;
  const normalizedTarget = normalizeToken(categoryKey);
  if (affinities instanceof Map) {
    for (const [k, v] of affinities.entries()) {
      if (normalizeToken(k) === normalizedTarget) {
        return clampCategoryAffinity(Number(v));
      }
    }
    return 0;
  }
  for (const [k, v] of Object.entries(affinities)) {
    if (normalizeToken(k) === normalizedTarget) {
      return clampCategoryAffinity(Number(v));
    }
  }
  return 0;
}

/**
 * Computes a soft, bounded history adjustment for a category.
 * Crucially, a single NO response (or logistical declines like date/location/skills mismatch)
 * NEVER penalizes category interest. Only >= 3 explicit 'not_interested_activity' declines
 * in the same category without offsetting positives introduce a mild downward nudge.
 */
export function computeCategoryHistoryAdjustment(params: {
  category: string;
  storedAffinity?: number;
  historySignals?: StudentMatchHistorySignals;
  maxBonus: number;
}): {adjustment: number; reason: string | null} {
  const {category, storedAffinity = 0, historySignals, maxBonus} = params;
  if (maxBonus <= 0) return {adjustment: 0, reason: null};

  const canonical = normalizeCategoryName(category) || category;
  const key = normalizeToken(canonical);
  const yesCount = Number(historySignals?.categoryCounts?.yes?.[key] || 0);
  const completedCount = Number(historySignals?.categoryCounts?.completed?.[key] || 0);
  const noNotInterestedCount = Number(
    historySignals?.categoryCounts?.noNotInterested?.[key] || 0
  );
  const feedbackAvg = Number(historySignals?.categoryCounts?.feedbackAvg?.[key] || 0);

  let rawScore = storedAffinity;
  if (completedCount > 0) rawScore += completedCount * 2.5;
  if (yesCount > 0) rawScore += Math.min(4, yesCount * 1);
  if (feedbackAvg >= 4) rawScore += 2;

  // Mild penalty ONLY after repeated (3+) explicit "not interested in this activity" declines
  if (noNotInterestedCount >= 3 && completedCount === 0 && yesCount === 0) {
    rawScore -= Math.min(3, noNotInterestedCount - 2);
  }

  if (rawScore === 0) return {adjustment: 0, reason: null};

  const bounded = Math.max(-maxBonus, Math.min(maxBonus, Math.round(rawScore * 100) / 100));
  if (bounded > 0) {
    return {
      adjustment: bounded,
      reason: `Boosted by your past interest and volunteering activity in ${canonical}`,
    };
  }
  return {
    adjustment: bounded,
    reason: `Slightly adjusted based on repeated past declines in ${canonical}`,
  };
}

export function isEventAvailableForRecommendation(
  event: Pick<
    IEvent,
    'status' | 'registrationDeadline' | 'endDate' | 'registeredCount' | 'maxVolunteers'
  >,
  now: Date
): {available: boolean; reason?: string} {
  if (event.status !== 'published') {
    return {
      available: false,
      reason: `Event status is '${event.status}' (only published events are recommended).`,
    };
  }
  if (new Date(event.registrationDeadline).getTime() < now.getTime()) {
    return {
      available: false,
      reason: 'Registration deadline has passed.',
    };
  }
  if (new Date(event.endDate).getTime() <= now.getTime()) {
    return {
      available: false,
      reason: 'Event has already ended.',
    };
  }
  if (Number(event.registeredCount || 0) >= Number(event.maxVolunteers || 0)) {
    return {
      available: false,
      reason: 'Event is already at full volunteer capacity.',
    };
  }
  return {available: true};
}

export function evaluateEventMatchForStudent(params: {
  event: Pick<
    IEvent,
    | 'category'
    | 'location'
    | 'isRemote'
    | 'startDate'
    | 'endDate'
    | 'registrationDeadline'
    | 'maxVolunteers'
    | 'registeredCount'
    | 'requiredSkills'
    | 'requiredQualifications'
    | 'timingSlot'
    | 'eligibilityCriteria'
    | 'matchingConfig'
    | 'status'
  >;
  studentProfile: Pick<
    IStudentProfile,
    'department' | 'yearOfStudy' | 'institution' | 'skills'
  >;
  preference?: Partial<PreferenceSnapshot> | null;
  historySignals?: StudentMatchHistorySignals;
  existingRegistrationStatus?: string | null;
  now?: Date;
}): EventMatchEvaluation {
  const {
    event,
    studentProfile,
    preference,
    historySignals,
    existingRegistrationStatus,
    now = new Date(),
  } = params;

  const config = mergeMatchingConfig(event.matchingConfig);
  const emptyBreakdown = {
    categoryScore: 0,
    skillsScore: 0,
    locationScore: 0,
    modeScore: 0,
    scheduleScore: 0,
    historyAdjustment: 0,
  };

  // 1. Check availability & duplicate/active registration exclusion
  const availability = isEventAvailableForRecommendation(event, now);
  if (!availability.available) {
    return {
      available: false,
      unavailableReason: availability.reason,
      eligibilityPassed: false,
      ineligibilityReasons: [availability.reason || 'Event is unavailable.'],
      score: 0,
      meetsThreshold: false,
      minMatchScore: config.minMatchScore,
      breakdown: emptyBreakdown,
      matchReasons: [],
    };
  }

  if (existingRegistrationStatus) {
    if (
      (ACTIVE_REGISTRATION_STATUSES as readonly string[]).includes(
        existingRegistrationStatus
      )
    ) {
      return {
        available: false,
        unavailableReason: `Already registered (${existingRegistrationStatus}).`,
        eligibilityPassed: false,
        ineligibilityReasons: ['You have already registered for this event.'],
        score: 0,
        meetsThreshold: false,
        minMatchScore: config.minMatchScore,
        breakdown: emptyBreakdown,
        matchReasons: [],
      };
    }
    if (existingRegistrationStatus === 'rejected') {
      return {
        available: false,
        unavailableReason: 'Previous application was rejected.',
        eligibilityPassed: false,
        ineligibilityReasons: ['Your previous application for this event was rejected.'],
        score: 0,
        meetsThreshold: false,
        minMatchScore: config.minMatchScore,
        breakdown: emptyBreakdown,
        matchReasons: [],
      };
    }
  }

  // 2. Mandatory eligibility checks (evaluated strictly BEFORE scoring/recommendation)
  const ineligibilityReasons: string[] = [];
  const criteria = event.eligibilityCriteria || {
    departments: [],
    yearsOfStudy: [],
    institutions: [],
  };

  const allowedDepartments = toNormalizedSet(criteria.departments);
  if (allowedDepartments.size > 0) {
    const studentDept = normalizeToken(studentProfile.department);
    if (!studentDept || !allowedDepartments.has(studentDept)) {
      ineligibilityReasons.push(
        `Requires department: ${criteria.departments.join(', ')}.`
      );
    }
  }

  const allowedYears = toNormalizedSet(criteria.yearsOfStudy);
  if (allowedYears.size > 0) {
    const studentYear = normalizeToken(studentProfile.yearOfStudy);
    if (!studentYear || !allowedYears.has(studentYear)) {
      ineligibilityReasons.push(
        `Requires year of study: ${criteria.yearsOfStudy.join(', ')}.`
      );
    }
  }

  const allowedInstitutions = toNormalizedSet(criteria.institutions);
  if (allowedInstitutions.size > 0) {
    const studentInst = normalizeToken(studentProfile.institution);
    if (!studentInst || !allowedInstitutions.has(studentInst)) {
      ineligibilityReasons.push(
        `Restricted to institution(s): ${criteria.institutions.join(', ')}.`
      );
    }
  }

  const studentSkills = new Set<string>([
    ...toNormalizedSet(studentProfile.skills),
    ...toNormalizedSet(preference?.skills),
  ]);
  const studentQualifications = toNormalizedSet(preference?.qualifications);

  const requiredQualifications = Array.isArray(event.requiredQualifications)
    ? event.requiredQualifications.filter((q) => normalizeToken(q).length > 0)
    : [];
  if (requiredQualifications.length > 0) {
    const missingQuals = requiredQualifications.filter((qual) => {
      const token = normalizeToken(qual);
      return !studentQualifications.has(token) && !studentSkills.has(token);
    });
    if (missingQuals.length > 0) {
      ineligibilityReasons.push(
        `Missing required qualification(s): ${missingQuals.join(', ')}.`
      );
    }
  }

  if (ineligibilityReasons.length > 0) {
    return {
      available: true,
      eligibilityPassed: false,
      ineligibilityReasons,
      score: 0,
      meetsThreshold: false,
      minMatchScore: config.minMatchScore,
      breakdown: emptyBreakdown,
      matchReasons: [],
    };
  }

  // 3. Explainable weighted scoring
  const matchReasons: string[] = [];
  const preferredCategories = toNormalizedSet(preference?.preferredCategories);
  const eventCategoryNorm = normalizeToken(event.category);
  const canonicalCategory = normalizeCategoryName(event.category) || event.category;

  let categoryScore = 0;
  if (preferredCategories.has(eventCategoryNorm)) {
    categoryScore = config.categoryWeight;
    matchReasons.push(`Matches your preferred category: ${canonicalCategory}`);
  } else if (preferredCategories.size === 0) {
    categoryScore = Math.round(config.categoryWeight * 0.4 * 100) / 100;
    matchReasons.push(`Open category suggestion: ${canonicalCategory}`);
  }

  // Skills match
  const eventSkills = Array.isArray(event.requiredSkills)
    ? event.requiredSkills.filter((s) => normalizeToken(s).length > 0)
    : [];
  let skillsScore = 0;
  if (eventSkills.length === 0) {
    skillsScore = Math.round(config.skillsWeight * 0.6 * 100) / 100;
    matchReasons.push('No specialized skills required — open to all volunteers');
  } else {
    const matchedSkills = eventSkills.filter((skill) =>
      studentSkills.has(normalizeToken(skill))
    );
    if (matchedSkills.length > 0) {
      const ratio = matchedSkills.length / eventSkills.length;
      skillsScore = Math.round(config.skillsWeight * ratio * 100) / 100;
      matchReasons.push(`Matches your skill(s): ${matchedSkills.join(', ')}`);
    }
  }

  // Volunteering mode (online / offline / both)
  const preferredMode: VolunteeringMode = preference?.volunteeringMode || 'both';
  let modeScore = 0;
  if (preferredMode === 'both') {
    modeScore = config.modeWeight;
    matchReasons.push(
      event.isRemote
        ? 'Online event fits your flexible volunteering mode'
        : 'On-site event fits your flexible volunteering mode'
    );
  } else if (preferredMode === 'online' && event.isRemote) {
    modeScore = config.modeWeight;
    matchReasons.push('Online event matches your Remote volunteering preference');
  } else if (preferredMode === 'offline' && !event.isRemote) {
    modeScore = config.modeWeight;
    matchReasons.push('On-site event matches your In-Person volunteering preference');
  }

  // Location match (coarse city/area/pincode distance, no penalty when missing)
  const preferredLocations = Array.isArray(preference?.preferredLocations)
    ? preference!.preferredLocations.map(normalizeToken).filter(Boolean)
    : [];
  const eventLocationNorm = normalizeToken(event.location);
  const eventAny = event as Partial<IEvent>;
  const hasCoarseStudentLoc = Boolean(
    preference?.homeCity || preference?.homeArea || preference?.homePincode
  );
  let locationScore = 0;
  if (event.isRemote) {
    if (preferredMode !== 'offline') {
      locationScore = config.locationWeight;
      matchReasons.push('Remote event — accessible from any location');
    }
  } else if (hasCoarseStudentLoc) {
    const dist = estimateApproximateDistance({
      student: {
        city: preference?.homeCity,
        area: preference?.homeArea,
        pincode: preference?.homePincode,
        rawText: preferredLocations[0] || '',
      },
      event: {
        city: eventAny.eventCity,
        area: eventAny.eventArea,
        pincode: eventAny.eventPincode,
        rawText: event.location,
      },
      isRemote: false,
      maxTravelDistanceKm: preference?.maxTravelDistanceKm ?? null,
    });
    const ratio = distanceEstimateToRatio(dist, preference?.maxTravelDistanceKm ?? null);
    locationScore = Math.round(config.locationWeight * ratio * 100) / 100;
    matchReasons.push(dist.proximityLabel);
  } else if (preferredLocations.length > 0) {
    const locMatch = preferredLocations.some(
      (loc) => eventLocationNorm.includes(loc) || loc.includes(eventLocationNorm)
    );
    if (locMatch) {
      locationScore = config.locationWeight;
      matchReasons.push(`Location matches your preference: ${event.location}`);
    }
  } else if (preferredMode !== 'online') {
    locationScore = Math.round(config.locationWeight * 0.6 * 100) / 100;
  }

  // Schedule match (day of week + timing slot)
  const preferredDays = toNormalizedSet(preference?.preferredDays);
  const preferredTimings = toNormalizedSet(preference?.preferredTimings);
  const eventDay = deriveDayOfWeekUtc(new Date(event.startDate));
  const eventTiming: TimingSlot =
    event.timingSlot && event.timingSlot !== 'flexible'
      ? event.timingSlot
      : deriveEventTimingSlot(new Date(event.startDate));

  let scheduleScore = 0;
  const dayWeight = config.scheduleWeight * 0.5;
  const timingWeight = config.scheduleWeight * 0.5;

  if (preferredDays.size === 0) {
    scheduleScore += dayWeight * 0.5;
  } else if (eventDay && preferredDays.has(eventDay)) {
    scheduleScore += dayWeight;
    matchReasons.push(
      `Scheduled on ${eventDay.charAt(0).toUpperCase()}${eventDay.slice(1)}, matching your availability`
    );
  }

  if (preferredTimings.size === 0 || preferredTimings.has('flexible') || eventTiming === 'flexible') {
    scheduleScore += timingWeight * (preferredTimings.size === 0 ? 0.5 : 1);
    if (eventTiming === 'flexible' && preferredTimings.size > 0) {
      matchReasons.push('Flexible event timing fits your schedule');
    }
  } else if (preferredTimings.has(eventTiming)) {
    scheduleScore += timingWeight;
    matchReasons.push(`Timing (${eventTiming}) matches your preferred slot`);
  }
  scheduleScore = Math.round(scheduleScore * 100) / 100;

  // History / soft affinity adjustment (never overwrites explicit preferences)
  const storedAffinity = readStoredAffinity(
    preference?.categoryAffinities,
    canonicalCategory
  );
  const {adjustment: historyAdjustment, reason: historyReason} =
    computeCategoryHistoryAdjustment({
      category: canonicalCategory,
      storedAffinity,
      historySignals,
      maxBonus: config.historyBonusMax,
    });
  if (historyReason) {
    matchReasons.push(historyReason);
  }

  const rawTotal =
    categoryScore +
    skillsScore +
    locationScore +
    modeScore +
    scheduleScore +
    historyAdjustment;
  const score = Math.max(0, Math.min(100, Math.round(rawTotal)));

  return {
    available: true,
    eligibilityPassed: true,
    ineligibilityReasons: [],
    score,
    meetsThreshold: score >= config.minMatchScore,
    minMatchScore: config.minMatchScore,
    breakdown: {
      categoryScore,
      skillsScore,
      locationScore,
      modeScore,
      scheduleScore,
      historyAdjustment,
    },
    matchReasons: matchReasons.slice(0, 12),
  };
}

export async function loadStudentHistorySignals(
  studentUserId: mongoose.Types.ObjectId | string
): Promise<StudentMatchHistorySignals> {
  const [responses, registrations] = await Promise.all([
    EventResponse.find({studentUserId}).select('eventId response declineReason').lean(),
    Registration.find({studentUserId}).select('eventId status feedback').lean(),
  ]);

  const eventIds = [
    ...new Set([
      ...responses.map((r) => String(r.eventId)),
      ...registrations.map((r) => String(r.eventId)),
    ]),
  ];

  if (eventIds.length === 0) {
    return {categoryCounts: {}};
  }

  const events = await Event.find({_id: {$in: eventIds}})
    .select('category status')
    .lean();
  const eventMap = new Map(events.map((e) => [String(e._id), e]));

  const yes: Record<string, number> = {};
  const noNotInterested: Record<string, number> = {};
  const completed: Record<string, number> = {};
  const feedbackSum: Record<string, number> = {};
  const feedbackCount: Record<string, number> = {};

  for (const resp of responses) {
    const ev = eventMap.get(String(resp.eventId));
    if (!ev) continue;
    const catKey = normalizeToken(normalizeCategoryName(ev.category) || ev.category);
    if (!catKey) continue;

    if (resp.response === 'yes') {
      yes[catKey] = (yes[catKey] || 0) + 1;
    } else if (resp.response === 'no' && resp.declineReason === 'not_interested_activity') {
      // Only explicit "not interested in this activity" declines count — never logistical conflicts
      noNotInterested[catKey] = (noNotInterested[catKey] || 0) + 1;
    }
  }

  for (const reg of registrations) {
    const ev = eventMap.get(String(reg.eventId));
    if (!ev) continue;
    const catKey = normalizeToken(normalizeCategoryName(ev.category) || ev.category);
    if (!catKey) continue;

    if (reg.status === 'approved' && ev.status === 'completed') {
      completed[catKey] = (completed[catKey] || 0) + 1;
    }
    if (reg.feedback?.rating) {
      feedbackSum[catKey] = (feedbackSum[catKey] || 0) + Number(reg.feedback.rating);
      feedbackCount[catKey] = (feedbackCount[catKey] || 0) + 1;
    }
  }

  const feedbackAvg: Record<string, number> = {};
  for (const [catKey, sum] of Object.entries(feedbackSum)) {
    const count = feedbackCount[catKey] || 1;
    feedbackAvg[catKey] = Math.round((sum / count) * 100) / 100;
  }

  return {
    categoryCounts: {yes, noNotInterested, completed, feedbackAvg},
  };
}

export async function recomputeRecommendationsForStudent(
  studentUserId: mongoose.Types.ObjectId | string,
  options: {now?: Date} = {}
): Promise<Array<{eventId: string; score: number; eligibilityPassed: boolean}>> {
  const now = options.now ?? new Date();
  const [studentProfile, preference, historySignals, openEvents, registrations] =
    await Promise.all([
      StudentProfile.findOne({userId: studentUserId})
        .select('userId department yearOfStudy institution skills')
        .lean(),
      StudentPreference.findOne({studentUserId}).lean(),
      loadStudentHistorySignals(studentUserId),
      Event.find({
        status: 'published',
        registrationDeadline: {$gte: now},
        endDate: {$gt: now},
        $expr: {$lt: ['$registeredCount', '$maxVolunteers']},
      }).lean(),
      Registration.find({studentUserId}).select('eventId status').lean(),
    ]);

  if (!studentProfile) {
    return [];
  }

  const regByEvent = new Map(registrations.map((r) => [String(r.eventId), String(r.status)]));
  const results: Array<{eventId: string; score: number; eligibilityPassed: boolean}> = [];
  const validEventIds: mongoose.Types.ObjectId[] = [];

  for (const ev of openEvents) {
    const existingRegStatus = regByEvent.get(String(ev._id)) || null;
    const evaluation = evaluateEventMatchForStudent({
      event: ev,
      studentProfile,
      preference: preference
        ? {
            preferredCategories: preference.preferredCategories,
            skills: preference.skills,
            qualifications: preference.qualifications,
            preferredLocations: preference.preferredLocations,
            preferredDays: preference.preferredDays,
            preferredTimings: preference.preferredTimings,
            volunteeringMode: preference.volunteeringMode,
            categoryAffinities: preference.categoryAffinities,
          }
        : null,
      historySignals,
      existingRegistrationStatus: existingRegStatus,
      now,
    });

    if (!evaluation.available) {
      continue;
    }

    validEventIds.push(ev._id);

    await StudentRecommendation.findOneAndUpdate(
      {studentUserId, eventId: ev._id},
      {
        $set: {
          score: evaluation.score,
          breakdown: evaluation.breakdown,
          matchReasons: evaluation.matchReasons,
          eligibilityPassed: evaluation.eligibilityPassed,
          ineligibilityReasons: evaluation.ineligibilityReasons,
          computedAt: now,
        },
        $setOnInsert: {
          isDismissed: false,
        },
      },
      {upsert: true, new: true}
    );

    results.push({
      eventId: String(ev._id),
      score: evaluation.score,
      eligibilityPassed: evaluation.eligibilityPassed,
    });
  }

  // Remove stale recommendations for events that are no longer open/available
  await StudentRecommendation.deleteMany({
    studentUserId,
    eventId: {$nin: validEventIds},
  });

  return results;
}

export async function enrichRecommendedEvents(
  recs: Array<{
    eventId: mongoose.Types.ObjectId;
    score: number;
    breakdown: EventMatchEvaluation['breakdown'];
    matchReasons: string[];
    eligibilityPassed: boolean;
    computedAt: Date;
  }>,
  now: Date
) {
  const eventIds = recs.map((r) => r.eventId);
  if (eventIds.length === 0) return [];

  const events = await Event.find({
    _id: {$in: eventIds},
    status: 'published',
    registrationDeadline: {$gte: now},
    endDate: {$gt: now},
    $expr: {$lt: ['$registeredCount', '$maxVolunteers']},
  }).lean();

  const ngoIds = [...new Set(events.map((e) => String(e.ngoUserId)))];
  const ngoProfiles =
    ngoIds.length > 0
      ? await NgoProfile.find({userId: {$in: ngoIds}})
          .select('userId organizationName organizationType city state website')
          .lean()
      : [];

  const eventMap = new Map(events.map((e) => [String(e._id), e]));
  const ngoMap = new Map(ngoProfiles.map((n) => [String(n.userId), n]));

  return recs
    .map((rec) => {
      const ev = eventMap.get(String(rec.eventId));
      if (!ev) return null;
      const ngo = ngoMap.get(String(ev.ngoUserId)) || null;
      return {
        eventId: String(ev._id),
        score: rec.score,
        breakdown: rec.breakdown,
        matchReasons: rec.matchReasons,
        eligibilityPassed: rec.eligibilityPassed,
        computedAt: rec.computedAt,
        event: {
          _id: ev._id,
          title: ev.title,
          description: ev.description,
          category: ev.category,
          location: ev.location,
          isRemote: ev.isRemote,
          startDate: ev.startDate,
          endDate: ev.endDate,
          registrationDeadline: ev.registrationDeadline,
          timingSlot: ev.timingSlot,
          maxVolunteers: ev.maxVolunteers,
          registeredCount: ev.registeredCount,
          spotsRemaining: Math.max(0, ev.maxVolunteers - ev.registeredCount),
          creditAwardMode: ev.creditAwardMode,
          creditsOffered: ev.creditsOffered,
          maxCreditsPerEvent: ev.maxCreditsPerEvent,
          requiredSkills: ev.requiredSkills,
          requiredQualifications: ev.requiredQualifications || [],
          status: ev.status,
          ngo: ngo
            ? {
                organizationName: ngo.organizationName,
                organizationType: ngo.organizationType,
                city: ngo.city,
                state: ngo.state,
                website: ngo.website,
              }
            : null,
        },
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);
}

/**
 * Reusable matching query helper for identifying eligible approved students for an event.
 * Does NOT create invitations or dispatch notifications (handled in Phases 4 & 5).
 */
export async function findEligibleMatchedStudentsForEvent(
  event: IEvent,
  options: {
    excludeStudentIds?: string[];
    limit?: number;
    now?: Date;
  } = {}
): Promise<
  Array<{
    studentUserId: mongoose.Types.ObjectId;
    evaluation: EventMatchEvaluation;
  }>
> {
  const now = options.now ?? new Date();
  const excludeSet = new Set(options.excludeStudentIds || []);
  const approvedUsers = await User.find({role: 'student', status: 'approved'})
    .select('_id')
    .lean();

  const candidateIds = approvedUsers
    .map((u) => u._id)
    .filter((id) => !excludeSet.has(String(id)));

  if (candidateIds.length === 0) return [];

  const [profiles, preferences, existingRegs] = await Promise.all([
    StudentProfile.find({userId: {$in: candidateIds}})
      .select('userId department yearOfStudy institution skills')
      .lean(),
    StudentPreference.find({studentUserId: {$in: candidateIds}}).lean(),
    Registration.find({
      eventId: event._id,
      studentUserId: {$in: candidateIds},
    })
      .select('studentUserId status')
      .lean(),
  ]);

  const prefMap = new Map<string, IStudentPreference>(
    preferences.map((p) => [String(p.studentUserId), p as unknown as IStudentPreference])
  );
  const regMap = new Map(existingRegs.map((r) => [String(r.studentUserId), String(r.status)]));

  const matched: Array<{
    studentUserId: mongoose.Types.ObjectId;
    evaluation: EventMatchEvaluation;
  }> = [];

  for (const profile of profiles) {
    const uid = String(profile.userId);
    const pref = prefMap.get(uid) || null;
    const evaluation = evaluateEventMatchForStudent({
      event,
      studentProfile: profile,
      preference: pref
        ? {
            preferredCategories: pref.preferredCategories,
            skills: pref.skills,
            qualifications: pref.qualifications,
            preferredLocations: pref.preferredLocations,
            preferredDays: pref.preferredDays,
            preferredTimings: pref.preferredTimings,
            volunteeringMode: pref.volunteeringMode,
            categoryAffinities: pref.categoryAffinities,
          }
        : null,
      existingRegistrationStatus: regMap.get(uid) || null,
      now,
    });

    if (evaluation.available && evaluation.eligibilityPassed && evaluation.meetsThreshold) {
      matched.push({studentUserId: profile.userId, evaluation});
    }
  }

  matched.sort((a, b) => b.evaluation.score - a.evaluation.score);
  return options.limit ? matched.slice(0, options.limit) : matched;
}
