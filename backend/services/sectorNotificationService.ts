import {AuditLog} from '../models/AuditLog.ts';
import type {IEvent} from '../models/Event.ts';
import {NgoProfile} from '../models/NgoProfile.ts';
import {StudentPreference} from '../models/StudentPreference.ts';
import {User} from '../models/User.ts';
import {
  formatEventSectorDisplay,
  isValidVolunteeringSector,
} from '../utils/volunteeringSectors.ts';
import {escapeHtml} from '../utils/sanitize.ts';
import {enqueueNotification} from './notificationService.ts';

export interface SectorNotificationDispatchResult {
  eventId: string;
  sector: string | null;
  matchedStudents: number;
  notifiedCount: number;
  skippedDuplicateCount: number;
  skippedOptOutCount: number;
  skippedReason?: string;
}

/**
 * Dispatches deduplicated interest-based opportunity notifications ONLY to approved students
 * who explicitly selected the event's Volunteering Sector and have opportunity notifications enabled.
 *
 * Guarantees:
 * - Never assumes interests when a student has selected none.
 * - Never notifies for unclassified or unpublished events.
 * - Unique dedupeKey per (eventId, studentUserId) guarantees that editing an event's sector
 *   only notifies newly matching students and never re-notifies previously notified students.
 * - Never affects or blocks mandatory/transactional notifications.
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

  if (event.status !== 'published') {
    return {
      eventId: eventIdStr,
      sector: event.sector ?? null,
      matchedStudents: 0,
      notifiedCount: 0,
      skippedDuplicateCount: 0,
      skippedOptOutCount: 0,
      skippedReason: 'event_not_published',
    };
  }

  if (!event.sector || !isValidVolunteeringSector(event.sector)) {
    return {
      eventId: eventIdStr,
      sector: null,
      matchedStudents: 0,
      notifiedCount: 0,
      skippedDuplicateCount: 0,
      skippedOptOutCount: 0,
      skippedReason: 'event_requires_classification',
    };
  }

  const sector = event.sector;
  const sectorLabel = formatEventSectorDisplay(sector, event.sectorOtherDescription);

  const prefs = await StudentPreference.find({
    interestedSectors: sector,
  })
    .select('studentUserId interestedSectors notificationPreferences')
    .limit(2000)
    .lean();

  if (prefs.length === 0) {
    return {
      eventId: eventIdStr,
      sector,
      matchedStudents: 0,
      notifiedCount: 0,
      skippedDuplicateCount: 0,
      skippedOptOutCount: 0,
      skippedReason: 'no_matching_students',
    };
  }

  const candidateUserIds = prefs.map((p) => p.studentUserId);
  const approvedStudents = await User.find({
    _id: {$in: candidateUserIds},
    role: 'student',
    status: 'approved',
  })
    .select('_id email')
    .lean();

  const approvedSet = new Set(approvedStudents.map((u) => String(u._id)));

  const ngoProfile = await NgoProfile.findOne({userId: event.ngoUserId})
    .select('organizationName')
    .lean()
    .catch(() => null);
  const ngoName = ngoProfile?.organizationName || 'a verified NGO';

  const dateLabel = event.startDate
    ? new Date(event.startDate).toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : 'Upcoming';

  const deepLink = `/dashboard?tab=discover&eventId=${eventIdStr}`;
  const title = `New ${sector} Volunteering Opportunity: ${event.title}`;
  const message = `${ngoName} published "${event.title}" in ${sectorLabel} (${event.isRemote ? 'Online' : event.location} • ${dateLabel}). It matches your volunteering interests.`;

  const emailSubject = `New ${sector} Opportunity: ${event.title}`;
  const emailHtml = `
    <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#1f2937;">
      <h2 style="color:#0f5c4d;margin-bottom:8px;">New ${escapeHtml(sector)} Opportunity</h2>
      <p style="line-height:1.6;">Hi Volunteer,</p>
      <p style="line-height:1.6;"><strong>${escapeHtml(ngoName)}</strong> has published a volunteering event that matches your selected interest in <strong>${escapeHtml(sectorLabel)}</strong>:</p>
      <div style="background:#f4f7f5;border:1px solid #d5e2dc;border-radius:10px;padding:14px 16px;margin:16px 0;">
        <div style="font-size:16px;font-weight:700;color:#111827;">${escapeHtml(event.title)}</div>
        <div style="font-size:13px;color:#4b5563;margin-top:6px;">Sector: ${escapeHtml(sectorLabel)}</div>
        <div style="font-size:13px;color:#4b5563;margin-top:2px;">Mode / Location: ${escapeHtml(event.isRemote ? 'Online / Remote' : event.location)}</div>
        <div style="font-size:13px;color:#4b5563;margin-top:2px;">Date: ${escapeHtml(dateLabel)}</div>
      </div>
      <p style="font-size:13px;color:#6b7280;line-height:1.5;">You received this announcement because ${escapeHtml(sector)} is listed in your Volunteering Interests. You can manage your interests or toggle opportunity alerts anytime in your profile preferences.</p>
    </div>
  `.trim();
  const emailText = `New ${sector} Opportunity: ${event.title} by ${ngoName}\nSector: ${sectorLabel}\nLocation: ${
    event.isRemote ? 'Online / Remote' : event.location
  }\nDate: ${dateLabel}\n\nVisit Volunteerly to view details and register: ${deepLink}`;

  let matchedStudents = 0;
  let notifiedCount = 0;
  let skippedDuplicateCount = 0;
  let skippedOptOutCount = 0;

  for (const pref of prefs) {
    const sid = String(pref.studentUserId);
    if (!approvedSet.has(sid)) continue;

    matchedStudents += 1;

    const opportunityEnabled =
      pref.notificationPreferences?.opportunityNotificationsEnabled !== false;
    const promotionalPaused = Boolean(pref.notificationPreferences?.pausePromotional);

    if (!opportunityEnabled || promotionalPaused) {
      skippedOptOutCount += 1;
      continue;
    }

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
      // Strict per-(event, student) dedupeKey ensures sector edits NEVER re-notify already notified students
      dedupeKey: `sector-evt:${eventIdStr}:${sid}`,
      metadata: {
        kind: 'sector_interest_match',
        sector,
        sectorOtherDescription: event.sectorOtherDescription || null,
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
      reason: options.reason || 'event_published',
      matchedStudents,
      notifiedCount,
      skippedDuplicateCount,
      skippedOptOutCount,
    },
  }).catch(() => undefined);

  return {
    eventId: eventIdStr,
    sector,
    matchedStudents,
    notifiedCount,
    skippedDuplicateCount,
    skippedOptOutCount,
  };
}
