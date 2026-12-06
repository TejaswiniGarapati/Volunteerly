import crypto from 'crypto';
import http from 'http';
import {pathToFileURL} from 'url';
import dotenv from 'dotenv';
import {google} from 'googleapis';
import {GMAIL_SEND_SCOPE} from '../config/mailer.ts';
import {sanitizeLogText} from '../middleware/errorHandler.ts';

dotenv.config();

export const DEFAULT_LOCAL_REDIRECT_URI = 'http://localhost:3000/oauth2callback';
export const DEFAULT_EXPECTED_GMAIL_SENDER = 'companycareprovider@gmail.com';
export const OAUTH_AUTHORIZATION_SCOPES = [
  GMAIL_SEND_SCOPE,
  'openid',
  'email',
];

export function validateLocalRedirectUri(rawUri: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUri.trim());
  } catch {
    throw new Error('GMAIL_REDIRECT_URI must be a valid localhost callback URL.');
  }

  if (parsed.protocol !== 'http:') {
    throw new Error(
      'Local OAuth authorization script requires an http://localhost callback URI.'
    );
  }

  if (parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') {
    throw new Error(
      'Local OAuth authorization script only permits localhost or 127.0.0.1 redirect URIs.'
    );
  }

  if (!parsed.pathname || parsed.pathname === '/') {
    throw new Error(
      'GMAIL_REDIRECT_URI must include a callback path such as /oauth2callback.'
    );
  }

  return parsed;
}

