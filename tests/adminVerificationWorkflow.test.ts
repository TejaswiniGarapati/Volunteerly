import assert from 'node:assert/strict';
import fs from 'node:fs';
import {afterEach, describe, it} from 'node:test';
import mongoose from 'mongoose';
import {AuditLog} from '../backend/models/AuditLog.ts';
import {NgoProfile} from '../backend/models/NgoProfile.ts';
import {Notification} from '../backend/models/Notification.ts';
import {StudentProfile} from '../backend/models/StudentProfile.ts';
import {User} from '../backend/models/User.ts';
import {adminLookupVerificationUsers} from '../backend/controllers/enhancementController.ts';
import {
  computeNgoVerificationBadges,
  computeStudentVerificationBadges,
  isVolunteerlyPlatformId,
  resolveAdminTargetUser,
  reviewVerificationState,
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

function makeFakeUser(overrides: Record<string, any> = {}) {
  return {
    _id: new mongoose.Types.ObjectId(),
    email: 'user@example.edu',
    role: 'student',
    uniquePlatformId: 'VOL-STU-2026-0001',
    status: 'pending',
    verificationState: 'pending',
    verificationHistory: [],
    tokenVersion: 0,
    identityVerification: {
      method: 'none',
      status: 'pending',
      consentGiven: false,
      maskedLast4: '',
      providerReference: '',
    },
    save: async function () {
      return this;
    },
    ...overrides,
  } as any;
}

describe('Admin Verification Workflow — ID Resolution, Separation, Badges & Audit', () => {
  it('1. Resolves Student and NGO Volunteerly Platform IDs case-insensitively and rejects invalid/nonexistent/admin/wrong-role IDs', async () => {
    assert.equal(isVolunteerlyPlatformId('VOL-STU-2026-0001'), true);
    assert.equal(isVolunteerlyPlatformId('vol-ngo-2026-0042'), true);
    assert.equal(isVolunteerlyPlatformId('not-an-id'), false);

    const student = makeFakeUser({role: 'student', uniquePlatformId: 'VOL-STU-2026-0001'});
    const ngo = makeFakeUser({
      role: 'ngo',
      email: 'contact@hope.org',
      uniquePlatformId: 'VOL-NGO-2026-0001',
    });
    const admin = makeFakeUser({
      role: 'admin',
      email: 'admin@volunteerly.org',
      uniquePlatformId: 'VOL-ADM-0001',
    });

    stub(User, 'findOne', (async (filter: any) => {
      if (filter?.uniquePlatformId === 'VOL-STU-2026-0001') return student;
      if (filter?.uniquePlatformId === 'VOL-NGO-2026-0001') return ngo;
      if (filter?.uniquePlatformId === 'VOL-ADM-0001') return admin;
      return null;
    }) as any);
    stub(User, 'findById', (async (id: any) => {
      if (String(id) === String(student._id)) return student;
      return null;
    }) as any);

    const okStu = await resolveAdminTargetUser('vol-stu-2026-0001');
    assert.equal(okStu.ok, true);
    if (okStu.ok) {
      assert.equal(okStu.matchedBy, 'uniquePlatformId');
      assert.equal(String(okStu.user._id), String(student._id));
    }

    const okNgo = await resolveAdminTargetUser('VOL-NGO-2026-0001', {expectedRole: 'ngo'});
    assert.equal(okNgo.ok, true);
    if (okNgo.ok) {
      assert.equal(okNgo.matchedBy, 'uniquePlatformId');
    }

    const okObjId = await resolveAdminTargetUser(String(student._id));
    assert.equal(okObjId.ok, true);
    if (okObjId.ok) {
      assert.equal(okObjId.matchedBy, 'objectId');
    }

    const emptyRes = await resolveAdminTargetUser('   ');
    assert.equal(emptyRes.ok, false);
    if (!emptyRes.ok) assert.equal(emptyRes.code, 'EMPTY_IDENTIFIER');

    const badFormat = await resolveAdminTargetUser('STU-123');
    assert.equal(badFormat.ok, false);
    if (!badFormat.ok) {
      assert.equal(badFormat.status, 400);
      assert.equal(badFormat.code, 'INVALID_IDENTIFIER_FORMAT');
    }

    const missing = await resolveAdminTargetUser('VOL-STU-2026-9999');
    assert.equal(missing.ok, false);
    if (!missing.ok) {
      assert.equal(missing.status, 404);
      assert.equal(missing.code, 'ACCOUNT_NOT_FOUND');
    }

    const adminBlocked = await resolveAdminTargetUser('VOL-ADM-0001');
    assert.equal(adminBlocked.ok, false);
    if (!adminBlocked.ok) {
      assert.equal(adminBlocked.status, 400);
      assert.equal(adminBlocked.code, 'ADMIN_ACCOUNT_BLOCKED');
    }

    const wrongRoleNgo = await resolveAdminTargetUser('VOL-STU-2026-0001', {expectedRole: 'ngo'});
    assert.equal(wrongRoleNgo.ok, false);
    if (!wrongRoleNgo.ok) {
      assert.equal(wrongRoleNgo.status, 400);
      assert.equal(wrongRoleNgo.code, 'WRONG_ACCOUNT_TYPE');
    }

    const wrongRoleStu = await resolveAdminTargetUser('VOL-NGO-2026-0001', {expectedRole: 'student'});
    assert.equal(wrongRoleStu.ok, false);
    if (!wrongRoleStu.ok) {
      assert.equal(wrongRoleStu.status, 400);
      assert.equal(wrongRoleStu.code, 'WRONG_ACCOUNT_TYPE');
    }
  });

  it('2. Student verification enforces reason, role separation, consent, and college proof before awarding badges', async () => {
    const adminId = new mongoose.Types.ObjectId();
    const student = makeFakeUser({
      role: 'student',
      uniquePlatformId: 'VOL-STU-2026-0010',
      identityVerification: {
        method: 'masked_document',
        status: 'pending',
        consentGiven: false,
        maskedLast4: '4321',
      },
    });
    const studentProfile: any = {
      userId: student._id,
      fullName: 'Asha Verma',
      studentRollNumber: '22CS041',
      institution: 'State Engineering College',
      collegeVerificationStatus: 'pending',
      documents: [{docType: 'college_id', originalName: 'id.png'}],
      save: async function () {
        return this;
      },
    };
    const audits: any[] = [];

    stub(User, 'findOne', (async () => student) as any);
    stub(StudentProfile, 'findOne', (async () => studentProfile) as any);
    stub(AuditLog, 'create', (async (doc: any) => {
      audits.push(doc);
      return doc;
    }) as any);
    stub(Notification, 'create', (async (doc: any) => doc) as any);

    // Missing/short reason
    const shortReason = await reviewVerificationState({
      targetUserId: 'VOL-STU-2026-0010',
      adminUserId: adminId,
      nextState: 'under_review',
      reason: 'ok',
    });
    assert.equal(shortReason.ok, false);
    if (!shortReason.ok) assert.equal(shortReason.code, 'REASON_REQUIRED');

    // Reject NGO-only signing authority field on a student
    const roleMismatch = await reviewVerificationState({
      targetUserId: 'VOL-STU-2026-0010',
      adminUserId: adminId,
      nextState: 'under_review',
      reason: 'Attempting wrong role field check',
      signingAuthorityDecision: 'verified',
    });
    assert.equal(roleMismatch.ok, false);
    if (!roleMismatch.ok) assert.equal(roleMismatch.code, 'ROLE_FIELD_MISMATCH');

    // Cannot approve identity without consent
    const noConsent = await reviewVerificationState({
      targetUserId: 'VOL-STU-2026-0010',
      adminUserId: adminId,
      nextState: 'under_review',
      reason: 'Identity verification check',
      identityDecision: 'verified',
    });
    assert.equal(noConsent.ok, false);
    if (!noConsent.ok) assert.equal(noConsent.code, 'IDENTITY_CONSENT_REQUIRED');

    // Cannot set overall state to verified without college proof verified
    const missingCollege = await reviewVerificationState({
      targetUserId: 'VOL-STU-2026-0010',
      adminUserId: adminId,
      nextState: 'verified',
      reason: 'Approving without college check',
    });
    assert.equal(missingCollege.ok, false);
    if (!missingCollege.ok) assert.equal(missingCollege.code, 'STUDENT_REQUIREMENTS_INCOMPLETE');

    // Document upload alone awards zero badges
    const beforeBadges = computeStudentVerificationBadges(student, studentProfile);
    assert.equal(beforeBadges.every((b) => b.earned === false), true);
    assert.equal(beforeBadges.every((b) => b.impliesGovernmentEndorsement === false), true);

    // Approve college verification only (without identity consent) — VOLUNTEERLY_VERIFIED must stay false
    const collegeOnly = await reviewVerificationState({
      targetUserId: 'VOL-STU-2026-0010',
      adminUserId: adminId,
      nextState: 'verified',
      reason: 'Verified official college ID and roll number against submission.',
      collegeDecision: 'verified',
    });
    assert.equal(collegeOnly.ok, true);
    if (collegeOnly.ok) {
      const badgeMap = Object.fromEntries(collegeOnly.badges.map((b) => [b.code, b.earned]));
      assert.equal(badgeMap.COLLEGE_VERIFIED, true);
      assert.equal(badgeMap.IDENTITY_VERIFIED, false);
      assert.equal(badgeMap.VOLUNTEERLY_VERIFIED, false);
      assert.equal(collegeOnly.badges.every((b) => b.impliesGovernmentEndorsement === false), true);
    }

    // Move through re_verification_required -> under_review -> verified once consent & identity are approved
    await reviewVerificationState({
      targetUserId: 'VOL-STU-2026-0010',
      adminUserId: adminId,
      nextState: 're_verification_required',
      reason: 'Awaiting consented identity verification before final badge.',
    });
    await reviewVerificationState({
      targetUserId: 'VOL-STU-2026-0010',
      adminUserId: adminId,
      nextState: 'under_review',
      reason: 'Reviewing consented masked Aadhaar document.',
    });
    student.identityVerification.consentGiven = true;
    const okVerify = await reviewVerificationState({
      targetUserId: 'VOL-STU-2026-0010',
      adminUserId: adminId,
      nextState: 'verified',
      reason: 'Verified official college ID and consented masked identity proof.',
      collegeDecision: 'verified',
      identityDecision: 'verified',
    });
    assert.equal(okVerify.ok, true);
    if (okVerify.ok) {
      const badgeMap = Object.fromEntries(okVerify.badges.map((b) => [b.code, b.earned]));
      assert.equal(badgeMap.COLLEGE_VERIFIED, true);
      assert.equal(badgeMap.IDENTITY_VERIFIED, true);
      assert.equal(badgeMap.VOLUNTEERLY_VERIFIED, true);
      assert.equal(okVerify.badges.every((b) => b.impliesGovernmentEndorsement === false), true);
    }

    assert.equal(audits.length, 4);
    assert.equal(audits[0].details.uniquePlatformId, 'VOL-STU-2026-0010');
    assert.equal(audits[0].details.matchedBy, 'uniquePlatformId');
    assert.equal(audits[0].details.previousState, 'pending');
    assert.equal(audits[0].details.nextState, 'verified');
    assert.equal(student.verificationHistory.length, 4);
  });

  it('3. NGO verification enforces 3 core requirements separately from signing authority and updates cert authorization', async () => {
    const adminId = new mongoose.Types.ObjectId();
    const ngo = makeFakeUser({
      role: 'ngo',
      email: 'ops@greenearth.org',
      uniquePlatformId: 'VOL-NGO-2026-0007',
    });
    const ngoProfile: any = {
      userId: ngo._id,
      organizationName: 'Green Earth Trust',
      registrationNumber: 'U85300TG2020NPL000007',
      registrationVerificationStatus: 'pending',
      identityDetailsVerificationStatus: 'pending',
      representativeVerificationStatus: 'pending',
      signingAuthorityVerificationStatus: 'pending',
      signingAuthorityProofNote: '',
      certificateIssuanceAuthorized: false,
      documents: [{docType: 'registration_certificate', originalName: 'reg.pdf'}],
      save: async function () {
        return this;
      },
    };
    const audits: any[] = [];

    stub(User, 'findOne', (async () => ngo) as any);
    stub(NgoProfile, 'findOne', (async () => ngoProfile) as any);
    stub(AuditLog, 'create', (async (doc: any) => {
      audits.push(doc);
      return doc;
    }) as any);
    stub(Notification, 'create', (async (doc: any) => doc) as any);

    // Uploaded registration doc alone earns zero badges
    const initialBadges = computeNgoVerificationBadges(ngo, ngoProfile);
    assert.equal(initialBadges.every((b) => b.earned === false), true);
    assert.equal(initialBadges.every((b) => b.impliesGovernmentEndorsement === false), true);

    // Reject student-only field on NGO
    const studentFieldOnNgo = await reviewVerificationState({
      targetUserId: 'VOL-NGO-2026-0007',
      adminUserId: adminId,
      nextState: 'under_review',
      reason: 'Wrong role field test',
      collegeDecision: 'verified',
    });
    assert.equal(studentFieldOnNgo.ok, false);
    if (!studentFieldOnNgo.ok) assert.equal(studentFieldOnNgo.code, 'ROLE_FIELD_MISMATCH');

    // Cannot verify NGO if only registration is approved (missing identity/details & representative)
    const partialVerify = await reviewVerificationState({
      targetUserId: 'VOL-NGO-2026-0007',
      adminUserId: adminId,
      nextState: 'verified',
      reason: 'Trying to approve NGO with incomplete checks',
      registrationDecision: 'verified',
    });
    assert.equal(partialVerify.ok, false);
    if (!partialVerify.ok) assert.equal(partialVerify.code, 'NGO_REQUIREMENTS_INCOMPLETE');

    // Approve all 3 core requirements WITHOUT representative identity or signing authority
    const coreApproved = await reviewVerificationState({
      targetUserId: 'VOL-NGO-2026-0007',
      adminUserId: adminId,
      nextState: 'verified',
      reason: 'Verified registration docs, org details, and authorized representative.',
      registrationDecision: 'verified',
      identityDetailsDecision: 'verified',
      representativeDecision: 'verified',
    });
    assert.equal(coreApproved.ok, true);
    if (coreApproved.ok) {
      const map = Object.fromEntries(coreApproved.badges.map((b) => [b.code, b.earned]));
      assert.equal(map.NGO_REGISTRATION_VERIFIED, true);
      assert.equal(map.VOLUNTEERLY_VERIFIED_NGO, false);
      assert.equal(map.SIGNING_AUTHORITY_VERIFIED, false);
    }
    assert.equal(ngoProfile.certificateIssuanceAuthorized, false);

    // Reject no-op transition when neither state nor requirements change
    const noop = await reviewVerificationState({
      targetUserId: 'VOL-NGO-2026-0007',
      adminUserId: adminId,
      nextState: 'verified',
      reason: 'Repeating same state with no changes',
    });
    assert.equal(noop.ok, false);
    if (!noop.ok) assert.equal(noop.status, 409);

    // Move to re_verification_required, then under_review, and approve rep identity + core requirements + signing authority
    const reqReverify = await reviewVerificationState({
      targetUserId: 'VOL-NGO-2026-0007',
      adminUserId: adminId,
      nextState: 're_verification_required',
      reason: 'Annual review triggered for core NGO records.',
    });
    assert.equal(reqReverify.ok, true);

    const underReview = await reviewVerificationState({
      targetUserId: 'VOL-NGO-2026-0007',
      adminUserId: adminId,
      nextState: 'under_review',
      reason: 'Reviewing board resolution for signing authority.',
    });
    assert.equal(underReview.ok, true);

    ngo.identityVerification.consentGiven = true;
    const signApproved = await reviewVerificationState({
      targetUserId: 'VOL-NGO-2026-0007',
      adminUserId: adminId,
      nextState: 'verified',
      reason: 'Re-confirmed core requirements, rep identity, and approved board resolution authorizing signatory.',
      registrationDecision: 'verified',
      identityDetailsDecision: 'verified',
      representativeDecision: 'verified',
      identityDecision: 'verified',
      signingAuthorityDecision: 'verified',
      signingAuthorityProofNote: 'Board resolution #2026-04 verified',
    });
    assert.equal(signApproved.ok, true);
    assert.equal(ngoProfile.certificateIssuanceAuthorized, true);
    if (signApproved.ok) {
      const map = Object.fromEntries(signApproved.badges.map((b) => [b.code, b.earned]));
      assert.equal(map.VOLUNTEERLY_VERIFIED_NGO, true);
      assert.equal(map.SIGNING_AUTHORITY_VERIFIED, true);
    }

    // Rejecting signing authority clears certificateIssuanceAuthorized and drops badge
    const signRejected = await reviewVerificationState({
      targetUserId: 'VOL-NGO-2026-0007',
      adminUserId: adminId,
      nextState: 're_verification_required',
      reason: 'Signing authority letter expired and must be resubmitted.',
      signingAuthorityDecision: 'rejected',
    });
    assert.equal(signRejected.ok, true);
    assert.equal(ngoProfile.certificateIssuanceAuthorized, false);
    if (signRejected.ok) {
      const map = Object.fromEntries(signRejected.badges.map((b) => [b.code, b.earned]));
      assert.equal(map.SIGNING_AUTHORITY_VERIFIED, false);
    }

    // Revoking prevents jumping straight back to verified
    const revoked = await reviewVerificationState({
      targetUserId: 'VOL-NGO-2026-0007',
      adminUserId: adminId,
      nextState: 'revoked',
      reason: 'Serious compliance issue identified.',
    });
    assert.equal(revoked.ok, true);
    assert.equal(validateVerificationTransition('revoked', 'verified').valid, false);
    const badJump = await reviewVerificationState({
      targetUserId: 'VOL-NGO-2026-0007',
      adminUserId: adminId,
      nextState: 'verified',
      reason: 'Should fail invalid transition from revoked',
    });
    assert.equal(badJump.ok, false);
    if (!badJump.ok) assert.equal(badJump.status, 409);

    assert.equal(ngo.verificationHistory.length >= 5, true);
    assert.equal(audits.length >= 5, true);
  });

  it('4. Lookup endpoint returns privacy-safe user summaries and lookup route precedes :userId routes', async () => {
    const routesSrc = fs.readFileSync('backend/routes/adminRoutes.ts', 'utf8');
    const lookupIdx = routesSrc.indexOf("'/verifications/lookup'");
    const paramIdx = routesSrc.indexOf("'/verifications/:userId/");
    assert.ok(lookupIdx > -1 && paramIdx > -1 && lookupIdx < paramIdx);

    const stuId = new mongoose.Types.ObjectId();
    stub(StudentProfile, 'find', (() =>
      chainable([
        {
          userId: stuId,
          fullName: 'Rohan Nair',
          studentRollNumber: '23ME019',
          institution: 'National Tech',
          collegeVerificationStatus: 'pending',
          documents: [{docType: 'college_id', cloudinaryPublicId: 'secret_public_id'}],
        },
      ])) as any);
    stub(NgoProfile, 'find', (() => chainable([])) as any);
    stub(User, 'find', (() =>
      chainable([
        {
          _id: stuId,
          email: 'rohan@nt.edu',
          role: 'student',
          status: 'pending',
          uniquePlatformId: 'VOL-STU-2026-0019',
          verificationState: 'pending',
          verificationHistory: [],
          identityVerification: {
            method: 'masked_document',
            status: 'pending',
            consentGiven: true,
            maskedLast4: '8899',
          },
        },
      ])) as any);

    let payload: any = null;
    const fakeRes: any = {
      status: () => fakeRes,
      json: (data: any) => {
        payload = data;
      },
    };
    await adminLookupVerificationUsers(
      {query: {q: 'VOL-STU-2026-0019', role: 'student'}} as any,
      fakeRes
    );

    assert.equal(payload.success, true);
    assert.equal(payload.users.length, 1);
    assert.equal(payload.users[0].uniquePlatformId, 'VOL-STU-2026-0019');
    assert.equal(payload.users[0].profileSummary.identityVerification.maskedLast4, '8899');
    const serialized = JSON.stringify(payload);
    assert.equal(serialized.includes('secret_public_id'), false);
  });
});
