import assert from 'node:assert/strict';
import fs from 'node:fs';
import {afterEach, describe, it} from 'node:test';
import mongoose from 'mongoose';
import {AuditLog} from '../backend/models/AuditLog.ts';
import {Event} from '../backend/models/Event.ts';
import {EventFeedback} from '../backend/models/EventFeedback.ts';
import {ImpactReport} from '../backend/models/ImpactReport.ts';
import {NgoProfile} from '../backend/models/NgoProfile.ts';
import {Notification} from '../backend/models/Notification.ts';
import {NotificationLog} from '../backend/models/NotificationLog.ts';
import {StudentProfile} from '../backend/models/StudentProfile.ts';
import {User} from '../backend/models/User.ts';
import {
  evaluateUserCompliance,
  runExistingUserComplianceScan,
} from '../backend/services/complianceService.ts';
import {
  listAdminFeedback,
  moderateAdminFeedback,
  upsertNgoImpactReport,
  verifyAdminImpactReport,
} from '../backend/controllers/expansionController.ts';
import {resolveAdminEventAnomaly} from '../backend/controllers/automationController.ts';
import {resolveNotificationDeepLink} from '../frontend/src/utils/notificationLinks.ts';

function makeMockRes() {
  let statusCode = 200;
  let body: any = null;
  const res: any = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(data: any) {
      body = data;
      return res;
    },
  };
  return {res, getStatus: () => statusCode, getBody: () => body};
}

function makeQueryChain<T>(value: T) {
  const chain: any = {
    select() {
      return chain;
    },
    sort() {
      return chain;
    },
    limit() {
      return chain;
    },
    skip() {
      return chain;
    },
    populate() {
      return chain;
    },
    lean: async () => value,
    then(onFulfilled: any, onRejected: any) {
      return Promise.resolve(value).then(onFulfilled, onRejected);
    },
  };
  return chain;
}

