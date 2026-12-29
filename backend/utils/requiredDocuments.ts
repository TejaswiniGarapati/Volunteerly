import {containsRawAadhaarNumber} from '../services/verificationEngineService.ts';
import type {NgoDocType} from '../models/NgoProfile.ts';
import type {StudentDocType} from '../models/StudentProfile.ts';
import type {IdentityVerificationMethod} from '../models/User.ts';

export type DocumentReviewStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'replacement_requested';

export interface DocumentLike {
  _id?: unknown;
  docType: string;
  originalName?: string;
  verificationStatus?: DocumentReviewStatus | string;
  reviewNote?: string;
  reviewedAt?: Date | string | null;
}

export interface DocumentChecklistSlot {
  key: string;
  label: string;
  required: boolean;
  acceptedDocTypes: string[];
  uploaded: boolean;
  approved: boolean;
  status: 'missing' | 'pending' | 'approved' | 'rejected' | 'replacement_requested';
  documentIds: string[];
}

export interface DocumentChecklistResult {
  complete: boolean;
  allApproved: boolean;
  missing: string[];
  slots: DocumentChecklistSlot[];
}

export const STUDENT_ACADEMIC_DOC_TYPES = new Set<StudentDocType>([
  'college_id_card',
  'bonafide_certificate',
  'letter_of_conduct',
]);

export const STUDENT_IDENTITY_DOC_TYPES = new Set<StudentDocType>([
  'masked_aadhaar',
  'alternative_identity_proof',
]);

export const NGO_REGISTRATION_DOC_TYPES = new Set<NgoDocType>([
  'registration_certificate',
  'tax_exemption_doc',
  'trust_deed',
  'darpan_certificate',
  'fcra_certificate',
]);

export const NGO_IDENTITY_DOC_TYPES = new Set<NgoDocType>([
  'masked_aadhaar',
  'alternative_identity_proof',
]);

export const NGO_SIGNING_DOC_TYPES = new Set<NgoDocType>(['signing_authority_proof']);

