import assert from 'node:assert/strict';
import test from 'node:test';
import zlib from 'node:zlib';
import mongoose from 'mongoose';
import {PDFDocument} from 'pdf-lib';
import {Certificate, type ICertificate} from '../backend/models/Certificate.ts';
import {
  buildCertificatePdfHeaders,
  generateCertificatePdfBuffer,
  generateCertificatePdfById,
  sanitizeCertificateFilename,
  sanitizeCertificatePdfText,
} from '../backend/services/certificatePdfService.ts';
import {computeCertificateVerificationHash} from '../backend/services/certificateService.ts';

function extractReadablePdfText(pdfBytes: Uint8Array): string {
  const raw = Buffer.from(pdfBytes).toString('latin1');
  const chunks: string[] = [raw];

  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  while ((match = streamRegex.exec(raw)) !== null) {
    const streamRaw = match[1];
    chunks.push(streamRaw);
    const streamBuf = Buffer.from(streamRaw, 'latin1');
    try {
      const inflated = zlib.inflateSync(streamBuf).toString('latin1');
      chunks.push(inflated);
    } catch {
      // Uncompressed stream or non-zlib stream; raw content already pushed
    }
  }

  const combined = chunks.join('\n');

  // Decode PDF hex strings <...> emitted by pdf-lib WinAnsi font encoding
  const decodedHexTokens: string[] = [];
  const hexRegex = /<([0-9A-Fa-f]{4,})>/g;
  while ((match = hexRegex.exec(combined)) !== null) {
    const hex = match[1];
    if (hex.length % 2 === 0) {
      const decoded = Buffer.from(hex, 'hex').toString('latin1');
      if (/^[\x20-\x7E\xA0-\xFF]+$/.test(decoded)) {
        decodedHexTokens.push(decoded);
      }
    }
  }

  // Also collect PDF literal strings (...)
  const literalTokens: string[] = [];
  const literalRegex = /\(([^()\r\n]{2,})\)\s*Tj/g;
  while ((match = literalRegex.exec(combined)) !== null) {
    literalTokens.push(match[1]);
  }

  return `${combined}\n${decodedHexTokens.join('\n')}\n${literalTokens.join('\n')}`;
}

function buildSignedCertificateFixture(
  overrides: Partial<Record<string, unknown>> = {}
): ICertificate {
  const _id = new mongoose.Types.ObjectId();
  const eventId = new mongoose.Types.ObjectId();
  const studentUserId = new mongoose.Types.ObjectId();
  const ngoUserId = new mongoose.Types.ObjectId();
  const attendanceId = new mongoose.Types.ObjectId();
  const registrationId = new mongoose.Types.ObjectId();
  const issuedAt = new Date('2026-11-15T10:30:00.000Z');

  const base = {
    _id,
    certificateCode: 'VOL-CERT-2026-000001',
    eventId,
    studentUserId,
    ngoUserId,
    attendanceId,
    registrationId,
    studentPlatformId: 'VOL-STU-2026-0011',
    ngoPlatformId: 'VOL-NGO-2026-0001',
    studentName: 'Aarav Kulkarni',
    ngoName: 'Green Canopy Foundation',
    signatoryName: 'Dr. Ananya Deshmukh',
    signatoryDesignation: 'Managing Trustee',
    eventTitle: 'Urban Mangrove Restoration Drive',
    eventStartDate: new Date('2026-11-10T07:00:00.000Z'),
    eventEndDate: new Date('2026-11-12T13:00:00.000Z'),
    hoursServed: 5,
    creditsEarned: 25,
    issuedAt,
    status: 'issued' as const,
    revokedAt: null,
    revokedByUserId: null,
    revocationReason: '',
    ...overrides,
  };

  const verificationHash =
    typeof overrides.verificationHash === 'string'
      ? overrides.verificationHash
      : computeCertificateVerificationHash({
          certificateCode: String(base.certificateCode),
          eventId: base.eventId as mongoose.Types.ObjectId,
          studentUserId: base.studentUserId as mongoose.Types.ObjectId,
          ngoUserId: base.ngoUserId as mongoose.Types.ObjectId,
          attendanceId: base.attendanceId as mongoose.Types.ObjectId,
          registrationId: base.registrationId as mongoose.Types.ObjectId,
          hoursServed: Number(base.hoursServed),
          creditsEarned: Number(base.creditsEarned),
          issuedAt: base.issuedAt as Date,
          signatoryName: base.signatoryName,
          signatoryDesignation: base.signatoryDesignation,
        });

  return {
    ...base,
    verificationHash,
  } as unknown as ICertificate;
}

