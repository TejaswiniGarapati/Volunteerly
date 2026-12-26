import rateLimit, {type RateLimitRequestHandler} from 'express-rate-limit';

export interface AuthRateLimitOverrides {
  windowMs?: number;
  adminBootstrapMax?: number;
  loginMax?: number;
  registrationMax?: number;
  resubmitMax?: number;
}

function createJsonRateLimiter(options: {
  windowMs: number;
  limit: number;
  message: string;
  skipSuccessfulRequests?: boolean;
}): RateLimitRequestHandler {
  return rateLimit({
    windowMs: options.windowMs,
    limit: options.limit,
    skipSuccessfulRequests: options.skipSuccessfulRequests ?? false,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({
        success: false,
        code: 'RATE_LIMIT_EXCEEDED',
        error: options.message,
      });
    },
  });
}

export function createAuthRateLimiters(overrides: AuthRateLimitOverrides = {}) {
  const windowMs = overrides.windowMs ?? 15 * 60 * 1000;

  return {
    adminBootstrapLimiter: createJsonRateLimiter({
      windowMs,
      limit: overrides.adminBootstrapMax ?? 5,
      message:
        'Too many administrator bootstrap attempts from this IP. Please try again later.',
    }),
    loginLimiter: createJsonRateLimiter({
      windowMs,
      limit: overrides.loginMax ?? 10,
      skipSuccessfulRequests: true,
      message:
        'Too many failed sign-in attempts from this IP. Please wait 15 minutes before trying again.',
    }),
    registerStudentLimiter: createJsonRateLimiter({
      windowMs,
      limit: overrides.registrationMax ?? 20,
      message:
        'Too many student registration requests from this IP. Please try again later.',
    }),
    registerNgoLimiter: createJsonRateLimiter({
      windowMs,
      limit: overrides.registrationMax ?? 20,
      message:
        'Too many NGO registration requests from this IP. Please try again later.',
    }),
    resubmitDocsLimiter: createJsonRateLimiter({
      windowMs,
      limit: overrides.resubmitMax ?? 20,
      message:
        'Too many document resubmission requests from this IP. Please try again later.',
    }),
  };
}

export function createCertificateVerifyLimiter(overrides: {
  windowMs?: number;
  limit?: number;
} = {}): RateLimitRequestHandler {
  return createJsonRateLimiter({
    windowMs: overrides.windowMs ?? 15 * 60 * 1000,
    limit: overrides.limit ?? 30,
    message:
      'Too many certificate verification requests from this IP. Please try again later.',
  });
}

export function createHealthCheckLimiter(overrides: {
  windowMs?: number;
  limit?: number;
} = {}): RateLimitRequestHandler {
  return createJsonRateLimiter({
    windowMs: overrides.windowMs ?? 60 * 1000,
    limit: overrides.limit ?? 30,
    message:
      'Too many health check requests from this IP. Please try again shortly.',
  });
}

export function createGmailOAuthSetupLimiter(overrides: {
  windowMs?: number;
  limit?: number;
} = {}): RateLimitRequestHandler {
  return createJsonRateLimiter({
    windowMs: overrides.windowMs ?? 15 * 60 * 1000,
    limit: overrides.limit ?? 30,
    message:
      'Too many Gmail OAuth setup attempts from this IP. Please try again later.',
  });
}

export function createAdminTestEmailLimiter(overrides: {
  windowMs?: number;
  limit?: number;
} = {}): RateLimitRequestHandler {
  return createJsonRateLimiter({
    windowMs: overrides.windowMs ?? 15 * 60 * 1000,
    limit: overrides.limit ?? 5,
    message:
      'Too many admin test email requests from this IP. Please try again later.',
  });
}

export function createPreferenceUpdateLimiter(overrides: {
  windowMs?: number;
  limit?: number;
} = {}): RateLimitRequestHandler {
  return createJsonRateLimiter({
    windowMs: overrides.windowMs ?? 15 * 60 * 1000,
    limit: overrides.limit ?? 30,
    message:
      'Too many preference update requests from this IP. Please try again later.',
  });
}

export function createInvitationResponseLimiter(overrides: {
  windowMs?: number;
  limit?: number;
} = {}): RateLimitRequestHandler {
  return createJsonRateLimiter({
    windowMs: overrides.windowMs ?? 15 * 60 * 1000,
    limit: overrides.limit ?? 30,
    message:
      'Too many invitation response requests from this IP. Please try again later.',
  });
}

export function createShortageInviteLimiter(overrides: {
  windowMs?: number;
  limit?: number;
} = {}): RateLimitRequestHandler {
  return createJsonRateLimiter({
    windowMs: overrides.windowMs ?? 15 * 60 * 1000,
    limit: overrides.limit ?? 10,
    message:
      'Too many shortage recruitment invitation requests from this IP. Please try again later.',
  });
}

export function createAdminNotificationActionLimiter(overrides: {
  windowMs?: number;
  limit?: number;
} = {}): RateLimitRequestHandler {
  return createJsonRateLimiter({
    windowMs: overrides.windowMs ?? 15 * 60 * 1000,
    limit: overrides.limit ?? 15,
    message:
      'Too many notification queue action requests from this IP. Please try again later.',
  });
}

export const {
  adminBootstrapLimiter,
  loginLimiter,
  registerStudentLimiter,
  registerNgoLimiter,
  resubmitDocsLimiter,
} = createAuthRateLimiters();

export const certificateVerifyLimiter = createCertificateVerifyLimiter();
export const healthCheckLimiter = createHealthCheckLimiter();
export const gmailOAuthSetupLimiter = createGmailOAuthSetupLimiter();
export const adminTestEmailLimiter = createAdminTestEmailLimiter();
export const preferenceUpdateLimiter = createPreferenceUpdateLimiter();
export const invitationResponseLimiter = createInvitationResponseLimiter();
export const shortageInviteLimiter = createShortageInviteLimiter();
export const adminNotificationActionLimiter = createAdminNotificationActionLimiter();
