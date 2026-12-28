import type {IEvent} from '../models/Event.ts';
import {Event} from '../models/Event.ts';
import {Notification} from '../models/Notification.ts';
import {StudentPreference} from '../models/StudentPreference.ts';
import {User} from '../models/User.ts';
import {estimateApproximateDistance} from './locationService.ts';

function normList(items: unknown): string[] {
  if (!Array.isArray(items)) return [];
  return items.map((i) => String(i || '').trim().toLowerCase()).filter(Boolean);
}

export interface NearbyEventMatchResult {
  eventId: string;
  title: string;
  category: string;
  location: string;
  isRemote: boolean;
  startDate: Date;
  endDate: Date;
  approximateDistanceKm: number | null;
  proximityLabel: string;
  matchReasons: string[];
  score: number;
}

/**
 * Finds published upcoming events near a student's opt-in coarse location.
 * Uses only city/area/pincode (zero continuous GPS tracking or street addresses).
 */
export async function findNearbyEventsForStudent(params: {
  studentUserId: string;
  limit?: number;
  now?: Date;
}): Promise<NearbyEventMatchResult[]> {
  const {studentUserId, limit = 12, now = new Date()} = params;
  const pref = await StudentPreference.findOne({studentUserId}).lean();
  const radiusKm = Math.min(500, Math.max(1, Number(pref?.notificationPreferences?.nearbyRadiusKm ?? pref?.maxTravelDistanceKm ?? 25)));

  const events = await Event.find({
    status: 'published',
    startDate: {$gt: now},
  })
    .select('title category location isRemote eventCity eventArea eventPincode startDate endDate requiredSkills maxVolunteers registeredCount overflowBuffer')
    .sort({startDate: 1})
    .limit(60)
    .lean();

  const prefCats = new Set(normList(pref?.preferredCategories));
  const prefSkills = new Set(normList(pref?.skills));

  const results: NearbyEventMatchResult[] = [];
  for (const ev of events) {
    const dist = estimateApproximateDistance({
      student: {
        city: pref?.homeCity || '',
        area: pref?.homeArea || '',
        pincode: pref?.homePincode || '',
      },
      event: {
        city: ev.eventCity || '',
        area: ev.eventArea || '',
        pincode: ev.eventPincode || '',
        rawText: ev.location || '',
      },
      isRemote: Boolean(ev.isRemote),
      maxTravelDistanceKm: radiusKm,
    });

    const isNearby =
      Boolean(ev.isRemote) ||
      (dist.distanceKm !== null && dist.distanceKm <= radiusKm);

    if (!isNearby && (pref?.homeCity || pref?.homePincode)) {
      continue;
    }

    const matchReasons: string[] = [];
    let score = 40;
    if (ev.isRemote) {
      score += 20;
      matchReasons.push('Online / remote participation');
    } else if (dist.distanceKm !== null && dist.distanceKm <= radiusKm) {
      score += dist.distanceKm <= 10 ? 30 : 20;
      matchReasons.push(dist.proximityLabel);
    }

    const catNorm = String(ev.category || '').trim().toLowerCase();
    if (catNorm && prefCats.has(catNorm)) {
      score += 20;
      matchReasons.push(`Matches your interest: ${ev.category}`);
    }

    const reqSkills = normList(ev.requiredSkills);
    const skillOverlap = reqSkills.filter((s) => prefSkills.has(s));
    if (skillOverlap.length > 0) {
      score += Math.min(20, skillOverlap.length * 10);
      matchReasons.push(`Matches ${skillOverlap.length} skill(s)`);
    }

    results.push({
      eventId: String(ev._id),
      title: ev.title,
      category: ev.category,
      location: ev.location,
      isRemote: Boolean(ev.isRemote),
      startDate: ev.startDate,
      endDate: ev.endDate,
      approximateDistanceKm: dist.distanceKm,
      proximityLabel: dist.proximityLabel,
      matchReasons,
      score: Math.min(100, score),
    });
  }

  results.sort((a, b) => b.score - a.score || (a.approximateDistanceKm ?? 999) - (b.approximateDistanceKm ?? 999));
  return results.slice(0, limit);
}

