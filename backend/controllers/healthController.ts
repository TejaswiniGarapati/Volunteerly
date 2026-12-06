import type {Request, Response} from 'express';
import {checkCloudinaryHealth} from '../config/cloudinary.ts';
import {connectMongoDB, getMongoHealth} from '../config/db.ts';
import {env, getEnvDiagnostics} from '../config/env.ts';
import {
  checkMailerHealth,
  type MailerProvider,
} from '../config/mailer.ts';
import type {AuthenticatedRequest} from '../middleware/auth.ts';
import {sanitizeLogText} from '../middleware/errorHandler.ts';

export type PublicServiceState = 'ready' | 'degraded' | 'unavailable';

export const PUBLIC_HEALTH_CACHE_TTL_MS = 15_000;

interface PublicHealthPayload {
  success: true;
  platform: 'VOLUNTEERLY';
  timestamp: string;
  status: PublicServiceState;
  overallStatus: PublicServiceState;
  services: {
    mongodb: {status: PublicServiceState};
    cloudinary: {status: 'ready' | 'unavailable'};
    mailer: {
      status: 'ready' | 'unavailable';
      provider: MailerProvider;
      configured: boolean;
      gmailConfigured: boolean;
      resendConfigured: boolean;
      accessTokenVerified?: boolean;
    };
  };
}

let cachedPublicHealth: {payload: PublicHealthPayload; expiresAt: number} | null = null;
let inFlightPublicHealth: Promise<PublicHealthPayload> | null = null;

export function resetHealthCacheForTests(): void {
  cachedPublicHealth = null;
  inFlightPublicHealth = null;
}

function toPublicMongoState(status: string): PublicServiceState {
  if (status === 'connected') return 'ready';
  if (status === 'connecting') return 'degraded';
  return 'unavailable';
}

function toPublicDependencyState(status: string): 'ready' | 'unavailable' {
  return status === 'verified' ? 'ready' : 'unavailable';
}

async function gatherServiceChecks() {
  let mongoReport = getMongoHealth();
  if (env.mongoUri && mongoReport.status !== 'connected' && mongoReport.status !== 'connecting') {
    await connectMongoDB();
    mongoReport = getMongoHealth();
  }

  const [cloudinaryReport, mailerReport] = await Promise.all([
    checkCloudinaryHealth(),
    checkMailerHealth(),
  ]);

  const diagnostics = getEnvDiagnostics();
  return {mongoReport, cloudinaryReport, mailerReport, diagnostics};
}

async function computePublicHealthPayload(): Promise<PublicHealthPayload> {
  const {mongoReport, cloudinaryReport, mailerReport, diagnostics} =
    await gatherServiceChecks();

  const dbState = toPublicMongoState(mongoReport.status);
  const storageState = toPublicDependencyState(cloudinaryReport.status);
  const emailState = toPublicDependencyState(mailerReport.status);

  const allReady =
    dbState === 'ready' &&
    storageState === 'ready' &&
    emailState === 'ready' &&
    diagnostics.jwtSecretConfigured &&
    diagnostics.adminBootstrapKeyConfigured;

  const allUnavailable =
    dbState === 'unavailable' && storageState === 'unavailable' && emailState === 'unavailable';

  const overallStatus: PublicServiceState = allReady
    ? 'ready'
    : allUnavailable
      ? 'unavailable'
      : 'degraded';

  return {
    success: true,
    platform: 'VOLUNTEERLY',
    timestamp: new Date().toISOString(),
    status: overallStatus,
    overallStatus,
    services: {
      mongodb: {status: dbState},
      cloudinary: {status: storageState},
      mailer: {
        status: emailState,
        provider: mailerReport.provider,
        configured: mailerReport.configured,
        gmailConfigured: mailerReport.gmailConfigured,
        resendConfigured: mailerReport.resendConfigured,
        ...(mailerReport.provider === 'gmail_api'
          ? {accessTokenVerified: Boolean(mailerReport.accessTokenObtained)}
          : {}),
      },
    },
  };
}

