import crypto from 'crypto';
import type {Request, Response} from 'express';
import {google} from 'googleapis';
import {env} from '../config/env.ts';
import {GMAIL_SEND_SCOPE} from '../config/mailer.ts';
import {sanitizeLogText} from '../middleware/errorHandler.ts';
import {timingSafeCompare} from '../utils/credentials.ts';

export const GMAIL_OAUTH_COOKIE_NAME = 'volunteerly_gmail_oauth_binding';
const OAUTH_SCOPES = [GMAIL_SEND_SCOPE, 'openid', 'email'];
const STATE_TTL_MS = 10 * 60 * 1000;
const HANDOFF_TTL_MS = 5 * 60 * 1000;
const MIN_SETUP_SECRET_LENGTH = 24;
const MAX_PENDING_ENTRIES = 10;

export interface CloudOAuthClientLike {
  generateAuthUrl(opts: {
    access_type: string;
    prompt: string;
    include_granted_scopes?: boolean;
    scope: string[];
    login_hint?: string;
    state: string;
  }): string;
  getToken(code: string): Promise<{
    tokens: {
      access_token?: string | null;
      refresh_token?: string | null;
      id_token?: string | null;
      scope?: string | null;
    };
  }>;
  verifyIdToken(opts: {idToken: string; audience: string}): Promise<{
    getPayload(): {email?: string; email_verified?: boolean} | undefined;
  }>;
  getTokenInfo(accessToken: string): Promise<{
    email?: string;
    scopes?: string[];
  }>;
}

export const gmailOAuthSetupTransport = {
  createOAuthClient(params: {
    clientId: string;
    clientSecret: string;
    redirectUri: string;
  }): CloudOAuthClientLike {
    return new google.auth.OAuth2(
      params.clientId,
      params.clientSecret,
      params.redirectUri
    ) as unknown as CloudOAuthClientLike;
  },
};

interface PendingOAuthState {
  bindingHash: string;
  expectedEmail: string;
  expiresAt: number;
}

interface PendingTokenHandoff {
  ciphertext: string;
  iv: string;
  authTag: string;
  salt: string;
  bindingHash: string;
  verifiedEmail: string;
  expiresAt: number;
}

const pendingOAuthStates = new Map<string, PendingOAuthState>();
const pendingTokenHandoffs = new Map<string, PendingTokenHandoff>();
let oneTimeSetupConsumed = false;

export function resetGmailOAuthSetupStateForTests(): void {
  pendingOAuthStates.clear();
  pendingTokenHandoffs.clear();
  oneTimeSetupConsumed = false;
}

