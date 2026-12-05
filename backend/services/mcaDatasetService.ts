import crypto from 'crypto';
import mongoose from 'mongoose';
import path from 'path';
import {AuditLog} from '../models/AuditLog.ts';
import {
  McaDatasetImport,
  type IMcaDatasetImport,
  type IMcaImportValidationError,
  type McaDatasetFileFormat,
} from '../models/McaDatasetImport.ts';
import {McaDatasetRecord} from '../models/McaDatasetRecord.ts';
import {
  extractMcaRecordFields,
  isValidIndianCin,
  normalizeCin,
} from './mcaRegistryService.ts';
import type {
  ActiveMcaSnapshotSummary,
  ImportedMcaSnapshotMatch,
} from './verification/types.ts';
import {runOptionalTransaction as runSharedOptionalTransaction} from '../utils/transaction.ts';

export const MAX_MCA_DATASET_ROWS = 100_000;
export const MAX_VALIDATION_ERROR_SAMPLES = 50;
const PROMOTION_BATCH_SIZE = 250;
const STAGING_BATCH_SIZE = 500;

const BINARY_SIGNATURES: Array<{label: string; bytes: number[]}> = [
  {label: 'PDF', bytes: [0x25, 0x50, 0x44, 0x46, 0x2d]}, // %PDF-
  {label: 'ZIP/XLSX', bytes: [0x50, 0x4b, 0x03, 0x04]}, // PK..
  {label: 'PNG', bytes: [0x89, 0x50, 0x4e, 0x47]},
  {label: 'JPEG', bytes: [0xff, 0xd8, 0xff]},
  {label: 'PE/EXE', bytes: [0x4d, 0x5a]}, // MZ
  {label: 'ELF', bytes: [0x7f, 0x45, 0x4c, 0x46]},
  {label: 'GIF', bytes: [0x47, 0x49, 0x46, 0x38]},
];

const REQUIRED_COLUMN_GROUPS: Array<{label: string; aliases: string[]}> = [
  {
    label: 'CIN',
    aliases: [
      'cin',
      'corporate_identification_number',
      'corporateidentificationnumber',
    ],
  },
  {
    label: 'CompanyName',
    aliases: ['companyname', 'company_name', 'name'],
  },
  {
    label: 'CompanyStatus',
    aliases: ['companystatus', 'company_status', 'status'],
  },
];

function computeSnapshotAgeDays(datasetDate: Date): number {
  const diffMs = Date.now() - datasetDate.getTime();
  return Math.max(0, Math.floor(diffMs / (24 * 60 * 60 * 1000)));
}

function normalizeSearchName(value: string): string {
  return value
    .toLowerCase()
    .replace(/\bprivate\b/g, 'pvt')
    .replace(/\blimited\b/g, 'ltd')
    .replace(/\bsection[\s-]*8\b/g, 'sec8')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeCoverage(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function createHttpError(message: string, statusCode: number): Error & {statusCode: number} {
  const err = new Error(message) as Error & {statusCode: number};
  err.statusCode = statusCode;
  return err;
}

export function validateOfficialSourceUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw createHttpError('Official source URL must be a valid HTTPS URL.', 400);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw createHttpError('Official source URL must use https:// or http://.', 400);
  }
  return parsed.toString();
}

export function parseStrictDatasetDate(rawDate: string, fieldLabel: string): {
  date: Date;
  iso: string;
} {
  const trimmed = rawDate.trim();
  if (!trimmed) {
    throw createHttpError(`${fieldLabel} is required.`, 400);
  }
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  const parsed = isoMatch ? new Date(`${trimmed}T00:00:00.000Z`) : new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw createHttpError(`Invalid ${fieldLabel} format. Use YYYY-MM-DD.`, 400);
  }
  const maxFuture = Date.now() + 24 * 60 * 60 * 1000;
  if (parsed.getTime() > maxFuture) {
    throw createHttpError(`${fieldLabel} cannot be in the future.`, 400);
  }
  return {
    date: parsed,
    iso: parsed.toISOString().slice(0, 10),
  };
}