export async function getHealthStatus(_req: Request, res: Response): Promise<void> {
  const now = Date.now();
  if (cachedPublicHealth && cachedPublicHealth.expiresAt > now) {
    res.setHeader('X-Health-Cache', 'HIT');
    res.status(200).json(cachedPublicHealth.payload);
    return;
  }

  if (!inFlightPublicHealth) {
    inFlightPublicHealth = computePublicHealthPayload()
      .then((payload) => {
        cachedPublicHealth = {
          payload,
          expiresAt: Date.now() + PUBLIC_HEALTH_CACHE_TTL_MS,
        };
        return payload;
      })
      .finally(() => {
        inFlightPublicHealth = null;
      });
  }

  const payload = await inFlightPublicHealth;
  res.setHeader('X-Health-Cache', 'MISS');
  res.status(200).json(payload);
}

export async function getAdminHealthDiagnostics(
  req: AuthenticatedRequest,
  res: Response
): Promise<void> {
  if (!req.authUser || req.authUser.role !== 'admin') {
    res.status(403).json({
      success: false,
      error: 'Forbidden: administrator access required.',
    });
    return;
  }

  const {mongoReport, cloudinaryReport, mailerReport, diagnostics} =
    await gatherServiceChecks();

  const dbState = toPublicMongoState(mongoReport.status);
  const storageState = toPublicDependencyState(cloudinaryReport.status);
  const emailState = toPublicDependencyState(mailerReport.status);

  const allReady =
    dbState === 'ready' &&
    storageState === 'ready' &&
    emailState === 'ready' &&
    diagnostics.jwtSecretConfigured &&
    diagnostics.adminBootstrapKeyConfigured;

  const overallStatus: PublicServiceState = allReady
    ? 'ready'
    : dbState === 'unavailable' && storageState === 'unavailable' && emailState === 'unavailable'
      ? 'unavailable'
      : 'degraded';

  res.status(200).json({
    success: true,
    platform: 'VOLUNTEERLY',
    timestamp: new Date().toISOString(),
    overallStatus,
    services: {
      mongodb: {
        status: dbState,
        detail:
          mongoReport.status === 'connected'
            ? 'Connected to MongoDB Atlas.'
            : mongoReport.status === 'connecting'
              ? 'Connecting to MongoDB Atlas.'
              : sanitizeLogText(mongoReport.message),
      },
      cloudinary: {
        status: storageState,
        accessMode: cloudinaryReport.accessMode,
        detail:
          cloudinaryReport.status === 'verified'
            ? 'Private Cloudinary storage verified.'
            : sanitizeLogText(cloudinaryReport.message),
      },
      mailer: {
        status: emailState,
        provider: mailerReport.provider,
        configured: mailerReport.configured,
        gmailConfigured: mailerReport.gmailConfigured,
        resendConfigured: mailerReport.resendConfigured,
        ...(mailerReport.provider === 'gmail_api'
          ? {accessTokenVerified: Boolean(mailerReport.accessTokenObtained)}
          : {}),
        detail: sanitizeLogText(mailerReport.message),
      },
      dataGovInMca: {
        status: diagnostics.dataGovInMcaConfigured ? 'ready' : 'unavailable',
      },
    },
    configuration: {
      mongoConfigured: diagnostics.mongoConfigured,
      jwtSecretConfigured: diagnostics.jwtSecretConfigured,
      adminBootstrapKeyConfigured: diagnostics.adminBootstrapKeyConfigured,
      cloudinaryConfigured: diagnostics.cloudinaryConfigured,
      gmailConfigured: diagnostics.gmailConfigured,
      resendConfigured: diagnostics.resendConfigured,
      mailerConfigured: diagnostics.mailerConfigured,
      dataGovInMcaConfigured: diagnostics.dataGovInMcaConfigured,
    },
  });
}
