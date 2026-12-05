import {Router} from 'express';
import {
  approveApplication,
  listAuditLogs,
  listVerifications,
  previewVerificationDocument,
  recordNgoVerificationLog,
  reissueTempPassword,
  rejectApplication,
  requestAdditionalDocuments,
  triggerOfficialNgoVerification,
  updateNgoSignatoryAuthorization,
} from '../controllers/adminController.ts';
import {getAdminHealthDiagnostics} from '../controllers/healthController.ts';
import {
  getMcaDatasetImportDetail,
  listMcaDatasetImports,
  lookupMcaSnapshotCin,
  rollbackMcaDatasetBatch,
  uploadMcaDatasetImport,
} from '../controllers/mcaDatasetController.ts';
import {asyncHandler} from '../middleware/asyncHandler.ts';
import {requireAuth, requireRole} from '../middleware/auth.ts';
import {uploadMcaDatasetFile} from '../middleware/upload.ts';

const adminRouter = Router();

adminRouter.use(requireAuth, requireRole('admin'));

adminRouter.get('/health', asyncHandler(getAdminHealthDiagnostics));
adminRouter.get('/verifications', asyncHandler(listVerifications));
adminRouter.get(
  '/verifications/:userId/documents/:docId/preview',
  asyncHandler(previewVerificationDocument)
);
adminRouter.post(
  '/verifications/:userId/verify-official',
  asyncHandler(triggerOfficialNgoVerification)
);
adminRouter.post(
  '/verifications/:userId/ngo-log',
  asyncHandler(recordNgoVerificationLog)
);
adminRouter.patch(
  '/verifications/:userId/approve',
  asyncHandler(approveApplication)
);
adminRouter.patch(
  '/verifications/:userId/reject',
  asyncHandler(rejectApplication)
);
adminRouter.patch(
  '/verifications/:userId/request-documents',
  asyncHandler(requestAdditionalDocuments)
);
adminRouter.post(
  '/verifications/:userId/reissue-temp-password',
  asyncHandler(reissueTempPassword)
);
adminRouter.patch(
  '/verifications/:userId/signatory',
  asyncHandler(updateNgoSignatoryAuthorization)
);
adminRouter.get('/audit-logs', asyncHandler(listAuditLogs));

// Admin-only Official MCA Dataset Snapshot Import & Management
adminRouter.post(
  '/mca-datasets/import',
  uploadMcaDatasetFile.single('dataset'),
  asyncHandler(uploadMcaDatasetImport)
);
adminRouter.get('/mca-datasets/imports', asyncHandler(listMcaDatasetImports));
adminRouter.get(
  '/mca-datasets/imports/:importId',
  asyncHandler(getMcaDatasetImportDetail)
);
adminRouter.post(
  '/mca-datasets/imports/:importId/rollback',
  asyncHandler(rollbackMcaDatasetBatch)
);
adminRouter.get('/mca-datasets/lookup', asyncHandler(lookupMcaSnapshotCin));

export default adminRouter;
