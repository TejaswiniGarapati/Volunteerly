import {Router} from 'express';
import {
  downloadStudentCertificatePdf,
  listStudentCertificates,
} from '../controllers/certificateController.ts';
import {
  acceptStudentWaitlistOffer,
  getStudentEngagementHistory,
  getStudentPreferences,
  listStudentInvitations,
  listStudentRecommendations,
  resetStudentPreferences,
  respondToInvitation,
  updateStudentPreferences,
} from '../controllers/engagementController.ts';
import {
  cancelStudentRegistration,
  getStudentCredits,
  getStudentProfile,
  listStudentAttendance,
  listStudentRegistrations,
  listStudentTasks,
  updateStudentProfile,
  updateStudentTaskStatus,
} from '../controllers/studentController.ts';
import {
  downloadStudentEventIcs,
  getStudentAnalytics,
  getStudentEventCalendarLinks,
  getStudentPortfolioSettings,
  listStudentFeedback,
  listStudentQrCheckIns,
  scanStudentQrCode,
  submitStudentFeedback,
  updateStudentPortfolioSettings,
} from '../controllers/expansionController.ts';
import {
  acknowledgeStudentEventSafety,
  getStudentEventRecruitmentInfo,
} from '../controllers/recruitmentController.ts';
import {
  streamStudentTaskProofImage,
  submitStudentTaskProof,
} from '../controllers/taskProofController.ts';
import {asyncHandler} from '../middleware/asyncHandler.ts';
import {requireAuth, requireRole} from '../middleware/auth.ts';
import {uploadTaskProofImages} from '../middleware/upload.ts';
import {
  createMyEffectivenessDispute,
  getMyEffectivenessProfile,
  getStudentVerificationStatus,
  listStudentNearbyEvents,
  submitStudentIdentityConsent,
} from '../controllers/enhancementController.ts';
import {
  deleteStudentProfileImage,
  uploadStudentProfileImage,
} from '../controllers/mediaController.ts';
import {
  invitationResponseLimiter,
  preferenceUpdateLimiter,
} from '../middleware/rateLimit.ts';
import {uploadProfileImage} from '../middleware/upload.ts';
import {
  applyToProgramme,
  getStudentProgrammeScheduleAndAttendance,
  listStudentProgrammes,
  reportSafeguardingIncident,
  respondToProgrammeAssignment,
  scanStudentProgrammeQr,
  withdrawProgrammeApplication,
} from '../controllers/programmeController.ts';

const studentRouter = Router();

studentRouter.use(requireAuth, requireRole('student'));

studentRouter.get('/profile', asyncHandler(getStudentProfile));
studentRouter.patch('/profile', asyncHandler(updateStudentProfile));

studentRouter.get('/preferences', asyncHandler(getStudentPreferences));
studentRouter.put(
  '/preferences',
  preferenceUpdateLimiter,
  asyncHandler(updateStudentPreferences)
);
studentRouter.patch(
  '/preferences',
  preferenceUpdateLimiter,
  asyncHandler(updateStudentPreferences)
);
studentRouter.post(
  '/preferences/reset',
  preferenceUpdateLimiter,
  asyncHandler(resetStudentPreferences)
);
studentRouter.get('/recommendations', asyncHandler(listStudentRecommendations));

studentRouter.get('/invitations', asyncHandler(listStudentInvitations));
studentRouter.post(
  '/invitations/:invitationId/respond',
  invitationResponseLimiter,
  asyncHandler(respondToInvitation)
);
studentRouter.get('/engagement-history', asyncHandler(getStudentEngagementHistory));

studentRouter.get('/registrations', asyncHandler(listStudentRegistrations));
studentRouter.patch(
  '/registrations/:registrationId/cancel',
  asyncHandler(cancelStudentRegistration)
);
studentRouter.post(
  '/registrations/:registrationId/accept-waitlist-offer',
  asyncHandler(acceptStudentWaitlistOffer)
);

studentRouter.get('/tasks', asyncHandler(listStudentTasks));
studentRouter.patch('/tasks/:taskId/status', asyncHandler(updateStudentTaskStatus));
studentRouter.post(
  '/tasks/:taskId/proof-submissions',
  uploadTaskProofImages.array('images', 10),
  asyncHandler(submitStudentTaskProof)
);
studentRouter.get(
  '/tasks/:taskId/proof-images/:imageId',
  asyncHandler(streamStudentTaskProofImage)
);

studentRouter.get('/attendance', asyncHandler(listStudentAttendance));
studentRouter.get('/credits', asyncHandler(getStudentCredits));

studentRouter.get('/certificates', asyncHandler(listStudentCertificates));
studentRouter.get(
  '/certificates/:certificateId/pdf',
  asyncHandler(downloadStudentCertificatePdf)
);

studentRouter.get('/analytics', asyncHandler(getStudentAnalytics));
studentRouter.get('/portfolio', asyncHandler(getStudentPortfolioSettings));
studentRouter.put('/portfolio', asyncHandler(updateStudentPortfolioSettings));
studentRouter.get('/qr-attendance', asyncHandler(listStudentQrCheckIns));
studentRouter.post('/qr-attendance/scan', asyncHandler(scanStudentQrCode));
studentRouter.get('/feedback', asyncHandler(listStudentFeedback));
studentRouter.post('/events/:eventId/feedback', asyncHandler(submitStudentFeedback));
studentRouter.get(
  '/events/:eventId/calendar-links',
  asyncHandler(getStudentEventCalendarLinks)
);
studentRouter.get(
  '/events/:eventId/calendar.ics',
  asyncHandler(downloadStudentEventIcs)
);
studentRouter.get(
  '/events/:eventId/recruitment',
  asyncHandler(getStudentEventRecruitmentInfo)
);
studentRouter.post(
  '/events/:eventId/safety-acknowledge',
  asyncHandler(acknowledgeStudentEventSafety)
);

studentRouter.post(
  '/profile/image',
  uploadProfileImage.single('image'),
  asyncHandler(uploadStudentProfileImage)
);
studentRouter.delete('/profile/image', asyncHandler(deleteStudentProfileImage));
studentRouter.get('/verification/status', asyncHandler(getStudentVerificationStatus));
studentRouter.post(
  '/verification/identity-consent',
  asyncHandler(submitStudentIdentityConsent)
);
studentRouter.get('/effectiveness', asyncHandler(getMyEffectivenessProfile));
studentRouter.post('/effectiveness/dispute', asyncHandler(createMyEffectivenessDispute));
studentRouter.get('/nearby-events', asyncHandler(listStudentNearbyEvents));

// Ongoing Volunteering Programmes
studentRouter.get('/programmes', asyncHandler(listStudentProgrammes));
studentRouter.get(
  '/programmes/my-schedule',
  asyncHandler(getStudentProgrammeScheduleAndAttendance)
);
studentRouter.post('/programmes/:programmeId/apply', asyncHandler(applyToProgramme));
studentRouter.post(
  '/programmes/applications/:applicationId/assignment-response',
  asyncHandler(respondToProgrammeAssignment)
);
studentRouter.patch(
  '/programme-applications/:applicationId/withdraw',
  asyncHandler(withdrawProgrammeApplication)
);
studentRouter.post('/programmes/qr-scan', asyncHandler(scanStudentProgrammeQr));
studentRouter.post(
  '/programmes/:programmeId/incidents',
  asyncHandler(reportSafeguardingIncident)
);

export default studentRouter;

