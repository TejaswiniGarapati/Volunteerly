import assert from 'node:assert/strict';
import {afterEach, describe, it} from 'node:test';
import mongoose from 'mongoose';
import {env} from '../backend/config/env.ts';
import {AuditLog} from '../backend/models/AuditLog.ts';
import {NgoProfile} from '../backend/models/NgoProfile.ts';
import {Notification} from '../backend/models/Notification.ts';
import {StudentProfile} from '../backend/models/StudentProfile.ts';
import {User} from '../backend/models/User.ts';
import {registerNgo, registerStudent} from '../backend/controllers/authController.ts';
import {reviewVerificationDocument} from '../backend/controllers/adminController.ts';
import {
  detectUnmaskedAadhaarInUpload,
  evaluateNgoDocumentChecklist,
  evaluateStudentDocumentChecklist,
  validateIdentityMetadataInput,
  validateNoRawAadhaarInFields,
} from '../backend/utils/requiredDocuments.ts';

const VALID_PNG_BUFFER = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89,
]);

function makeFakeFile(
  originalname: string,
  mimetype = 'image/png',
  buffer: Buffer = VALID_PNG_BUFFER
): Express.Multer.File {
  return {
    fieldname: 'documents',
    originalname,
    encoding: '7bit',
    mimetype,
    size: buffer.length,
    buffer,
    stream: null as any,
    destination: '',
    filename: '',
    path: '',
  };
}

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