describe('Admin Workflow Integration & Compliance', () => {
  const restores: Array<() => void> = [];

  function stubMethod<T extends object, K extends keyof T>(
    obj: T,
    key: K,
    replacement: any
  ) {
    const original = obj[key];
    (obj as any)[key] = replacement;
    restores.push(() => {
      (obj as any)[key] = original;
    });
  }

  afterEach(() => {
    while (restores.length > 0) {
      restores.pop()!();
    }
  });

  describe('Existing-user compliance evaluation & dry-run scan', () => {
    it('flags missing docs/consent/declaration as action_required before deadline and restricted after deadline', () => {
      const now = new Date('2026-12-29T00:00:00Z');
      const futureDeadline = new Date('2027-01-15T00:00:00Z');
      const pastDeadline = new Date('2026-12-01T00:00:00Z');

      const baseStudentUser: any = {
        role: 'student',
        status: 'approved',
        identityVerification: {consentGiven: false, status: 'pending'},
        compliance: {declarationAccepted: false, deadlineAt: futureDeadline, gracePeriodDays: 30},
      };
      const evalBefore = evaluateUserCompliance(
        baseStudentUser,
        {
          fullName: 'Asha Rao',
          institution: 'ABC College',
          studentRollNumber: 'CS101',
          documents: [],
        },
        now
      );
      assert.equal(evalBefore.status, 'action_required');
      assert.equal(evalBefore.isGracePeriodExpired, false);
      assert.ok(evalBefore.missingRequirements.length >= 3);
      assert.equal(evalBefore.restrictedFeatures.length, 0);

      const evalAfter = evaluateUserCompliance(
        {...baseStudentUser, compliance: {...baseStudentUser.compliance, deadlineAt: pastDeadline}},
        {
          fullName: 'Asha Rao',
          institution: 'ABC College',
          studentRollNumber: 'CS101',
          documents: [],
        },
        now
      );
      assert.equal(evalAfter.status, 'restricted');
      assert.equal(evalAfter.isGracePeriodExpired, true);
      assert.ok(evalAfter.restrictedFeatures.length > 0);
      assert.ok(evalAfter.allowedFeatures.length > 0);
    });

    it('never auto-approves uploaded NGO docs (remains pending_review until admin approves)', () => {
      const now = new Date('2026-12-29T00:00:00Z');
      const ngoEval = evaluateUserCompliance(
        {
          role: 'ngo',
          status: 'approved',
          identityVerification: {consentGiven: true, status: 'pending'},
          compliance: {declarationAccepted: true, gracePeriodDays: 30},
        },
        {
          organizationName: 'Helping Hands',
          registrationNumber: 'REG-2024-009',
          contactPersonName: 'Ravi Kumar',
          contactPhone: '9876543210',
          city: 'Pune',
          address: '12 Main Rd',
          registrationVerificationStatus: 'pending',
          signingAuthorityVerificationStatus: 'pending',
          documents: [
            {docType: 'registration_certificate', verificationStatus: 'pending'} as any,
            {docType: 'masked_aadhaar', verificationStatus: 'pending'} as any,
            {docType: 'signing_authority_proof', verificationStatus: 'pending'} as any,
          ],
        },
        now
      );
      assert.equal(ngoEval.status, 'pending_review');
      assert.equal(ngoEval.missingRequirements.length, 0);
      assert.equal(ngoEval.required, true);
    });

    it('dryRun=true compliance scan queues zero emails and skips invalid email addresses', async () => {
      const userId1 = new mongoose.Types.ObjectId();
      const userId2 = new mongoose.Types.ObjectId();
      let notificationCreates = 0;

      stubMethod(User, 'find', () =>
        makeQueryChain([
          {
            _id: userId1,
            role: 'student',
            status: 'approved',
            email: 'valid.student@example.edu',
            uniquePlatformId: 'VOL-STU-2026-0001',
            identityVerification: {consentGiven: false, status: 'pending'},
            compliance: {declarationAccepted: false},
          },
          {
            _id: userId2,
            role: 'ngo',
            status: 'approved',
            email: 'not-an-email',
            uniquePlatformId: 'VOL-NGO-2026-0001',
            identityVerification: {consentGiven: false, status: 'pending'},
            compliance: {declarationAccepted: false},
          },
        ])
      );
      stubMethod(StudentProfile, 'find', () => makeQueryChain([]));
      stubMethod(NgoProfile, 'find', () => makeQueryChain([]));
      stubMethod(Notification, 'create', async () => {
        notificationCreates += 1;
        return {};
      });
      stubMethod(NotificationLog, 'create', async () => {
        notificationCreates += 1;
        return {};
      });
      stubMethod(AuditLog, 'create', async () => ({}));

      const summary = await runExistingUserComplianceScan({dryRun: true});
      assert.equal(summary.dryRun, true);
      assert.equal(summary.scanned, 2);
      assert.equal(summary.emailsQueued, 0);
      assert.equal(notificationCreates, 0);
      assert.equal(summary.skippedInvalidEmails, 1);
      assert.equal(summary.items[0].emailAction, 'would_queue_initial');
      assert.equal(summary.items[1].emailAction, 'skipped_invalid_email');
    });
  });

  describe('Impact Report Verification workflow', () => {
    it('blocks NGO from overwriting a verified impact report (409 REPORT_LOCKED_VERIFIED)', async () => {
      const eventId = new mongoose.Types.ObjectId();
      const ngoUserId = new mongoose.Types.ObjectId();
      stubMethod(Event, 'findById', () =>
        makeQueryChain({_id: eventId, ngoUserId, title: 'Clean Up'})
      );
      stubMethod(ImpactReport, 'findOne', async () => ({
        _id: new mongoose.Types.ObjectId(),
        eventId,
        ngoUserId,
        verificationStatus: 'verified',
      }));

      const req: any = {
        authUser: {_id: ngoUserId, role: 'ngo'},
        params: {eventId: String(eventId)},
        body: {beneficiariesReached: 999, activitiesSummary: 'Attempting overwrite'},
      };
      const {res, getStatus, getBody} = makeMockRes();
      await upsertNgoImpactReport(req, res);
      assert.equal(getStatus(), 409);
      assert.equal(getBody().code, 'REPORT_LOCKED_VERIFIED');
    });

    it('requires a reason >= 5 chars when requesting changes or rejecting, and records reviewHistory + notifies NGO', async () => {
      const reportId = new mongoose.Types.ObjectId();
      const eventId = new mongoose.Types.ObjectId();
      const ngoUserId = new mongoose.Types.ObjectId();
      const adminId = new mongoose.Types.ObjectId();

      const reportDoc: any = {
        _id: reportId,
        eventId,
        ngoUserId,
        verificationStatus: 'reported',
        verificationNote: '',
        verifiedAt: null,
        reviewHistory: [],
        save: async function () {
          return this;
        },
      };

      stubMethod(ImpactReport, 'findById', async () => reportDoc);
      stubMethod(Event, 'findById', () => makeQueryChain({_id: eventId, title: 'Tree Drive'}));
      stubMethod(User, 'findById', () =>
        makeQueryChain({_id: ngoUserId, email: 'ngo@example.org'})
      );

      let createdNotif: any = null;
      stubMethod(Notification, 'create', async (doc: any) => {
        createdNotif = doc;
        return doc;
      });
      stubMethod(NotificationLog, 'findOne', () => makeQueryChain(null));
      stubMethod(NotificationLog, 'create', async () => ({}));
      stubMethod(AuditLog, 'create', async () => ({}));

      // Missing reason rejected
      const badReq: any = {
        authUser: {_id: adminId, role: 'admin', uniquePlatformId: 'VOL-ADM-0001'},
        params: {reportId: String(reportId)},
        body: {verificationStatus: 'changes_requested', verificationNote: 'no'},
      };
      const badRes = makeMockRes();
      await verifyAdminImpactReport(badReq, badRes.res);
      assert.equal(badRes.getStatus(), 400);

      // Valid changes_requested
      const okReq: any = {
        authUser: {_id: adminId, role: 'admin', uniquePlatformId: 'VOL-ADM-0001'},
        params: {reportId: String(reportId)},
        body: {
          verificationStatus: 'changes_requested',
          verificationNote: 'Please attach signed attendance sheet.',
        },
      };
      const okRes = makeMockRes();
      await verifyAdminImpactReport(okReq, okRes.res);
      assert.equal(okRes.getStatus(), 200);
      assert.equal(reportDoc.verificationStatus, 'changes_requested');
      assert.equal(reportDoc.reviewHistory.length, 1);
      assert.equal(reportDoc.reviewHistory[0].actorPlatformId, 'VOL-ADM-0001');
      assert.ok(createdNotif);
      assert.equal(createdNotif.type, 'impact_report');
      assert.ok(String(createdNotif.deepLink).includes('reportId='));
    });
  });

  describe('Volunteer Feedback Moderation workflow', () => {
    it('does not leak student PII in listAdminFeedback and enforces reason + history on hide/restore', async () => {
      const fbId = new mongoose.Types.ObjectId();
      const eventId = new mongoose.Types.ObjectId();
      const ngoUserId = new mongoose.Types.ObjectId();
      const studentUserId = new mongoose.Types.ObjectId();
      const adminId = new mongoose.Types.ObjectId();

      const fbDoc: any = {
        _id: fbId,
        eventId,
        ngoUserId,
        studentUserId,
        organizationRating: 4,
        managementRating: 4,
        communicationRating: 4,
        safetyRating: 5,
        overallRating: 4.25,
        comment: 'Well organized event.',
        moderationStatus: 'published',
        moderationNote: '',
        moderationHistory: [],
        createdAt: new Date(),
        save: async function () {
          return this;
        },
      };

      stubMethod(EventFeedback, 'find', () => makeQueryChain([fbDoc]));
      stubMethod(EventFeedback, 'aggregate', async () => [{_id: 'published', count: 1}]);
      stubMethod(Event, 'find', () => makeQueryChain([{_id: eventId, title: 'Blood Camp'}]));
      stubMethod(NgoProfile, 'find', () =>
        makeQueryChain([{userId: ngoUserId, organizationName: 'Care NGO'}])
      );
      stubMethod(User, 'find', () =>
        makeQueryChain([{_id: ngoUserId, uniquePlatformId: 'VOL-NGO-2026-0007'}])
      );

      const listRes = makeMockRes();
      await listAdminFeedback({query: {}} as any, listRes.res);
      assert.equal(listRes.getStatus(), 200);
      const item = listRes.getBody().feedback[0];
      assert.equal(item.ngoPlatformId, 'VOL-NGO-2026-0007');
      assert.equal('studentUserId' in item, false);
      assert.equal('studentEmail' in item, false);

      // Hide requires >= 5 char reason
      stubMethod(EventFeedback, 'findById', async () => fbDoc);
      stubMethod(Event, 'findById', () => makeQueryChain({_id: eventId, title: 'Blood Camp'}));
      stubMethod(User, 'findById', () =>
        makeQueryChain({_id: studentUserId, email: 'student@example.edu'})
      );
      stubMethod(NotificationLog, 'findOne', () => makeQueryChain(null));
      stubMethod(NotificationLog, 'create', async () => ({}));
      let notifiedStudent: any = null;
      stubMethod(Notification, 'create', async (doc: any) => {
        notifiedStudent = doc;
        return doc;
      });
      stubMethod(AuditLog, 'create', async () => ({}));

      const badHide = makeMockRes();
      await moderateAdminFeedback(
        {
          authUser: {_id: adminId, role: 'admin', uniquePlatformId: 'VOL-ADM-0001'},
          params: {feedbackId: String(fbId)},
          body: {moderationStatus: 'hidden', moderationNote: 'x'},
        } as any,
        badHide.res
      );
      assert.equal(badHide.getStatus(), 400);

      // Valid hide
      const okHide = makeMockRes();
      await moderateAdminFeedback(
        {
          authUser: {_id: adminId, role: 'admin', uniquePlatformId: 'VOL-ADM-0001'},
          params: {feedbackId: String(fbId)},
          body: {moderationStatus: 'hidden', moderationNote: 'Contains off-topic personal info.'},
        } as any,
        okHide.res
      );
      assert.equal(okHide.getStatus(), 200);
      assert.equal(fbDoc.moderationStatus, 'hidden');
      assert.equal(fbDoc.moderationHistory.length, 1);
      assert.equal(notifiedStudent?.type, 'feedback');

      // Duplicate status rejected
      const dupHide = makeMockRes();
      await moderateAdminFeedback(
        {
          authUser: {_id: adminId, role: 'admin'},
          params: {feedbackId: String(fbId)},
          body: {moderationStatus: 'hidden', moderationNote: 'Repeating hide action'},
        } as any,
        dupHide.res
      );
      assert.equal(dupHide.getStatus(), 409);

      // Restore hidden -> published
      const restoreRes = makeMockRes();
      await moderateAdminFeedback(
        {
          authUser: {_id: adminId, role: 'admin', uniquePlatformId: 'VOL-ADM-0001'},
          params: {feedbackId: String(fbId)},
          body: {moderationStatus: 'published', moderationNote: 'Cleared after review.'},
        } as any,
        restoreRes.res
      );
      assert.equal(restoreRes.getStatus(), 200);
      assert.equal(fbDoc.moderationStatus, 'published');
      assert.equal(fbDoc.moderationHistory.length, 2);
    });
  });

  describe('Anomaly escalate / reject / resolve actions', () => {
    it('escalating keeps unresolved=true with critical severity; requires reason >= 5 chars', async () => {
      const eventId = new mongoose.Types.ObjectId();
      const eventDoc: any = {
        _id: eventId,
        ngoUserId: new mongoose.Types.ObjectId(),
        automationAnomalies: [
          {code: 'SAFETY_ALERT', entityId: 'ent1', severity: 'warning', resolved: false, message: 'Check'},
        ],
        save: async function () {
          return this;
        },
      };
      stubMethod(Event, 'findById', async () => eventDoc);
      stubMethod(AuditLog, 'create', async () => ({}));

      const badEsc = makeMockRes();
      await resolveAdminEventAnomaly(
        {
          authUser: {_id: new mongoose.Types.ObjectId(), role: 'admin'},
          params: {eventId: String(eventId)},
          body: {code: 'SAFETY_ALERT', entityId: 'ent1', action: 'escalate', note: 'hi'},
        } as any,
        badEsc.res
      );
      assert.equal(badEsc.getStatus(), 400);

      const okEsc = makeMockRes();
      await resolveAdminEventAnomaly(
        {
          authUser: {_id: new mongoose.Types.ObjectId(), role: 'admin', uniquePlatformId: 'VOL-ADM-0001'},
          params: {eventId: String(eventId)},
          body: {
            code: 'SAFETY_ALERT',
            entityId: 'ent1',
            action: 'escalate',
            note: 'Escalated to lead safety coordinator.',
          },
        } as any,
        okEsc.res
      );
      assert.equal(okEsc.getStatus(), 200);
      assert.equal(eventDoc.automationAnomalies[0].severity, 'critical');
      assert.equal(eventDoc.automationAnomalies[0].resolved, false);
    });
  });

  describe('Notification deep-link resolver (all roles & types)', () => {
    it('returns valid role-aware links for all supported notification types and null for unknown types', () => {
      const studentTypes = [
        'invitation',
        'event',
        'event_update',
        'waitlist',
        'reminder',
        'nearby',
        'task',
        'attendance',
        'credit',
        'certificate',
        'verification',
        'feedback',
        'compliance',
        'safety',
        'shortage',
        'urgent',
      ];
      for (const type of studentTypes) {
        const link = resolveNotificationDeepLink({type, eventId: 'e1', relatedEntityId: 'r1'}, 'student');
        assert.ok(link && link.startsWith('/dashboard?tab='), `Expected link for student/${type}, got ${link}`);
      }

      const ngoTypes = ['verification', 'compliance', 'impact_report', 'feedback', 'event', 'safety', 'shortage'];
      for (const type of ngoTypes) {
        const link = resolveNotificationDeepLink({type, eventId: 'e1', relatedEntityId: 'r1'}, 'ngo');
        assert.ok(link && link.startsWith('/dashboard?tab='), `Expected link for ngo/${type}, got ${link}`);
      }

      const adminTypes = ['verification', 'compliance', 'impact_report', 'feedback', 'safety', 'shortage', 'reminder'];
      for (const type of adminTypes) {
        const link = resolveNotificationDeepLink({type, eventId: 'e1', relatedEntityId: 'r1'}, 'admin');
        assert.ok(link && link.startsWith('/dashboard?tab='), `Expected link for admin/${type}, got ${link}`);
      }

      assert.equal(resolveNotificationDeepLink({type: 'unknown_legacy'}, 'student'), null);
      assert.equal(resolveNotificationDeepLink({type: 'unknown_legacy', deepLink: '//evil.example'}, 'student'), null);
    });
  });

  describe('Platform ID resolution hygiene in adminController', () => {
    it('uses resolveAdminTargetUser instead of raw User.findById across all admin action endpoints', () => {
      const source = fs.readFileSync('backend/controllers/adminController.ts', 'utf8');
      const rawFindCount = (source.match(/User\.findById\(userId\)/g) || []).length;
      const resolveCount = (source.match(/resolveAdminTargetUser\(userId/g) || []).length;
      assert.equal(rawFindCount, 0, 'No admin action endpoint should use raw User.findById(userId)');
      assert.ok(resolveCount >= 9, `Expected >= 9 resolveAdminTargetUser calls, found ${resolveCount}`);
    });
  });
});
