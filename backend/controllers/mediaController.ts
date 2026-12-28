import type {Response} from 'express';
import {
  deletePublicProfileImageAsset,
  uploadPublicProfileImageToCloudinary,
} from '../config/cloudinary.ts';
import type {AuthenticatedRequest} from '../middleware/auth.ts';
import {validateImageMagicBytes} from '../middleware/upload.ts';
import {AuditLog} from '../models/AuditLog.ts';
import {NgoProfile} from '../models/NgoProfile.ts';
import {StudentProfile} from '../models/StudentProfile.ts';
import {User} from '../models/User.ts';

function ensureValidImageFile(
  file: Express.Multer.File | undefined,
  res: Response
): file is Express.Multer.File {
  if (!file || !file.buffer) {
    res.status(400).json({
      success: false,
      error: 'Please select an image file (JPG, PNG, or WebP, max 3 MB).',
    });
    return false;
  }
  const magic = validateImageMagicBytes(file.buffer);
  if (!magic.valid) {
    res.status(400).json({
      success: false,
      error: magic.error,
    });
    return false;
  }
  return true;
}

export async function uploadStudentProfileImage(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  if (!ensureValidImageFile(req.file, res)) return;

  const [dbUser, studentProfile] = await Promise.all([
    User.findById(user._id),
    StudentProfile.findOne({userId: user._id}),
  ]);
  if (!dbUser || !studentProfile) {
    res.status(404).json({success: false, error: 'Student profile not found.'});
    return;
  }

  const prevPublicId = studentProfile.profileImage?.publicId || dbUser.profileImage?.publicId || '';
  const uploaded = await uploadPublicProfileImageToCloudinary(
    req.file.buffer,
    'students',
    String(user._id)
  );

  dbUser.profileImage = uploaded;
  studentProfile.profileImage = uploaded;
  await Promise.all([dbUser.save(), studentProfile.save()]);

  if (prevPublicId && prevPublicId !== uploaded.publicId) {
    await deletePublicProfileImageAsset(prevPublicId);
  }

  await AuditLog.create({
    actorUserId: user._id,
    actorRole: user.role,
    action: 'PROFILE_IMAGE_UPDATED',
    targetUserId: user._id,
    details: {scope: 'student_profile', format: uploaded.format, bytes: uploaded.bytes},
    ipAddress: req.ip || '',
  }).catch(() => undefined);

  res.status(200).json({
    success: true,
    message: 'Profile picture updated successfully.',
    profileImage: uploaded,
  });
}

export async function deleteStudentProfileImage(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const [dbUser, studentProfile] = await Promise.all([
    User.findById(user._id),
    StudentProfile.findOne({userId: user._id}),
  ]);
  if (!dbUser || !studentProfile) {
    res.status(404).json({success: false, error: 'Student profile not found.'});
    return;
  }

  const prevPublicId = studentProfile.profileImage?.publicId || dbUser.profileImage?.publicId || '';
  dbUser.profileImage = null;
  studentProfile.profileImage = null;
  await Promise.all([dbUser.save(), studentProfile.save()]);

  if (prevPublicId) {
    await deletePublicProfileImageAsset(prevPublicId);
  }

  await AuditLog.create({
    actorUserId: user._id,
    actorRole: user.role,
    action: 'PROFILE_IMAGE_REMOVED',
    targetUserId: user._id,
    details: {scope: 'student_profile'},
    ipAddress: req.ip || '',
  }).catch(() => undefined);

  res.status(200).json({
    success: true,
    message: 'Profile picture removed.',
    profileImage: null,
  });
}