export function validateUploadedDatasetContent(
  buffer: Buffer,
  originalName: string
): {format: McaDatasetFileFormat; text: string; sha256: string} {
  if (!buffer || buffer.length === 0) {
    throw createHttpError('Uploaded MCA dataset file is empty.', 400);
  }

  const ext = path.extname(originalName || '').toLowerCase();
  if (ext !== '.csv' && ext !== '.json') {
    throw createHttpError(
      `Unsupported file extension (${ext || 'none'}). Only .csv and .json are allowed.`,
      400
    );
  }

  // Signature & binary inspection before decoding
  for (const sig of BINARY_SIGNATURES) {
    if (
      buffer.length >= sig.bytes.length &&
      sig.bytes.every((byte, idx) => buffer[idx] === byte)
    ) {
      throw createHttpError(
        `Uploaded file content matches binary ${sig.label} signature and was rejected.`,
        400
      );
    }
  }

  const sampleWindow = buffer.subarray(0, Math.min(buffer.length, 16_384));
  if (sampleWindow.includes(0x00)) {
    throw createHttpError(
      'Uploaded file contains null binary bytes and is not valid CSV/JSON text.',
      400
    );
  }

  let text: string;
  try {
    text = new TextDecoder('utf-8', {fatal: true}).decode(buffer);
  } catch {
    throw createHttpError('Uploaded dataset file must be valid UTF-8 encoded text.', 400);
  }

  // Strip UTF-8 BOM if present
  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1);
  }

  const trimmedStart = text.trimStart();
  if (!trimmedStart) {
    throw createHttpError('Uploaded dataset file contains no data.', 400);
  }

  const format: McaDatasetFileFormat = ext === '.json' ? 'json' : 'csv';
  if (format === 'json') {
    const firstChar = trimmedStart[0];
    if (firstChar !== '[' && firstChar !== '{') {
      throw createHttpError(
        'File has .json extension but content does not start with a JSON array or object.',
        400
      );
    }
  } else {
    const firstLine = trimmedStart.split(/\r?\n/, 1)[0] || '';
    if (!firstLine.includes(',')) {
      throw createHttpError(
        'File has .csv extension but header row does not appear to be comma-separated CSV.',
        400
      );
    }
  }

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  return {format, text, sha256};
}

/**
 * Pure TypeScript RFC-4180 CSV parser supporting quoted commas, escaped quotes (""),
 * embedded newlines inside quotes, and CR/LF normalization without external dependencies.
 */
export function parseCsvRecords(csvText: string): {
  headers: string[];
  rows: Array<{rowNumber: number; record: Record<string, unknown>}>;
} {
  const parsedRows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];

    if (inQuotes) {
      if (ch === '"') {
        if (csvText[i + 1] === '"') {
          currentField += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentField);
      currentField = '';
    } else if (ch === '\r') {
      if (csvText[i + 1] === '\n') i++;
      currentRow.push(currentField);
      if (currentRow.some((cell) => cell.trim() !== '')) {
        parsedRows.push(currentRow);
      }
      currentRow = [];
      currentField = '';
      if (parsedRows.length > MAX_MCA_DATASET_ROWS + 1) {
        throw createHttpError(
          `CSV exceeds the maximum supported ${MAX_MCA_DATASET_ROWS} rows per import.`,
          400
        );
      }
    } else if (ch === '\n') {
      currentRow.push(currentField);
      if (currentRow.some((cell) => cell.trim() !== '')) {
        parsedRows.push(currentRow);
      }
      currentRow = [];
      currentField = '';
      if (parsedRows.length > MAX_MCA_DATASET_ROWS + 1) {
        throw createHttpError(
          `CSV exceeds the maximum supported ${MAX_MCA_DATASET_ROWS} rows per import.`,
          400
        );
      }
    } else {
      currentField += ch;
    }
  }

  if (inQuotes) {
    throw createHttpError('Malformed CSV: unterminated quoted field.', 400);
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    if (currentRow.some((cell) => cell.trim() !== '')) {
      parsedRows.push(currentRow);
    }
  }

  if (parsedRows.length < 2) {
    throw createHttpError(
      'CSV must include a header row and at least one company data row.',
      400
    );
  }

  const headers = parsedRows[0].map((h) => h.trim());
  const rows: Array<{rowNumber: number; record: Record<string, unknown>}> = [];

  for (let r = 1; r < parsedRows.length; r++) {
    const cells = parsedRows[r];
    const obj: Record<string, unknown> = {};
    for (let c = 0; c < headers.length; c++) {
      const header = headers[c];
      if (!header) continue;
      obj[header] = (cells[c] ?? '').trim();
    }
    rows.push({rowNumber: r + 1, record: obj});
  }

  return {headers, rows};
}

