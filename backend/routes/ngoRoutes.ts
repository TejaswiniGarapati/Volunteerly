import {Router} from 'express';
import {
  autoAssignNgoEventTasks,
  getNgoEventAutomationSummaryController,
} from '../controllers/automationController.ts';
import {
  bulkIssueNgoEventCertificates,
  downloadNgoCertificatePdf,
  issueNgoCertificate,
  listNgoEventCertificates,
  previewNgoEventCertificateEligibility,
  revokeNgoCertificate,
} from '../controllers/certificateController.ts';
import {
  approveNgoRegistration,
  cancelNgoEvent,
  completeNgoEvent,
  createNgoEvent,
  createNgoEventTask,
  deleteNgoTask,
  getNgoEventDetail,
  listNgoEventAttendance,
  listNgoEventCredits,
  listNgoEventRegistrations,
  listNgoEvents,
  listNgoEventTasks,
  markNgoEventAttendance,
  publishNgoEvent,
  rejectNgoRegistration,
  startNgoEvent,
  updateNgoEvent,
  updateNgoTask,
  verifyNgoAttendance,
} from '../controllers/eventController.ts';
import {
  reviewNgoTaskProof,
  streamNgoTaskProofImage,
} from '../controllers/taskProofController.ts';
import {
  adjustNgoEventCapacity,
  extendNgoEventDeadline,
  getNgoEventShortage,
  listNgoEventInvitations,
  listNgoEventUpdates,
  listNgoEventWaitlist,
  promoteNgoEventWaitlist,
  sendNgoTargetedInvitations,
} from '../controllers/engagementController.ts';
import {
  getNgoProfile,
  updateNgoProfile,
} from '../controllers/ngoProfileController.ts';
import {
  confirmNgoQrCheckIn,
  createNgoQrSession,
  downloadNgoImpactReport,
  exportNgoAnalyticsReport,
  getNgoAnalytics,
  getNgoEventFeedback,
  getNgoImpactReport,
  listNgoQrSessions,
  revokeNgoQrSession,
  upsertNgoImpactReport,
} from '../controllers/expansionController.ts';
import {
  extendNgoEventTwoDays,
  getNgoEventSelectionBoard,
  getNgoOutdoorSafetyDeclaration,
  moveNgoRegistrationToWaitlist,
  requestNgoAdminException,
  scoreNgoEventCandidates,
  submitNgoOutdoorSafetyDeclaration,
} from '../controllers/recruitmentController.ts';
import {asyncHandler} from '../middleware/asyncHandler.ts';
import {requireAuth, requireRole} from '../middleware/auth.ts';
import {
  getMyNgoReliabilityProfile,
  getNgoEventCandidatesEffectiveness,
  getNgoVerificationStatus,
} from '../controllers/enhancementController.ts';
import {
  deleteNgoHeadProfileImage,
  deleteNgoLogoImage,
  uploadNgoHeadProfileImage,
  uploadNgoLogoImage,
} from '../controllers/mediaController.ts';
import {shortageInviteLimiter} from '../middleware/rateLimit.ts';
import {uploadProfileImage, uploadVerificationDocs} from '../middleware/upload.ts';
import {
  confirmNgoProgrammeCheckIn,
  createNgoProgramme,
  createNgoProgrammeQrSession,
  decideProgrammeApplication,
  getNgoProgrammeDetail,
  listNgoProgrammes,
  reportSafeguardingIncident,
  revokeNgoProgrammeQrSession,
  submitNgoProgrammeForReview,
  submitNgoProgrammeReport,
  updateNgoProgramme,
  updateNgoProgrammeSession,
  uploadProgrammePermissionEvidence,
} from '../controllers/programmeController.ts';

const ngoRouter = Router();

ngoRouter.use(requireAuth, requireRole('ngo'));

ngoRouter.get('/profile', asyncHandler(getNgoProfile));
ngoRouter.patch('/profile', asyncHandler(updateNgoProfile));

