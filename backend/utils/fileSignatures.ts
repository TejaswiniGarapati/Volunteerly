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

export type VerifiedTaskProofImageKind = 'jpeg' | 'png' | 'webp';

export interface ValidatedTaskProofImageResult {
  kind: VerifiedTaskProofImageKind;
  canonicalMimeType: string;
}

const PROOF_IMAGE_EXTENSIONS: Record<VerifiedTaskProofImageKind, Set<string>> = {
  jpeg: new Set(['.jpg', '.jpeg']),
  png: new Set(['.png']),
  webp: new Set(['.webp']),
};

const PROOF_IMAGE_MIMES: Record<VerifiedTaskProofImageKind, Set<string>> = {
  jpeg: new Set(['image/jpeg', 'image/jpg', 'image/pjpeg']),
  png: new Set(['image/png', 'image/x-png']),
  webp: new Set(['image/webp']),
};

const PROOF_IMAGE_CANONICAL_MIME: Record<VerifiedTaskProofImageKind, string> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

const DEFAULT_MAX_PROOF_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

/**
 * Validates a task proof image using real magic bytes (JPG, JPEG, PNG, WebP),
 * file extension consistency, declared MIME type, and file size cap.
 */
export function validateTaskProofImageFile(
  file: Pick<Express.Multer.File, 'buffer' | 'originalname' | 'mimetype' | 'size'>,
  maxBytes = DEFAULT_MAX_PROOF_IMAGE_BYTES
): ValidatedTaskProofImageResult {
  const safeName = path.basename(file.originalname || 'proof-image');
  if (!file.buffer || file.buffer.length === 0) {
    throw createBadUploadError(
      `Uploaded image '${safeName}' is empty and was rejected.`
    );
  }
  const actualSize = file.buffer.length;
  if (actualSize > maxBytes) {
    const maxMb = (maxBytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '');
    throw createBadUploadError(
      `Image '${safeName}' exceeds the maximum allowed size of ${maxMb} MB.`
    );
  }

  const magic = detectTaskProofImageSignature(file.buffer);
  if (!magic) {
    throw createBadUploadError(
      `Image '${safeName}' failed file signature verification. Only real JPG, JPEG, PNG, and WebP images are accepted.`
    );
  }

  const ext = path.extname(safeName).toLowerCase();
  if (!ext || !PROOF_IMAGE_EXTENSIONS[magic].has(ext)) {
    throw createBadUploadError(
      `Image '${safeName}' content (${magic.toUpperCase()}) does not match its file extension (${ext || 'none'}).`
    );
  }

  const mime = (file.mimetype || '').toLowerCase().split(';')[0].trim();
  if (!mime || !PROOF_IMAGE_MIMES[magic].has(mime)) {
    throw createBadUploadError(
      `Image '${safeName}' content (${magic.toUpperCase()}) does not match its declared MIME type (${file.mimetype || 'unknown'}).`
    );
  }

  return {
    kind: magic,
    canonicalMimeType: PROOF_IMAGE_CANONICAL_MIME[magic],
  };
}

export function detectTaskProofImageSignature(
  buffer: Buffer | undefined | null
): VerifiedTaskProofImageKind | null {
  if (!buffer || !Buffer.isBuffer(buffer) || buffer.length < 12) {
    return null;
  }
  if (startsWithBytes(buffer, JPEG_MAGIC)) {
    return 'jpeg';
  }
  if (startsWithBytes(buffer, PNG_MAGIC)) {
    return 'png';
  }
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

export function validateTaskProofImageFiles(
  files: Array<Pick<Express.Multer.File, 'buffer' | 'originalname' | 'mimetype' | 'size'>>,
  maxBytes = DEFAULT_MAX_PROOF_IMAGE_BYTES
): ValidatedTaskProofImageResult[] {
  return files.map((file) => validateTaskProofImageFile(file, maxBytes));
}

