import assert from 'node:assert/strict';
import {afterEach, describe, it} from 'node:test';
import mongoose from 'mongoose';
import {validateImageMagicBytes} from '../backend/middleware/upload.ts';
import {Attendance} from '../backend/models/Attendance.ts';
import {AuditLog} from '../backend/models/AuditLog.ts';
import {AutomationJobState} from '../backend/models/AutomationJobState.ts';
import {Certificate} from '../backend/models/Certificate.ts';
import {CreditTransaction} from '../backend/models/CreditTransaction.ts';
import {Event} from '../backend/models/Event.ts';
import {EventFeedback} from '../backend/models/EventFeedback.ts';
import {ImpactReport} from '../backend/models/ImpactReport.ts';
import {NgoProfile} from '../backend/models/NgoProfile.ts';
import {Notification} from '../backend/models/Notification.ts';
import {NotificationLog} from '../backend/models/NotificationLog.ts';
import {Registration} from '../backend/models/Registration.ts';
import {StudentPreference} from '../backend/models/StudentPreference.ts';
import {StudentProfile} from '../backend/models/StudentProfile.ts';
import {Task} from '../backend/models/Task.ts';
import {User} from '../backend/models/User.ts';
import {adminGetUnifiedExceptionQueue} from '../backend/controllers/enhancementController.ts';
import {
  computeNgoReliabilityProfile,
  computeVolunteerEffectivenessProfile,
  submitEffectivenessDispute,
} from '../backend/services/effectivenessService.ts';
import {
  EVENT_CLOSURE_STEP_KEYS,
  runEventClosureChecklist,
} from '../backend/services/lifecycleEngineService.ts';
import {notifyNearbyEligibleStudentsForEvent} from '../backend/services/locationNotificationService.ts';
import {
  computeNgoVerificationBadges,
  computeStudentVerificationBadges,
  containsRawAadhaarNumber,
  detectAndFlagExpiredVerifications,
  submitStudentIdentityVerification,
  validateVerificationTransition,
} from '../backend/services/verificationEngineService.ts';

function chainable<T>(value: T) {
  const q: any = {
    select: () => q,
    sort: () => q,
    limit: () => q,
    skip: () => q,
    populate: () => q,
    lean: async () => value,
    then: (res: any, rej: any) => Promise.resolve(value).then(res, rej),
  };
  return q;
}

const restorers: Array<() => void> = [];
function stub<T extends object, K extends keyof T>(obj: T, key: K, impl: T[K]) {
  const orig = obj[key];
  obj[key] = impl;
  restorers.push(() => {
    obj[key] = orig;
  });
}

afterEach(() => {
  while (restorers.length > 0) {
    restorers.pop()!();
  }
});

