import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {afterEach, describe, it} from 'node:test';
import mongoose from 'mongoose';
import {
  listAdminImpactReports,
  verifyAdminImpactReport,
} from '../backend/controllers/expansionController.ts';
import {updateNgoProfile} from '../backend/controllers/ngoProfileController.ts';
import {updateStudentProfile} from '../backend/controllers/studentController.ts';
import {Attendance} from '../backend/models/Attendance.ts';
import {AuditLog} from '../backend/models/AuditLog.ts';
import {Event} from '../backend/models/Event.ts';
import {ImpactReport} from '../backend/models/ImpactReport.ts';
import {NgoProfile} from '../backend/models/NgoProfile.ts';
import {Notification} from '../backend/models/Notification.ts';
import {NotificationLog} from '../backend/models/NotificationLog.ts';
import {StudentProfile} from '../backend/models/StudentProfile.ts';
import {User} from '../backend/models/User.ts';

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
    restorers.pop()?.();
  }
});

function mockRes() {
  const state: {status: number; body: any} = {status: 200, body: null};
  const res: any = {
    status(code: number) {
      state.status = code;
      return res;
    },
    json(payload: any) {
      state.body = payload;
      return res;
    },
  };
  return {res, state};
}

describe('Profile self-service editing & immutable field protection', () => {
  it('allows valid student profile updates scoped to the authenticated student', async () => {
    const userId = new mongoose.Types.ObjectId();
    let queriedFilter: any = null;
    let saved = false;
    let auditCreated: any = null;

    const doc: any = {
      userId,
      phone: '9876543210',
      department: 'CS',
      yearOfStudy: '2nd Year',
      skills: ['Teaching'],
      bio: 'Old bio',
      validate: async () => undefined,
      save: async () => {
        saved = true;
      },
    };

    stub(StudentProfile as any, 'findOne', ((filter: any) => {
      queriedFilter = filter;
      return chainable(doc);
    }) as any);
    stub(AuditLog as any, 'create', (async (payload: any) => {
      auditCreated = payload;
      return payload;
    }) as any);

    const {res, state} = mockRes();
    await updateStudentProfile(
      {
        authUser: {_id: userId, role: 'student'},
        body: {
          phone: '9998887776',
          department: 'Computer Science',
          yearOfStudy: '3rd Year',
          skills: ['First Aid', 'Teaching'],
          bio: 'Updated bio',
        },
        ip: '127.0.0.1',
      } as any,
      res
    );

    assert.equal(state.status, 200);
    assert.equal(saved, true);
    assert.equal(String(queriedFilter?.userId), String(userId));
    assert.equal(doc.department, 'Computer Science');
    assert.deepEqual(doc.skills, ['First Aid', 'Teaching']);
    assert.equal(auditCreated?.action, 'STUDENT_PROFILE_UPDATED');
  });

  it('rejects immutable student fields with 400', async () => {
    const userId = new mongoose.Types.ObjectId();
    const blockedFields = [
      'role',
      'status',
      'verificationState',
      'identityVerification',
      'fullName',
      'profileImage',
      'collegeVerificationStatus',
      'institution',
      'studentRollNumber',
    ];

    for (const field of blockedFields) {
      const {res, state} = mockRes();
      await updateStudentProfile(
        {
          authUser: {_id: userId, role: 'student'},
          body: {[field]: 'tampered'},
        } as any,
        res
      );
      assert.equal(state.status, 400, `Expected 400 when updating '${field}'`);
      assert.match(String(state.body?.error || ''), new RegExp(field));
    }
  });

  it('allows valid NGO profile updates including city, state, district, and https website', async () => {
    const ngoUserId = new mongoose.Types.ObjectId();
    let queriedFilter: any = null;
    let saved = false;
    let auditCreated: any = null;

    const doc: any = {
      _id: new mongoose.Types.ObjectId(),
      userId: ngoUserId,
      organizationName: 'Clean Earth Org',
      registrationNumber: 'NGO-123',
      authorizedSignatoryName: 'Old Head',
      authorizedSignatoryDesignation: 'Director',
      contactPersonName: 'Old Contact',
      contactPhone: '+91-9876543210',
      website: '',
      address: '12 Main Rd',
      city: 'Pune',
      state: 'Maharashtra',
      district: 'Pune',
      missionStatement: 'Helping local communities build resilience.',
      save: async () => {
        saved = true;
      },
    };

    stub(NgoProfile as any, 'findOne', ((filter: any) => {
      if (!queriedFilter) queriedFilter = filter;
      return chainable(doc);
    }) as any);
    stub(NgoProfile as any, 'findById', (() => chainable(doc)) as any);
    stub(AuditLog as any, 'create', (async (payload: any) => {
      auditCreated = payload;
      return payload;
    }) as any);

    const {res, state} = mockRes();
    await updateNgoProfile(
      {
        authUser: {_id: ngoUserId, role: 'ngo'},
        body: {
          authorizedSignatoryName: 'Dr. Ananya Deshmukh',
          website: 'https://cleanearth.example.org',
          city: 'Mumbai',
          state: 'Maharashtra',
          district: 'Mumbai Suburban',
        },
        ip: '127.0.0.1',
      } as any,
      res
    );

    assert.equal(state.status, 200);
    assert.equal(saved, true);
    assert.equal(String(queriedFilter?.userId), String(ngoUserId));
    assert.equal(doc.city, 'Mumbai');
    assert.equal(doc.district, 'Mumbai Suburban');
    assert.equal(doc.website, 'https://cleanearth.example.org');
    assert.equal(auditCreated?.action, 'NGO_PROFILE_UPDATED');
  });

  it('rejects immutable NGO fields and unsafe website URLs with 400', async () => {
    const ngoUserId = new mongoose.Types.ObjectId();
    const blockedFields = [
      'organizationName',
      'registrationNumber',
      'certificateIssuanceAuthorized',
      'role',
      'status',
      'logoImage',
      'headProfileImage',
      'verificationState',
      'signingAuthorityVerificationStatus',
    ];

    for (const field of blockedFields) {
      const {res} = mockRes();
      await assert.rejects(
        () =>
          updateNgoProfile(
            {
              authUser: {_id: ngoUserId, role: 'ngo'},
              body: {[field]: 'tampered'},
            } as any,
            res
          ),
        (err: any) => err?.statusCode === 400
      );
    }

    stub(NgoProfile as any, 'findOne', (() =>
      chainable({
        userId: ngoUserId,
        website: '',
        save: async () => undefined,
      })) as any);

    const {res} = mockRes();
    await assert.rejects(
      () =>
        updateNgoProfile(
          {
            authUser: {_id: ngoUserId, role: 'ngo'},
            body: {website: 'javascript:alert(1)'},
          } as any,
          res
        ),
      (err: any) => err?.statusCode === 400
    );
  });
});

