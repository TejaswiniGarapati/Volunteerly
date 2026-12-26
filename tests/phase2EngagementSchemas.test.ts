import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import {Event} from '../backend/models/Event.ts';
import {EventInvitation} from '../backend/models/EventInvitation.ts';
import {EventResponse} from '../backend/models/EventResponse.ts';
import {EventUpdate} from '../backend/models/EventUpdate.ts';
import {Notification} from '../backend/models/Notification.ts';
import {NotificationLog} from '../backend/models/NotificationLog.ts';
import {Registration} from '../backend/models/Registration.ts';
import {StudentPreference} from '../backend/models/StudentPreference.ts';
import {StudentRecommendation} from '../backend/models/StudentRecommendation.ts';
import {
  CATEGORY_AFFINITY_MAX,
  CATEGORY_AFFINITY_MIN,
  VOLUNTEERING_CATEGORIES,
  buildNotificationDedupeKey,
  clampCategoryAffinity,
  deriveDayOfWeekUtc,
  deriveEventTimingSlot,
  isWithinQuietHours,
  normalizeCategoryName,
  normalizeStringList,
  validateMatchingConfig,
  validateQuietHoursConfig,
} from '../backend/utils/engagementConstants.ts';
import {
  ACTIVE_REGISTRATION_STATUSES,
  normalizeRegistrationStatus,
  validateRegistrationTransition,
} from '../backend/utils/eventLifecycle.ts';

function hasIndex(
  model: {schema: mongoose.Schema},
  keys: Record<string, number>,
  options?: {unique?: boolean; hasPartialFilter?: boolean}
): boolean {
  const indexes = model.schema.indexes();
  return indexes.some(([idxKeys, idxOpts]) => {
    const keyEntries = Object.entries(keys);
    const matchesKeys =
      Object.keys(idxKeys).length === keyEntries.length &&
      keyEntries.every(([k, v]) => (idxKeys as Record<string, unknown>)[k] === v);
    if (!matchesKeys) return false;
    if (options?.unique !== undefined && Boolean(idxOpts?.unique) !== options.unique) {
      return false;
    }
    if (options?.hasPartialFilter && !idxOpts?.partialFilterExpression) {
      return false;
    }
    return true;
  });
}

test('engagementConstants helpers validate categories, lists, timings, quiet hours, and matching config', () => {
  assert.equal(VOLUNTEERING_CATEGORIES.length, 10);
  assert.equal(normalizeCategoryName('  healthcare AWARENESS '), 'Healthcare awareness');
  assert.equal(normalizeCategoryName('Unknown Cause'), null);

  assert.deepEqual(
    normalizeStringList('Teaching, mentoring, teaching, ', {maxItems: 5}),
    ['Teaching', 'mentoring']
  );
  assert.deepEqual(
    normalizeStringList(['Mumbai', ' mumbai ', 'Pune'], {lowercase: true}),
    ['mumbai', 'pune']
  );
  assert.throws(() => normalizeStringList([123]), /plain string/i);

  assert.equal(clampCategoryAffinity(999), CATEGORY_AFFINITY_MAX);
  assert.equal(clampCategoryAffinity(-50), CATEGORY_AFFINITY_MIN);
  assert.equal(clampCategoryAffinity(3.456), 3.46);

  assert.equal(deriveEventTimingSlot(new Date('2026-12-26T09:00:00Z')), 'morning');
  assert.equal(deriveEventTimingSlot(new Date('2026-12-26T14:00:00Z')), 'afternoon');
  assert.equal(deriveEventTimingSlot(new Date('2026-12-26T19:00:00Z')), 'evening');
  assert.equal(deriveEventTimingSlot(new Date('2026-12-26T02:00:00Z')), 'flexible');
  assert.equal(deriveDayOfWeekUtc(new Date('2026-12-26T09:00:00Z')), 'saturday');

  assert.equal(validateMatchingConfig({categoryWeight: 30, skillsWeight: 25}).valid, true);
  assert.equal(validateMatchingConfig({categoryWeight: 90, skillsWeight: 30}).valid, false);
  assert.equal(validateMatchingConfig({minMatchScore: -5}).valid, false);

  assert.equal(
    validateQuietHoursConfig({startHour: 22, endHour: 7, timezone: 'Asia/Kolkata'}).valid,
    true
  );
  assert.equal(validateQuietHoursConfig({startHour: 24}).valid, false);
  assert.equal(validateQuietHoursConfig({timezone: 'Invalid/Zone'}).valid, false);

  // Overnight wrap quiet hours in UTC: 22:00 - 07:00
  const quiet = {enabled: true, startHour: 22, endHour: 7, timezone: 'UTC'};
  assert.equal(isWithinQuietHours(new Date('2026-12-26T23:30:00Z'), quiet), true);
  assert.equal(isWithinQuietHours(new Date('2026-12-26T06:59:00Z'), quiet), true);
  assert.equal(isWithinQuietHours(new Date('2026-12-26T12:00:00Z'), quiet), false);
  assert.equal(
    isWithinQuietHours(new Date('2026-12-26T23:30:00Z'), {...quiet, enabled: false}),
    false
  );

  // Dedupe key normalizes unsafe chars
  const key = buildNotificationDedupeKey(['Invite', 'Event 123', 'USER@A']);
  assert.equal(key, 'invite:event-123:user-a');
});