test('certificatePdfService generates deterministic valid PDF containing all certificate snapshot fields', async () => {
  const prevCertSecret = process.env.CERTIFICATE_SIGNING_SECRET;
  process.env.CERTIFICATE_SIGNING_SECRET = 'unit-test-pdf-signing-secret-123456';

  try {
    const cert = buildSignedCertificateFixture();

    const first = await generateCertificatePdfBuffer(cert, {
      appUrl: 'https://volunteerly.example.org',
    });
    const second = await generateCertificatePdfBuffer(cert, {
      appUrl: 'https://volunteerly.example.org',
    });

    // 1. Valid PDF header & structure
    const headerSig = Buffer.from(first.buffer.slice(0, 5)).toString('ascii');
    assert.equal(headerSig, '%PDF-');
    assert.ok(first.buffer.byteLength > 1000);

    const parsedDoc = await PDFDocument.load(first.buffer);
    assert.equal(parsedDoc.getPageCount(), 1);
    assert.equal(
      parsedDoc.getTitle(),
      'VOLUNTEERLY Certificate - VOL-CERT-2026-000001'
    );

    // 2. Deterministic byte-for-byte output for the same immutable certificate
    assert.equal(
      Buffer.compare(Buffer.from(first.buffer), Buffer.from(second.buffer)),
      0
    );

    // 3. All required certificate snapshot fields appear in the rendered PDF
    const extracted = extractReadablePdfText(first.buffer);
    const expectedTokens = [
      'VOLUNTEERLY',
      'CERTIFICATE OF VOLUNTEER SERVICE',
      'Aarav Kulkarni',
      'VOL-STU-2026-0011',
      'Green Canopy Foundation',
      'VOL-NGO-2026-0001',
      'Dr. Ananya Deshmukh',
      'Managing Trustee',
      'Urban Mangrove Restoration Drive',
      'Nov 10, 2026 - Nov 12, 2026',
      '5 hrs',
      '25 credits',
      'VOL-CERT-2026-000001',
      'Nov 15, 2026',
      'https://volunteerly.example.org/verify/VOL-CERT-2026-000001',
    ];

    for (const token of expectedTokens) {
      assert.ok(
        extracted.includes(token),
        `Expected generated PDF to contain snapshot token: "${token}"`
      );
    }
  } finally {
    if (prevCertSecret === undefined) {
      delete process.env.CERTIFICATE_SIGNING_SECRET;
    } else {
      process.env.CERTIFICATE_SIGNING_SECRET = prevCertSecret;
    }
  }
});

test('certificatePdfService rejects invalid, tampered, missing, and revoked certificates', async () => {
  const prevCertSecret = process.env.CERTIFICATE_SIGNING_SECRET;
  process.env.CERTIFICATE_SIGNING_SECRET = 'unit-test-pdf-signing-secret-123456';

  const origFindById = Certificate.findById;

  try {
    const revokedCert = buildSignedCertificateFixture({
      status: 'revoked',
      revokedAt: new Date('2026-11-16T08:00:00.000Z'),
      revocationReason: 'Attendance audit invalidated volunteer hours.',
    });

    await assert.rejects(
      generateCertificatePdfBuffer(revokedCert),
      /Cannot generate PDF for a revoked certificate/i
    );

    const tamperedCert = buildSignedCertificateFixture();
    (tamperedCert as unknown as Record<string, unknown>).hoursServed = 99;
    await assert.rejects(
      generateCertificatePdfBuffer(tamperedCert),
      /integrity verification failed/i
    );

    const badCodeCert = buildSignedCertificateFixture({
      certificateCode: 'INVALID-CODE',
    });
    await assert.rejects(
      generateCertificatePdfBuffer(badCodeCert),
      /Invalid certificate code format/i
    );

    const zeroHoursCert = buildSignedCertificateFixture({
      hoursServed: 0,
    });
    await assert.rejects(
      generateCertificatePdfBuffer(zeroHoursCert),
      /positive verified hours/i
    );

    // generateCertificatePdfById validation, 404, and 409 checks
    await assert.rejects(
      generateCertificatePdfById('not-an-object-id'),
      /Valid certificateId is required/i
    );

    (Certificate as unknown as Record<string, unknown>).findById = async () => null;
    await assert.rejects(
      generateCertificatePdfById(new mongoose.Types.ObjectId()),
      /Certificate not found/i
    );

    (Certificate as unknown as Record<string, unknown>).findById = async () =>
      revokedCert;
    await assert.rejects(
      generateCertificatePdfById(revokedCert._id as mongoose.Types.ObjectId),
      /Cannot generate PDF for a revoked certificate/i
    );
  } finally {
    (Certificate as unknown as Record<string, unknown>).findById = origFindById;
    if (prevCertSecret === undefined) {
      delete process.env.CERTIFICATE_SIGNING_SECRET;
    } else {
      process.env.CERTIFICATE_SIGNING_SECRET = prevCertSecret;
    }
  }
});