export function verifyOAuthState(
  expectedState: string,
  receivedState: string | null | undefined
): boolean {
  if (!expectedState || !receivedState) {
    return false;
  }
  const a = Buffer.from(expectedState, 'utf8');
  const b = Buffer.from(receivedState, 'utf8');
  if (a.length !== b.length) {
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

export interface LocalOAuthClientLike {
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

export function buildGmailAuthorizationUrl(
  oauth2Client: Pick<LocalOAuthClientLike, 'generateAuthUrl'>,
  params: {expectedEmail: string; state: string}
): string {
  return oauth2Client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: false,
    scope: OAUTH_AUTHORIZATION_SCOPES,
    login_hint: params.expectedEmail,
    state: params.state,
  });
}

export async function exchangeAndVerifyGmailOAuthCode(params: {
  oauth2Client: LocalOAuthClientLike;
  clientId: string;
  code: string;
  expectedEmail: string;
}): Promise<{refreshToken: string; verifiedEmail: string; scopes: string[]}> {
  const expectedEmail = params.expectedEmail.trim().toLowerCase();
  const {tokens} = await params.oauth2Client.getToken(params.code);

  const refreshToken = tokens.refresh_token?.trim() || '';
  if (!refreshToken) {
    throw new Error(
      'Google did not return a refresh_token. Ensure prompt=consent and access_type=offline were used; if previously authorized, revoke app access at https://myaccount.google.com/permissions and re-run.'
    );
  }

  let verifiedEmail = '';
  let emailVerifiedFlag = false;

  if (tokens.id_token) {
    const ticket = await params.oauth2Client.verifyIdToken({
      idToken: tokens.id_token,
      audience: params.clientId,
    });
    const payload = ticket.getPayload();
    verifiedEmail = (payload?.email || '').trim().toLowerCase();
    emailVerifiedFlag = Boolean(payload?.email_verified);
  }

  let tokenInfoScopes: string[] = [];
  if (tokens.access_token) {
    const info = await params.oauth2Client.getTokenInfo(tokens.access_token);
    if (!verifiedEmail && info.email) {
      verifiedEmail = info.email.trim().toLowerCase();
      emailVerifiedFlag = true;
    }
    if (Array.isArray(info.scopes)) {
      tokenInfoScopes = info.scopes;
    }
  }

  const rawScopeList = tokens.scope
    ? tokens.scope.split(/\s+/).filter(Boolean)
    : [];
  const grantedScopes = [...new Set([...rawScopeList, ...tokenInfoScopes])];

  if (!grantedScopes.includes(GMAIL_SEND_SCOPE)) {
    throw new Error(
      `Required Gmail send scope (${GMAIL_SEND_SCOPE}) was not granted.`
    );
  }

  if (!verifiedEmail || !emailVerifiedFlag || verifiedEmail !== expectedEmail) {
    throw new Error(
      `Authorized Google account (${verifiedEmail || 'unknown'}) does not match required sender ${expectedEmail}. Refresh token rejected.`
    );
  }

  return {
    refreshToken,
    verifiedEmail,
    scopes: grantedScopes,
  };
}

async function runCli(): Promise<void> {
  const clientId = process.env.GMAIL_CLIENT_ID?.trim() || '';
  const clientSecret = process.env.GMAIL_CLIENT_SECRET?.trim() || '';
  const redirectUriRaw =
    process.env.GMAIL_REDIRECT_URI?.trim() || DEFAULT_LOCAL_REDIRECT_URI;
  const expectedEmail = (
    process.env.GMAIL_SENDER_EMAIL?.trim() || DEFAULT_EXPECTED_GMAIL_SENDER
  ).toLowerCase();

  if (!clientId || !clientSecret) {
    console.error(
      '[VOLUNTEERLY] Missing GMAIL_CLIENT_ID or GMAIL_CLIENT_SECRET in local environment.'
    );
    process.exitCode = 1;
    return;
  }

  const redirectUrl = validateLocalRedirectUri(redirectUriRaw);
  const port = Number(redirectUrl.port || 3000);
  const callbackPath = redirectUrl.pathname;

  const oauth2Client = new google.auth.OAuth2(
    clientId,
    clientSecret,
    redirectUrl.toString()
  ) as unknown as LocalOAuthClientLike;

  const state = crypto.randomBytes(24).toString('hex');
  const authUrl = buildGmailAuthorizationUrl(oauth2Client, {
    expectedEmail,
    state,
  });

  console.log('\n=== VOLUNTEERLY Gmail API One-Time Local OAuth Authorization ===');
  console.log(`Authorized sender required : ${expectedEmail}`);
  console.log(`Local OAuth redirect URI   : ${redirectUrl.toString()}`);
  console.log('\n1. Confirm the exact redirect URI above is added in Google Cloud Console.');
  console.log('2. Open the following URL in your browser and sign in as ' + expectedEmail + ':\n');
  console.log(authUrl);
  console.log('\nWaiting for localhost OAuth callback...\n');

  await new Promise<void>((resolve) => {
    const server = http.createServer(async (req, res) => {
      try {
        const reqUrl = new URL(req.url || '/', `http://localhost:${port}`);
        if (req.method !== 'GET' || reqUrl.pathname !== callbackPath) {
          res.writeHead(404, {'Content-Type': 'text/plain; charset=utf-8'});
          res.end('Not found.');
          return;
        }

        const oauthError = reqUrl.searchParams.get('error');
        if (oauthError) {
          res.writeHead(400, {'Content-Type': 'text/html; charset=utf-8'});
          res.end(
            '<!doctype html><html><body><h2>Authorization Cancelled or Denied</h2><p>Return to your terminal for details and close this tab.</p></body></html>'
          );
          console.error(
            `[VOLUNTEERLY] OAuth authorization failed: ${sanitizeLogText(oauthError)}`
          );
          process.exitCode = 1;
          server.close(() => resolve());
          return;
        }

        const receivedState = reqUrl.searchParams.get('state');
        if (!verifyOAuthState(state, receivedState)) {
          res.writeHead(403, {'Content-Type': 'text/html; charset=utf-8'});
          res.end(
            '<!doctype html><html><body><h2>Invalid OAuth State</h2><p>CSRF state verification failed. Return to your terminal and restart authorization.</p></body></html>'
          );
          console.error('[VOLUNTEERLY] OAuth state verification failed.');
          process.exitCode = 1;
          server.close(() => resolve());
          return;
        }

        const code = reqUrl.searchParams.get('code')?.trim() || '';
        if (!code) {
          res.writeHead(400, {'Content-Type': 'text/html; charset=utf-8'});
          res.end(
            '<!doctype html><html><body><h2>Missing Authorization Code</h2><p>Return to your terminal and restart authorization.</p></body></html>'
          );
          console.error('[VOLUNTEERLY] Missing authorization code in callback.');
          process.exitCode = 1;
          server.close(() => resolve());
          return;
        }

        const result = await exchangeAndVerifyGmailOAuthCode({
          oauth2Client,
          clientId,
          code,
          expectedEmail,
        });

        // Never display tokens or secrets in the browser HTTP response.
        res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
        res.end(
          '<!doctype html><html><body><h2>Gmail Authorization Verified</h2><p>Account verified in your local terminal. You may close this browser tab.</p></body></html>'
        );

        console.log('Authorization succeeded for: ' + result.verifiedEmail);
        console.log('Granted scope verified     : ' + GMAIL_SEND_SCOPE);
        console.log('\nCopy the value below into Render -> Environment Variables as GMAIL_REFRESH_TOKEN:\n');
        console.log(result.refreshToken);
        console.log('\nDo not commit this refresh token to Git or expose it in frontend code.\n');

        server.close(() => resolve());
      } catch (err) {
        const safeMessage = sanitizeLogText(
          err instanceof Error ? err.message : 'OAuth exchange failed.'
        );
        res.writeHead(400, {'Content-Type': 'text/html; charset=utf-8'});
        res.end(
          '<!doctype html><html><body><h2>Authorization Failed</h2><p>Check your local terminal output for details and close this tab.</p></body></html>'
        );
        console.error(`[VOLUNTEERLY] ${safeMessage}`);
        process.exitCode = 1;
        server.close(() => resolve());
      }
    });

    server.listen(port);
  });
}

const isMainModule =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMainModule) {
  runCli().catch((err) => {
    console.error(
      `[VOLUNTEERLY] ${sanitizeLogText(
        err instanceof Error ? err.message : 'Authorization failed.'
      )}`
    );
    process.exitCode = 1;
  });
}