export function parseJsonRecords(jsonText: string): {
  headers: string[];
  rows: Array<{rowNumber: number; record: Record<string, unknown>}>;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw createHttpError('Invalid JSON syntax in uploaded dataset file.', 400);
  }

  let rawArray: unknown[] | null = null;
  if (Array.isArray(parsed)) {
    rawArray = parsed;
  } else if (
    parsed &&
    typeof parsed === 'object' &&
    Array.isArray((parsed as Record<string, unknown>).records)
  ) {
    rawArray = (parsed as Record<string, unknown>).records as unknown[];
  }

  if (!rawArray || rawArray.length === 0) {
    throw createHttpError(
      'JSON dataset must be a non-empty array of MCA records or an object with a non-empty "records" array.',
      400
    );
  }

  if (rawArray.length > MAX_MCA_DATASET_ROWS) {
    throw createHttpError(
      `JSON dataset exceeds the maximum supported ${MAX_MCA_DATASET_ROWS} rows per import.`,
      400
    );
  }

  const headerSet = new Set<string>();
  const rows: Array<{rowNumber: number; record: Record<string, unknown>}> = [];

  for (let i = 0; i < rawArray.length; i++) {
    const item = rawArray[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw createHttpError(
        `Invalid JSON dataset item at index ${i}: expected a company record object.`,
        400
      );
    }
    const obj = item as Record<string, unknown>;
    for (const key of Object.keys(obj)) {
      headerSet.add(key);
    }
    rows.push({rowNumber: i + 1, record: obj});
  }

  return {headers: Array.from(headerSet), rows};
}

export function validateRequiredMcaColumns(headers: string[]): void {
  const lowerHeaders = new Set(headers.map((h) => h.trim().toLowerCase()));
  const missingGroups: string[] = [];

  for (const group of REQUIRED_COLUMN_GROUPS) {
    const found = group.aliases.some((alias) => lowerHeaders.has(alias));
    if (!found) {
      missingGroups.push(group.label);
    }
  }

  if (missingGroups.length > 0) {
    throw createHttpError(
      `Missing required MCA dataset column(s): ${missingGroups.join(', ')}.`,
      400
    );
  }
}

async function runOptionalTransaction(
  work: (session: mongoose.ClientSession | null) => Promise<void>
): Promise<'transaction' | 'recoverable_batch'> {
  const mode = await runSharedOptionalTransaction(work);
  return mode === 'transaction' ? 'transaction' : 'recoverable_batch';
}

export interface ImportMcaDatasetParams {
  fileBuffer: Buffer;
  originalName: string;
  sourceUrl: string;
  sourceLabel?: string;
  datasetDate: string;
  downloadedAt: string;
  coverage: string;
  adminUserId: mongoose.Types.ObjectId | string;
  ipAddress?: string;
}