test('extended Event schema preserves legacy compatibility and validates new engagement fields', async () => {
  const ngoId = new mongoose.Types.ObjectId();
  const start = new Date('2027-01-15T09:00:00Z');
  const end = new Date('2027-01-15T15:00:00Z');
  const deadline = new Date('2027-01-14T23:59:00Z');

  // Legacy minimal document still validates cleanly
  const legacyEvent = new Event({
    ngoUserId: ngoId,
    title: 'Legacy Education Drive',
    description: 'Teaching foundational math and reading skills to children.',
    category: 'Education',
    location: 'Hyderabad',
    startDate: start,
    endDate: end,
    registrationDeadline: deadline,
    maxVolunteers: 30,
    creditAwardMode: 'per_event',
    creditsOffered: 10,
    maxCreditsPerEvent: 10,
  });
  await legacyEvent.validate();
  assert.equal(legacyEvent.waitlistEnabled, true);
  assert.equal(legacyEvent.timingSlot, 'flexible');
  assert.equal(legacyEvent.isRecruitingShortage, false);

  const badMinEvent = new Event({
    ngoUserId: ngoId,
    title: 'Bad Min Volunteers Event',
    description: 'minVolunteers exceeds maxVolunteers.',
    category: 'Environment',
    location: 'Chennai',
    startDate: start,
    endDate: end,
    registrationDeadline: deadline,
    maxVolunteers: 10,
    minVolunteers: 15,
    creditAwardMode: 'per_event',
    creditsOffered: 5,
    maxCreditsPerEvent: 5,
  });
  await assert.rejects(badMinEvent.validate(), /minVolunteers cannot exceed maxVolunteers/i);

  const badMatchEvent = new Event({
    ngoUserId: ngoId,
    title: 'Bad Matching Weights Event',
    description: 'Sum of matchingConfig weights exceeds 100.',
    category: 'Environment',
    location: 'Chennai',
    startDate: start,
    endDate: end,
    registrationDeadline: deadline,
    maxVolunteers: 10,
    creditAwardMode: 'per_event',
    creditsOffered: 5,
    maxCreditsPerEvent: 5,
    matchingConfig: {categoryWeight: 70, skillsWeight: 50},
  });
  await assert.rejects(badMatchEvent.validate(), /Sum of matchingConfig weights/i);

  assert.equal(
    hasIndex(Event, {status: 1, isRecruitingShortage: 1, registrationDeadline: 1}),
    true
  );
});

