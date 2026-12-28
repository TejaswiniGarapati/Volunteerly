import {v2 as cloudinary, type UploadApiResponse} from 'cloudinary';
import {env} from './env.ts';

export type CloudinaryHealthStatus = 'verified' | 'not_configured' | 'error';

export interface CloudinaryHealthReport {
  status: CloudinaryHealthStatus;
  accessMode: 'authenticated_private';
  message: string;
}

export function isCloudinaryConfigured(): boolean {
  return Boolean(
    env.cloudinary.cloudName && env.cloudinary.apiKey && env.cloudinary.apiSecret
  );
}

function configureCloudinaryClient(): boolean {
  if (!isCloudinaryConfigured()) {
    return false;
  }

  cloudinary.config({
    cloud_name: env.cloudinary.cloudName,
    api_key: env.cloudinary.apiKey,
    api_secret: env.cloudinary.apiSecret,
    secure: true,
  });

  return true;
}

export async function checkCloudinaryHealth(): Promise<CloudinaryHealthReport> {
  if (!configureCloudinaryClient()) {
    return {
      status: 'not_configured',
      accessMode: 'authenticated_private',
      message:
        'Cloudinary credentials (CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET) are missing.',
    };
  }

  try {
    await cloudinary.api.ping();
    return {
      status: 'verified',
      accessMode: 'authenticated_private',
      message: 'Cloudinary API authenticated and private document storage is ready.',
    };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Cloudinary ping verification failed.';
    return {
      status: 'error',
      accessMode: 'authenticated_private',
      message,
    };
  }
}

export interface PrivateUploadResult {
  publicId: string;
  resourceType: string;
  format: string;
  bytes: number;
  accessMode: 'authenticated';
}

export async function uploadPrivateBufferToCloudinary(
  buffer: Buffer,
  folder: string,
  originalName: string
): Promise<PrivateUploadResult> {
  if (!configureCloudinaryClient()) {
    const err = new Error(
      'Cloudinary is not configured on the server. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET.'
    ) as Error & {statusCode?: number};
    err.statusCode = 503;
    throw err;
  }

  const sanitizedBase = originalName
    .replace(/\.[^/.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 48);

  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder,
        public_id: `${sanitizedBase}_${Date.now()}`,
        resource_type: 'auto',
        type: 'authenticated',
        timeout: 30000,
      },
      (error, result: UploadApiResponse | undefined) => {
        if (error || !result) {
          reject(
            new Error(error?.message || 'Cloudinary private upload failed.')
          );
          return;
        }
        resolve({
          publicId: result.public_id,
          resourceType: result.resource_type,
          format: result.format || '',
          bytes: result.bytes,
          accessMode: 'authenticated',
        });
      }
    );

    stream.on('error', (streamErr) => {
      reject(
        streamErr instanceof Error
          ? streamErr
          : new Error('Cloudinary upload stream failed.')
      );
    });

    stream.end(buffer);
  });
}

export async function deletePrivateCloudinaryAsset(
  publicId: string,
  resourceType: string
): Promise<void> {
  if (!configureCloudinaryClient()) return;
  try {
    await cloudinary.uploader.destroy(publicId, {
      resource_type: resourceType,
      type: 'authenticated',
      invalidate: true,
    });
  } catch {
    // Best-effort cleanup on rollback
  }
}

export function generateSignedPrivateDocumentUrl(
  publicId: string,
  resourceType: string,
  format?: string,
  expiresInSeconds = 180
): string {
  if (!configureCloudinaryClient()) {
    const err = new Error('Cloudinary is not configured on the server.') as Error & {
      statusCode?: number;
    };
    err.statusCode = 503;
    throw err;
  }

  const expiresAt = Math.floor(Date.now() / 1000) + expiresInSeconds;

  return cloudinary.url(publicId, {
    resource_type: resourceType,
    type: 'authenticated',
    format: format || undefined,
    sign_url: true,
    expires_at: expiresAt,
    secure: true,
  });
}

export async function fetchPrivateDocumentBuffer(
  publicId: string,
  resourceType: string,
  format?: string
): Promise<{buffer: Buffer; contentType: string}> {
  const signedUrl = generateSignedPrivateDocumentUrl(
    publicId,
    resourceType,
    format,
    120
  );

  const response = await fetch(signedUrl);
  if (!response.ok) {
    throw new Error(
      `Unable to retrieve private Cloudinary document (HTTP ${response.status}).`
    );
  }

  const arrayBuffer = await response.arrayBuffer();
  const contentType =
    response.headers.get('content-type') || 'application/octet-stream';
  return {
    buffer: Buffer.from(arrayBuffer),
    contentType,
  };
}

export interface PublicProfileImageUploadResult {
  publicId: string;
  resourceType: 'image';
  format: string;
  url: string;
  thumbnailUrl: string;
  bytes: number;
  width: number;
  height: number;
  uploadedAt: Date;
}

/**
 * Uploads a validated profile image or NGO logo into a dedicated PUBLIC profile-image folder,
 * strictly separated from private authenticated verification documents.
 */
export async function uploadPublicProfileImageToCloudinary(
  buffer: Buffer,
  scope: 'students' | 'ngo-logos' | 'ngo-heads',
  ownerId: string
): Promise<PublicProfileImageUploadResult> {
  if (!configureCloudinaryClient()) {
    const err = new Error(
      'Cloudinary is not configured on the server. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET.'
    ) as Error & {statusCode?: number};
    err.statusCode = 503;
    throw err;
  }

  const safeOwnerId = String(ownerId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
  const folder = `volunteerly/profile-images/${scope}`;
  const publicIdName = `${safeOwnerId}_${Date.now()}`;

  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder,
        public_id: publicIdName,
        resource_type: 'image',
        type: 'upload',
        transformation: [
          {width: 512, height: 512, crop: 'fill', gravity: 'auto'},
          {quality: 'auto', fetch_format: 'auto'},
        ],
        timeout: 30000,
      },
      (error, result: UploadApiResponse | undefined) => {
        if (error || !result) {
          reject(new Error(error?.message || 'Cloudinary profile image upload failed.'));
          return;
        }
        const thumbnailUrl = cloudinary.url(result.public_id, {
          resource_type: 'image',
          type: 'upload',
          secure: true,
          transformation: [
            {width: 128, height: 128, crop: 'fill', gravity: 'auto'},
            {quality: 'auto', fetch_format: 'auto'},
          ],
        });
        resolve({
          publicId: result.public_id,
          resourceType: 'image',
          format: result.format || 'jpg',
          url: result.secure_url,
          thumbnailUrl,
          bytes: result.bytes,
          width: result.width || 512,
          height: result.height || 512,
          uploadedAt: new Date(),
        });
      }
    );

    stream.on('error', (streamErr) => {
      reject(
        streamErr instanceof Error
          ? streamErr
          : new Error('Cloudinary profile image upload stream failed.')
      );
    });

    stream.end(buffer);
  });
}

export async function deletePublicProfileImageAsset(publicId: string): Promise<void> {
  if (!publicId || !publicId.startsWith('volunteerly/profile-images/')) {
    // Safety guard: never allow deleting assets outside the dedicated public profile-image namespace
    return;
  }
  if (!configureCloudinaryClient()) return;
  try {
    await cloudinary.uploader.destroy(publicId, {
      resource_type: 'image',
      type: 'upload',
      invalidate: true,
    });
  } catch {
    // Best-effort cleanup
  }
}

