import type {RateLimitRequestHandler} from 'express-rate-limit';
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
  reviewVerificationDocument,
  sendAdminTestEmail,
  triggerOfficialNgoVerification,
  updateNgoSignatoryAuthorization,
} from '../controllers/adminController.ts';
import {
  getAdminEngagementOverview,
  getAdminNotificationMetrics,
  listAdminNotificationLogs,
  retryAdminFailedNotificationLog,
  triggerAdminDigestRun,
  triggerAdminNotificationQueueBatch,
} from '../controllers/adminNotificationController.ts';
import {
  exportAdminPlatformImpactReport,
  getAdminPlatformAnalytics,
  getAdminQrOversightController,
  listAdminFeedback,
  listAdminImpactReports,
  moderateAdminFeedback,
  verifyAdminImpactReport,
} from '../controllers/expansionController.ts';
import {
  authorizeAdminExtraExtension,
  decideAdminScheduleException,
  getAdminRecruitmentOversight,
  reviewAdminOutdoorSafetyDeclaration,
} from '../controllers/recruitmentController.ts';
import {
  getAdminAutomationStatus,
  resolveAdminEventAnomaly,
  retryAdminAutomationJob,
  runAdminAutomationTick,
} from '../controllers/automationController.ts';
import {adminRunComplianceScan} from '../controllers/complianceController.ts';
import {
  adminGetNgoReliability,
  adminGetUnifiedExceptionQueue,
  adminGetUserEffectiveness,
  adminLookupVerificationUsers,
  adminUpdateVerificationWorkflowState,
} from '../controllers/enhancementController.ts';
import {
  listAdminTaskProofs,
  recordAdminTaskProofNote,
  streamAdminTaskProofImage,
} from '../controllers/taskProofController.ts';
import {
  getAdminSmartRecruitmentAnalytics,
  listAdminStudentClassifications,
  reviewAdminStudentClassification,
  triggerAdminGraduationClassificationJob,
  updateAdminEventSector,
} from '../controllers/smartRecruitmentAdminController.ts';
import {
  listAdminProgrammesOverview,
  reviewAdminProgramme,
  reviewAdminProgrammeReport,
  streamAdminProgrammePermissionDoc,
  updateAdminSafeguardingIncident,
} from '../controllers/programmeController.ts';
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
import {
  adminNotificationActionLimiter,
  adminTestEmailLimiter,
} from '../middleware/rateLimit.ts';
import {uploadMcaDatasetFile} from '../middleware/upload.ts';