describe('Admin Social Impact Report Verification Queue', () => {
  it('filters strictly by verificationStatus and returns accurate counts', async () => {
    const evId = new mongoose.Types.ObjectId();
    const ngoId = new mongoose.Types.ObjectId();
    const capturedFilters: any[] = [];

    stub(ImpactReport as any, 'find', ((filter: any) => {
      capturedFilters.push(filter);
      if (filter && 'verificationStatus' in filter) {
        return chainable([
          {
            _id: new mongoose.Types.ObjectId(),
            eventId: evId,
            ngoUserId: ngoId,
            beneficiariesReached: 40,
            activitiesSummary: 'Summary',
            measurableOutcomes: ['40 kits'],
            verificationStatus: 'verified',
            verificationNote: 'Checked',
            verifiedAt: new Date(),
            updatedAt: new Date(),
          },
        ]);
      }
      return chainable([
        {verificationStatus: 'reported'},
        {verificationStatus: 'reported'},
        {verificationStatus: 'verified'},
        {verificationStatus: 'rejected'},
      ]);
    }) as any);

    stub(Event as any, 'find', (() =>
      chainable([{_id: evId, title: 'Camp', category: 'Health', status: 'completed'}])) as any);
    stub(NgoProfile as any, 'find', (() =>
      chainable([{userId: ngoId, organizationName: 'Health NGO'}])) as any);
    stub(User as any, 'find', (() =>
      chainable([{_id: ngoId, uniquePlatformId: 'VOL-NGO-2026-0001'}])) as any);
    stub(Attendance as any, 'find', (() => chainable([{eventId: evId, hoursServed: 4}])) as any);

    const {res, state} = mockRes();
    await listAdminImpactReports(
      {query: {status: 'VERIFIED'}} as any,
      res
    );

    assert.equal(state.status, 200);
    assert.deepEqual(capturedFilters[0], {verificationStatus: 'verified'});
    assert.deepEqual(state.body?.counts, {
      all: 4,
      reported: 2,
      changes_requested: 0,
      verified: 1,
      rejected: 1,
    });
    assert.equal(state.body?.reports?.length, 1);
    assert.equal(state.body?.reports?.[0]?.verificationStatus, 'verified');
  });

  it('enforces valid transitions, blocks duplicates/contradictions with 409, and logs previousStatus', async () => {
    const adminId = new mongoose.Types.ObjectId();
    const reportId = new mongoose.Types.ObjectId();
    const ngoId = new mongoose.Types.ObjectId();
    const eventId = new mongoose.Types.ObjectId();
    const audits: any[] = [];

    const doc: any = {
      _id: reportId,
      eventId,
      ngoUserId: ngoId,
      verificationStatus: 'reported',
      verificationNote: '',
      verifiedByUserId: null,
      verifiedAt: null,
      save: async () => undefined,
    };

    stub(ImpactReport as any, 'findById', (async () => doc) as any);
    stub(Event as any, 'findById', (() => chainable({_id: eventId, title: 'Camp'})) as any);
    stub(User as any, 'findById', (() => chainable({_id: ngoId, email: 'ngo@example.org'})) as any);
    stub(Notification as any, 'create', (async () => ({})) as any);
    stub(NotificationLog as any, 'findOne', (() => chainable(null)) as any);
    stub(NotificationLog as any, 'create', (async () => ({})) as any);
    stub(AuditLog as any, 'create', (async (entry: any) => {
      audits.push(entry);
      return entry;
    }) as any);

    // 1. reported -> verified succeeds
    let call = mockRes();
    await verifyAdminImpactReport(
      {
        authUser: {_id: adminId, role: 'admin'},
        params: {reportId: String(reportId)},
        body: {verificationStatus: 'verified', verificationNote: 'Confirmed photos'},
      } as any,
      call.res
    );
    assert.equal(call.state.status, 200);
    assert.equal(doc.verificationStatus, 'verified');
    assert.equal(audits[0]?.details?.previousStatus, 'reported');

    // 2. verified -> verified blocked (duplicate)
    call = mockRes();
    await verifyAdminImpactReport(
      {
        authUser: {_id: adminId, role: 'admin'},
        params: {reportId: String(reportId)},
        body: {verificationStatus: 'verified'},
      } as any,
      call.res
    );
    assert.equal(call.state.status, 409);
    assert.equal(call.state.body?.code, 'DUPLICATE_STATUS_TRANSITION');

    // 3. verified -> rejected blocked (contradictory)
    call = mockRes();
    await verifyAdminImpactReport(
      {
        authUser: {_id: adminId, role: 'admin'},
        params: {reportId: String(reportId)},
        body: {verificationStatus: 'rejected'},
      } as any,
      call.res
    );
    assert.equal(call.state.status, 409);
    assert.equal(call.state.body?.code, 'INVALID_STATUS_TRANSITION');

    // 4. rejected -> verified directly blocked; rejected -> reported reopen clears verified fields
    doc.verificationStatus = 'rejected';
    call = mockRes();
    await verifyAdminImpactReport(
      {
        authUser: {_id: adminId, role: 'admin'},
        params: {reportId: String(reportId)},
        body: {verificationStatus: 'verified'},
      } as any,
      call.res
    );
    assert.equal(call.state.status, 409);

    call = mockRes();
    await verifyAdminImpactReport(
      {
        authUser: {_id: adminId, role: 'admin'},
        params: {reportId: String(reportId)},
        body: {verificationStatus: 'reported', verificationNote: 'Reopened with new evidence'},
      } as any,
      call.res
    );
    assert.equal(call.state.status, 200);
    assert.equal(doc.verificationStatus, 'reported');
    assert.equal(doc.verifiedByUserId, null);
    assert.equal(doc.verifiedAt, null);
    assert.equal(audits[1]?.details?.previousStatus, 'rejected');
  });
});