function pruneExpiredEntries(): void {
  const now = Date.now();
  for (const [key, entry] of pendingOAuthStates.entries()) {
    if (entry.expiresAt <= now) {
      pendingOAuthStates.delete(key);
    }
  }
  for (const [key, entry] of pendingTokenHandoffs.entries()) {
    if (entry.expiresAt <= now) {
      pendingTokenHandoffs.delete(key);
    }
  }
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function deriveEncryptionKey(secret: string, saltHex: string): Buffer {
  return crypto
    .createHash('sha256')
    .update(`${secret}:${saltHex}`, 'utf8')
    .digest();
}

function encryptRefreshToken(refreshToken: string, secret: string): {
  ciphertext: string;
  iv: string;
  authTag: string;
  salt: string;
} {
  const salt = crypto.randomBytes(16).toString('hex');
  const key = deriveEncryptionKey(secret, salt);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(refreshToken, 'utf8'),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  return {
    ciphertext: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    salt,
  };
}

function decryptRefreshToken(
  handoff: PendingTokenHandoff,
  secret: string
): string {
  const key = deriveEncryptionKey(secret, handoff.salt);
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(handoff.iv, 'base64')
  );
  decipher.setAuthTag(Buffer.from(handoff.authTag, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(handoff.ciphertext, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

function setNoStoreHeaders(res: Response): void {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('X-Robots-Tag', 'none');
}

function setBindingCookie(
  req: Request,
  res: Response,
  value: string,
  maxAgeMs: number
): void {
  const isHttps = req.protocol === 'https' || env.nodeEnv === 'production';
  res.cookie(GMAIL_OAUTH_COOKIE_NAME, value, {
    httpOnly: true,
    secure: isHttps,
    sameSite: 'lax',
    path: '/api/auth/google',
    maxAge: maxAgeMs,
  });
}

function clearBindingCookie(req: Request, res: Response): void {
  const isHttps = req.protocol === 'https' || env.nodeEnv === 'production';
  res.clearCookie(GMAIL_OAUTH_COOKIE_NAME, {
    httpOnly: true,
    secure: isHttps,
    sameSite: 'lax',
    path: '/api/auth/google',
  });
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderHtmlPage(params: {
  title: string;
  heading: string;
  bodyHtml: string;
}): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(params.title)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #f8faf8; color: #1a241f; margin: 0; padding: 32px 16px; }
    .card { max-width: 620px; margin: 0 auto; background: #ffffff; border: 1px solid #d9e2dc; border-radius: 12px; padding: 28px; }
    h1 { font-size: 20px; margin: 0 0 12px; }
    p, li { font-size: 14px; line-height: 1.55; color: #44544c; }
    label { display: block; font-size: 13px; font-weight: 600; margin: 16px 0 6px; }
    input[type="password"] { width: 100%; box-sizing: border-box; padding: 10px 12px; border: 1px solid #c5d1ca; border-radius: 8px; font-size: 14px; }
    button, .btn { display: inline-block; margin-top: 16px; padding: 10px 16px; background: #2f5e4e; color: #ffffff; border: none; border-radius: 8px; font-size: 14px; font-weight: 600; cursor: pointer; text-decoration: none; }
    pre { background: #f2f5f3; border: 1px solid #d9e2dc; border-radius: 8px; padding: 12px; overflow-x: auto; font-size: 13px; word-break: break-all; white-space: pre-wrap; color: #111827; }
    code { font-family: ui-monospace, SFMono-Regular, monospace; font-size: 12px; background: #f2f5f3; padding: 2px 6px; border-radius: 4px; }
    .warn { background: #fffbeb; border: 1px solid #fde68a; border-radius: 8px; padding: 12px; margin-top: 16px; color: #92400e; font-size: 13px; }
  </style>
</head>
<body>
  <main class="card">
    <h1>${escapeHtml(params.heading)}</h1>
    ${params.bodyHtml}
  </main>
</body>
</html>`;
}

function sendErrorResponse(
  req: Request,
  res: Response,
  statusCode: number,
  message: string
): void {
  setNoStoreHeaders(res);
  if (req.headers.accept?.includes('application/json') && !req.headers.accept?.includes('text/html')) {
    res.status(statusCode).json({success: false, error: message});
    return;
  }
  res
    .status(statusCode)
    .type('html')
    .send(
      renderHtmlPage({
        title: 'VOLUNTEERLY Gmail OAuth Setup',
        heading: 'Gmail OAuth Authorization Unavailable',
        bodyHtml: `<p>${escapeHtml(message)}</p>`,
      })
    );
}

function validateSetupEnvironment(req: Request, res: Response): {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  senderEmail: string;
  setupSecret: string;
} | null {
  setNoStoreHeaders(res);

  if (!env.gmailOAuthSetup.enabled || oneTimeSetupConsumed) {
    sendErrorResponse(
      req,
      res,
      404,
      'Temporary Gmail OAuth authorization route is disabled.'
    );
    return null;
  }

  const setupSecret = env.gmailOAuthSetup.secret;
  if (!setupSecret || setupSecret.length < MIN_SETUP_SECRET_LENGTH) {
    sendErrorResponse(
      req,
      res,
      503,
      `GMAIL_OAUTH_SETUP_SECRET (minimum ${MIN_SETUP_SECRET_LENGTH} characters) is not configured on the server.`
    );
    return null;
  }

  const {clientId, clientSecret, redirectUri, senderEmail} = env.gmail;
  if (!clientId || !clientSecret || !redirectUri || !senderEmail) {
    sendErrorResponse(
      req,
      res,
      503,
      'GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REDIRECT_URI, and GMAIL_SENDER_EMAIL must be configured on the server before starting OAuth authorization.'
    );
    return null;
  }

  let parsedRedirect: URL;
  try {
    parsedRedirect = new URL(redirectUri);
  } catch {
    sendErrorResponse(req, res, 503, 'GMAIL_REDIRECT_URI is not a valid URL.');
    return null;
  }

  if (
    (parsedRedirect.protocol !== 'https:' && parsedRedirect.protocol !== 'http:') ||
    !parsedRedirect.pathname.endsWith('/api/auth/google/callback')
  ) {
    sendErrorResponse(
      req,
      res,
      503,
      'GMAIL_REDIRECT_URI must target /api/auth/google/callback.'
    );
    return null;
  }

  return {
    clientId,
    clientSecret,
    redirectUri: parsedRedirect.toString(),
    senderEmail: senderEmail.trim().toLowerCase(),
    setupSecret,
  };
}

function extractProvidedSetupSecret(req: Request): string {
  const headerSecret = req.get('x-gmail-setup-secret')?.trim();
  if (headerSecret) {
    return headerSecret;
  }
  const bodySecret =
    typeof req.body?.setupSecret === 'string' ? req.body.setupSecret.trim() : '';
  return bodySecret;
}

export async function renderGmailOAuthSetupPage(
  req: Request,
  res: Response
): Promise<void> {
  const cfg = validateSetupEnvironment(req, res);
  if (!cfg) return;

  res
    .status(200)
    .type('html')
    .send(
      renderHtmlPage({
        title: 'VOLUNTEERLY Gmail OAuth Setup',
        heading: 'Authorize Gmail API Sender',
        bodyHtml: `<p>Authorize <code>${escapeHtml(cfg.senderEmail)}</code> for send-only Gmail API access (<code>${escapeHtml(GMAIL_SEND_SCOPE)}</code>).</p>
<p>Registered callback URI: <code>${escapeHtml(cfg.redirectUri)}</code></p>
<form method="POST" action="/api/auth/google/start">
  <label for="setupSecret">One-Time Setup Authorization Secret</label>
  <input id="setupSecret" name="setupSecret" type="password" required autocomplete="off" placeholder="Enter GMAIL_OAUTH_SETUP_SECRET" />
  <button type="submit">Continue to Google Consent Screen</button>
</form>`,
      })
    );
}

export async function startGmailOAuthSetup(
  req: Request,
  res: Response
): Promise<void> {
  const cfg = validateSetupEnvironment(req, res);
  if (!cfg) return;

  const providedSecret = extractProvidedSetupSecret(req);
  if (!providedSecret || !timingSafeCompare(providedSecret, cfg.setupSecret)) {
    sendErrorResponse(req, res, 403, 'Invalid Gmail OAuth setup authorization secret.');
    return;
  }

  pruneExpiredEntries();
  if (pendingOAuthStates.size >= MAX_PENDING_ENTRIES) {
    pendingOAuthStates.clear();
  }

  const state = crypto.randomBytes(24).toString('hex');
  const bindingToken = crypto.randomBytes(24).toString('hex');
  pendingOAuthStates.set(state, {
    bindingHash: sha256Hex(bindingToken),
    expectedEmail: cfg.senderEmail,
    expiresAt: Date.now() + STATE_TTL_MS,
  });

  setBindingCookie(req, res, bindingToken, STATE_TTL_MS);

  const oauth2Client = gmailOAuthSetupTransport.createOAuthClient({
    clientId: cfg.clientId,
    clientSecret: cfg.clientSecret,
    redirectUri: cfg.redirectUri,
  });

  const authorizationUrl = oauth2Client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: false,
    scope: OAUTH_SCOPES,
    login_hint: cfg.senderEmail,
    state,
  });

  if (
    req.headers.accept?.includes('application/json') &&
    !req.headers.accept?.includes('text/html')
  ) {
    res.status(200).json({
      success: true,
      authorizationUrl,
    });
    return;
  }

  // Respond with 200 OK on 'self' instead of a 302 redirect to accounts.google.com:
  // CSP Level 3 enforces `form-action 'self'` across form redirect chains, so a 302
  // to Google during POST form submission is blocked by browsers.
  res
    .status(200)
    .type('html')
    .send(
      renderHtmlPage({
        title: 'VOLUNTEERLY Gmail OAuth Consent',
        heading: 'Secret Verified — Continue to Google',
        bodyHtml: `<p>Your one-time setup secret was verified and your browser session cookie has been bound for <code>${escapeHtml(cfg.senderEmail)}</code>.</p>
<p>Click the button below to open Google's OAuth consent screen and grant send-only permission (<code>${escapeHtml(GMAIL_SEND_SCOPE)}</code>):</p>
<p><a class="btn" rel="noopener noreferrer" href="${escapeHtml(authorizationUrl)}">Proceed to Google Consent Screen</a></p>`,
      })
    );
}

export async function handleGmailOAuthCallback(
  req: Request,
  res: Response
): Promise<void> {
  const cfg = validateSetupEnvironment(req, res);
  if (!cfg) return;

  pruneExpiredEntries();

  const oauthError =
    typeof req.query.error === 'string' ? req.query.error.trim() : '';
  if (oauthError) {
    clearBindingCookie(req, res);
    sendErrorResponse(
      req,
      res,
      400,
      `Google OAuth authorization was cancelled or denied (${sanitizeLogText(oauthError)}).`
    );
    return;
  }

  const stateParam =
    typeof req.query.state === 'string' ? req.query.state.trim() : '';
  const codeParam =
    typeof req.query.code === 'string' ? req.query.code.trim() : '';
  const cookieBinding =
    typeof req.cookies?.[GMAIL_OAUTH_COOKIE_NAME] === 'string'
      ? req.cookies[GMAIL_OAUTH_COOKIE_NAME].trim()
      : '';

  const stateEntry = stateParam ? pendingOAuthStates.get(stateParam) : undefined;
  if (stateParam) {
    pendingOAuthStates.delete(stateParam);
  }

  if (
    !stateEntry ||
    stateEntry.expiresAt <= Date.now() ||
    !cookieBinding ||
    !timingSafeCompare(sha256Hex(cookieBinding), stateEntry.bindingHash)
  ) {
    clearBindingCookie(req, res);
    sendErrorResponse(
      req,
      res,
      403,
      'Invalid, expired, or mismatched OAuth state or browser session.'
    );
    return;
  }

  if (!codeParam) {
    clearBindingCookie(req, res);
    sendErrorResponse(req, res, 400, 'Missing authorization code from Google.');
    return;
  }

  const oauth2Client = gmailOAuthSetupTransport.createOAuthClient({
    clientId: cfg.clientId,
    clientSecret: cfg.clientSecret,
    redirectUri: cfg.redirectUri,
  });

  try {
    const {tokens} = await oauth2Client.getToken(codeParam);
    const refreshToken = tokens.refresh_token?.trim() || '';
    if (!refreshToken) {
      clearBindingCookie(req, res);
      sendErrorResponse(
        req,
        res,
        400,
        'Google did not return a refresh token. Revoke prior app permissions at myaccount.google.com/permissions and retry authorization.'
      );
      return;
    }

    let verifiedEmail = '';
    let emailVerified = false;
    if (tokens.id_token) {
      const ticket = await oauth2Client.verifyIdToken({
        idToken: tokens.id_token,
        audience: cfg.clientId,
      });
      const payload = ticket.getPayload();
      verifiedEmail = (payload?.email || '').trim().toLowerCase();
      emailVerified = Boolean(payload?.email_verified);
    }

    let tokenInfoScopes: string[] = [];
    if (tokens.access_token) {
      const tokenInfo = await oauth2Client.getTokenInfo(tokens.access_token);
      if (!verifiedEmail && tokenInfo.email) {
        verifiedEmail = tokenInfo.email.trim().toLowerCase();
        emailVerified = true;
      }
      if (Array.isArray(tokenInfo.scopes)) {
        tokenInfoScopes = tokenInfo.scopes;
      }
    }

    const rawScopes = tokens.scope
      ? tokens.scope.split(/\s+/).filter(Boolean)
      : [];
    const grantedScopes = [...new Set([...rawScopes, ...tokenInfoScopes])];

    if (!grantedScopes.includes(GMAIL_SEND_SCOPE)) {
      clearBindingCookie(req, res);
      sendErrorResponse(
        req,
        res,
        400,
        `Required scope ${GMAIL_SEND_SCOPE} was not granted.`
      );
      return;
    }

    if (
      !verifiedEmail ||
      !emailVerified ||
      verifiedEmail !== stateEntry.expectedEmail
    ) {
      clearBindingCookie(req, res);
      sendErrorResponse(
        req,
        res,
        403,
        `Authorized Google account (${verifiedEmail || 'unknown'}) does not match required sender ${stateEntry.expectedEmail}.`
      );
      return;
    }

    const handoffId = crypto.randomBytes(16).toString('hex');
    const handoffBindingSecret = crypto.randomBytes(24).toString('hex');
    const sealed = encryptRefreshToken(refreshToken, cfg.setupSecret);

    if (pendingTokenHandoffs.size >= MAX_PENDING_ENTRIES) {
      pendingTokenHandoffs.clear();
    }

    pendingTokenHandoffs.set(handoffId, {
      ...sealed,
      bindingHash: sha256Hex(handoffBindingSecret),
      verifiedEmail,
      expiresAt: Date.now() + HANDOFF_TTL_MS,
    });

    setBindingCookie(
      req,
      res,
      `${handoffId}.${handoffBindingSecret}`,
      HANDOFF_TTL_MS
    );

    if (
      req.headers.accept?.includes('application/json') &&
      !req.headers.accept?.includes('text/html')
    ) {
      res.status(200).json({
        success: true,
        verifiedEmail,
        scopeVerified: true,
        message:
          'Account verified. Submit POST /api/auth/google/reveal with your setup secret and session cookie to retrieve the refresh token once.',
      });
      return;
    }

    res
      .status(200)
      .type('html')
      .send(
        renderHtmlPage({
          title: 'VOLUNTEERLY Gmail Account Verified',
          heading: 'Gmail Account Verified',
          bodyHtml: `<p>Verified sender account: <code>${escapeHtml(verifiedEmail)}</code> with send-only scope <code>${escapeHtml(GMAIL_SEND_SCOPE)}</code>.</p>
<p>To prevent exposing credentials in browser URLs or unauthenticated callbacks, enter your one-time setup secret below to display <code>GMAIL_REFRESH_TOKEN</code> once.</p>
<form method="POST" action="/api/auth/google/reveal">
  <label for="setupSecret">One-Time Setup Authorization Secret</label>
  <input id="setupSecret" name="setupSecret" type="password" required autocomplete="off" placeholder="Enter GMAIL_OAUTH_SETUP_SECRET" />
  <button type="submit">Reveal Refresh Token Once</button>
</form>`,
        })
      );
  } catch (err) {
    clearBindingCookie(req, res);
    sendErrorResponse(
      req,
      res,
      400,
      sanitizeLogText(
        err instanceof Error ? err.message : 'OAuth token exchange failed.'
      )
    );
  }
}

export async function revealGmailRefreshTokenOnce(
  req: Request,
  res: Response
): Promise<void> {
  const cfg = validateSetupEnvironment(req, res);
  if (!cfg) return;

  pruneExpiredEntries();

  const providedSecret = extractProvidedSetupSecret(req);
  if (!providedSecret || !timingSafeCompare(providedSecret, cfg.setupSecret)) {
    sendErrorResponse(req, res, 403, 'Invalid Gmail OAuth setup authorization secret.');
    return;
  }

  const cookieBinding =
    typeof req.cookies?.[GMAIL_OAUTH_COOKIE_NAME] === 'string'
      ? req.cookies[GMAIL_OAUTH_COOKIE_NAME].trim()
      : '';
  const dotIdx = cookieBinding.indexOf('.');
  if (dotIdx <= 0) {
    clearBindingCookie(req, res);
    sendErrorResponse(
      req,
      res,
      403,
      'Missing or expired OAuth verification session cookie. Restart authorization.'
    );
    return;
  }

  const handoffId = cookieBinding.slice(0, dotIdx);
  const handoffSecret = cookieBinding.slice(dotIdx + 1);
  const handoff = pendingTokenHandoffs.get(handoffId);

  if (
    !handoff ||
    handoff.expiresAt <= Date.now() ||
    !timingSafeCompare(sha256Hex(handoffSecret), handoff.bindingHash)
  ) {
    pendingTokenHandoffs.delete(handoffId);
    clearBindingCookie(req, res);
    sendErrorResponse(
      req,
      res,
      403,
      'One-time refresh token handoff is missing, expired, or already used.'
    );
    return;
  }

  // Burn handoff immediately and mark one-time setup consumed in this runtime.
  pendingTokenHandoffs.delete(handoffId);
  pendingOAuthStates.clear();
  clearBindingCookie(req, res);

  const refreshToken = decryptRefreshToken(handoff, cfg.setupSecret);
  oneTimeSetupConsumed = true;

  if (
    req.headers.accept?.includes('application/json') &&
    !req.headers.accept?.includes('text/html')
  ) {
    res.status(200).json({
      success: true,
      senderEmail: handoff.verifiedEmail,
      refreshToken,
    });
    return;
  }

  res
    .status(200)
    .type('html')
    .send(
      renderHtmlPage({
        title: 'VOLUNTEERLY Refresh Token Generated',
        heading: 'Store GMAIL_REFRESH_TOKEN in Render',
        bodyHtml: `<p>Authorized sender: <code>${escapeHtml(handoff.verifiedEmail)}</code></p>
<p>Copy the refresh token below into <strong>Render → Environment Variables → GMAIL_REFRESH_TOKEN</strong>:</p>
<pre>${escapeHtml(refreshToken)}</pre>
<div class="warn">
  <strong>Security Cleanup Required Now:</strong>
  <ol>
    <li>Save <code>GMAIL_REFRESH_TOKEN</code> in Render Environment Variables.</li>
    <li>Set <code>GMAIL_OAUTH_SETUP_ENABLED=false</code> (or delete it) and delete <code>GMAIL_OAUTH_SETUP_SECRET</code> on Render.</li>
    <li>Save changes to trigger a clean Render redeploy.</li>
  </ol>
</div>`,
      })
    );
}