ngoRouter.post('/events', asyncHandler(createNgoEvent));
ngoRouter.get('/events', asyncHandler(listNgoEvents));
ngoRouter.get('/events/:eventId', asyncHandler(getNgoEventDetail));
ngoRouter.patch('/events/:eventId', asyncHandler(updateNgoEvent));
ngoRouter.patch('/events/:eventId/publish', asyncHandler(publishNgoEvent));
ngoRouter.patch('/events/:eventId/start', asyncHandler(startNgoEvent));
ngoRouter.patch('/events/:eventId/complete', asyncHandler(completeNgoEvent));
ngoRouter.patch('/events/:eventId/cancel', asyncHandler(cancelNgoEvent));
ngoRouter.patch('/events/:eventId/deadline', asyncHandler(extendNgoEventDeadline));
ngoRouter.patch('/events/:eventId/capacity', asyncHandler(adjustNgoEventCapacity));

ngoRouter.get('/events/:eventId/invitations', asyncHandler(listNgoEventInvitations));
ngoRouter.post(
  '/events/:eventId/invitations/send-targeted',
  shortageInviteLimiter,
  asyncHandler(sendNgoTargetedInvitations)
);
ngoRouter.get('/events/:eventId/shortage', asyncHandler(getNgoEventShortage));
ngoRouter.get('/events/:eventId/waitlist', asyncHandler(listNgoEventWaitlist));
ngoRouter.post(
  '/events/:eventId/waitlist/promote',
  asyncHandler(promoteNgoEventWaitlist)
);
ngoRouter.get('/events/:eventId/updates', asyncHandler(listNgoEventUpdates));

ngoRouter.get(
  '/events/:eventId/registrations',
  asyncHandler(listNgoEventRegistrations)
);
ngoRouter.patch(
  '/registrations/:registrationId/approve',
  asyncHandler(approveNgoRegistration)
);
ngoRouter.patch(
  '/registrations/:registrationId/reject',
  asyncHandler(rejectNgoRegistration)
);

ngoRouter.post('/events/:eventId/tasks', asyncHandler(createNgoEventTask));
ngoRouter.post(
  '/events/:eventId/tasks/auto-assign',
  asyncHandler(autoAssignNgoEventTasks)
);
ngoRouter.get('/events/:eventId/tasks', asyncHandler(listNgoEventTasks));
ngoRouter.patch('/tasks/:taskId', asyncHandler(updateNgoTask));
ngoRouter.delete('/tasks/:taskId', asyncHandler(deleteNgoTask));
ngoRouter.patch(
  '/tasks/:taskId/proof-submissions/:submissionId/review',
  asyncHandler(reviewNgoTaskProof)
);
ngoRouter.get(
  '/tasks/:taskId/proof-images/:imageId',
  asyncHandler(streamNgoTaskProofImage)
);
ngoRouter.get(
  '/events/:eventId/automation-summary',
  asyncHandler(getNgoEventAutomationSummaryController)
);

ngoRouter.get('/events/:eventId/attendance', asyncHandler(listNgoEventAttendance));
ngoRouter.post('/events/:eventId/attendance', asyncHandler(markNgoEventAttendance));
ngoRouter.patch(
  '/attendance/:attendanceId/verify',
  asyncHandler(verifyNgoAttendance)
);

ngoRouter.get('/events/:eventId/credits', asyncHandler(listNgoEventCredits));

ngoRouter.get(
  '/events/:eventId/certificates',
  asyncHandler(listNgoEventCertificates)
);
ngoRouter.get(
  '/events/:eventId/certificates/eligibility',
  asyncHandler(previewNgoEventCertificateEligibility)
);
ngoRouter.post(
  '/events/:eventId/certificates/issue',
  asyncHandler(issueNgoCertificate)
);
ngoRouter.post(
  '/events/:eventId/certificates/bulk-issue',
  asyncHandler(bulkIssueNgoEventCertificates)
);
ngoRouter.patch(
  '/certificates/:certificateId/revoke',
  asyncHandler(revokeNgoCertificate)
);
ngoRouter.get(
  '/certificates/:certificateId/pdf',
  asyncHandler(downloadNgoCertificatePdf)
);

