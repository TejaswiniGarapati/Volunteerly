import {Router} from 'express';
import {
  downloadStudentCertificatePdf,
  listStudentCertificates,
} from '../controllers/certificateController.ts';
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
import {asyncHandler} from '../middleware/asyncHandler.ts';
import {requireAuth, requireRole} from '../middleware/auth.ts';

const studentRouter = Router();

studentRouter.use(requireAuth, requireRole('student'));

studentRouter.get('/profile', asyncHandler(getStudentProfile));
studentRouter.patch('/profile', asyncHandler(updateStudentProfile));

studentRouter.get('/registrations', asyncHandler(listStudentRegistrations));
studentRouter.patch(
  '/registrations/:registrationId/cancel',
  asyncHandler(cancelStudentRegistration)
);

studentRouter.get('/tasks', asyncHandler(listStudentTasks));
studentRouter.patch('/tasks/:taskId/status', asyncHandler(updateStudentTaskStatus));

studentRouter.get('/attendance', asyncHandler(listStudentAttendance));
studentRouter.get('/credits', asyncHandler(getStudentCredits));

studentRouter.get('/certificates', asyncHandler(listStudentCertificates));
studentRouter.get(
  '/certificates/:certificateId/pdf',
  asyncHandler(downloadStudentCertificatePdf)
);

export default studentRouter;