export async function importOfficialMcaDataset(
  params: ImportMcaDatasetParams
): Promise<{
  importRecord: IMcaDatasetImport;
  promotionMode: 'transaction' | 'recoverable_batch';
}> {
  const sourceUrl = validateOfficialSourceUrl(params.sourceUrl);
  const {date: datasetDate, iso: datasetDateIso} = parseStrictDatasetDate(
    params.datasetDate,
    'Dataset date'
  );
  const {date: downloadedAt} = parseStrictDatasetDate(
    params.downloadedAt,
    'Download timestamp'
  );
  const coverage = params.coverage.trim();
  if (!coverage) {
    throw createHttpError('Dataset coverage is required (e.g. All India or State).', 400);
  }
  const coverageNormalized = normalizeCoverage(coverage);
  const sourceLabel =
    (params.sourceLabel || '').trim() || 'Official MCA Company Master Data Snapshot';

  const {format, text, sha256} = validateUploadedDatasetContent(
    params.fileBuffer,
    params.originalName
  );

  // Older dataset overwrite prevention BEFORE staging/mutating records
  const activeImports = await McaDatasetImport.find({status: 'active'})
    .sort({datasetDate: -1})
    .lean();

  const conflictingNewer = activeImports.find((existing) => {
    const existingCov = normalizeCoverage(existing.coverage || '');
    const overlappingScope =
      existingCov === coverageNormalized ||
      existingCov === 'all india' ||
      coverageNormalized === 'all india';
    return (
      overlappingScope &&
      new Date(existing.datasetDate).getTime() > datasetDate.getTime()
    );
  });

  if (conflictingNewer) {
    await AuditLog.create({
      actorUserId: params.adminUserId,
      actorRole: 'admin',
      action: 'MCA_DATASET_IMPORT_FAILED',
      details: {
        reason: 'OLDER_DATASET_REJECTED',
        incomingDatasetDate: datasetDateIso,
        activeDatasetDate: conflictingNewer.datasetDateIso,
        coverage,
        fileName: params.originalName,
      },
      ipAddress: params.ipAddress || '',
    });

    throw createHttpError(
      `Import rejected: uploaded dataset date (${datasetDateIso}) is older than the active official MCA snapshot (${conflictingNewer.datasetDateIso}, coverage: ${conflictingNewer.coverage}). Older datasets cannot silently overwrite newer datasets.`,
      409
    );
  }

  // Parse and validate required headers before staging
  const parsed = format === 'json' ? parseJsonRecords(text) : parseCsvRecords(text);
  validateRequiredMcaColumns(parsed.headers);

  // Create staging import header
  const importDoc = await McaDatasetImport.create({
    sourceUrl,
    sourceLabel,
    fileName: path.basename(params.originalName).slice(0, 255),
    fileFormat: format,
    fileSizeBytes: params.fileBuffer.length,
    fileSha256: sha256,
    datasetDate,
    datasetDateIso,
    downloadedAt,
    importedAt: new Date(),
    coverage,
    coverageNormalized,
    status: 'staging',
    isActiveSnapshot: false,
    recordCount: parsed.rows.length,
    uploadedByAdminId: params.adminUserId,
  });

  await AuditLog.create({
    actorUserId: params.adminUserId,
    actorRole: 'admin',
    action: 'MCA_DATASET_IMPORT_STAGED',
    details: {
      importId: String(importDoc._id),
      fileFormat: format,
      datasetDate: datasetDateIso,
      coverage,
      totalRows: parsed.rows.length,
    },
    ipAddress: params.ipAddress || '',
  });

  const validationErrors: IMcaImportValidationError[] = [];
  const pushValidationError = (rowNumber: number, cin: string, reason: string) => {
    if (validationErrors.length < MAX_VALIDATION_ERROR_SAMPLES) {
      validationErrors.push({
        rowNumber,
        cin: cin.slice(0, 30),
        reason: reason.slice(0, 300),
      });
    }
  };

  const seenCins = new Set<string>();
  const stagedPayloads: Array<Record<string, unknown>> = [];
  let rejectedCount = 0;
  let duplicateCount = 0;

  try {
    for (const {rowNumber, record} of parsed.rows) {
      const extracted = extractMcaRecordFields(record);
      const cinNorm = normalizeCin(extracted.cin);

      if (!cinNorm || !isValidIndianCin(cinNorm)) {
        rejectedCount++;
        pushValidationError(
          rowNumber,
          cinNorm,
          'Invalid or missing 21-character Indian CIN.'
        );
        continue;
      }

      if (!extracted.companyName) {
        rejectedCount++;
        pushValidationError(rowNumber, cinNorm, 'Missing required CompanyName.');
        continue;
      }

      if (!extracted.companyStatus) {
        rejectedCount++;
        pushValidationError(rowNumber, cinNorm, 'Missing required CompanyStatus.');
        continue;
      }

      if (seenCins.has(cinNorm)) {
        duplicateCount++;
        pushValidationError(
          rowNumber,
          cinNorm,
          'Duplicate CIN within the uploaded dataset file (skipped).'
        );
        continue;
      }
      seenCins.add(cinNorm);

      stagedPayloads.push({
        importId: importDoc._id,
        supersededByImportId: null,
        isActive: false,
        importState: 'staged',
        datasetDate,
        datasetDateIso,
        sourceUrl,
        coverage,
        cin: cinNorm,
        cinNormalized: cinNorm,
        companyName: extracted.companyName,
        companyNameNormalized: normalizeSearchName(extracted.companyName),
        companyStatus: extracted.companyStatus,
        companyStatusNormalized: extracted.companyStatus.toLowerCase(),
        companyCategory: extracted.companyCategory,
        companySubCategory: extracted.companySubCategory,
        companyClass: extracted.companyClass,
        incorporationDate: extracted.incorporationDate,
        registeredState: extracted.registeredState,
        registeredStateNormalized: extracted.registeredState.toLowerCase(),
        registeredOfficeAddress: extracted.registeredOfficeAddress,
        rocCode: extracted.rocCode,
        industrialClassification: extracted.industrialClassification,
        rawRecord: extracted.rawFields || {},
      });
    }

    if (stagedPayloads.length === 0) {
      throw createHttpError(
        'No valid MCA company rows passed validation. Existing active dataset records were left untouched.',
        400
      );
    }

    // Stage all valid rows with isActive: false before any existing active record is touched
    for (let i = 0; i < stagedPayloads.length; i += STAGING_BATCH_SIZE) {
      const chunk = stagedPayloads.slice(i, i + STAGING_BATCH_SIZE);
      await McaDatasetRecord.insertMany(chunk, {ordered: true});
    }

    importDoc.status = 'validating';
    importDoc.rejectedCount = rejectedCount;
    importDoc.duplicateCount = duplicateCount;
    importDoc.validationErrors = validationErrors;
    await importDoc.save();

    // Promote safely in batches using transactions if supported, else recoverable per-chunk activation
    let insertedCount = 0;
    let updatedCount = 0;
    let skippedOlderCount = 0;
    let promotionMode: 'transaction' | 'recoverable_batch' = 'recoverable_batch';

    try {
      promotionMode = await runOptionalTransaction(async (session) => {
        insertedCount = 0;
        updatedCount = 0;
        skippedOlderCount = 0;

        for (let i = 0; i < stagedPayloads.length; i += PROMOTION_BATCH_SIZE) {
          const chunk = stagedPayloads.slice(i, i + PROMOTION_BATCH_SIZE);
          const chunkCins = chunk.map((r) => String(r.cinNormalized));

          const existingQuery = McaDatasetRecord.find({
            cinNormalized: {$in: chunkCins},
            isActive: true,
          });
          if (session) existingQuery.session(session);
          const existingActives = await existingQuery.lean();

          const existingByCin = new Map(
            existingActives.map((doc) => [doc.cinNormalized, doc])
          );

          const cinsToDeactivateOld: string[] = [];
          const cinsToActivateNew: string[] = [];
          const cinsToSkipOlder: string[] = [];

          for (const cinNorm of chunkCins) {
            const existing = existingByCin.get(cinNorm);
            if (!existing) {
              insertedCount++;
              cinsToActivateNew.push(cinNorm);
            } else if (new Date(existing.datasetDate).getTime() > datasetDate.getTime()) {
              skippedOlderCount++;
              cinsToSkipOlder.push(cinNorm);
            } else {
              updatedCount++;
              cinsToDeactivateOld.push(cinNorm);
              cinsToActivateNew.push(cinNorm);
            }
          }

          if (cinsToDeactivateOld.length > 0) {
            await McaDatasetRecord.updateMany(
              {
                cinNormalized: {$in: cinsToDeactivateOld},
                isActive: true,
                importId: {$ne: importDoc._id},
              },
              {
                $set: {
                  isActive: false,
                  importState: 'superseded',
                  supersededByImportId: importDoc._id,
                },
              },
              session ? {session} : undefined
            );
          }

          if (cinsToActivateNew.length > 0) {
            await McaDatasetRecord.updateMany(
              {
                importId: importDoc._id,
                cinNormalized: {$in: cinsToActivateNew},
              },
              {
                $set: {
                  isActive: true,
                  importState: 'active',
                },
              },
              session ? {session} : undefined
            );
          }

          if (cinsToSkipOlder.length > 0) {
            await McaDatasetRecord.updateMany(
              {
                importId: importDoc._id,
                cinNormalized: {$in: cinsToSkipOlder},
              },
              {
                $set: {
                  isActive: false,
                  importState: 'superseded',
                },
              },
              session ? {session} : undefined
            );
          }
        }
      });
    } catch (promotionErr) {
      // Recoverable promotion rollback: restore any records superseded by this failed import
      await McaDatasetRecord.updateMany(
        {importId: importDoc._id},
        {$set: {isActive: false, importState: 'rolled_back'}}
      );
      await McaDatasetRecord.updateMany(
        {supersededByImportId: importDoc._id},
        {
          $set: {
            isActive: true,
            importState: 'active',
            supersededByImportId: null,
          },
        }
      );
      throw promotionErr;
    }

    // Mark any prior active imports that no longer have any active records as superseded
    const priorActives = await McaDatasetImport.find({
      _id: {$ne: importDoc._id},
      status: 'active',
    });
    for (const prior of priorActives) {
      const remainingActiveForPrior = await McaDatasetRecord.countDocuments({
        importId: prior._id,
        isActive: true,
      });
      if (remainingActiveForPrior === 0) {
        prior.status = 'superseded';
        prior.isActiveSnapshot = false;
        await prior.save();
      }
    }

    importDoc.status = 'active';
    importDoc.isActiveSnapshot = true;
    importDoc.importedAt = new Date();
    importDoc.insertedCount = insertedCount;
    importDoc.updatedCount = updatedCount;
    importDoc.skippedOlderCount = skippedOlderCount;
    importDoc.rejectedCount = rejectedCount;
    importDoc.duplicateCount = duplicateCount;
    importDoc.validationErrors = validationErrors;
    await importDoc.save();

    await AuditLog.create({
      actorUserId: params.adminUserId,
      actorRole: 'admin',
      action: 'MCA_DATASET_IMPORT_ACTIVATED',
      details: {
        importId: String(importDoc._id),
        datasetDate: datasetDateIso,
        coverage,
        sourceUrl,
        recordCount: importDoc.recordCount,
        insertedCount,
        updatedCount,
        skippedOlderCount,
        rejectedCount,
        duplicateCount,
        promotionMode,
      },
      ipAddress: params.ipAddress || '',
    });

    return {importRecord: importDoc, promotionMode};
  } catch (err) {
    // Clean up any staged non-active rows belonging strictly to this failed import
    await McaDatasetRecord.deleteMany({importId: importDoc._id, isActive: false});

    const msg =
      err instanceof Error ? err.message : 'MCA dataset import failed unexpectedly.';
    importDoc.status = 'failed';
    importDoc.isActiveSnapshot = false;
    importDoc.rejectedCount = rejectedCount;
    importDoc.duplicateCount = duplicateCount;
    importDoc.validationErrors = validationErrors;
    importDoc.errorSummary = msg.slice(0, 1000);
    await importDoc.save();

    await AuditLog.create({
      actorUserId: params.adminUserId,
      actorRole: 'admin',
      action: 'MCA_DATASET_IMPORT_FAILED',
      details: {
        importId: String(importDoc._id),
        fileName: importDoc.fileName,
        datasetDate: datasetDateIso,
        errorSummary: importDoc.errorSummary,
      },
      ipAddress: params.ipAddress || '',
    });

    throw err;
  }
}