describe('Mandatory Identity & Document Upload Requirements', () => {
  it('1. Detects unmasked 12-digit Aadhaar numbers in filenames and PDF text streams while allowing masked formats', () => {
    const clean = detectUnmaskedAadhaarInUpload(makeFakeFile('masked-aadhaar-last4-1234.png'));
    assert.equal(clean.rejected, false);

    const maskedPdf = detectUnmaskedAadhaarInUpload(
      makeFakeFile(
        'aadhaar-masked.pdf',
        'application/pdf',
        Buffer.from('%PDF-1.4 (Aadhaar: XXXX-XXXX-1234) %%EOF', 'latin1')
      )
    );
    assert.equal(maskedPdf.rejected, false);

    const badFilename = detectUnmaskedAadhaarInUpload(makeFakeFile('aadhaar_234567891234.png'));
    assert.equal(badFilename.rejected, true);

    const badPdfContext = detectUnmaskedAadhaarInUpload(
      makeFakeFile(
        'id_copy.pdf',
        'application/pdf',
        Buffer.from('%PDF-1.4 Aadhaar Number: 2345 6789 1234 %%EOF', 'latin1')
      )
    );
    assert.equal(badPdfContext.rejected, true);

    const badPdfTextObj = detectUnmaskedAadhaarInUpload(
      makeFakeFile(
        'scan.pdf',
        'application/pdf',
        Buffer.from('%PDF-1.4 (2345-6789-1234) Tj %%EOF', 'latin1')
      )
    );
    assert.equal(badPdfTextObj.rejected, true);

    assert.equal(
      validateNoRawAadhaarInFields([{label: 'bio', value: 'Roll 22CS01, last4 1234'}]).ok,
      true
    );
    assert.equal(
      validateNoRawAadhaarInFields([{label: 'bio', value: 'My UID is 2345 6789 1234'}]).ok,
      false
    );
  });

  it('2. Validates identity consent, masking confirmation, last-4 format, and alternative verification reason', () => {
    const noConsent = validateIdentityMetadataInput({
      role: 'student',
      identityDocType: 'masked_aadhaar',
      consentGiven: false,
      maskedAadhaarConfirmed: true,
      maskedLast4Raw: '1234',
      alternativeReasonRaw: '',
      providerReferenceRaw: '',
    });
    assert.equal(noConsent.ok, false);
    if (!noConsent.ok) assert.equal(noConsent.code, 'IDENTITY_CONSENT_REQUIRED');

    const noMaskConfirm = validateIdentityMetadataInput({
      role: 'ngo',
      identityDocType: 'masked_aadhaar',
      consentGiven: true,
      maskedAadhaarConfirmed: false,
      maskedLast4Raw: '1234',
      alternativeReasonRaw: '',
      providerReferenceRaw: '',
    });
    assert.equal(noMaskConfirm.ok, false);
    if (!noMaskConfirm.ok) assert.equal(noMaskConfirm.code, 'MASKED_AADHAAR_CONFIRMATION_REQUIRED');

    const badLast4 = validateIdentityMetadataInput({
      role: 'student',
      identityDocType: 'masked_aadhaar',
      consentGiven: true,
      maskedAadhaarConfirmed: true,
      maskedLast4Raw: '12ab',
      alternativeReasonRaw: '',
      providerReferenceRaw: '',
    });
    assert.equal(badLast4.ok, false);
    if (!badLast4.ok) assert.equal(badLast4.code, 'INVALID_MASKED_LAST4');

    const rawInLast4 = validateIdentityMetadataInput({
      role: 'student',
      identityDocType: 'masked_aadhaar',
      consentGiven: true,
      maskedAadhaarConfirmed: true,
      maskedLast4Raw: '234567891234',
      alternativeReasonRaw: '',
      providerReferenceRaw: '',
    });
    assert.equal(rawInLast4.ok, false);
    if (!rawInLast4.ok) assert.equal(rawInLast4.code, 'RAW_AADHAAR_FORBIDDEN');

    const okMasked = validateIdentityMetadataInput({
      role: 'student',
      identityDocType: 'masked_aadhaar',
      consentGiven: true,
      maskedAadhaarConfirmed: true,
      maskedLast4Raw: '4321',
      alternativeReasonRaw: '',
      providerReferenceRaw: '',
    });
    assert.equal(okMasked.ok, true);
    if (okMasked.ok) {
      assert.equal(okMasked.method, 'masked_document');
      assert.equal(okMasked.maskedLast4, '4321');
    }

    const shortAlt = validateIdentityMetadataInput({
      role: 'student',
      identityDocType: 'alternative_identity_proof',
      consentGiven: true,
      maskedAadhaarConfirmed: false,
      maskedLast4Raw: '',
      alternativeReasonRaw: 'no id',
      providerReferenceRaw: '',
    });
    assert.equal(shortAlt.ok, false);
    if (!shortAlt.ok) assert.equal(shortAlt.code, 'ALTERNATIVE_VERIFICATION_REASON_REQUIRED');

    const okAlt = validateIdentityMetadataInput({
      role: 'ngo',
      identityDocType: 'alternative_identity_proof',
      consentGiven: true,
      maskedAadhaarConfirmed: false,
      maskedLast4Raw: '',
      alternativeReasonRaw: 'Aadhaar not issued; submitting passport copy for manual admin review.',
      providerReferenceRaw: '',
    });
    assert.equal(okAlt.ok, true);
    if (okAlt.ok) {
      assert.equal(okAlt.method, 'alternative_review');
      assert.equal(okAlt.maskedLast4, '');
    }
  });

  it('3. Evaluates Student and NGO mandatory document checklists accurately', () => {
    const stuMissingId = evaluateStudentDocumentChecklist([
      {docType: 'college_id_card', verificationStatus: 'pending'},
    ]);
    assert.equal(stuMissingId.complete, false);
    assert.equal(stuMissingId.allApproved, false);
    assert.equal(stuMissingId.missing.length, 1);

    const stuLocComplete = evaluateStudentDocumentChecklist([
      {docType: 'letter_of_conduct', verificationStatus: 'approved'},
      {docType: 'masked_aadhaar', verificationStatus: 'pending'},
    ]);
    assert.equal(stuLocComplete.complete, true);
    assert.equal(stuLocComplete.allApproved, false);

    const stuAllApproved = evaluateStudentDocumentChecklist([
      {docType: 'bonafide_certificate', verificationStatus: 'approved'},
      {docType: 'alternative_identity_proof', verificationStatus: 'approved'},
    ]);
    assert.equal(stuAllApproved.complete, true);
    assert.equal(stuAllApproved.allApproved, true);

    const ngoMissingTwo = evaluateNgoDocumentChecklist([
      {docType: 'registration_certificate', verificationStatus: 'pending'},
    ]);
    assert.equal(ngoMissingTwo.complete, false);
    assert.equal(ngoMissingTwo.missing.length, 2);

    const ngoCompleteNotApproved = evaluateNgoDocumentChecklist([
      {docType: 'darpan_certificate', verificationStatus: 'approved'},
      {docType: 'masked_aadhaar', verificationStatus: 'approved'},
      {docType: 'signing_authority_proof', verificationStatus: 'pending'},
    ]);
    assert.equal(ngoCompleteNotApproved.complete, true);
    assert.equal(ngoCompleteNotApproved.allApproved, false);

    const ngoAllApproved = evaluateNgoDocumentChecklist([
      {docType: 'trust_deed', verificationStatus: 'approved'},
      {docType: 'alternative_identity_proof', verificationStatus: 'approved'},
      {docType: 'signing_authority_proof', verificationStatus: 'approved'},
    ]);
    assert.equal(ngoAllApproved.complete, true);
    assert.equal(ngoAllApproved.allApproved, true);
  });

  it('4. registerStudent blocks missing docs, unmasked Aadhaar filenames, and missing consent', async () => {
    const prevCloud = {
      cloudName: env.cloudinary.cloudName,
      apiKey: env.cloudinary.apiKey,
      apiSecret: env.cloudinary.apiSecret,
    };
    env.cloudinary.cloudName = 'test-cloud';
    env.cloudinary.apiKey = 'test-key';
    env.cloudinary.apiSecret = 'test-secret';
    restorers.push(() => {
      env.cloudinary.cloudName = prevCloud.cloudName;
      env.cloudinary.apiKey = prevCloud.apiKey;
      env.cloudinary.apiSecret = prevCloud.apiSecret;
    });

    // Missing identityProof
    const missingMock = makeMockRes();
    await registerStudent(
      {
        files: {
          academicProof: [makeFakeFile('college_id.png')],
        },
        body: {
          academicDocType: 'college_id_card',
          identityDocType: 'masked_aadhaar',
          identityConsent: 'true',
          maskedAadhaarConfirmed: 'true',
        },
      } as any,
      missingMock.res
    );
    assert.equal(missingMock.getStatus(), 400);
    assert.equal(missingMock.getBody()?.code, 'MISSING_REQUIRED_DOCUMENTS');

    // Unmasked Aadhaar filename rejected
    const badNameMock = makeMockRes();
    await registerStudent(
      {
        files: {
          academicProof: [makeFakeFile('loc.png')],
          identityProof: [makeFakeFile('aadhaar-234567891234.png')],
        },
        body: {
          academicDocType: 'letter_of_conduct',
          identityDocType: 'masked_aadhaar',
          identityConsent: 'true',
          maskedAadhaarConfirmed: 'true',
        },
      } as any,
      badNameMock.res
    );
    assert.equal(badNameMock.getStatus(), 400);
    assert.equal(badNameMock.getBody()?.code, 'UNMASKED_AADHAAR_REJECTED');

    // Missing consent rejected
    const noConsentMock = makeMockRes();
    await registerStudent(
      {
        files: {
          academicProof: [makeFakeFile('loc.png')],
          identityProof: [makeFakeFile('masked-id.png')],
        },
        body: {
          academicDocType: 'letter_of_conduct',
          identityDocType: 'masked_aadhaar',
          identityConsent: 'false',
          maskedAadhaarConfirmed: 'true',
        },
      } as any,
      noConsentMock.res
    );
    assert.equal(noConsentMock.getStatus(), 400);
    assert.equal(noConsentMock.getBody()?.code, 'IDENTITY_CONSENT_REQUIRED');

    // Also verify NGO blocks missing signingAuthorityProof
    const ngoMissingMock = makeMockRes();
    await registerNgo(
      {
        files: {
          registrationProof: [makeFakeFile('reg_cert.png')],
          identityProof: [makeFakeFile('rep_masked.png')],
        },
        body: {
          registrationDocType: 'registration_certificate',
          identityDocType: 'masked_aadhaar',
          identityConsent: 'true',
          maskedAadhaarConfirmed: 'true',
        },
      } as any,
      ngoMissingMock.res
    );
    assert.equal(ngoMissingMock.getStatus(), 400);
    assert.equal(ngoMissingMock.getBody()?.code, 'MISSING_REQUIRED_DOCUMENTS');
    assert.ok(
      String(ngoMissingMock.getBody()?.error || '').includes('Signing-Authority Proof')
    );
  });

  it('5. reviewVerificationDocument enforces notes, consent, independent status updates, and audit logs', async () => {
    const adminId = new mongoose.Types.ObjectId();
    const regDocId = new mongoose.Types.ObjectId();
    const idDocId = new mongoose.Types.ObjectId();
    const signDocId = new mongoose.Types.ObjectId();

    const ngoUser: any = {
      _id: new mongoose.Types.ObjectId(),
      email: 'trust@example.org',
      role: 'ngo',
      status: 'pending',
      uniquePlatformId: 'VOL-NGO-2026-0055',
      verificationState: 'pending',
      verificationHistory: [],
      identityVerification: {
        method: 'masked_document',
        status: 'pending',
        consentGiven: false,
        maskedLast4: '7788',
      },
      save: async function () {
        return this;
      },
    };
    const ngoProfile: any = {
      userId: ngoUser._id,
      organizationName: 'Care Foundation',
      registrationVerificationStatus: 'pending',
      identityDetailsVerificationStatus: 'pending',
      representativeVerificationStatus: 'pending',
      signingAuthorityVerificationStatus: 'pending',
      certificateIssuanceAuthorized: false,
      signingAuthorityProofNote: '',
      documents: [
        {_id: regDocId, docType: 'registration_certificate', originalName: 'reg.pdf', verificationStatus: 'pending'},
        {_id: idDocId, docType: 'masked_aadhaar', originalName: 'masked.png', verificationStatus: 'pending'},
        {_id: signDocId, docType: 'signing_authority_proof', originalName: 'auth.pdf', verificationStatus: 'pending'},
      ],
      save: async function () {
        return this;
      },
    };

    const audits: any[] = [];
    const notifications: any[] = [];

    stub(User, 'findOne', (async () => ngoUser) as any);
    stub(NgoProfile, 'findOne', (async () => ngoProfile) as any);
    stub(AuditLog, 'create', (async (doc: any) => {
      audits.push(doc);
      return doc;
    }) as any);
    stub(Notification, 'create', (async (doc: any) => {
      notifications.push(doc);
      return doc;
    }) as any);
    stub(StudentProfile, 'findOne', (async () => null) as any);

    // Reject requires note >= 5 chars
    const shortNoteMock = makeMockRes();
    await reviewVerificationDocument(
      {
        params: {userId: 'VOL-NGO-2026-0055', docId: String(regDocId)},
        body: {decision: 'rejected', note: 'no'},
        authUser: {_id: adminId},
        ip: '127.0.0.1',
      } as any,
      shortNoteMock.res
    );
    assert.equal(shortNoteMock.getStatus(), 400);

    // Cannot approve masked Aadhaar without consent on record
    const noConsentMock = makeMockRes();
    await reviewVerificationDocument(
      {
        params: {userId: 'VOL-NGO-2026-0055', docId: String(idDocId)},
        body: {decision: 'approved', note: 'Looks clear'},
        authUser: {_id: adminId},
        ip: '127.0.0.1',
      } as any,
      noConsentMock.res
    );
    assert.equal(noConsentMock.getStatus(), 400);
    assert.equal(noConsentMock.getBody()?.code, 'IDENTITY_CONSENT_REQUIRED');

    // Approving registration proof updates ONLY registrationVerificationStatus
    const approveRegMock = makeMockRes();
    await reviewVerificationDocument(
      {
        params: {userId: 'VOL-NGO-2026-0055', docId: String(regDocId)},
        body: {decision: 'approved', note: 'Registration number matches document'},
        authUser: {_id: adminId},
        ip: '127.0.0.1',
      } as any,
      approveRegMock.res
    );
    assert.equal(approveRegMock.getStatus(), 200);
    assert.equal(ngoProfile.registrationVerificationStatus, 'verified');
    assert.equal(ngoProfile.signingAuthorityVerificationStatus, 'pending');
    assert.equal(ngoProfile.certificateIssuanceAuthorized, false);
    assert.equal(ngoUser.identityVerification.status, 'pending');

    // Approving signing authority proof updates ONLY signingAuthorityVerificationStatus and authorizes certificates
    const approveSignMock = makeMockRes();
    await reviewVerificationDocument(
      {
        params: {userId: 'VOL-NGO-2026-0055', docId: String(signDocId)},
        body: {decision: 'approved', note: 'Board resolution verified'},
        authUser: {_id: adminId},
        ip: '127.0.0.1',
      } as any,
      approveSignMock.res
    );
    assert.equal(approveSignMock.getStatus(), 200);
    assert.equal(ngoProfile.signingAuthorityVerificationStatus, 'verified');
    assert.equal(ngoProfile.certificateIssuanceAuthorized, true);
    assert.equal(ngoUser.identityVerification.status, 'pending');

    // Requesting replacement on identity proof issues resubmit token and updates status to more_docs_needed
    const replaceMock = makeMockRes();
    await reviewVerificationDocument(
      {
        params: {userId: 'VOL-NGO-2026-0055', docId: String(idDocId)},
        body: {decision: 'replacement_requested', note: 'Upload a clearer masked copy with first 8 digits blacked out.'},
        authUser: {_id: adminId},
        ip: '127.0.0.1',
      } as any,
      replaceMock.res
    );
    assert.equal(replaceMock.getStatus(), 200);
    assert.equal(ngoUser.status, 'more_docs_needed');
    assert.equal(ngoUser.verificationState, 're_verification_required');
    assert.ok(ngoUser.resubmitTokenHash);
    assert.equal(audits.length, 3);
    assert.equal(audits[2].action, 'DOCUMENT_REVIEWED');
    assert.equal(notifications.length, 3);
  });
});