test('extended Registration schema and lifecycle helpers support waitlist and feedback backward-compatibly', async () => {
  const eventId = new mongoose.Types.ObjectId();
  const studentId = new mongoose.Types.ObjectId();

  const waitlistedReg = new Registration({
    eventId,
    studentUserId: studentId,
    status: 'waitlisted',
    waitlistPosition: 1,
    seatOfferedAt: new Date('2027-01-10T10:00:00Z'),
    seatOfferExpiresAt: new Date('2027-01-11T10:00:00Z'),
    feedback: {rating: 5, comment: 'Well organized camp!'},
  });
  await waitlistedReg.validate();
  assert.ok(waitlistedReg.waitlistedAt instanceof Date);

  const badOfferWindow = new Registration({
    eventId,
    studentUserId: studentId,
    status: 'waitlisted',
    seatOfferedAt: new Date('2027-01-11T10:00:00Z'),
    seatOfferExpiresAt: new Date('2027-01-10T10:00:00Z'),
  });
  await assert.rejects(badOfferWindow.validate(), /seatOfferExpiresAt must be after/i);

  const badFeedback = new Registration({
    eventId,
    studentUserId: studentId,
    status: 'approved',
    feedback: {rating: 6, comment: 'Out of range'},
  });
  await assert.rejects(badFeedback.validate());

  assert.equal(normalizeRegistrationStatus('waitlisted'), 'waitlisted');
  assert.equal((ACTIVE_REGISTRATION_STATUSES as readonly string[]).includes('waitlisted'), true);
  assert.equal(
    validateRegistrationTransition({currentStatus: 'pending', nextStatus: 'waitlisted'}).valid,
    true
  );
  assert.equal(
    validateRegistrationTransition({currentStatus: 'waitlisted', nextStatus: 'approved'}).valid,
    true
  );
  assert.equal(
    hasIndex(Registration, {eventId: 1, status: 1, waitlistPosition: 1}),
    true
  );
});

test('extended Notification schema supports engagement types, dedupeKey, and partial unique index', async () => {
  const userId = new mongoose.Types.ObjectId();
  const eventId = new mongoose.Types.ObjectId();

  // Existing notification types still validate cleanly
  const legacyNotif = new Notification({
    recipientUserId: userId,
    title: 'Account Approved',
    message: 'Your account has been approved.',
    type: 'verification',
  });
  await legacyNotif.validate();
  assert.equal(legacyNotif.priority, 'normal');
  assert.equal(legacyNotif.category, 'transactional');

  const inviteNotif = new Notification({
    recipientUserId: userId,
    title: 'New Event Invitation',
    message: 'You were matched to an Environment drive.',
    type: 'invitation',
    priority: 'normal',
    category: 'promotional',
    eventId,
    deepLink: `/student/events/${String(eventId)}`,
    dedupeKey: buildNotificationDedupeKey(['invitation', String(eventId), String(userId)]),
  });
  await inviteNotif.validate();

  assert.equal(
    hasIndex(Notification, {recipientUserId: 1, dedupeKey: 1}, {unique: true, hasPartialFilter: true}),
    true
  );
  assert.equal(hasIndex(Notification, {recipientUserId: 1, isRead: 1, createdAt: -1}), true);
});

test('StudentPreference schema validates categories, quiet hours, affinities, and indexes', async () => {
  const studentId = new mongoose.Types.ObjectId();

  const pref = new StudentPreference({
    studentUserId: studentId,
    preferredCategories: ['Education', 'Digital literacy'],
    skills: ['Teaching', 'Python'],
    qualifications: ['B.Tech 2nd Year'],
    preferredLocations: ['Vijayawada', 'Hyderabad'],
    preferredDays: ['saturday', 'sunday'],
    preferredTimings: ['morning'],
    volunteeringMode: 'both',
    notificationPreferences: {
      frequency: 'daily',
      pausePromotional: false,
      emailEnabled: true,
      quietHours: {enabled: true, startHour: 22, endHour: 7, timezone: 'Asia/Kolkata'},
    },
    categoryAffinities: new Map([
      ['Education', 50], // should clamp to 20
      ['Animal welfare', -40], // should clamp to -10
    ]),
  });
  await pref.validate();
  assert.equal(pref.categoryAffinities.get('Education'), CATEGORY_AFFINITY_MAX);
  assert.equal(pref.categoryAffinities.get('Animal welfare'), CATEGORY_AFFINITY_MIN);

  const badCategory = new StudentPreference({
    studentUserId: studentId,
    preferredCategories: ['Invalid Category' as never],
  });
  await assert.rejects(badCategory.validate());

  const badQuiet = new StudentPreference({
    studentUserId: studentId,
    notificationPreferences: {
      frequency: 'immediate',
      pausePromotional: false,
      emailEnabled: true,
      quietHours: {enabled: true, startHour: 22, endHour: 7, timezone: 'Not/Real'},
    },
  });
  await assert.rejects(badQuiet.validate(), /Invalid timezone/i);

  assert.equal(hasIndex(StudentPreference, {studentUserId: 1}, {unique: true}), true);
  assert.equal(hasIndex(StudentPreference, {preferredCategories: 1}), true);
});