describe('Platform Enhancement — Engines 1–4, Media Security, Nearby & Exceptions', () => {
  it('1. Verification engine: blocks raw 12-digit Aadhaar, requires consent, validates transitions & badges', async () => {
    assert.equal(containsRawAadhaarNumber('1234 5678 9012'), true);
    assert.equal(containsRawAadhaarNumber('123456789012'), true);
    assert.equal(containsRawAadhaarNumber('1234-5678-9012'), true);
    assert.equal(containsRawAadhaarNumber('9012'), false);
    assert.equal(containsRawAadhaarNumber('DIGILOCKER-REF-88'), false);

    assert.equal(validateVerificationTransition('pending', 'under_review').valid, true);
    assert.equal(validateVerificationTransition('verified', 'pending').valid, false);
    assert.equal(validateVerificationTransition('verified', 're_verification_required').valid, true);
    assert.equal(validateVerificationTransition('revoked', 'verified').valid, false);

    // Reject missing consent
    const noConsent = await submitStudentIdentityVerification({
      studentUserId: new mongoose.Types.ObjectId(),
      method: 'masked_document',
      consentGiven: false,
      maskedLast4: '4321',
    });
    assert.equal(noConsent.ok, false);
    assert.equal(noConsent.status, 400);

    // Reject raw Aadhaar inside notes/ref
    const leaked = await submitStudentIdentityVerification({
      studentUserId: new mongoose.Types.ObjectId(),
      method: 'masked_document',
      consentGiven: true,
      notes: 'My aadhaar is 2345 6789 0123',
    });
    assert.equal(leaked.ok, false);
    assert.equal(leaked.status, 400);

    // Badges never imply government endorsement & NGO doc upload alone != verified
    const studentBadges = computeStudentVerificationBadges(
      {status: 'approved', verificationState: 'verified', identityVerification: {method: 'masked_document', status: 'verified', consentGiven: true}},
      {collegeVerificationStatus: 'verified'}
    );
    assert.equal(studentBadges.every((b) => b.impliesGovernmentEndorsement === false), true);
    assert.equal(studentBadges.every((b) => b.earned === true), true);

    const unverifiedNgoBadges = computeNgoVerificationBadges(
      {status: 'pending', verificationState: 'pending'},
      {
        registrationVerificationStatus: 'pending',
        signingAuthorityVerificationStatus: 'pending',
        certificateIssuanceAuthorized: false,
        documents: [{docType: 'registration_certificate'} as any],
      }
    );
    assert.equal(unverifiedNgoBadges.every((b) => b.earned === false), true);
  });

  it('2. Verification expiry detection transitions expired verified users to re_verification_required', async () => {
    const uid = new mongoose.Types.ObjectId();
    let saved = false;
    const fakeUser: any = {
      _id: uid,
      email: 'expired@example.edu',
      role: 'student',
      verificationState: 'verified',
      verificationExpiresAt: new Date('2020-01-01T00:00:00Z'),
      verificationHistory: [],
      save: async () => {
        saved = true;
      },
    };
    stub(User, 'find', (() => chainable([fakeUser])) as any);
    stub(AuditLog, 'create', (async (doc: any) => doc) as any);
    stub(Notification, 'create', (async (doc: any) => doc) as any);

    const res = await detectAndFlagExpiredVerifications(new Date('2026-01-01T00:00:00Z'));
    assert.equal(res.flaggedCount, 1);
    assert.equal(fakeUser.verificationState, 're_verification_required');
    assert.equal(saved, true);
    assert.equal(fakeUser.verificationHistory.length, 1);
  });

  it('3. Volunteer effectiveness computes 3 separate explainable scores and logs disputes without auto-exclusion', async () => {
    const sid = new mongoose.Types.ObjectId();
    const eid = new mongoose.Types.ObjectId();
    stub(StudentProfile, 'findOne', (() => chainable({skills: ['first aid', 'teaching']})) as any);
    stub(StudentPreference, 'findOne', (() => chainable({skills: ['teaching'], qualifications: ['CPR']})) as any);
    stub(Registration, 'find', (() => chainable([{eventId: eid, status: 'approved'}, {eventId: new mongoose.Types.ObjectId(), status: 'approved'}])) as any);
    stub(Attendance, 'find', (() => chainable([{eventId: eid, status: 'present', hoursServed: 6}])) as any);
    stub(Event, 'find', (() => chainable([{category: 'Education'}])) as any);
    stub(Task, 'find', (() => chainable([{status: 'completed'}, {status: 'completed'}])) as any);
    stub(Certificate, 'countDocuments', (async () => 1) as any);
    stub(EventFeedback, 'countDocuments', (async () => 1) as any);
    stub(AuditLog, 'countDocuments', (async () => 0) as any);

    const eff = await computeVolunteerEffectivenessProfile(sid);
    assert.ok(eff.scores.reliability.score >= 80);
    assert.ok(eff.scores.performance.score >= 70);
    assert.ok(eff.scores.experience.score > 0);
    assert.equal(eff.dataProvenance.autoExclusionAllowed, false);
    assert.equal(eff.dataProvenance.selfReportedSkillsCount, 2);
    assert.ok(eff.dataProvenance.sensitiveAttributesExcluded.includes('aadhaar'));

    let capturedAction = '';
    stub(AuditLog, 'create', (async (doc: any) => {
      capturedAction = doc.action;
      return {_id: new mongoose.Types.ObjectId(), ...doc};
    }) as any);
    const dispute = await submitEffectivenessDispute({
      studentUserId: sid,
      dimension: 'reliability',
      reason: 'Attendance verification timestamp was mistakenly logged as absent.',
    });
    assert.equal(dispute.ok, true);
    assert.equal(capturedAction, 'EFFECTIVENESS_DISPUTE_SUBMITTED');
  });

  it('4. NGO reliability profile keeps unresolved complaints strictly separate from verified metrics', async () => {
    const ngoId = new mongoose.Types.ObjectId();
    const ev1 = new mongoose.Types.ObjectId();
    stub(Event, 'find', (() =>
      chainable([
        {_id: ev1, status: 'completed', isOutdoor: true, safetyDeclarationStatus: 'approved', closureCompletedAt: new Date()},
        {_id: new mongoose.Types.ObjectId(), status: 'cancelled', isOutdoor: false, safetyDeclarationStatus: 'not_required'},
      ])) as any);
    stub(Certificate, 'countDocuments', (async () => 12) as any);
    stub(ImpactReport, 'countDocuments', (async () => 1) as any);
    stub(AuditLog, 'countDocuments', (async () => 3) as any);
    stub(EventFeedback, 'find', (() => chainable([{overallRating: 5}, {overallRating: 4}])) as any);
    stub(Registration, 'countDocuments', (async () => 10) as any);
    stub(Attendance, 'countDocuments', (async () => 9) as any);

    const rel = await computeNgoReliabilityProfile(ngoId);
    assert.equal(rel.verifiedMetrics.completedEventsCount, 1);
    assert.equal(rel.verifiedMetrics.averageVolunteerFeedback, 4.5);
    assert.equal(rel.verifiedMetrics.outdoorSafetyCompliancePercent, 100);
    assert.equal(rel.unresolvedComplaints.count, 3);
    assert.equal(rel.unresolvedComplaints.publiclyPenalizedByUnverifiedComplaints, false);
  });

  it('5. Image upload magic-byte validation rejects spoofed files and accepts real JPEG, PNG, WebP', () => {
    const fakeScript = Buffer.from('<script>alert(1)</script>not an image');
    assert.equal(validateImageMagicBytes(fakeScript).valid, false);

    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
    assert.deepEqual(validateImageMagicBytes(jpeg), {valid: true, format: 'jpeg'});

    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
    assert.deepEqual(validateImageMagicBytes(png), {valid: true, format: 'png'});

    const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP')]);
    assert.deepEqual(validateImageMagicBytes(webp), {valid: true, format: 'webp'});
  });

  it('6. 11-step event closure checklist completes all 11 steps idempotently', async () => {
    const evId = new mongoose.Types.ObjectId();
    const ngoId = new mongoose.Types.ObjectId();
    const fakeEvent: any = {
      _id: evId,
      ngoUserId: ngoId,
      title: 'Clean Lake Drive',
      status: 'completed',
      isOutdoor: false,
      startDate: new Date('2026-01-01T08:00:00Z'),
      endDate: new Date('2026-01-01T12:00:00Z'),
      eventTimezone: 'Asia/Kolkata',
      closureSteps: {},
      save: async () => undefined,
    };

    stub(Attendance, 'countDocuments', (async () => 0) as any);
    stub(Attendance, 'find', (() => chainable([])) as any);
    stub(EventFeedback, 'find', (() => chainable([])) as any);
    stub(Task, 'find', (() => chainable([])) as any);
    stub(Certificate, 'countDocuments', (async () => 0) as any);
    stub(CreditTransaction, 'find', (() => chainable([])) as any);
    stub(Registration, 'countDocuments', (async () => 0) as any);
    stub(Registration, 'find', (() => chainable([])) as any);
    stub(ImpactReport, 'findOne', (async () => null) as any);
    stub(ImpactReport, 'create', (async (doc: any) => doc) as any);

    const res = await runEventClosureChecklist(fakeEvent, new Date('2026-01-02T00:00:00Z'));
    assert.equal(res.totalSteps, 11);
    assert.equal(res.completedSteps, 11);
    for (const key of EVENT_CLOSURE_STEP_KEYS) {
      assert.equal(fakeEvent.closureSteps[key]?.status, 'completed');
    }
    assert.ok(fakeEvent.closureCompletedAt instanceof Date);
  });

  it('7. Nearby event notifications respect radius, opt-out, and never expose student location', async () => {
    const evId = new mongoose.Types.ObjectId();
    const s1 = new mongoose.Types.ObjectId();
    const s2 = new mongoose.Types.ObjectId();
    const s3 = new mongoose.Types.ObjectId();
    const createdNotifs: any[] = [];

    const fakeEvent: any = {
      _id: evId,
      title: 'Hyderabad Park Cleanup',
      category: 'Environment',
      location: 'Jubilee Hills, Hyderabad',
      eventCity: 'Hyderabad',
      eventPincode: '500033',
      isRemote: false,
      status: 'published',
      nearbyNotificationsSentAt: null,
      save: async () => undefined,
    };

    stub(StudentPreference, 'find', (() =>
      chainable([
        {
          studentUserId: s1,
          homeCity: 'Hyderabad',
          homePincode: '500033',
          preferredCategories: ['Environment'],
          notificationPreferences: {nearbyEventsEnabled: true, nearbyRadiusKm: 15, mutedCategories: []},
        },
        {
          studentUserId: s2,
          homeCity: 'Hyderabad',
          homePincode: '500033',
          preferredCategories: ['Environment'],
          notificationPreferences: {nearbyEventsEnabled: true, pausePromotional: true, mutedCategories: []},
        },
        {
          studentUserId: s3,
          homeCity: 'Mumbai',
          homePincode: '400001',
          preferredCategories: ['Environment'],
          notificationPreferences: {nearbyEventsEnabled: true, nearbyRadiusKm: 10, mutedCategories: []},
        },
      ])) as any);

    stub(User, 'find', (() =>
      chainable([
        {_id: s1, email: 's1@example.edu'},
        {_id: s2, email: 's2@example.edu'},
        {_id: s3, email: 's3@example.edu'},
      ])) as any);

    stub(Notification, 'create', (async (doc: any) => {
      createdNotifs.push(doc);
      return doc;
    }) as any);

    const res = await notifyNearbyEligibleStudentsForEvent(fakeEvent, new Date());
    assert.equal(res.notifiedCount, 1);
    assert.equal(res.skippedOptOutCount, 1);
    assert.equal(createdNotifs[0].type, 'nearby');
    assert.equal(String(createdNotifs[0].recipientUserId), String(s1));
    assert.equal(createdNotifs[0].message.includes('500033'), false);
  });

  it('8. Unified Admin Exception Queue aggregates anomalies, email/job failures, expiries, disputes, cancellations', async () => {
    stub(Event, 'find', ((filter: any) => {
      if (filter?.status === 'cancelled') {
        return chainable([{_id: new mongoose.Types.ObjectId(), title: 'Cancelled Run', cancellationReason: 'Rain', cancelledAt: new Date()}]);
      }
      return chainable([{_id: new mongoose.Types.ObjectId(), title: 'Mega Camp', updatedAt: new Date(), automationAnomalies: [{code: 'QR_MISSING_CHECKOUT', severity: 'warning', message: 'No checkout', resolved: false, detectedAt: new Date()}]}]);
    }) as any);
    stub(NotificationLog, 'find', (() =>
      chainable([{_id: new mongoose.Types.ObjectId(), recipientUserId: new mongoose.Types.ObjectId(), subject: 'Welcome', lastError: 'SMTP timeout', updatedAt: new Date()}])) as any);
    stub(AutomationJobState, 'find', (() =>
      chainable([{jobKey: 'event_lifecycle_engine', lastError: 'DB lock error', consecutiveFailures: 3, lastRunAt: new Date()}])) as any);
    stub(User, 'find', (() =>
      chainable([{_id: new mongoose.Types.ObjectId(), email: 'old@ngo.org', role: 'ngo', verificationExpiresAt: new Date('2025-01-01'), updatedAt: new Date()}])) as any);
    stub(AuditLog, 'find', (() =>
      chainable([{_id: new mongoose.Types.ObjectId(), targetUserId: new mongoose.Types.ObjectId(), details: {dimension: 'performance', reason: 'Missing task credit'}, createdAt: new Date()}])) as any);

    let payload: any = null;
    const fakeRes: any = {
      status: () => fakeRes,
      json: (data: any) => {
        payload = data;
      },
    };
    await adminGetUnifiedExceptionQueue({} as any, fakeRes);
    assert.equal(payload.success, true);
    assert.equal(payload.total, 6);
    assert.equal(payload.counts.event_anomaly, 1);
    assert.equal(payload.counts.email_delivery_failure, 1);
    assert.equal(payload.counts.automation_job_failure, 1);
    assert.equal(payload.counts.verification_expired, 1);
    assert.equal(payload.counts.effectiveness_dispute, 1);
    assert.equal(payload.counts.event_cancellation, 1);
  });
});
