import multer from 'multer';
import path from 'path';

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'application/x-pdf',
  'image/jpeg',
  'image/jpg',
  'image/pjpeg',
  'image/png',
  'image/x-png',
]);

const ALLOWED_EXTENSIONS = new Set(['.pdf', '.jpg', '.jpeg', '.png']);

const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

export const uploadVerificationDocs = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: 6,
  },
  fileFilter: (_req, file, cb) => {
    const mime = (file.mimetype || '').toLowerCase();
    const ext = path.extname(file.originalname || '').toLowerCase();
    const validByMime = ALLOWED_MIME_TYPES.has(mime);
    const validOctetFallback =
      mime === 'application/octet-stream' && ALLOWED_EXTENSIONS.has(ext);

    if (!validByMime && !validOctetFallback) {
      const err = new Error(
        `Unsupported file type (${file.mimetype || ext || 'unknown'}). Only PDF, JPG, and PNG documents are allowed.`
      ) as Error & {statusCode?: number};
      err.statusCode = 400;
      cb(err);
      return;
    }
    cb(null, true);
  },
});

const DATASET_ALLOWED_MIME_TYPES = new Set([
  'text/csv',
  'application/csv',
  'application/x-csv',
  'text/comma-separated-values',
  'application/vnd.ms-excel',
  'application/json',
  'text/json',
  'text/plain',
]);

const DATASET_ALLOWED_EXTENSIONS = new Set(['.csv', '.json']);
export const MAX_MCA_DATASET_FILE_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB

export const uploadMcaDatasetFile = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_MCA_DATASET_FILE_SIZE_BYTES,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const mime = (file.mimetype || '').toLowerCase().split(';')[0].trim();
    const ext = path.extname(file.originalname || '').toLowerCase();

    if (!DATASET_ALLOWED_EXTENSIONS.has(ext)) {
      const err = new Error(
        `Unsupported dataset file extension (${ext || 'none'}). Only .csv and .json official MCA dataset files are allowed.`
      ) as Error & {statusCode?: number};
      err.statusCode = 400;
      cb(err);
      return;
    }

    const validMime =
      !mime ||
      DATASET_ALLOWED_MIME_TYPES.has(mime) ||
      mime === 'application/octet-stream';

    if (!validMime) {
      const err = new Error(
        `Unsupported dataset MIME type (${file.mimetype}). Only CSV and JSON files are allowed.`
      ) as Error & {statusCode?: number};
      err.statusCode = 400;
      cb(err);
      return;
    }

    cb(null, true);
  },
});

const PROFILE_IMAGE_ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/pjpeg',
  'image/png',
  'image/x-png',
  'image/webp',
]);

const PROFILE_IMAGE_ALLOWED_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
export const MAX_PROFILE_IMAGE_SIZE_BYTES = 3 * 1024 * 1024; // 3 MB

/**
 * Verifies real image file signatures (magic bytes) so renamed scripts/HTML/executables
 * cannot bypass MIME or extension checks.
 */
export function validateImageMagicBytes(
  buffer: Buffer
): {valid: true; format: 'jpeg' | 'png' | 'webp'} | {valid: false; error: string} {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) {
    return {valid: false, error: 'Image file is empty or corrupted.'};
  }
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return {valid: true, format: 'jpeg'};
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return {valid: true, format: 'png'};
  }
  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return {valid: true, format: 'webp'};
  }
  return {
    valid: false,
    error: 'Invalid image content signature. Only real JPG, PNG, and WebP images are accepted.',
  };
}

export const uploadProfileImage = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_PROFILE_IMAGE_SIZE_BYTES,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const mime = (file.mimetype || '').toLowerCase();
    const ext = path.extname(file.originalname || '').toLowerCase();
    const validMime = PROFILE_IMAGE_ALLOWED_MIME_TYPES.has(mime);
    const validExt = PROFILE_IMAGE_ALLOWED_EXTENSIONS.has(ext);
    if (!validMime || !validExt) {
      const err = new Error(
        `Unsupported image format (${file.mimetype || ext || 'unknown'}). Upload a JPG, JPEG, PNG, or WebP image (max 3 MB).`
      ) as Error & {statusCode?: number};
      err.statusCode = 400;
      cb(err);
      return;
    }
    cb(null, true);
  },
});

export const MAX_TASK_PROOF_IMAGE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_TASK_PROOF_IMAGES_PER_REQUEST = 10;

export const uploadTaskProofImages = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_TASK_PROOF_IMAGE_SIZE_BYTES,
    files: MAX_TASK_PROOF_IMAGES_PER_REQUEST,
  },
  fileFilter: (_req, file, cb) => {
    const mime = (file.mimetype || '').toLowerCase().split(';')[0].trim();
    const ext = path.extname(file.originalname || '').toLowerCase();
    const validMime = PROFILE_IMAGE_ALLOWED_MIME_TYPES.has(mime);
    const validExt = PROFILE_IMAGE_ALLOWED_EXTENSIONS.has(ext);
    if (!validMime || !validExt) {
      const err = new Error(
        `Unsupported proof image format (${file.mimetype || ext || 'unknown'}). Upload JPG, JPEG, PNG, or WebP images (max 5 MB each).`
      ) as Error & {statusCode?: number};
      err.statusCode = 400;
      cb(err);
      return;
    }
    cb(null, true);
  },
});