/**
 * Sends privacy-preserving, deduplicated nearby event notifications to opted-in students.
 * Never exposes any student's location to NGOs or other users.
 */
export async function notifyNearbyEligibleStudentsForEvent(
  event: IEvent,
  now: Date = new Date()
): Promise<{notifiedCount: number; skippedOptOutCount: number}> {
  if (event.status !== 'published' || event.nearbyNotificationsSentAt) {
    return {notifiedCount: 0, skippedOptOutCount: 0};
  }

  const prefs = await StudentPreference.find({
    'notificationPreferences.nearbyEventsEnabled': {$ne: false},
    $or: [
      {homeCity: {$ne: ''}},
      {homePincode: {$ne: ''}},
      {preferredCategories: {$in: [event.category]}},
    ],
  } as Record<string, unknown>)
    .select('studentUserId homeCity homeArea homePincode maxTravelDistanceKm preferredCategories skills notificationPreferences')
    .limit(200)
    .lean();

  if (prefs.length === 0) {
    event.nearbyNotificationsSentAt = now;
    await event.save();
    return {notifiedCount: 0, skippedOptOutCount: 0};
  }

  const approvedUsers = await User.find({
    _id: {$in: prefs.map((p) => p.studentUserId)},
    role: 'student',
    status: 'approved',
  })
    .select('_id email')
    .lean();
  const userMap = new Map(approvedUsers.map((u) => [String(u._id), u]));

  let notifiedCount = 0;
  let skippedOptOutCount = 0;

  for (const pref of prefs) {
    const sid = String(pref.studentUserId);
    const user = userMap.get(sid);
    if (!user) continue;

    const muted = normList(pref.notificationPreferences?.mutedCategories);
    if (pref.notificationPreferences?.pausePromotional || muted.includes('nearby')) {
      skippedOptOutCount += 1;
      continue;
    }

    const radiusKm = Math.min(
      500,
      Math.max(1, Number(pref.notificationPreferences?.nearbyRadiusKm ?? pref.maxTravelDistanceKm ?? 25))
    );

    const dist = estimateApproximateDistance({
      student: {
        city: pref.homeCity || '',
        area: pref.homeArea || '',
        pincode: pref.homePincode || '',
      },
      event: {
        city: event.eventCity || '',
        area: event.eventArea || '',
        pincode: event.eventPincode || '',
        rawText: event.location || '',
      },
      isRemote: Boolean(event.isRemote),
      maxTravelDistanceKm: radiusKm,
    });

    const withinRadius = Boolean(event.isRemote) || (dist.distanceKm !== null && dist.distanceKm <= radiusKm);
    if (!withinRadius) continue;

    const isCategoryMatch = normList(pref.preferredCategories).includes(
      String(event.category || '').trim().toLowerCase()
    );
    const distanceText = event.isRemote ? 'Online opportunity' : dist.proximityLabel;

    await Notification.create({
      recipientUserId: user._id,
      type: 'nearby',
      priority: 'normal',
      category: 'promotional',
      title: `Nearby Volunteering Opportunity: ${event.title}`,
      message: `${distanceText} • Category: ${event.category}${isCategoryMatch ? ' (matches your interests)' : ''}. Applications are now open.`,
      relatedEntityId: String(event._id),
      eventId: event._id,
      deepLink: `/student?tab=events`,
      dedupeKey: `nearby-evt:${String(event._id)}:${sid}`,
      isRead: false,
      emailSent: false,
    }).catch(() => undefined);

    notifiedCount += 1;
  }

  event.nearbyNotificationsSentAt = now;
  await event.save();

  return {notifiedCount, skippedOptOutCount};
}
