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
    files: 5,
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
