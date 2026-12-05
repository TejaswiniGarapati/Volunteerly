import type {Response} from 'express';
import mongoose from 'mongoose';
import type {AuthenticatedRequest} from '../middleware/auth.ts';
import {McaDatasetImport} from '../models/McaDatasetImport.ts';
import {McaDatasetRecord} from '../models/McaDatasetRecord.ts';
import {
  getActiveMcaSnapshotSummary,
  importOfficialMcaDataset,
  lookupImportedMcaByCin,
  rollbackMcaDatasetImport,
} from '../services/mcaDatasetService.ts';
import {assertPlainString, optionalPlainString} from '../utils/sanitize.ts';

export async function uploadMcaDatasetImport(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const file = req.file;
  if (!file) {
    res.status(400).json({
      success: false,
      error: 'Please upload an official MCA CSV or JSON dataset file.',
    });
    return;
  }

  const sourceUrl = assertPlainString(req.body?.sourceUrl, 'Official source URL');
  const datasetDate = assertPlainString(req.body?.datasetDate, 'Dataset date');
  const downloadedAt =
    optionalPlainString(req.body?.downloadedAt) || new Date().toISOString().slice(0, 10);
  const coverage = assertPlainString(req.body?.coverage, 'Dataset coverage');
  const sourceLabel = optionalPlainString(req.body?.sourceLabel);

  const {importRecord, promotionMode} = await importOfficialMcaDataset({
    fileBuffer: file.buffer,
    originalName: file.originalname,
    sourceUrl,
    sourceLabel,
    datasetDate,
    downloadedAt,
    coverage,
    adminUserId: req.authUser!._id,
    ipAddress: req.ip || '',
  });

  res.status(201).json({
    success: true,
    message: `Imported official MCA snapshot (${importRecord.datasetDateIso}, coverage: ${importRecord.coverage}). Snapshot records are non-live and never auto-approve NGOs.`,
    promotionMode,
    importRecord,
  });
}

export async function listMcaDatasetImports(
  _req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const [imports, activeSummary] = await Promise.all([
    McaDatasetImport.find({}).sort({importedAt: -1}).limit(50).lean(),
    getActiveMcaSnapshotSummary(),
  ]);

  res.status(200).json({
    success: true,
    activeSummary,
    imports,
  });
}

export async function getMcaDatasetImportDetail(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const {importId} = req.params;
  if (!mongoose.isValidObjectId(importId)) {
    res.status(400).json({success: false, error: 'Invalid import ID.'});
    return;
  }

  const importRecord = await McaDatasetImport.findById(importId).lean();
  if (!importRecord) {
    res.status(404).json({success: false, error: 'MCA dataset import not found.'});
    return;
  }

  const activeRecordsForImport = await McaDatasetRecord.countDocuments({
    importId: importRecord._id,
    isActive: true,
  });

  res.status(200).json({
    success: true,
    importRecord,
    activeRecordsForImport,
  });
}

export async function rollbackMcaDatasetBatch(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const {importId} = req.params;
  const result = await rollbackMcaDatasetImport({
    importId,
    adminUserId: req.authUser!._id,
    ipAddress: req.ip || '',
  });

  res.status(200).json({
    success: true,
    message: `Rolled back MCA dataset batch (${result.importRecord.datasetDateIso}): ${result.deactivatedCount} record(s) deactivated, ${result.restoredCount} prior record(s) restored.`,
    ...result,
  });
}

export async function lookupMcaSnapshotCin(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const cin = assertPlainString(req.query?.cin, 'CIN');
  const match = await lookupImportedMcaByCin(cin);
  res.status(200).json({
    success: true,
    found: Boolean(match),
    isLiveVerification: false,
    match,
  });
}
