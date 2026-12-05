import {Router} from 'express';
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
  getNgoProfile,
  updateNgoProfile,
} from '../controllers/ngoProfileController.ts';
import {asyncHandler} from '../middleware/asyncHandler.ts';
import {requireAuth, requireRole} from '../middleware/auth.ts';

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
ngoRouter.get('/events/:eventId/tasks', asyncHandler(listNgoEventTasks));
ngoRouter.patch('/tasks/:taskId', asyncHandler(updateNgoTask));
ngoRouter.delete('/tasks/:taskId', asyncHandler(deleteNgoTask));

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

export default ngoRouter;
