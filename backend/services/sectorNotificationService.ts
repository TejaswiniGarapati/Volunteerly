import {AuditLog} from '../models/AuditLog.ts';
import type {IEvent} from '../models/Event.ts';
import {NgoProfile} from '../models/NgoProfile.ts';
import {Notification} from '../models/Notification.ts';
import {StudentPreference} from '../models/StudentPreference.ts';
import {StudentProfile} from '../models/StudentProfile.ts';
import {User} from '../models/User.ts';
import {env} from '../config/env.ts';
import {
  evaluateApplicantEligibility,
  resolveEffectiveApplicantCategory,
} from '../utils/applicantEligibility.ts';
import {
  computeEducationClassification,
  type EducationClassification,
} from '../utils/graduationClassification.ts';
import {
  formatEventSectorDisplay,
  isValidVolunteeringSector,
} from '../utils/volunteeringSectors.ts';
import {escapeHtml} from '../utils/sanitize.ts';
import {enqueueNotification} from './notificationService.ts';

export const PROMOTIONAL_NOTIFICATIONS_MAX_PER_24H = 5;

export interface SectorNotificationDispatchResult {
  eventId: string;
  sector: string | null;
  applicantCategory: string;
  matchedStudents: number;
  notifiedCount: number;
  graduateNotifiedCount: number;
  studentNotifiedCount: number;
  skippedDuplicateCount: number;
  skippedOptOutCount: number;
  skippedIneligibleCount: number;
  skippedFrequencyCapCount: number;
  skippedReason?: string;
}

/**
 * Checks whether a user is below the rolling 24-hour promotional notification cap.
 * Strictly applies ONLY to category='promotional' alerts. Transactional, security,
 * application, and verification alerts are never checked against or delayed by this cap.
 */
export async function isUnderPromotionalFrequencyCap(
  recipientUserId: unknown,
  now: Date = new Date(),
  maxPer24h: number = PROMOTIONAL_NOTIFICATIONS_MAX_PER_24H
): Promise<boolean> {
  try {
    if (typeof Notification.countDocuments !== 'function') return true;
    const windowStart = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const recentCount = await Notification.countDocuments({
      recipientUserId,
      category: 'promotional',
      createdAt: {$gte: windowStart},
    } as Record<string, unknown>);
    return Number(recentCount || 0) < maxPer24h;
  } catch {
    return true;
  }
}

/**
 * Builds concise match highlights (location, skills, teaching subjects, availability)
 * strictly from explicitly declared volunteer preferences/profile.
 */
export function buildOpportunityMatchHighlights(params: {
  sector: string;
  isRemote?: boolean;
  locationText?: string;
  requiredSkills?: string[];
  requiredSubjects?: string[];
  eventStartDate?: Date | string | null;
  pref: {
    homeCity?: string;
    preferredLocations?: string[];
    preferredDays?: string[];
    skills?: string[];
    teachingPreferences?: {
      subjects?: string[];
      classGroups?: string[];
      preferredLanguages?: string[];
    } | null;
  };
  profileSkills?: string[];
}): string[] {
  const highlights: string[] = [];
  const locLower = String(params.locationText || '').toLowerCase();

  // Location match
  if (params.isRemote) {
    highlights.push('Online / flexible location');
  } else if (locLower) {
    const city = String(params.pref.homeCity || '').trim().toLowerCase();
    const prefLocs = (params.pref.preferredLocations || [])
      .map((l) => String(l || '').trim().toLowerCase())
      .filter(Boolean);
    if ((city && locLower.includes(city)) || prefLocs.some((l) => locLower.includes(l))) {
      highlights.push('Matches your preferred location');
    }
  }

  // Skills match
  const userSkills = new Set(
    [...(params.pref.skills || []), ...(params.profileSkills || [])]
      .map((s) => String(s || '').trim().toLowerCase())
      .filter(Boolean)
  );
  const matchedSkills = (params.requiredSkills || []).filter((s) =>
    userSkills.has(String(s || '').trim().toLowerCase())
  );
  if (matchedSkills.length > 0) {
    highlights.push(`Matches your skills (${matchedSkills.slice(0, 2).join(', ')})`);
  }

  // Education teaching subjects match
  if (params.sector === 'Education' && params.pref.teachingPreferences?.subjects?.length) {
    const userSubj = params.pref.teachingPreferences.subjects;
    const reqSubj = params.requiredSubjects || [];
    if (reqSubj.length > 0) {
      const matchedSubj = reqSubj.filter((s) => userSubj.includes(s));
      if (matchedSubj.length > 0) {
        highlights.push(`Teaching focus match (${matchedSubj.slice(0, 2).join(', ')})`);
      }
    } else {
      highlights.push(`Aligned with your teaching interests (${userSubj.slice(0, 2).join(', ')})`);
    }
  }

  // Weekend / day availability hint
  if (params.eventStartDate && Array.isArray(params.pref.preferredDays) && params.pref.preferredDays.length > 0) {
    const dt = new Date(params.eventStartDate);
    if (!Number.isNaN(dt.getTime())) {
      const dayName = dt.toLocaleDateString('en-US', {weekday: 'long'}).toLowerCase();
      const hasDay = params.pref.preferredDays.some((d) =>
        String(d || '').toLowerCase().includes(dayName)
      );
      if (hasDay) {
        highlights.push(`Fits your ${dayName} availability`);
      }
    }
  }

  return highlights;
}