describe('Avatar serialization & portal layout wiring', () => {
  it('includes profileImage in serializeUser and removes misplaced global enhancement panels', () => {
    const authSrc = fs.readFileSync(
      path.resolve('backend/controllers/authController.ts'),
      'utf8'
    );
    assert.match(authSrc, /profileImage:\s*user\.profileImage\s*\|\|\s*null/);

    const studentSrc = fs.readFileSync(
      path.resolve('frontend/src/components/StudentPortal.tsx'),
      'utf8'
    );
    assert.equal(studentSrc.includes('<StudentEnhancementsPanel'), false);
    assert.equal(studentSrc.includes('<StudentProfileEnhancements'), true);
    assert.equal(studentSrc.includes('<StudentEffectivenessCard'), true);
    assert.equal(studentSrc.includes('<StudentNearbyOpportunitiesCard'), true);
    assert.equal(studentSrc.includes('<NotificationCenterPanel'), true);

    const ngoSrc = fs.readFileSync(
      path.resolve('frontend/src/components/NgoPortal.tsx'),
      'utf8'
    );
    assert.equal(ngoSrc.includes('<NgoEnhancementsPanel'), false);
    assert.equal(ngoSrc.includes('<NgoProfileEnhancements'), true);
    assert.equal(ngoSrc.includes('<NgoReliabilityCard'), true);
    assert.equal(ngoSrc.includes('<NotificationCenterPanel'), true);

    const appSrc = fs.readFileSync(path.resolve('frontend/src/App.tsx'), 'utf8');
    assert.equal(appSrc.includes('openMyProfile'), true);
    assert.equal(appSrc.includes('<NgoPortal deepLinkTarget={portalDeepLink} />'), true);
  });
});
