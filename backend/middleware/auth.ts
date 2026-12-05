import type {NextFunction, Request, Response} from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import {requireJwtSecret} from '../config/env.ts';
import {User, type IUser, type UserRole} from '../models/User.ts';

export type JwtSessionScope = 'full' | 'password_change_only';

export interface AuthTokenPayload {
  userId: string;
  role: UserRole;
  scope: JwtSessionScope;
  tokenVersion?: number;
}

export interface AuthenticatedRequest extends Request {
  authUser?: IUser;
  authScope?: JwtSessionScope;
}

export const SESSION_COOKIE_NAME = 'volunteerly_session';

export function signSessionToken(payload: AuthTokenPayload): string {
  const secret = requireJwtSecret();
  const expiresIn = payload.scope === 'password_change_only' ? '15m' : '8h';
  return jwt.sign(
    {
      ...payload,
      tokenVersion: Number(payload.tokenVersion ?? 0),
    },
    secret,
    {expiresIn}
  );
}

export function setSessionCookie(
  res: Response,
  token: string,
  scope: JwtSessionScope
): void {
  const maxAge = scope === 'password_change_only' ? 15 * 60 * 1000 : 8 * 60 * 60 * 1000;
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    maxAge,
    path: '/',
  });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    path: '/',
  });
}

export function requireDatabaseReady(
  _req: Request,
  res: Response,
  next: NextFunction
): void {
  if (mongoose.connection.readyState !== 1) {
    res.status(503).json({
      success: false,
      error:
        'MongoDB Atlas is not connected. Verify MONGODB_URI in server environment secrets before performing database operations.',
    });
    return;
  }
  next();
}

export function extractToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return bearer;
  }
  const cookieToken = req.cookies?.[SESSION_COOKIE_NAME];
  if (typeof cookieToken === 'string' && cookieToken.trim()) {
    return cookieToken.trim();
  }
  return null;
}

async function authenticateRequest(
  req: AuthenticatedRequest,
  res: Response,
  allowPendingPasswordChange: boolean
): Promise<boolean> {
  if (mongoose.connection.readyState !== 1) {
    res.status(503).json({
      success: false,
      error: 'MongoDB Atlas is not connected.',
    });
    return false;
  }

  let secret: string;
  try {
    secret = requireJwtSecret();
  } catch (err) {
    res.status(503).json({
      success: false,
      error: err instanceof Error ? err.message : 'JWT_SECRET is not configured.',
    });
    return false;
  }

  const token = extractToken(req);
  if (!token) {
    res.status(401).json({
      success: false,
      error: 'Authentication required. Please sign in.',
    });
    return false;
  }

  let decoded: AuthTokenPayload;
  try {
    decoded = jwt.verify(token, secret) as AuthTokenPayload;
  } catch {
    res.status(401).json({
      success: false,
      error: 'Invalid or expired authentication session. Please sign in again.',
    });
    return false;
  }

  if (!decoded?.userId || !decoded?.scope) {
    res.status(401).json({
      success: false,
      error: 'Malformed authentication token.',
    });
    return false;
  }

  if (!allowPendingPasswordChange && decoded.scope !== 'full') {
    res.status(403).json({
      success: false,
      code: 'PASSWORD_CHANGE_REQUIRED',
      error: 'You must complete your first-login password change before accessing platform features.',
    });
    return false;
  }

  const user = await User.findById(decoded.userId);
  if (!user) {
    res.status(401).json({
      success: false,
      error: 'User account no longer exists.',
    });
    return false;
  }

  const tokenVersion = Number(decoded.tokenVersion ?? 0);
  const userTokenVersion = Number(user.tokenVersion ?? 0);
  if (tokenVersion !== userTokenVersion) {
    res.status(401).json({
      success: false,
      error: 'Session has been invalidated. Please sign in again.',
    });
    return false;
  }

  if (user.status !== 'approved') {
    res.status(403).json({
      success: false,
      error: `Access denied. Account status is '${user.status}'.`,
    });
    return false;
  }

  if (!allowPendingPasswordChange && user.mustChangePassword) {
    res.status(403).json({
      success: false,
      code: 'PASSWORD_CHANGE_REQUIRED',
      error: 'Mandatory password change is required before accessing platform features.',
    });
    return false;
  }

  req.authUser = user;
  req.authScope = decoded.scope;
  return true;
}

export async function requireAuthAllowPasswordChange(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const ok = await authenticateRequest(req, res, true);
    if (ok) next();
  } catch (err) {
    next(err);
  }
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const ok = await authenticateRequest(req, res, false);
    if (ok) next();
  } catch (err) {
    next(err);
  }
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({success: false, error: 'Authentication required.'});
      return;
    }
    if (!allowedRoles.includes(req.authUser.role)) {
      res.status(403).json({
        success: false,
        error: `Forbidden: requires role ${allowedRoles.join(' or ')}.`,
      });
      return;
    }
    next();
  };
}