ngoRouter.get('/analytics', asyncHandler(getNgoAnalytics));
ngoRouter.get('/analytics/export', asyncHandler(exportNgoAnalyticsReport));
ngoRouter.post('/events/:eventId/qr-sessions', asyncHandler(createNgoQrSession));
ngoRouter.get('/events/:eventId/qr-sessions', asyncHandler(listNgoQrSessions));
ngoRouter.post('/qr-sessions/:sessionId/revoke', asyncHandler(revokeNgoQrSession));
ngoRouter.post('/qr-check-ins/:qrCheckInId/confirm', asyncHandler(confirmNgoQrCheckIn));
ngoRouter.get('/events/:eventId/feedback', asyncHandler(getNgoEventFeedback));
ngoRouter.get('/events/:eventId/impact-report', asyncHandler(getNgoImpactReport));
ngoRouter.put('/events/:eventId/impact-report', asyncHandler(upsertNgoImpactReport));
ngoRouter.get(
  '/events/:eventId/impact-report/export',
  asyncHandler(downloadNgoImpactReport)
);
ngoRouter.get(
  '/events/:eventId/selection-board',
  asyncHandler(getNgoEventSelectionBoard)
);
ngoRouter.post(
  '/events/:eventId/selection-scores/recalculate',
  asyncHandler(scoreNgoEventCandidates)
);
ngoRouter.post(
  '/registrations/:registrationId/waitlist',
  asyncHandler(moveNgoRegistrationToWaitlist)
);
ngoRouter.post(
  '/events/:eventId/extend-two-days',
  asyncHandler(extendNgoEventTwoDays)
);
ngoRouter.post(
  '/events/:eventId/request-exception',
  asyncHandler(requestNgoAdminException)
);
ngoRouter.get(
  '/events/:eventId/safety-declaration',
  asyncHandler(getNgoOutdoorSafetyDeclaration)
);
ngoRouter.put(
  '/events/:eventId/safety-declaration',
  asyncHandler(submitNgoOutdoorSafetyDeclaration)
);

ngoRouter.post(
  '/profile/logo',
  uploadProfileImage.single('image'),
  asyncHandler(uploadNgoLogoImage)
);
ngoRouter.delete('/profile/logo', asyncHandler(deleteNgoLogoImage));
ngoRouter.post(
  '/profile/head-image',
  uploadProfileImage.single('image'),
  asyncHandler(uploadNgoHeadProfileImage)
);
ngoRouter.delete('/profile/head-image', asyncHandler(deleteNgoHeadProfileImage));
ngoRouter.get('/verification/status', asyncHandler(getNgoVerificationStatus));
ngoRouter.get('/reliability', asyncHandler(getMyNgoReliabilityProfile));
ngoRouter.get(
  '/events/:eventId/candidates/effectiveness',
  asyncHandler(getNgoEventCandidatesEffectiveness)
);

// Community Development Programmes (ongoing recurring programmes)
ngoRouter.post('/programmes', asyncHandler(createNgoProgramme));
ngoRouter.get('/programmes', asyncHandler(listNgoProgrammes));
ngoRouter.get('/programmes/:programmeId', asyncHandler(getNgoProgrammeDetail));
ngoRouter.patch('/programmes/:programmeId', asyncHandler(updateNgoProgramme));
ngoRouter.post('/programmes/:programmeId/submit', asyncHandler(submitNgoProgrammeForReview));
ngoRouter.post(
  '/programmes/:programmeId/permission-documents',
  uploadVerificationDocs.single('document'),
  asyncHandler(uploadProgrammePermissionEvidence)
);
ngoRouter.patch(
  '/programmes/:programmeId/applications/:applicationId',
  asyncHandler(decideProgrammeApplication)
);
ngoRouter.patch(
  '/programmes/:programmeId/sessions/:sessionId',
  asyncHandler(updateNgoProgrammeSession)
);
ngoRouter.post(
  '/programmes/:programmeId/sessions/:sessionId/qr-sessions',
  asyncHandler(createNgoProgrammeQrSession)
);
ngoRouter.post(
  '/programme-qr-sessions/:qrSessionId/revoke',
  asyncHandler(revokeNgoProgrammeQrSession)
);
ngoRouter.post(
  '/programme-check-ins/:checkInId/confirm',
  asyncHandler(confirmNgoProgrammeCheckIn)
);
ngoRouter.post(
  '/programmes/:programmeId/reports',
  asyncHandler(submitNgoProgrammeReport)
);
ngoRouter.post(
  '/programmes/:programmeId/incidents',
  asyncHandler(reportSafeguardingIncident)
);

export default ngoRouter;

