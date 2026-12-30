import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';

import {
  OFFICIAL_SOURCE_UNAVAILABLE_MESSAGE,
  derivePolicyStatusFromLog,
  evaluateNgoApprovalPolicy,
  isDemoVerificationLog,
} from '../backend/utils/verificationPolicy.ts';
import {approveApplication, recordNgoVerificationLog} from '../backend/controllers/adminController.ts';
import {User} from '../backend/models/User.ts';
import {NgoProfile} from '../backend/models/NgoProfile.ts';
import {VerificationLog} from '../backend/models/VerificationLog.ts';
import {AuditLog} from '../backend/models/AuditLog.ts';
import {Notification} from '../backend/models/Notification.ts';
import {Counter} from '../backend/models/Counter.ts';
import {ngoDarpanService} from '../backend/services/verification/ngoDarpanService.ts';
import {fcraRegistryService} from '../backend/services/verification/fcraRegistryService.ts';

function oid() {
  return new mongoose.Types.ObjectId();
}

function makeQuery<T>(value: T) {
  const p = Promise.resolve(value) as Promise<T> & {
    lean: () => Promise<T>;
    select: () => typeof p;
    sort: () => typeof p;
    limit: () => typeof p;
  };
  p.lean = async () => value;
  p.select = () => p;
  p.sort = () => p;
  p.limit = () => p;
  return p;
}

function makeRes() {
  let statusCode = 200;
  let body: any = null;
  const res = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(payload: any) {
      body = payload;
      return this;
    },
    getStatus: () => statusCode,
    getBody: () => body,
  };
  return res;
}

test('1. NGO approval is never blocked when official-source checks were not run (not_checked)', () => {
  const policy = evaluateNgoApprovalPolicy({
    profile: {
      organizationType: 'Section 8 Company',
      additionalRegistrations: undefined,
    },
    logsNewestFirst: [],
  });

  assert.equal(policy.eligible, true);
  assert.equal(policy.officialSourceCheckOptional, true);
  assert.equal(policy.primaryPolicyStatus, 'not_checked');
  assert.equal(policy.hasConflict, false);
  assert.equal(policy.hasDemoDataOnly, false);
});

test('2. Manual document verification proceeds independently and reports evidence_reviewed status', async () => {
  const ngoUserId = oid();
  const ngoProfileId = oid();
  const adminUserId = oid();
  const auditLogs: any[] = [];
  let createdLog: any = null;

  const origUserFindOne = User.findOne;
  const origUserFindById = User.findById;
  const origNgoFindOne = NgoProfile.findOne;
  const origLogCreate = VerificationLog.create;
  const origLogFind = VerificationLog.find;
  const origAuditCreate = AuditLog.create;

  try {
    const fakeUser = {
      _id: ngoUserId,
      role: 'ngo',
      status: 'pending',
      uniquePlatformId: 'VOL-NGO-2026-0001',
    };
    (User as any).findOne = (filter: any) =>
      makeQuery(filter?.uniquePlatformId === 'VOL-NGO-2026-0001' ? fakeUser : null);
    (User as any).findById = () => makeQuery(fakeUser);
    (NgoProfile as any).findOne = () =>
      makeQuery({
        _id: ngoProfileId,
        userId: ngoUserId,
        organizationName: 'Rural Care Foundation',
        organizationType: 'Registered Society',
        registrationNumber: 'SOC-2026-101',
        documents: [{docType: 'registration_certificate', originalName: 'reg.pdf'}],
      });
    (VerificationLog as any).create = async (doc: any) => {
      createdLog = {...doc, _id: oid(), createdAt: new Date()};
      return createdLog;
    };
    (VerificationLog as any).find = () => makeQuery(createdLog ? [createdLog] : []);
    (AuditLog as any).create = async (doc: any) => {
      auditLogs.push(doc);
      return {...doc, _id: oid()};
    };

    const res = makeRes();
    await recordNgoVerificationLog(
      {
        params: {userId: 'VOL-NGO-2026-0001'},
        body: {
          verificationSource: 'Other',
          referenceNumber: 'SOC-2026-101',
          dateChecked: '2026-12-30',
          verificationResult: 'verified',
          referenceDetails: 'Reviewed uploaded registration certificate & signatory letter manually',
          adminRemarks: 'Documents match submitted NGO profile details.',
          supportingEvidence: 'registration_certificate.pdf + signing_authority.pdf',
        },
        authUser: {_id: adminUserId, role: 'admin'},
        ip: '127.0.0.1',
      } as any,
      res as any
    );

    assert.equal(res.getStatus(), 201);
    assert.equal(createdLog.isDemoData, false);
    assert.equal(derivePolicyStatusFromLog(createdLog), 'evidence_reviewed');
    const policyAfter = evaluateNgoApprovalPolicy({
      profile: {
        organizationType: 'Registered Society',
        additionalRegistrations: {},
      },
      logsNewestFirst: [createdLog],
    });
    assert.equal(policyAfter.eligible, true);
    assert.equal(policyAfter.primaryPolicyStatus, 'evidence_reviewed');
    assert.equal(auditLogs.length, 1);
    assert.equal(auditLogs[0].action, 'NGO_MANUAL_VERIFICATION_RECORDED');
  } finally {
    (User as any).findOne = origUserFindOne;
    (User as any).findById = origUserFindById;
    (NgoProfile as any).findOne = origNgoFindOne;
    (VerificationLog as any).create = origLogCreate;
    (VerificationLog as any).find = origLogFind;
    (AuditLog as any).create = origAuditCreate;
  }
});