test('certificatePdfService sanitizes unsafe text, enforces safe filenames/headers, and never mutates the certificate record', async () => {
  const prevCertSecret = process.env.CERTIFICATE_SIGNING_SECRET;
  process.env.CERTIFICATE_SIGNING_SECRET = 'unit-test-pdf-signing-secret-123456';

  const origFindById = Certificate.findById;
  const origUpdateOne = Certificate.updateOne;
  const origFindOneAndUpdate = Certificate.findOneAndUpdate;

  try {
    // 1. Text sanitization neutralizes control chars, line breaks, bidi overrides, accents, and non-WinAnsi glyphs
    const sanitized = sanitizeCertificatePdfText(
      'José\r\nMaría\u202E\u200B\t🌿   Clean\x00Name'
    );
    assert.equal(sanitized, 'Jose Maria Clean Name');
    assert.equal(sanitizeCertificatePdfText(null, 'Fallback'), 'Fallback');
    assert.equal(
      sanitizeCertificatePdfText('A'.repeat(50), '', 20),
      `${'A'.repeat(17)}...`
    );

    // 2. Filename & response headers block path traversal and header injection
    const safeFilename = sanitizeCertificateFilename(
      '../../etc/passwd\r\n"VOL-CERT-2026-000001"'
    );
    assert.equal(
      safeFilename,
      'volunteerly-certificate-ETCPASSWDVOL-CERT-2026-000001.pdf'
    );
    assert.equal(
      sanitizeCertificateFilename('   ///   '),
      'volunteerly-certificate-RECORD.pdf'
    );

    const headers = buildCertificatePdfHeaders('VOL-CERT-2026-000001', 4321);
    assert.equal(headers['Content-Type'], 'application/pdf');
    assert.equal(headers['X-Content-Type-Options'], 'nosniff');
    assert.equal(headers['Cache-Control'], 'private, no-store');
    assert.equal(
      headers['Content-Disposition'],
      'attachment; filename="volunteerly-certificate-VOL-CERT-2026-000001.pdf"'
    );
    assert.equal(headers['Content-Length'], '4321');

    // 3. Rendering succeeds cleanly even if persisted names contain accents, emojis, or control characters
    const messySnapshotCert = buildSignedCertificateFixture({
      studentName: 'José\nMaría\u200B 🌱',
      ngoName: 'Hope\tTrust\u202E India',
      eventTitle: 'Coastal\r\nCleanup\u0007 Drive 🌊',
    });

    // Freeze the certificate record to guarantee zero mutation during PDF generation
    const frozenCert = Object.freeze({...messySnapshotCert});
    const beforeSnapshot = JSON.stringify(frozenCert);

    let mutationAttempted = false;
    (Certificate as unknown as Record<string, unknown>).findById = async () =>
      frozenCert;
    (Certificate as unknown as Record<string, unknown>).updateOne = async () => {
      mutationAttempted = true;
      throw new Error('Unexpected mutation');
    };
    (Certificate as unknown as Record<string, unknown>).findOneAndUpdate =
      async () => {
        mutationAttempted = true;
        throw new Error('Unexpected mutation');
      };

    const result = await generateCertificatePdfById(
      frozenCert._id as mongoose.Types.ObjectId
    );
    assert.equal(
      Buffer.from(result.buffer.slice(0, 5)).toString('ascii'),
      '%PDF-'
    );
    assert.equal(
      result.filename,
      'volunteerly-certificate-VOL-CERT-2026-000001.pdf'
    );
    assert.equal(result.headers['Content-Type'], 'application/pdf');
    assert.equal(result.headers['X-Content-Type-Options'], 'nosniff');
    assert.equal(result.headers['Cache-Control'], 'private, no-store');

    const extracted = extractReadablePdfText(result.buffer);
    assert.ok(extracted.includes('Jose Maria'));
    assert.ok(extracted.includes('Hope Trust India'));
    assert.ok(extracted.includes('Coastal Cleanup Drive'));

    assert.equal(JSON.stringify(frozenCert), beforeSnapshot);
    assert.equal(mutationAttempted, false);
  } finally {
    (Certificate as unknown as Record<string, unknown>).findById = origFindById;
    (Certificate as unknown as Record<string, unknown>).updateOne = origUpdateOne;
    (Certificate as unknown as Record<string, unknown>).findOneAndUpdate =
      origFindOneAndUpdate;
    if (prevCertSecret === undefined) {
      delete process.env.CERTIFICATE_SIGNING_SECRET;
    } else {
      process.env.CERTIFICATE_SIGNING_SECRET = prevCertSecret;
    }
  }
});
