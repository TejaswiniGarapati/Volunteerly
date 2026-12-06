import type {NextFunction, Request, Response} from 'express';
import mongoose from 'mongoose';
import multer from 'multer';
import {env, getCertificateSigningSecretEnv} from '../config/env.ts';

function collectConfiguredSecrets(): string[] {
  const candidates = [
    env.mongoUri,
    env.demoMongoUri,
    env.jwtSecret,
    getCertificateSigningSecretEnv(),
    env.adminBootstrapKey,
    env.cloudinary.apiSecret,
    env.cloudinary.apiKey,
    env.resend.apiKey,
    process.env.RESEND_API_KEY?.trim() || '',
    env.gmail.clientSecret,
    process.env.GMAIL_CLIENT_SECRET?.trim() || '',
    env.gmail.refreshToken,
    process.env.GMAIL_REFRESH_TOKEN?.trim() || '',
    env.gmailOAuthSetup.secret,
    process.env.GMAIL_OAUTH_SETUP_SECRET?.trim() || '',
    env.dataGovIn.apiKey,
  ];
  return [...new Set(candidates)]
    .filter((value) => typeof value === 'string' && value.length >= 4)
    .sort((a, b) => b.length - a.length);
}

export function sanitizeLogText(raw: string): string {
  if (!raw) return '';
  let sanitized = raw;

  for (const secret of collectConfiguredSecrets()) {
    if (sanitized.includes(secret)) {
      sanitized = sanitized.split(secret).join('[REDACTED]');
    }
  }

  sanitized = sanitized
    .replace(/mongodb(\+srv)?:\/\/[^\s'"`]+/gi, 'mongodb$1://[REDACTED]')
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^:\s/@'"]+:[^@\s/'"]+@/gi, '$1[REDACTED]@')
    .replace(/Bearer\s+[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+/gi, 'Bearer [REDACTED]')
    .replace(/\beyJ[A-Za-z0-9\-_]{8,}\.[A-Za-z0-9\-_]{8,}\.[A-Za-z0-9\-_]{8,}\b/g, '[REDACTED_JWT]')
    .replace(/\bya29\.[A-Za-z0-9\-_.]{10,}/g, '[REDACTED_GOOGLE_TOKEN]')
    .replace(/\b1\/\/[A-Za-z0-9\-_]{10,}/g, '[REDACTED_GOOGLE_REFRESH_TOKEN]')
    .replace(
      /\b(password|passwd|pass|secret|token|client[_-]?secret|refresh[_-]?token|access[_-]?token|authorization|x-api-key|api[_-]?key|smtp[_-]?(?:user|pass))\s*[:=]\s*[^\s,;'"`]+/gi,
      '$1=[REDACTED]'
    );

  return sanitized;
}

export function sanitizeStartupError(err: unknown): string {
  if (err instanceof Error) {
    return `${err.name}: ${sanitizeLogText(err.message)}`;
  }
  return sanitizeLogText(String(err));
}

export function notFoundApiHandler(req: Request, res: Response): void {
  res.status(404).json({
    success: false,
    error: `API endpoint not found: ${req.method} ${req.originalUrl}`,
  });
}

export function createGlobalErrorHandler(options?: {isProduction?: () => boolean}) {
  const checkProduction =
    options?.isProduction ??
    (() => (process.env.NODE_ENV || env.nodeEnv) === 'production');

  return function globalErrorHandler(
    err: unknown,
    req: Request,
    res: Response,
    _next: NextFunction
  ): void {
    if (err instanceof multer.MulterError) {
      const message =
        err.code === 'LIMIT_FILE_SIZE'
          ? req.originalUrl.includes('/mca-datasets')
            ? 'Uploaded dataset file exceeds the 25 MB limit.'
            : 'Uploaded file exceeds the 5 MB limit.'
          : err.code === 'LIMIT_FILE_COUNT'
            ? 'Too many files uploaded in a single request.'
            : err.message;
      res.status(400).json({success: false, error: message});
      return;
    }

    if (err instanceof mongoose.Error.ValidationError) {
      const messages = Object.values(err.errors)
        .map((e) => e.message)
        .filter(Boolean);
      res.status(400).json({
        success: false,
        error: messages.join(' ') || 'Validation failed.',
      });
      return;
    }

    if (err instanceof mongoose.Error.CastError) {
      res.status(400).json({
        success: false,
        error: `Invalid ${err.path || 'parameter'} format.`,
      });
      return;
    }

    const isProduction = checkProduction();

    if (err instanceof Error) {
      const statusCode =
        'statusCode' in err && typeof (err as {statusCode?: number}).statusCode === 'number'
          ? (err as {statusCode: number}).statusCode
          : 500;

      if (statusCode >= 500) {
        const safeLogMessage = sanitizeLogText(err.message);
        console.error(
          `[VOLUNTEERLY] ${req.method} ${req.originalUrl} -> ${statusCode}: ${err.name}: ${safeLogMessage}`
        );
      }

      if (isProduction && statusCode >= 500 && statusCode !== 503) {
        res.status(statusCode).json({
          success: false,
          error: 'Internal server error. Please try again later.',
        });
        return;
      }

      res.status(statusCode).json({
        success: false,
        error: sanitizeLogText(err.message) || 'Internal server error',
      });
      return;
    }

    console.error(
      `[VOLUNTEERLY] ${req.method} ${req.originalUrl} -> 500: Non-Error thrown`
    );
    res.status(500).json({
      success: false,
      error: isProduction
        ? 'Internal server error. Please try again later.'
        : 'Unexpected server error occurred.',
    });
  };
}

export const globalErrorHandler = createGlobalErrorHandler();