export async function rollbackMcaDatasetImport(params: {
  importId: string;
  adminUserId: mongoose.Types.ObjectId | string;
  ipAddress?: string;
}): Promise<{
  importRecord: IMcaDatasetImport;
  deactivatedCount: number;
  restoredCount: number;
}> {
  if (!mongoose.isValidObjectId(params.importId)) {
    throw createHttpError('Invalid MCA dataset import ID.', 400);
  }

  const targetImport = await McaDatasetImport.findById(params.importId);
  if (!targetImport) {
    throw createHttpError('MCA dataset import batch not found.', 404);
  }

  if (targetImport.status === 'rolled_back') {
    throw createHttpError('This MCA dataset import batch has already been rolled back.', 409);
  }

  let deactivatedCount = 0;
  let restoredCount = 0;

  await runOptionalTransaction(async (session) => {
    // 1. Deactivate ONLY records created by targetImport (never touch records from another active dataset)
    const deactivateRes = await McaDatasetRecord.updateMany(
      {importId: targetImport._id, isActive: true},
      {$set: {isActive: false, importState: 'rolled_back'}},
      session ? {session} : undefined
    );
    deactivatedCount = deactivateRes.modifiedCount || 0;

    // 2. Restore superseded records ONLY when no other active record already exists for that CIN
    const supersededQuery = McaDatasetRecord.find({
      supersededByImportId: targetImport._id,
    });
    if (session) supersededQuery.session(session);
    const supersededCandidates = await supersededQuery.lean();

    if (supersededCandidates.length > 0) {
      const candidateCins = supersededCandidates.map((c) => c.cinNormalized);
      const stillActiveQuery = McaDatasetRecord.find({
        cinNormalized: {$in: candidateCins},
        isActive: true,
      });
      if (session) stillActiveQuery.session(session);
      const stillActiveDocs = await stillActiveQuery.lean();
      const occupiedCins = new Set(stillActiveDocs.map((d) => d.cinNormalized));

      const restorableIds = supersededCandidates
        .filter((c) => !occupiedCins.has(c.cinNormalized))
        .map((c) => c._id);

      if (restorableIds.length > 0) {
        const restoreRes = await McaDatasetRecord.updateMany(
          {_id: {$in: restorableIds}},
          {
            $set: {
              isActive: true,
              importState: 'active',
              supersededByImportId: null,
            },
          },
          session ? {session} : undefined
        );
        restoredCount = restoreRes.modifiedCount || 0;
      }
    }
  });

  targetImport.status = 'rolled_back';
  targetImport.isActiveSnapshot = false;
  targetImport.rolledBackAt = new Date();
  targetImport.rolledBackByAdminId =
    params.adminUserId as mongoose.Types.ObjectId;
  await targetImport.save();

  // Re-activate import header status for any prior batch that now holds active records again
  const supersededImports = await McaDatasetImport.find({
    status: 'superseded',
    _id: {$ne: targetImport._id},
  });
  for (const imp of supersededImports) {
    const activeForImp = await McaDatasetRecord.countDocuments({
      importId: imp._id,
      isActive: true,
    });
    if (activeForImp > 0) {
      imp.status = 'active';
      imp.isActiveSnapshot = true;
      await imp.save();
    }
  }

  await AuditLog.create({
    actorUserId: params.adminUserId,
    actorRole: 'admin',
    action: 'MCA_DATASET_ROLLED_BACK',
    details: {
      importId: String(targetImport._id),
      datasetDate: targetImport.datasetDateIso,
      deactivatedCount,
      restoredCount,
    },
    ipAddress: params.ipAddress || '',
  });

  return {importRecord: targetImport, deactivatedCount, restoredCount};
}