test('3. SOURCE_UNAVAILABLE and MANUAL_VERIFICATION_REQUIRED do NOT block NGO approval and return unavailable guidance', async () => {
  const unavailablePolicy = evaluateNgoApprovalPolicy({
    profile: {
      organizationType: 'Section 8 Company',
      additionalRegistrations: undefined,
    },
    logsNewestFirst: [
      {
        verificationSource: 'MCA (data.gov.in Dataset)',
        verificationResult: 'source_unavailable',
        standardStatus: 'SOURCE_UNAVAILABLE',
        verificationOrigin: 'none',
      },
    ],
  });
  assert.equal(unavailablePolicy.eligible, true);
  assert.equal(unavailablePolicy.primaryPolicyStatus, 'source_unavailable');
  assert.ok(unavailablePolicy.reason.includes(OFFICIAL_SOURCE_UNAVAILABLE_MESSAGE));

  const manualReqPolicy = evaluateNgoApprovalPolicy({
    profile: {
      organizationType: 'Registered Trust',
      additionalRegistrations: undefined,
    },
    logsNewestFirst: [
      {
        verificationSource: 'Trust Registry / Sub-Registrar',
        verificationResult: 'access_required',
        standardStatus: 'MANUAL_VERIFICATION_REQUIRED',
        verificationOrigin: 'none',
      },
    ],
  });
  assert.equal(manualReqPolicy.eligible, true);
  assert.equal(manualReqPolicy.primaryPolicyStatus, 'manual_verification_required');

  // Verify adapters also surface the exact unavailable notice
  const darpanRes = await ngoDarpanService.verify({
    organizationName: 'Demo Darpan Org',
    registrationNumber: 'AP/2020/0251111',
    organizationType: 'NGO with NGO Darpan ID',
    state: 'Andhra Pradesh',
  });
  assert.ok(darpanRes.summaryMessage.includes(OFFICIAL_SOURCE_UNAVAILABLE_MESSAGE));
});

test('4. Missing or unverified FCRA information does NOT block domestic NGOs', async () => {
  const domesticPolicy = evaluateNgoApprovalPolicy({
    profile: {
      organizationType: 'Registered Society',
      additionalRegistrations: {},
    },
    logsNewestFirst: [],
  });
  assert.equal(domesticPolicy.eligible, true);
  assert.equal(domesticPolicy.secondaryStatuses.length, 0);

  // Even if optional secondary FCRA ID is entered and unconfigured, approval is NOT blocked
  const withOptionalFcraPolicy = evaluateNgoApprovalPolicy({
    profile: {
      organizationType: 'Registered Society',
      additionalRegistrations: {fcraRegistrationNumber: '010110111'},
    },
    logsNewestFirst: [
      {
        verificationSource: 'MHA FCRA Online',
        verificationResult: 'access_required',
        standardStatus: 'MANUAL_VERIFICATION_REQUIRED',
        verificationOrigin: 'none',
      },
    ],
  });
  assert.equal(withOptionalFcraPolicy.eligible, true);
  assert.equal(withOptionalFcraPolicy.secondaryStatuses[0]?.policyStatus, 'manual_verification_required');

  const fcraRes = await fcraRegistryService.verify({
    organizationName: 'Domestic Helping Society',
    registrationNumber: '010110111',
    organizationType: 'FCRA Registered Association',
    state: 'Telangana',
  });
  assert.ok(fcraRes.summaryMessage.includes(OFFICIAL_SOURCE_UNAVAILABLE_MESSAGE));
});