const STANDALONE_12_DIGIT_AADHAAR = /(?:^|[^0-9xX*])([2-9]\d{3}[\s-]?\d{4}[\s-]?\d{4})(?:$|[^0-9])/;
const UNMASKED_AADHAAR_CONTEXT =
  /(aadhaar|aadhar|uidai|vid)(?:\s+(?:no\.?|number|id|card))?[\s:#=.\-]{0,20}([2-9]\d{3}[\s-]?\d{4}[\s-]?\d{4}|\d{12})/i;

/**
 * Checks uploaded filenames and readable PDF text streams for unmasked 12-digit Aadhaar numbers.
 * Allows masked representations (e.g. XXXX-XXXX-1234, ********1234, or 4-digit maskedLast4).
 */
export function detectUnmaskedAadhaarInUpload(
  file: Pick<Express.Multer.File, 'buffer' | 'originalname' | 'mimetype'>
): {rejected: boolean; reason?: string} {
  const filename = String(file.originalname || '');
  if (
    containsRawAadhaarNumber(filename) ||
    STANDALONE_12_DIGIT_AADHAAR.test(filename) ||
    UNMASKED_AADHAAR_CONTEXT.test(filename)
  ) {
    return {
      rejected: true,
      reason:
        'Filename appears to contain a full 12-digit Aadhaar number. Rename the file and upload a masked Aadhaar copy (first 8 digits hidden).',
    };
  }

  const mime = String(file.mimetype || '').toLowerCase();
  const isPdf = mime.includes('pdf') || filename.toLowerCase().endsWith('.pdf');
  if (isPdf && Buffer.isBuffer(file.buffer) && file.buffer.length > 0) {
    // Scan first 512 KB of printable latin1 text stream for exposed unmasked Aadhaar digits
    const snippet = file.buffer.subarray(0, 512 * 1024).toString('latin1');
    if (UNMASKED_AADHAAR_CONTEXT.test(snippet)) {
      return {
        rejected: true,
        reason:
          'Uploaded PDF appears to contain an unmasked 12-digit Aadhaar number. Upload only a masked Aadhaar copy with the first 8 digits redacted.',
      };
    }
    const textParenMatches = snippet.match(/\(([^()]{4,120})\)/g) || [];
    for (const chunk of textParenMatches) {
      if (STANDALONE_12_DIGIT_AADHAAR.test(chunk)) {
        return {
          rejected: true,
          reason:
            'Uploaded PDF text appears to contain an unmasked 12-digit Aadhaar number. Upload only a masked Aadhaar copy with the first 8 digits redacted.',
        };
      }
    }
  }

  return {rejected: false};
}

export function validateNoRawAadhaarInFields(
  fields: Array<{label: string; value: unknown}>
): {ok: true} | {ok: false; error: string} {
  for (const field of fields) {
    if (containsRawAadhaarNumber(field.value)) {
      return {
        ok: false,
        error: `Full 12-digit Aadhaar numbers are strictly forbidden in ${field.label}. Provide only masked last 4 digits if needed.`,
      };
    }
  }
  return {ok: true};
}

export function validateIdentityMetadataInput(params: {
  role: 'student' | 'ngo';
  identityDocType: 'masked_aadhaar' | 'alternative_identity_proof';
  consentGiven: boolean;
  maskedAadhaarConfirmed: boolean;
  maskedLast4Raw: string;
  alternativeReasonRaw: string;
  providerReferenceRaw: string;
}):
  | {
      ok: true;
      method: IdentityVerificationMethod;
      maskedLast4: string;
      notes: string;
      providerReference: string;
    }
  | {ok: false; error: string; code: string} {
  if (!params.consentGiven) {
    return {
      ok: false,
      code: 'IDENTITY_CONSENT_REQUIRED',
      error:
        'Explicit consent is required before uploading identity verification documents.',
    };
  }

  const rawCheck = validateNoRawAadhaarInFields([
    {label: 'masked last 4 digits', value: params.maskedLast4Raw},
    {label: 'alternative verification reason', value: params.alternativeReasonRaw},
    {label: 'provider reference', value: params.providerReferenceRaw},
  ]);
  if (!rawCheck.ok) {
    return {ok: false, code: 'RAW_AADHAAR_FORBIDDEN', error: rawCheck.error};
  }

  const providerReference = params.providerReferenceRaw.trim().slice(0, 120);

  if (params.identityDocType === 'masked_aadhaar') {
    if (!params.maskedAadhaarConfirmed) {
      return {
        ok: false,
        code: 'MASKED_AADHAAR_CONFIRMATION_REQUIRED',
        error:
          'Confirm that the uploaded Aadhaar document is masked (first 8 digits hidden/redacted). Unmasked Aadhaar images are not accepted.',
      };
    }
    const last4 = params.maskedLast4Raw.trim();
    if (last4 && !/^\d{4}$/.test(last4)) {
      return {
        ok: false,
        code: 'INVALID_MASKED_LAST4',
        error: 'Optional Aadhaar last 4 digits must contain exactly 4 digits.',
      };
    }
    return {
      ok: true,
      method: 'masked_document',
      maskedLast4: last4,
      providerReference,
      notes:
        params.role === 'ngo'
          ? 'Authorized representative masked Aadhaar uploaded with explicit consent.'
          : 'Student masked Aadhaar uploaded with explicit consent.',
    };
  }

  const reason = params.alternativeReasonRaw.trim().slice(0, 400);
  if (reason.length < 10) {
    return {
      ok: false,
      code: 'ALTERNATIVE_VERIFICATION_REASON_REQUIRED',
      error:
        'Please provide a brief explanation (at least 10 characters) for using the alternative identity verification process.',
    };
  }
  return {
    ok: true,
    method: 'alternative_review',
    maskedLast4: '',
    providerReference,
    notes: reason,
  };
}

function summarizeSlotStatus(docs: DocumentLike[]): {
  uploaded: boolean;
  approved: boolean;
  status: DocumentChecklistSlot['status'];
  documentIds: string[];
} {
  if (docs.length === 0) {
    return {uploaded: false, approved: false, status: 'missing', documentIds: []};
  }
  const statuses = docs.map((d) => String(d.verificationStatus || 'pending'));
  const approved = statuses.some((s) => s === 'approved');
  const status: DocumentChecklistSlot['status'] = approved
    ? 'approved'
    : statuses.includes('pending')
      ? 'pending'
      : statuses.includes('replacement_requested')
        ? 'replacement_requested'
        : 'rejected';

  return {
    uploaded: true,
    approved,
    status,
    documentIds: docs.map((d) => String(d._id || '')).filter(Boolean),
  };
}

export function evaluateStudentDocumentChecklist(
  documents: DocumentLike[] | undefined | null
): DocumentChecklistResult {
  const docs = Array.isArray(documents) ? documents : [];
  const academicDocs = docs.filter((d) =>
    STUDENT_ACADEMIC_DOC_TYPES.has(d.docType as StudentDocType)
  );
  const identityDocs = docs.filter((d) =>
    STUDENT_IDENTITY_DOC_TYPES.has(d.docType as StudentDocType)
  );

  const academic = summarizeSlotStatus(academicDocs);
  const identity = summarizeSlotStatus(identityDocs);

  const slots: DocumentChecklistSlot[] = [
    {
      key: 'academic_proof',
      label: 'College ID Card / Bonafide Certificate / Letter of Conduct',
      required: true,
      acceptedDocTypes: Array.from(STUDENT_ACADEMIC_DOC_TYPES),
      ...academic,
    },
    {
      key: 'identity_proof',
      label: 'Masked Aadhaar (or Alternative Identity Proof)',
      required: true,
      acceptedDocTypes: Array.from(STUDENT_IDENTITY_DOC_TYPES),
      ...identity,
    },
  ];

  const missing = slots.filter((s) => s.required && !s.uploaded).map((s) => s.label);
  return {
    complete: missing.length === 0,
    allApproved: slots.every((s) => !s.required || s.approved),
    missing,
    slots,
  };
}

export function evaluateNgoDocumentChecklist(
  documents: DocumentLike[] | undefined | null
): DocumentChecklistResult {
  const docs = Array.isArray(documents) ? documents : [];
  const regDocs = docs.filter((d) =>
    NGO_REGISTRATION_DOC_TYPES.has(d.docType as NgoDocType)
  );
  const identityDocs = docs.filter((d) =>
    NGO_IDENTITY_DOC_TYPES.has(d.docType as NgoDocType)
  );
  const signingDocs = docs.filter((d) =>
    NGO_SIGNING_DOC_TYPES.has(d.docType as NgoDocType)
  );

  const reg = summarizeSlotStatus(regDocs);
  const identity = summarizeSlotStatus(identityDocs);
  const signing = summarizeSlotStatus(signingDocs);

  const slots: DocumentChecklistSlot[] = [
    {
      key: 'registration_proof',
      label: 'Official NGO Registration Certificate / Registration Proof',
      required: true,
      acceptedDocTypes: Array.from(NGO_REGISTRATION_DOC_TYPES),
      ...reg,
    },
    {
      key: 'identity_proof',
      label: 'Representative Masked Aadhaar (or Alternative Identity Proof)',
      required: true,
      acceptedDocTypes: Array.from(NGO_IDENTITY_DOC_TYPES),
      ...identity,
    },
    {
      key: 'signing_authority_proof',
      label: 'Separate Signing-Authority Proof',
      required: true,
      acceptedDocTypes: Array.from(NGO_SIGNING_DOC_TYPES),
      ...signing,
    },
  ];

  const missing = slots.filter((s) => s.required && !s.uploaded).map((s) => s.label);
  return {
    complete: missing.length === 0,
    allApproved: slots.every((s) => !s.required || s.approved),
    missing,
    slots,
  };
}

export function formatDocTypeLabel(docType: string): string {
  switch (docType) {
    case 'college_id_card':
      return 'Official College ID Card';
    case 'bonafide_certificate':
      return 'Bonafide Certificate';
    case 'letter_of_conduct':
      return 'Letter of Conduct (LOC)';
    case 'masked_aadhaar':
      return 'Masked Aadhaar (Identity Proof)';
    case 'alternative_identity_proof':
      return 'Alternative Identity Proof';
    case 'registration_certificate':
      return 'NGO Registration Certificate / CoI';
    case 'darpan_certificate':
      return 'NGO Darpan Certificate';
    case 'trust_deed':
      return 'Trust Deed / MoA';
    case 'fcra_certificate':
      return 'FCRA Registration Certificate';
    case 'tax_exemption_doc':
      return '80G / 12A Certificate';
    case 'signing_authority_proof':
      return 'Signing-Authority Proof';
    case 'additional_proof':
      return 'Additional Proof';
    default:
      return docType.replace(/_/g, ' ');
  }
}