export async function lookupImportedMcaByCin(
  cin: string
): Promise<ImportedMcaSnapshotMatch | null> {
  if (mongoose.connection.readyState !== 1) {
    return null;
  }

  const normalized = normalizeCin(cin);
  if (!isValidIndianCin(normalized)) {
    return null;
  }

  const record = await McaDatasetRecord.findOne({
    cinNormalized: normalized,
    isActive: true,
  })
    .sort({datasetDate: -1})
    .lean();

  if (!record) {
    return null;
  }

  const importMeta = await McaDatasetImport.findOne({_id: record.importId}).lean();
  const datasetDateObj = new Date(record.datasetDate);
  const snapshotAgeDays = computeSnapshotAgeDays(datasetDateObj);

  return {
    record: {
      CIN: record.cin,
      CompanyName: record.companyName,
      CompanyStatus: record.companyStatus,
      CompanyCategory: record.companyCategory,
      CompanySubCategory: record.companySubCategory,
      CompanyClass: record.companyClass,
      CompanyRegistrationdate_date: record.incorporationDate,
      CompanyStateCode: record.registeredState,
      CompanyROCcode: record.rocCode,
      Registered_Office_Address: record.registeredOfficeAddress,
      CompanyIndustrialClassification: record.industrialClassification,
      ...(record.rawRecord || {}),
    },
    datasetSource:
      importMeta?.sourceLabel || 'Official MCA Company Master Data Snapshot',
    sourceUrl: importMeta?.sourceUrl || record.sourceUrl,
    datasetDate: importMeta?.datasetDateIso || record.datasetDateIso,
    dataCoverage: importMeta?.coverage || record.coverage,
    snapshotAgeDays,
    importId: String(record.importId),
  };
}

export async function getActiveMcaSnapshotSummary(): Promise<ActiveMcaSnapshotSummary | null> {
  if (mongoose.connection.readyState !== 1) {
    return null;
  }

  const activeImports = await McaDatasetImport.find({status: 'active'})
    .sort({datasetDate: -1})
    .limit(10)
    .lean();

  if (activeImports.length === 0) {
    return null;
  }

  const latest = activeImports[0];
  const coverages = Array.from(
    new Set(activeImports.map((i) => i.coverage).filter(Boolean))
  ).join(', ');
  const activeRecordCount = await McaDatasetRecord.countDocuments({isActive: true});

  return {
    importId: String(latest._id),
    datasetSource: latest.sourceLabel,
    sourceUrl: latest.sourceUrl,
    datasetDate: latest.datasetDateIso,
    dataCoverage: coverages || latest.coverage,
    snapshotAgeDays: computeSnapshotAgeDays(new Date(latest.datasetDate)),
    activeRecordCount,
  };
}