test('5. Dummy / sample records are never treated as authentic government verification or auto-approve NGOs', () => {
  const demoLog = {
    verificationSource: 'MCA',
    verificationResult: 'verified',
    standardStatus: 'VERIFIED_MATCH',
    verificationOrigin: 'demo_sample',
    isDemoData: true,
    sourceLabel: 'DEMO / SAMPLE DATA — Not Authentic Government Verification',
    adminRemarks: 'DEMO / SAMPLE DATA: sample record only',
  };
  assert.equal(isDemoVerificationLog(demoLog), true);
  assert.equal(derivePolicyStatusFromLog(demoLog), 'not_checked');

  const policy = evaluateNgoApprovalPolicy({
    profile: {
      organizationType: 'Section 8 Company',
      additionalRegistrations: undefined,
    },
    logsNewestFirst: [demoLog],
  });

  // Demo record must NOT count as check_completed or evidence_reviewed!
  assert.equal(policy.hasDemoDataOnly, true);
  assert.equal(policy.primaryStatus, 'PENDING_REVIEW');
  assert.equal(policy.primaryPolicyStatus, 'not_checked');
  assert.match(policy.reason, /DEMO \/ SAMPLE DATA/i);

  // Genuine legacy demo text is also detected even without isDemoData flag
  assert.equal(
    isDemoVerificationLog({
      verificationSource: 'MCA',
      verificationResult: 'verified',
      sourceLabel: 'Administrator Manual Official-Source Verification (Demo)',
    }),
    true
  );
});

test('6. Admin approval works without official-source checks, audits optional-policy metadata, and blocks unresolved genuine MISMATCH', async () => {
  // Unresolved genuine mismatch MUST still block approval
  const mismatchPolicy = evaluateNgoApprovalPolicy({
    profile: {
      organizationType: 'Section 8 Company',
      additionalRegistrations: undefined,
    },
    logsNewestFirst: [
      {
        verificationSource: 'MCA',
        verificationResult: 'discrepancy_found',
        standardStatus: 'MISMATCH',
        verificationOrigin: 'manual_admin_review',
        isDemoData: false,
      },
    ],
  });
  assert.equal(mismatchPolicy.eligible, false);

  // Approve succeeds with zero official-source logs and records an AuditLog entry
  const ngoUserId = oid();
  const adminUserId = oid();
  const auditLogs: any[] = [];
  const fakeUser: any = {
    _id: ngoUserId,
    email: 'ngo-manual@example.com',
    role: 'ngo',
    status: 'pending',
    uniquePlatformId: 'VOL-NGO-2026-0099',
    verificationHistory: [],
    save: async function () {
      return this;
    },
  };

  const origUserFindOne = User.findOne;
  const origUserFindById = User.findById;
  const origNgoFindOne = NgoProfile.findOne;
  const origNgoUpdateOne = NgoProfile.updateOne;
  const origLogFind = VerificationLog.find;
  const origAuditCreate = AuditLog.create;
  const origNotifCreate = Notification.create;
  const origCounterFindOneAndUpdate = Counter.findOneAndUpdate;

  try {
    (User as any).findOne = (filter: any) =>
      makeQuery(filter?.uniquePlatformId === 'VOL-NGO-2026-0099' ? fakeUser : null);
    (User as any).findById = () => makeQuery(fakeUser);
    (NgoProfile as any).findOne = () =>
      makeQuery({
        _id: oid(),
        userId: ngoUserId,
        organizationName: 'Community Action NGO',
        organizationType: 'Registered Trust',
        registrationNumber: 'TR-2026-88',
        additionalRegistrations: {},
      });
    (NgoProfile as any).updateOne = async () => ({modifiedCount: 1});
    (VerificationLog as any).find = () => makeQuery([]);
    (AuditLog as any).create = async (doc: any) => {
      auditLogs.push(doc);
      return {...doc, _id: oid()};
    };
    (Notification as any).create = async (doc: any) => ({...doc, _id: oid()});
    (Counter as any).findOneAndUpdate = async () => ({seq: 1});

    const res = makeRes();
    await approveApplication(
      {
        params: {userId: 'VOL-NGO-2026-0099'},
        authUser: {_id: adminUserId, role: 'admin'},
        ip: '127.0.0.1',
      } as any,
      res as any
    );

    assert.equal(res.getStatus(), 200);
    assert.equal(fakeUser.status, 'approved');
    assert.equal(fakeUser.verificationState, 'verified');
    const approvalAudit = auditLogs.find((a) => a.action === 'APPLICATION_APPROVED');
    assert.ok(approvalAudit, 'APPLICATION_APPROVED audit log must be created');
    assert.equal(approvalAudit.details.verificationPolicy.officialSourceCheckOptional, true);
    assert.equal(approvalAudit.details.verificationPolicy.primaryPolicyStatus, 'not_checked');
  } finally {
    (User as any).findOne = origUserFindOne;
    (User as any).findById = origUserFindById;
    (NgoProfile as any).findOne = origNgoFindOne;
    (NgoProfile as any).updateOne = origNgoUpdateOne;
    (VerificationLog as any).find = origLogFind;
    (AuditLog as any).create = origAuditCreate;
    (Notification as any).create = origNotifCreate;
    (Counter as any).findOneAndUpdate = origCounterFindOneAndUpdate;
  }
});
