import path from 'path';

export type VerifiedDocumentKind = 'pdf' | 'png' | 'jpeg';

export interface ValidatedDocumentFileResult {
  kind: VerifiedDocumentKind;
  canonicalMimeType: string;
}

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]; // PNG
const JPEG_MAGIC = [0xff, 0xd8, 0xff]; // JPEG SOI + marker

const EXPECTED_EXTENSIONS: Record<VerifiedDocumentKind, Set<string>> = {
  pdf: new Set(['.pdf']),
  png: new Set(['.png']),
  jpeg: new Set(['.jpg', '.jpeg']),
};

const EXPECTED_MIMES: Record<VerifiedDocumentKind, Set<string>> = {
  pdf: new Set(['application/pdf', 'application/x-pdf']),
  png: new Set(['image/png', 'image/x-png']),
  jpeg: new Set(['image/jpeg', 'image/jpg', 'image/pjpeg']),
};

const CANONICAL_MIME: Record<VerifiedDocumentKind, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpeg: 'image/jpeg',
};

function createBadUploadError(message: string): Error & {statusCode: number} {
  const err = new Error(message) as Error & {statusCode: number};
  err.statusCode = 400;
  return err;
}

function startsWithBytes(buffer: Buffer, signature: number[]): boolean {
  if (buffer.length < signature.length) return false;
  for (let i = 0; i < signature.length; i++) {
    if (buffer[i] !== signature[i]) return false;
  }
  return true;
}

export function detectVerificationDocumentSignature(
  buffer: Buffer | undefined | null
): VerifiedDocumentKind | null {
  if (!buffer || !Buffer.isBuffer(buffer) || buffer.length < 3) {
    return null;
  }
  if (startsWithBytes(buffer, PDF_MAGIC)) {
    return 'pdf';
  }
  if (startsWithBytes(buffer, PNG_MAGIC)) {
    return 'png';
  }
  if (startsWithBytes(buffer, JPEG_MAGIC)) {
    return 'jpeg';
  }
  return null;
}

export function validateVerificationDocumentFile(
  file: Pick<Express.Multer.File, 'buffer' | 'originalname' | 'mimetype'>
): ValidatedDocumentFileResult {
  const safeName = path.basename(file.originalname || 'document');
  if (!file.buffer || file.buffer.length === 0) {
    throw createBadUploadError(
      `Uploaded document '${safeName}' is empty and was rejected.`
    );
  }

  const detected = detectVerificationDocumentSignature(file.buffer);
  if (!detected) {
    throw createBadUploadError(
      `Uploaded file '${safeName}' failed file signature verification. Only authentic PDF, JPG, or PNG documents are allowed.`
    );
  }

  const ext = path.extname(safeName).toLowerCase();
  if (ext && !EXPECTED_EXTENSIONS[detected].has(ext)) {
    throw createBadUploadError(
      `File '${safeName}' content (${detected.toUpperCase()}) does not match its file extension (${ext}).`
    );
  }

  const mime = (file.mimetype || '').toLowerCase().split(';')[0].trim();
  if (
    mime &&
    mime !== 'application/octet-stream' &&
    !EXPECTED_MIMES[detected].has(mime)
  ) {
    throw createBadUploadError(
      `File '${safeName}' content (${detected.toUpperCase()}) does not match its declared MIME type (${file.mimetype}).`
    );
  }

  return {
    kind: detected,
    canonicalMimeType: CANONICAL_MIME[detected],
  };
}

export function validateVerificationDocumentFiles(
  files: Array<Pick<Express.Multer.File, 'buffer' | 'originalname' | 'mimetype'>>
): ValidatedDocumentFileResult[] {
  return files.map((file) => validateVerificationDocumentFile(file));
}