export function createAdminRouter(options?: {
  testEmailLimiter?: RateLimitRequestHandler;
}) {
  const adminRouter = Router();
  const testMailerLimiter = options?.testEmailLimiter ?? adminTestEmailLimiter;

  adminRouter.use(requireAuth, requireRole('admin'));

  adminRouter.get('/health', asyncHandler(getAdminHealthDiagnostics));
  adminRouter.post(
    '/mailer/test',
    testMailerLimiter,
    asyncHandler(sendAdminTestEmail)
  );
  adminRouter.get(
    '/engagement/overview',
    asyncHandler(getAdminEngagementOverview)
  );
  adminRouter.get(
    '/notifications/metrics',
    asyncHandler(getAdminNotificationMetrics)
  );
  adminRouter.get(
    '/notifications/logs',
    asyncHandler(listAdminNotificationLogs)
  );
  adminRouter.post(
    '/notifications/logs/:logId/retry',
    adminNotificationActionLimiter,
    asyncHandler(retryAdminFailedNotificationLog)
  );
  adminRouter.post(
    '/notifications/process-queue',
    adminNotificationActionLimiter,
    asyncHandler(triggerAdminNotificationQueueBatch)
  );
  adminRouter.post(
    '/notifications/run-digests',
    adminNotificationActionLimiter,
    asyncHandler(triggerAdminDigestRun)
  );
  adminRouter.get('/verifications', asyncHandler(listVerifications));
  adminRouter.get('/verifications/lookup', asyncHandler(adminLookupVerificationUsers));
  adminRouter.get(
    '/verifications/:userId/documents/:docId/preview',
    asyncHandler(previewVerificationDocument)
  );
  adminRouter.patch(
    '/verifications/:userId/documents/:docId/review',
    adminNotificationActionLimiter,
    asyncHandler(reviewVerificationDocument)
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

  adminRouter.get('/analytics', asyncHandler(getAdminPlatformAnalytics));
  adminRouter.get('/feedback', asyncHandler(listAdminFeedback));
  adminRouter.patch('/feedback/:feedbackId/moderate', asyncHandler(moderateAdminFeedback));
  adminRouter.get('/impact-reports', asyncHandler(listAdminImpactReports));
  adminRouter.patch(
    '/impact-reports/:reportId/verify',
    asyncHandler(verifyAdminImpactReport)
  );
  adminRouter.get(
    '/impact-reports/export',
    asyncHandler(exportAdminPlatformImpactReport)
  );
  adminRouter.get(
    '/recruitment-oversight',
    asyncHandler(getAdminRecruitmentOversight)
  );
  adminRouter.patch(
    '/events/:eventId/schedule-exception',
    asyncHandler(decideAdminScheduleException)
  );
  adminRouter.post(
    '/events/:eventId/authorize-extension',
    asyncHandler(authorizeAdminExtraExtension)
  );
  adminRouter.patch(
    '/safety-declarations/:declarationId/review',
    asyncHandler(reviewAdminOutdoorSafetyDeclaration)
  );
  adminRouter.get('/qr-oversight', asyncHandler(getAdminQrOversightController));
  adminRouter.get('/automation/status', asyncHandler(getAdminAutomationStatus));
  adminRouter.post(
    '/automation/run',
    adminNotificationActionLimiter,
    asyncHandler(runAdminAutomationTick)
  );
  adminRouter.patch(
    '/automation/events/:eventId/anomalies/resolve',
    adminNotificationActionLimiter,
    asyncHandler(resolveAdminEventAnomaly)
  );
  adminRouter.post(
    '/automation/jobs/:jobKey/retry',
    adminNotificationActionLimiter,
    asyncHandler(retryAdminAutomationJob)
  );
  adminRouter.post(
    '/compliance/scan',
    adminNotificationActionLimiter,
    asyncHandler(adminRunComplianceScan)
  );
  adminRouter.patch(
    '/verifications/:userId/workflow-state',
    adminNotificationActionLimiter,
    asyncHandler(adminUpdateVerificationWorkflowState)
  );
  adminRouter.get('/exceptions', asyncHandler(adminGetUnifiedExceptionQueue));
  adminRouter.get(
    '/users/:userId/effectiveness',
    asyncHandler(adminGetUserEffectiveness)
  );
  adminRouter.get(
    '/ngos/:userId/reliability',
    asyncHandler(adminGetNgoReliability)
  );
  adminRouter.get('/tasks/proofs', asyncHandler(listAdminTaskProofs));
  adminRouter.get(
    '/tasks/:taskId/proof-images/:imageId',
    asyncHandler(streamAdminTaskProofImage)
  );
  adminRouter.post(
    '/tasks/:taskId/proof-oversight-note',
    adminNotificationActionLimiter,
    asyncHandler(recordAdminTaskProofNote)
  );
  adminRouter.get('/classifications', asyncHandler(listAdminStudentClassifications));
  adminRouter.patch(
    '/classifications/:userId/review',
    adminNotificationActionLimiter,
    asyncHandler(reviewAdminStudentClassification)
  );
  adminRouter.post(
    '/classifications/run',
    adminNotificationActionLimiter,
    asyncHandler(triggerAdminGraduationClassificationJob)
  );
  adminRouter.get(
    '/smart-recruitment/analytics',
    asyncHandler(getAdminSmartRecruitmentAnalytics)
  );
  adminRouter.patch(
    '/events/:eventId/sector',
    adminNotificationActionLimiter,
    asyncHandler(updateAdminEventSector)
  );

  // Admin Community Development Programme Monitoring
  adminRouter.get('/programmes', asyncHandler(listAdminProgrammesOverview));
  adminRouter.patch(
    '/programmes/:programmeId/review',
    adminNotificationActionLimiter,
    asyncHandler(reviewAdminProgramme)
  );
  adminRouter.get(
    '/programmes/:programmeId/permission-documents/:docId/preview',
    asyncHandler(streamAdminProgrammePermissionDoc)
  );
  adminRouter.patch(
    '/programme-reports/:reportId/review',
    adminNotificationActionLimiter,
    asyncHandler(reviewAdminProgrammeReport)
  );
  adminRouter.patch(
    '/safeguarding-incidents/:incidentId',
    adminNotificationActionLimiter,
    asyncHandler(updateAdminSafeguardingIncident)
  );

  return adminRouter;
}

export default createAdminRouter();