/**
 * Dispatches deduplicated interest-based opportunity notifications ONLY to approved volunteers
 * who:
 * 1. Explicitly selected the event's Volunteering Sector (never assumes interests).
 * 2. Have promotional/opportunity notifications enabled (respects opt-outs & pauses).
 * 3. Are eligible under the event's applicantCategory computed strictly server-side.
 * 4. Are within the rolling 24-hour promotional notification frequency cap.
 *
 * For Education-sector events, eligible graduate / non-student volunteers who explicitly
 * selected Education receive tailored graduate-encouraging campaign copy emphasizing
 * teaching, mentoring, communication skills, and community education.
 *
 * Never notifies for expired, cancelled, closed, unclassified, or unpublished events.
 * Never affects or blocks mandatory/transactional notifications.
 */
export async function notifyStudentsMatchingEventSector(
  event: IEvent,
  options: {
    now?: Date;
    reason?: 'event_published' | 'sector_updated' | 'admin_classified';
    actorUserId?: string | null;
  } = {}
): Promise<SectorNotificationDispatchResult> {
  const now = options.now ?? new Date();
  const eventIdStr = String(event._id);
  const resolvedCat = resolveEffectiveApplicantCategory(event);

  if (event.status !== 'published') {
    return {
      eventId: eventIdStr,
      sector: event.sector ?? null,
      applicantCategory: resolvedCat.applicantCategory,
      matchedStudents: 0,
      notifiedCount: 0,
      graduateNotifiedCount: 0,
      studentNotifiedCount: 0,
      skippedDuplicateCount: 0,
      skippedOptOutCount: 0,
      skippedIneligibleCount: 0,
      skippedFrequencyCapCount: 0,
      skippedReason: 'event_not_published',
    };
  }

  // Never notify for expired or closed events
  const effectiveClose = new Date(
    event.extendedApplicationCloseAt || event.applicationCloseAt || event.registrationDeadline
  );
  if (
    event.recruitmentStatus === 'closed' ||
    event.recruitmentStatus === 'cancelled' ||
    event.recruitmentStatus === 'completed' ||
    (event.endDate && new Date(event.endDate).getTime() <= now.getTime()) ||
    (!Number.isNaN(effectiveClose.getTime()) && effectiveClose.getTime() < now.getTime())
  ) {
    return {
      eventId: eventIdStr,
      sector: event.sector ?? null,
      applicantCategory: resolvedCat.applicantCategory,
      matchedStudents: 0,
      notifiedCount: 0,
      graduateNotifiedCount: 0,
      studentNotifiedCount: 0,
      skippedDuplicateCount: 0,
      skippedOptOutCount: 0,
      skippedIneligibleCount: 0,
      skippedFrequencyCapCount: 0,
      skippedReason: 'event_expired_or_closed',
    };
  }

  if (!event.sector || !isValidVolunteeringSector(event.sector)) {
    return {
      eventId: eventIdStr,
      sector: null,
      applicantCategory: resolvedCat.applicantCategory,
      matchedStudents: 0,
      notifiedCount: 0,
      graduateNotifiedCount: 0,
      studentNotifiedCount: 0,
      skippedDuplicateCount: 0,
      skippedOptOutCount: 0,
      skippedIneligibleCount: 0,
      skippedFrequencyCapCount: 0,
      skippedReason: 'event_requires_classification',
    };
  }

  const sector = event.sector;
  const sectorLabel = formatEventSectorDisplay(sector, event.sectorOtherDescription);

  const prefs = await StudentPreference.find({
    interestedSectors: sector,
  })
    .select(
      'studentUserId interestedSectors notificationPreferences homeCity preferredLocations preferredDays skills teachingPreferences'
    )
    .limit(2000)
    .lean();

  if (prefs.length === 0) {
    return {
      eventId: eventIdStr,
      sector,
      applicantCategory: resolvedCat.applicantCategory,
      matchedStudents: 0,
      notifiedCount: 0,
      graduateNotifiedCount: 0,
      studentNotifiedCount: 0,
      skippedDuplicateCount: 0,
      skippedOptOutCount: 0,
      skippedIneligibleCount: 0,
      skippedFrequencyCapCount: 0,
      skippedReason: 'no_matching_students',
    };
  }

  const candidateUserIds = prefs.map((p) => p.studentUserId);
  const [approvedStudents, studentProfiles, ngoProfile] = await Promise.all([
    User.find({
      _id: {$in: candidateUserIds},
      role: 'student',
      status: 'approved',
    })
      .select('_id email')
      .lean(),
    StudentProfile.find({userId: {$in: candidateUserIds}})
      .select('userId graduationMonth graduationYear skills')
      .lean()
      .catch(() => []),
    NgoProfile.findOne({userId: event.ngoUserId})
      .select('organizationName')
      .lean()
      .catch(() => null),
  ]);

  const approvedSet = new Set(approvedStudents.map((u) => String(u._id)));
  const profileMap = new Map(studentProfiles.map((p) => [String(p.userId), p]));
  const ngoName = ngoProfile?.organizationName || 'a verified NGO';

  const dateLabel = event.startDate
    ? new Date(event.startDate).toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : 'Upcoming';

  const deepLink = `/dashboard?tab=discover&eventId=${eventIdStr}`;

  let matchedStudents = 0;
  let notifiedCount = 0;
  let graduateNotifiedCount = 0;
  let studentNotifiedCount = 0;
  let skippedDuplicateCount = 0;
  let skippedOptOutCount = 0;
  let skippedIneligibleCount = 0;
  let skippedFrequencyCapCount = 0;

  for (const pref of prefs) {
    const sid = String(pref.studentUserId);
    if (!approvedSet.has(sid)) continue;

    // Strictly double-check explicit sector selection (defensive guard)
    const declaredSectors = Array.isArray(pref.interestedSectors) ? pref.interestedSectors : [];
    if (!declaredSectors.includes(sector)) continue;

    matchedStudents += 1;

    const opportunityEnabled =
      pref.notificationPreferences?.opportunityNotificationsEnabled !== false;
    const promotionalPaused = Boolean(pref.notificationPreferences?.pausePromotional);

    if (!opportunityEnabled || promotionalPaused) {
      skippedOptOutCount += 1;
      continue;
    }

    const profile = profileMap.get(sid) || null;
    const classification: EducationClassification = computeEducationClassification(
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
      skippedIneligibleCount += 1;
      continue;
    }

    const underCap = await isUnderPromotionalFrequencyCap(sid, now);
    if (!underCap) {
      skippedFrequencyCapCount += 1;
      continue;
    }

    const highlights = buildOpportunityMatchHighlights({
      sector,
      isRemote: Boolean(event.isRemote),
      locationText: `${event.eventCity || ''} ${event.location || ''}`,
      requiredSkills: event.requiredSkills || [],
      eventStartDate: event.startDate,
      pref,
      profileSkills: profile?.skills || [],
    });

    const isGraduateEducationCampaign =
      sector === 'Education' && classification === 'graduate';

    const title = isGraduateEducationCampaign
      ? `Education Opportunity for Graduates: ${event.title}`
      : `New ${sector} Volunteering Opportunity: ${event.title}`;

    const baseMessage = isGraduateEducationCampaign
      ? `Your experience matters! ${ngoName} published "${event.title}" in ${sectorLabel} (${event.isRemote ? 'Online' : event.location} • ${dateLabel}) — ideal for graduate volunteers interested in teaching, mentoring, literacy, or communication skills support.`
      : `${ngoName} published "${event.title}" in ${sectorLabel} (${event.isRemote ? 'Online' : event.location} • ${dateLabel}). It matches your volunteering interests.`;

    const message =
      highlights.length > 0
        ? `${baseMessage} Highlights: ${highlights.slice(0, 2).join('; ')}.`
        : baseMessage;

    const emailSubject = isGraduateEducationCampaign
      ? `Graduates Welcome — ${event.title} (${sector})`
      : `New ${sector} Opportunity: ${event.title}`;

    const emailHtml = `
    <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#1f2937;">
      <h2 style="color:#0f5c4d;margin-bottom:8px;">${
        isGraduateEducationCampaign
          ? 'Make an Impact in Education as a Graduate Volunteer'
          : `New ${escapeHtml(sector)} Opportunity`
      }</h2>
      <p style="line-height:1.6;">Hi Volunteer,</p>
      <p style="line-height:1.6;"><strong>${escapeHtml(ngoName)}</strong> has published a volunteering event open to <strong>${escapeHtml(resolvedCat.applicantCategoryLabel)}</strong> matching your selected interest in <strong>${escapeHtml(sectorLabel)}</strong>:</p>
      ${
        isGraduateEducationCampaign
          ? '<p style="line-height:1.6;color:#374151;">Graduates play a vital role in community teaching, English &amp; communication mentoring, basic literacy, computer literacy, and weekend school support.</p>'
          : ''
      }
      <div style="background:#f4f7f5;border:1px solid #d5e2dc;border-radius:10px;padding:14px 16px;margin:16px 0;">
        <div style="font-size:16px;font-weight:700;color:#111827;">${escapeHtml(event.title)}</div>
        <div style="font-size:13px;color:#4b5563;margin-top:6px;">Sector: ${escapeHtml(sectorLabel)}</div>
        <div style="font-size:13px;color:#4b5563;margin-top:2px;">Open to: ${escapeHtml(resolvedCat.applicantCategoryLabel)}</div>
        <div style="font-size:13px;color:#4b5563;margin-top:2px;">Mode / Location: ${escapeHtml(event.isRemote ? 'Online / Remote' : event.location)}</div>
        <div style="font-size:13px;color:#4b5563;margin-top:2px;">Date: ${escapeHtml(dateLabel)}</div>
        ${
          highlights.length > 0
            ? `<div style="font-size:13px;color:#0f5c4d;margin-top:6px;">Match highlights: ${escapeHtml(highlights.slice(0, 3).join(' • '))}</div>`
            : ''
        }
      </div>
      <p style="font-size:13px;color:#6b7280;line-height:1.5;">You received this announcement because ${escapeHtml(sector)} is listed in your Volunteering Interests. You can manage your interests or pause promotional alerts anytime in your profile preferences.</p>
    </div>
  `.trim();
    const emailText = `${message}\nOpen to: ${resolvedCat.applicantCategoryLabel}\n\nVisit Volunteerly to view details and register: ${deepLink}`;

    const res = await enqueueNotification({
      recipientUserId: sid,
      type: 'event',
      category: 'promotional',
      priority: 'normal',
      title,
      message,
      relatedEntityId: eventIdStr,
      eventId: event._id,
      deepLink,
      // Strict per-(event, student) dedupeKey ensures sector edits NEVER re-notify already notified users
      dedupeKey: `sector-evt:${eventIdStr}:${sid}`,
      metadata: {
        kind: isGraduateEducationCampaign
          ? 'graduate_education_campaign'
          : 'sector_interest_match',
        sector,
        sectorOtherDescription: event.sectorOtherDescription || null,
        applicantCategory: resolvedCat.applicantCategory,
        recipientClassification: classification,
        matchHighlights: highlights.slice(0, 3),
        ngoName,
        reason: options.reason || 'event_published',
      },
      email: {
        subject: emailSubject,
        html: emailHtml,
        text: emailText,
      },
      now,
    });

    if (res.skippedDuplicate) {
      skippedDuplicateCount += 1;
    } else if (res.notification || res.emailLog) {
      notifiedCount += 1;
      if (classification === 'graduate') graduateNotifiedCount += 1;
      else if (classification === 'student') studentNotifiedCount += 1;
    }
  }

  if (notifiedCount > 0 || !event.interestNotificationsSentAt) {
    event.interestNotificationsSentAt = now;
    await event.save().catch(() => undefined);
  }

  await AuditLog.create({
    actorUserId: options.actorUserId || event.ngoUserId || null,
    actorRole: options.actorUserId ? 'admin' : 'system',
    action: 'EVENT_SECTOR_NOTIFICATIONS_DISPATCHED',
    details: {
      eventId: eventIdStr,
      eventTitle: event.title,
      sector,
      sectorOtherDescription: event.sectorOtherDescription || null,
      applicantCategory: resolvedCat.applicantCategory,
      reason: options.reason || 'event_published',
      matchedStudents,
      notifiedCount,
      graduateNotifiedCount,
      studentNotifiedCount,
      skippedDuplicateCount,
      skippedOptOutCount,
      skippedIneligibleCount,
      skippedFrequencyCapCount,
    },
  }).catch(() => undefined);

  return {
    eventId: eventIdStr,
    sector,
    applicantCategory: resolvedCat.applicantCategory,
    matchedStudents,
    notifiedCount,
    graduateNotifiedCount,
    studentNotifiedCount,
    skippedDuplicateCount,
    skippedOptOutCount,
    skippedIneligibleCount,
    skippedFrequencyCapCount,
  };
}