export async function uploadNgoLogoImage(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  if (!ensureValidImageFile(req.file, res)) return;

  const ngoProfile = await NgoProfile.findOne({userId: user._id});
  if (!ngoProfile) {
    res.status(404).json({success: false, error: 'NGO profile not found.'});
    return;
  }

  const prevPublicId = ngoProfile.logoImage?.publicId || '';
  const uploaded = await uploadPublicProfileImageToCloudinary(
    req.file.buffer,
    'ngo-logos',
    String(user._id)
  );

  ngoProfile.logoImage = uploaded;
  await ngoProfile.save();

  if (prevPublicId && prevPublicId !== uploaded.publicId) {
    await deletePublicProfileImageAsset(prevPublicId);
  }

  await AuditLog.create({
    actorUserId: user._id,
    actorRole: user.role,
    action: 'NGO_LOGO_UPDATED',
    targetUserId: user._id,
    details: {scope: 'ngo_logo', format: uploaded.format, bytes: uploaded.bytes},
    ipAddress: req.ip || '',
  }).catch(() => undefined);

  res.status(200).json({
    success: true,
    message: 'Organization logo updated successfully.',
    logoImage: uploaded,
  });
}

export async function deleteNgoLogoImage(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const ngoProfile = await NgoProfile.findOne({userId: user._id});
  if (!ngoProfile) {
    res.status(404).json({success: false, error: 'NGO profile not found.'});
    return;
  }

  const prevPublicId = ngoProfile.logoImage?.publicId || '';
  ngoProfile.logoImage = null;
  await ngoProfile.save();

  if (prevPublicId) {
    await deletePublicProfileImageAsset(prevPublicId);
  }

  await AuditLog.create({
    actorUserId: user._id,
    actorRole: user.role,
    action: 'NGO_LOGO_REMOVED',
    targetUserId: user._id,
    details: {scope: 'ngo_logo'},
    ipAddress: req.ip || '',
  }).catch(() => undefined);

  res.status(200).json({
    success: true,
    message: 'Organization logo removed.',
    logoImage: null,
  });
}

export async function uploadNgoHeadProfileImage(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  if (!ensureValidImageFile(req.file, res)) return;

  const [dbUser, ngoProfile] = await Promise.all([
    User.findById(user._id),
    NgoProfile.findOne({userId: user._id}),
  ]);
  if (!dbUser || !ngoProfile) {
    res.status(404).json({success: false, error: 'NGO profile not found.'});
    return;
  }

  const prevPublicId = ngoProfile.headProfileImage?.publicId || dbUser.profileImage?.publicId || '';
  const uploaded = await uploadPublicProfileImageToCloudinary(
    req.file.buffer,
    'ngo-heads',
    String(user._id)
  );

  dbUser.profileImage = uploaded;
  ngoProfile.headProfileImage = uploaded;
  await Promise.all([dbUser.save(), ngoProfile.save()]);

  if (prevPublicId && prevPublicId !== uploaded.publicId) {
    await deletePublicProfileImageAsset(prevPublicId);
  }

  await AuditLog.create({
    actorUserId: user._id,
    actorRole: user.role,
    action: 'NGO_HEAD_PHOTO_UPDATED',
    targetUserId: user._id,
    details: {scope: 'ngo_head', format: uploaded.format, bytes: uploaded.bytes},
    ipAddress: req.ip || '',
  }).catch(() => undefined);

  res.status(200).json({
    success: true,
    message: 'NGO head personal photo updated successfully.',
    headProfileImage: uploaded,
  });
}

export async function deleteNgoHeadProfileImage(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const user = req.authUser!;
  const [dbUser, ngoProfile] = await Promise.all([
    User.findById(user._id),
    NgoProfile.findOne({userId: user._id}),
  ]);
  if (!dbUser || !ngoProfile) {
    res.status(404).json({success: false, error: 'NGO profile not found.'});
    return;
  }

  const prevPublicId = ngoProfile.headProfileImage?.publicId || dbUser.profileImage?.publicId || '';
  dbUser.profileImage = null;
  ngoProfile.headProfileImage = null;
  await Promise.all([dbUser.save(), ngoProfile.save()]);

  if (prevPublicId) {
    await deletePublicProfileImageAsset(prevPublicId);
  }

  await AuditLog.create({
    actorUserId: user._id,
    actorRole: user.role,
    action: 'NGO_HEAD_PHOTO_REMOVED',
    targetUserId: user._id,
    details: {scope: 'ngo_head'},
    ipAddress: req.ip || '',
  }).catch(() => undefined);

  res.status(200).json({
    success: true,
    message: 'NGO head personal photo removed.',
    headProfileImage: null,
  });
}
