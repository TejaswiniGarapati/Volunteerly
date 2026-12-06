import type {NextFunction, Request, Response} from 'express';
import helmet from 'helmet';
import {env} from '../config/env.ts';
import {SESSION_COOKIE_NAME} from './auth.ts';

const STATE_CHANGING_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

function parseCanonicalOrigin(raw: string): string | null {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (parsed.username || parsed.password) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

const DEFAULT_ALLOWED_FRONTEND_ORIGINS = new Set([
  'https://volunteerly-sand.vercel.app',
]);

function getConfiguredAllowedOrigins(): Set<string> {
  const origins = new Set<string>(DEFAULT_ALLOWED_FRONTEND_ORIGINS);
  const appOrigin = parseCanonicalOrigin(env.appUrl);
  if (appOrigin) {
    origins.add(appOrigin);
  }
  const extraRaw = process.env.CORS_ALLOWED_ORIGINS || '';
  for (const part of extraRaw.split(',')) {
    const parsed = parseCanonicalOrigin(part);
    if (parsed) {
      origins.add(parsed);
    }
  }
  return origins;
}

export function isAllowedOrigin(origin: string, req?: Request): boolean {
  const normalizedOrigin = parseCanonicalOrigin(origin);
  if (!normalizedOrigin) return false;

  if (getConfiguredAllowedOrigins().has(normalizedOrigin)) {
    return true;
  }

  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(normalizedOrigin)) {
    return true;
  }
  if (/^https:\/\/ais-(dev|pre)-[a-z0-9-]+\.[a-z0-9-]+\.run\.app$/.test(normalizedOrigin)) {
    return true;
  }

  // Only match the direct Host header (never arbitrary client X-Forwarded-Host)
  // paired with the protocol resolved by Express trust proxy.
  if (req) {
    const hostHeader = req.get('host')?.trim();
    if (hostHeader && /^[a-z0-9.-]+(:\d+)?$/i.test(hostHeader)) {
      const protocol = req.protocol === 'https' ? 'https' : 'http';
      if (normalizedOrigin === `${protocol}://${hostHeader}`) {
        return true;
      }
    }
  }

  return false;
}

export function createSecurityHeadersMiddleware() {
  const isProduction = (process.env.NODE_ENV || env.nodeEnv) === 'production';

  return helmet({
    xFrameOptions: false,
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: {policy: 'same-site'},
    referrerPolicy: {policy: 'strict-origin-when-cross-origin'},
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: isProduction ? ["'self'"] : ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        imgSrc: ["'self'", 'data:', 'blob:'],
        frameSrc: ["'self'", 'blob:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: [
          "'self'",
          'https://aistudio.google.com',
          'https://*.usercontent.goog',
          'https://*.run.app',
        ],
      },
    },
  });
}

export function csrfOriginGuard(req: Request, res: Response, next: NextFunction): void {
  if (!STATE_CHANGING_METHODS.has(req.method.toUpperCase())) {
    next();
    return;
  }

  const originHeader = req.headers.origin;
  if (typeof originHeader === 'string' && originHeader.trim()) {
    if (!isAllowedOrigin(originHeader.trim(), req)) {
      res.status(403).json({
        success: false,
        code: 'CSRF_ORIGIN_DENIED',
        error: 'Cross-origin state-changing request rejected.',
      });
      return;
    }
    next();
    return;
  }

  const refererHeader = req.headers.referer;
  if (typeof refererHeader === 'string' && refererHeader.trim()) {
    try {
      const refOrigin = new URL(refererHeader.trim()).origin;
      if (!isAllowedOrigin(refOrigin, req)) {
        res.status(403).json({
          success: false,
          code: 'CSRF_ORIGIN_DENIED',
          error: 'Cross-origin referer on state-changing request rejected.',
        });
        return;
      }
      next();
      return;
    } catch {
      res.status(403).json({
        success: false,
        code: 'CSRF_ORIGIN_DENIED',
        error: 'Invalid referer header on state-changing request.',
      });
      return;
    }
  }

  const hasSessionCookie = Boolean(req.cookies?.[SESSION_COOKIE_NAME]);
  const hasBearerAuth =
    typeof req.headers.authorization === 'string' &&
    req.headers.authorization.startsWith('Bearer ');

  if (hasSessionCookie && !hasBearerAuth) {
    if (req.get('sec-fetch-site') === 'same-origin') {
      next();
      return;
    }
    res.status(403).json({
      success: false,
      code: 'CSRF_ORIGIN_REQUIRED',
      error:
        'State-changing cookie-authenticated requests require a valid same-origin header.',
    });
    return;
  }

  next();
}
