import type {Response} from 'express';
import type {AuthenticatedRequest} from '../middleware/auth.ts';
import {AuditLog} from '../models/AuditLog.ts';
import {NgoProfile} from '../models/NgoProfile.ts';
import {assertPlainString, optionalPlainString} from '../utils/sanitize.ts';

function createHttpError(
  message: string,
  statusCode: number
): Error & {statusCode: number} {
  const err = new Error(message) as Error & {statusCode: number};
  err.statusCode = statusCode;
  return err;
}

export async function getNgoProfile(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
  const profile = await NgoProfile.findOne({userId: ngoUser._id})
    .select('-documents.cloudinaryPublicId')
    .lean();

  if (!profile) {
    throw createHttpError('NGO profile not found.', 404);
  }

  res.status(200).json({
    success: true,
    user: {
      id: String(ngoUser._id),
      email: ngoUser.email,
      role: ngoUser.role,
      status: ngoUser.status,
      uniquePlatformId: ngoUser.uniquePlatformId || null,
    },
    profile,
  });
}

const IMMUTABLE_NGO_PROFILE_FIELDS = [
  'userId',
  'organizationName',
  'registrationNumber',
  'registrationNumberNormalized',
  'organizationType',
  'registrationYear',
  'registeringAuthority',
  'incorporationDate',
  'additionalRegistrations',
  'certificateIssuanceAuthorized',
  'documents',
  'role',
  'status',
  'uniquePlatformId',
  'verificationState',
  'verificationExpiresAt',
  'verificationHistory',
  'identityVerification',
  'registrationVerificationStatus',
  'registrationVerifiedAt',
  'identityDetailsVerificationStatus',
  'identityDetailsVerifiedAt',
  'representativeVerificationStatus',
  'representativeVerifiedAt',
  'signingAuthorityVerificationStatus',
  'signingAuthorityVerifiedAt',
  'signingAuthorityVerifiedByAdminId',
  'logoImage',
  'headProfileImage',
] as const;

export async function updateNgoProfile(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  const ngoUser = req.authUser!;
  const body = (req.body || {}) as Record<string, unknown>;

  for (const field of IMMUTABLE_NGO_PROFILE_FIELDS) {
    if (field in body) {
      throw createHttpError(
        `Field '${field}' is verified/system-managed and cannot be modified by NGO self-service.`,
        400
      );
    }
  }

  const profile = await NgoProfile.findOne({userId: ngoUser._id});
  if (!profile) {
    throw createHttpError('NGO profile not found.', 404);
  }

  const updatedFields: string[] = [];

  if (body.authorizedSignatoryName !== undefined) {
    const sigName = assertPlainString(
      body.authorizedSignatoryName,
      'Authorized signatory name'
    );
    if (sigName.length < 2 || sigName.length > 120) {
      throw createHttpError(
        'Authorized signatory name must be between 2 and 120 characters.',
        400
      );
    }
    profile.authorizedSignatoryName = sigName;
    updatedFields.push('authorizedSignatoryName');
  }

  if (body.authorizedSignatoryDesignation !== undefined) {
    const sigDesignation = assertPlainString(
      body.authorizedSignatoryDesignation,
      'Authorized signatory designation'
    );
    if (sigDesignation.length < 2 || sigDesignation.length > 120) {
      throw createHttpError(
        'Authorized signatory designation must be between 2 and 120 characters.',
        400
      );
    }
    profile.authorizedSignatoryDesignation = sigDesignation;
    updatedFields.push('authorizedSignatoryDesignation');
  }

  if (body.contactPersonName !== undefined) {
    const contactName = assertPlainString(
      body.contactPersonName,
      'Contact person name'
    );
    if (contactName.length < 2 || contactName.length > 120) {
      throw createHttpError(
        'Contact person name must be between 2 and 120 characters.',
        400
      );
    }
    profile.contactPersonName = contactName;
    updatedFields.push('contactPersonName');
  }

  if (body.contactPhone !== undefined) {
    const phone = assertPlainString(body.contactPhone, 'Contact phone');
    if (!/^[0-9+\-\s()]{7,20}$/.test(phone)) {
      throw createHttpError('Please provide a valid phone number.', 400);
    }
    profile.contactPhone = phone;
    updatedFields.push('contactPhone');
  }

  if (body.website !== undefined) {
    const website = optionalPlainString(body.website);
    if (website.length > 200) {
      throw createHttpError('Website cannot exceed 200 characters.', 400);
    }
    if (website && !/^https?:\/\//i.test(website)) {
      throw createHttpError('Website URL must start with http:// or https://.', 400);
    }
    profile.website = website;
    updatedFields.push('website');
  }

  if (body.address !== undefined) {
    const address = assertPlainString(body.address, 'Registered address');
    if (address.length > 300) {
      throw createHttpError('Registered address cannot exceed 300 characters.', 400);
    }
    profile.address = address;
    updatedFields.push('address');
  }

  if (body.city !== undefined) {
    const city = optionalPlainString(body.city);
    if (city.length > 80) {
      throw createHttpError('City cannot exceed 80 characters.', 400);
    }
    profile.city = city;
    updatedFields.push('city');
  }

  if (body.state !== undefined) {
    const state = optionalPlainString(body.state);
    if (state.length > 80) {
      throw createHttpError('State cannot exceed 80 characters.', 400);
    }
    profile.state = state;
    updatedFields.push('state');
  }

  if (body.district !== undefined) {
    const district = optionalPlainString(body.district);
    if (district.length > 80) {
      throw createHttpError('District cannot exceed 80 characters.', 400);
    }
    profile.district = district;
    updatedFields.push('district');
  }

  if (body.missionStatement !== undefined) {
    const mission = assertPlainString(
      body.missionStatement,
      'Mission statement'
    );
    if (mission.length < 10 || mission.length > 1000) {
      throw createHttpError(
        'Mission statement must be between 10 and 1000 characters.',
        400
      );
    }
    profile.missionStatement = mission;
    updatedFields.push('missionStatement');
  }

  if (updatedFields.length === 0) {
    throw createHttpError('No editable profile fields were provided.', 400);
  }

  if (
    updatedFields.includes('authorizedSignatoryName') ||
    updatedFields.includes('authorizedSignatoryDesignation')
  ) {
    profile.signatoryUpdatedAt = new Date();
    profile.signatoryUpdatedByUserId = ngoUser._id;
  }

  await profile.save();

  await AuditLog.create({
    actorUserId: ngoUser._id,
    actorRole: 'ngo',
    action: 'NGO_PROFILE_UPDATED',
    targetUserId: ngoUser._id,
    details: {
      updatedFields,
      authorizedSignatoryName: profile.authorizedSignatoryName,
      authorizedSignatoryDesignation: profile.authorizedSignatoryDesignation,
    },
    ipAddress: req.ip || '',
  });

  const sanitized = await NgoProfile.findById(profile._id)
    .select('-documents.cloudinaryPublicId')
    .lean();

  res.status(200).json({
    success: true,
    message: 'NGO profile and authorized signatory settings saved.',
    profile: sanitized || profile,
  });
}