test('EventInvitation, EventResponse, StudentRecommendation, EventUpdate, and NotificationLog enforce invariants and unique indexes', async () => {
  const ngoId = new mongoose.Types.ObjectId();
  const studentId = new mongoose.Types.ObjectId();
  const eventId = new mongoose.Types.ObjectId();

  const invitation = new EventInvitation({
    eventId,
    studentUserId: studentId,
    ngoUserId: ngoId,
    matchScore: 82,
    matchBreakdown: {
      categoryScore: 30,
      skillsScore: 20,
      locationScore: 15,
      modeScore: 10,
      scheduleScore: 7,
      historyAdjustment: 0,
    },
    matchReasons: ['Matches your preferred category: Education', 'Matches skill: Teaching'],
  });
  await invitation.validate();
  assert.equal(invitation.status, 'unanswered');
  assert.equal(invitation.round, 1);
  assert.equal(
    hasIndex(EventInvitation, {eventId: 1, studentUserId: 1}, {unique: true}),
    true
  );

  // EventResponse: NO with reason + note is valid
  const noResp = new EventResponse({
    invitationId: invitation._id,
    eventId,
    studentUserId: studentId,
    response: 'no',
    declineReason: 'date_timing_conflict',
    declineNote: 'Semester exams on the same day.',
  });
  await noResp.validate();

  // EventResponse: YES must NOT allow declineReason or reminderRequested
  const yesWithReason = new EventResponse({
    invitationId: invitation._id,
    eventId,
    studentUserId: studentId,
    response: 'yes',
    declineReason: 'location_too_far',
  });
  await assert.rejects(yesWithReason.validate(), /declineReason is only allowed/i);

  const yesWithReminder = new EventResponse({
    invitationId: invitation._id,
    eventId,
    studentUserId: studentId,
    response: 'yes',
    reminderRequested: true,
  });
  await assert.rejects(yesWithReminder.validate(), /reminderRequested is only allowed/i);

  // EventResponse: MAYBE with reminderRequested is valid
  const maybeResp = new EventResponse({
    invitationId: invitation._id,
    eventId,
    studentUserId: studentId,
    response: 'maybe',
    reminderRequested: true,
  });
  await maybeResp.validate();

  assert.equal(hasIndex(EventResponse, {invitationId: 1}, {unique: true}), true);
  assert.equal(
    hasIndex(EventResponse, {eventId: 1, studentUserId: 1}, {unique: true}),
    true
  );

  // StudentRecommendation
  const rec = new StudentRecommendation({
    studentUserId: studentId,
    eventId,
    score: 76,
    matchReasons: ['Matches your preferred day: Saturday'],
    eligibilityPassed: true,
  });
  await rec.validate();
  assert.equal(
    hasIndex(StudentRecommendation, {studentUserId: 1, eventId: 1}, {unique: true}),
    true
  );

  // EventUpdate
  const update = new EventUpdate({
    eventId,
    ngoUserId: ngoId,
    changeType: 'date_change',
    summary: 'Moved start date by 2 days due to campus exams.',
    previousValues: {startDate: '2027-01-15T09:00:00Z'},
    newValues: {startDate: '2027-01-17T09:00:00Z'},
    affectedCount: 12,
    notifiedCount: 12,
  });
  await update.validate();
  assert.equal(hasIndex(EventUpdate, {eventId: 1, createdAt: -1}), true);

  // NotificationLog
  const log = new NotificationLog({
    recipientUserId: studentId,
    eventId,
    channel: 'email',
    category: 'transactional',
    priority: 'important',
    notificationType: 'event_update',
    subject: 'Event Date Changed',
    bodyText: 'Your registered event moved to Jan 17.',
    status: 'pending',
    dedupeKey: buildNotificationDedupeKey(['update', String(update._id), String(studentId)]),
  });
  await log.validate();
  assert.equal(log.attempts, 0);
  assert.equal(log.maxAttempts, 3);
  assert.equal(hasIndex(NotificationLog, {status: 1, nextAttemptAt: 1, channel: 1}), true);
  assert.equal(
    hasIndex(
      NotificationLog,
      {recipientUserId: 1, channel: 1, dedupeKey: 1},
      {unique: true, hasPartialFilter: true}
    ),
    true
  );
});
