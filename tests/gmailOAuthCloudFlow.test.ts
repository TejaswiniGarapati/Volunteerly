import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import cookieParser from 'cookie-parser';
import express from 'express';
import {env} from '../backend/config/env.ts';
import {GMAIL_SEND_SCOPE} from '../backend/config/mailer.ts';
import {
  GMAIL_OAUTH_COOKIE_NAME,
  gmailOAuthSetupTransport,
  resetGmailOAuthSetupStateForTests,
} from '../backend/controllers/gmailOAuthController.ts';
import {
  globalErrorHandler,
  notFoundApiHandler,
  sanitizeLogText,
} from '../backend/middleware/errorHandler.ts';
import {
  createSecurityHeadersMiddleware,
  csrfOriginGuard,
} from '../backend/middleware/security.ts';
import authRoutes from '../backend/routes/authRoutes.ts';

async function startTestApp(app: express.Express): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind ephemeral port.');
  }
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      ),
  };
}

function extractCookieValue(setCookieHeader: string | null, name: string): string {
  assert.ok(setCookieHeader, `Expected Set-Cookie header for ${name}`);
  const match = setCookieHeader.match(new RegExp(`${name}=([^;]+)`));
  assert.ok(match?.[1], `Expected cookie ${name} in Set-Cookie`);
  return `${name}=${match[1]}`;
}

test('Cloud Gmail OAuth setup: disabled by default, requires >=24 char secret, validates state/cookie/account, reveals token once without exposing in URL/logs, and locks after completion', async (t) => {
  const prevGmail = {...env.gmail};
  const prevSetup = {...env.gmailOAuthSetup};
  resetGmailOAuthSetupStateForTests();

  const app = express();
  app.set('trust proxy', 1);
  app.use(createSecurityHeadersMiddleware());
  app.use(cookieParser());
  app.use('/api', csrfOriginGuard);
  app.use(express.json({limit: '1mb'}));
  app.use(express.urlencoded({extended: true, limit: '1mb'}));
  app.use('/api/auth', authRoutes);
  app.use('/api', notFoundApiHandler);
  app.use(globalErrorHandler);

  const srv = await startTestApp(app);

  try {
    // 1. Disabled when GMAIL_OAUTH_SETUP_ENABLED is false
    env.gmailOAuthSetup = {
      enabled: false,
      secret: 'strong-one-time-setup-secret-123456',
    };
    for (const reqSpec of [
      {method: 'GET', path: '/api/auth/google/setup'},
      {method: 'POST', path: '/api/auth/google/start'},
      {method: 'GET', path: '/api/auth/google/callback?code=c&state=s'},
      {method: 'POST', path: '/api/auth/google/reveal'},
    ]) {
      const disabledRes = await fetch(`${srv.baseUrl}${reqSpec.path}`, {
        method: reqSpec.method,
        headers: {Accept: 'application/json'},
      });
      assert.equal(disabledRes.status, 404);
    }

    // 2. Enabled with weak (<24 chars) secret returns 503
    env.gmail = {
      clientId: '123456-cloud.apps.googleusercontent.com',
      clientSecret: 'GOCSPX-cloud-secret-999999',
      redirectUri: 'https://volunteerly-backend.onrender.com/api/auth/google/callback',
      senderEmail: 'companycareprovider@gmail.com',
      refreshToken: '',
    };
    env.gmailOAuthSetup = {
      enabled: true,
      secret: 'too-short-secret',
    };
    const weakRes = await fetch(`${srv.baseUrl}/api/auth/google/setup`, {
      headers: {Accept: 'application/json'},
    });
    assert.equal(weakRes.status, 503);

    // 3. Configure strong setup secret and verify secret redaction
    const strongSecret = 'RenderCloudSetupSecret!2026#StrongKey99';
    env.gmailOAuthSetup.secret = strongSecret;
    const redacted = sanitizeLogText(`leaked setupSecret=${strongSecret}`);
    assert.equal(redacted.includes(strongSecret), false);

    // Setup HTML form renders without inline <script>, enforces strict CSP form-action 'self', and uses a relative action
    const setupPageRes = await fetch(`${srv.baseUrl}/api/auth/google/setup`);
    assert.equal(setupPageRes.status, 200);
    assert.match(setupPageRes.headers.get('cache-control') || '', /no-store/i);
    const setupCsp = setupPageRes.headers.get('content-security-policy') || '';
    assert.match(setupCsp, /form-action\s+'self'/);
    assert.equal(/form-action[^;]*\*/.test(setupCsp), false);
    const setupHtml = await setupPageRes.text();
    assert.match(setupHtml, /action="\/api\/auth\/google\/start"/);
    assert.equal(/action="https?:\/\//i.test(setupHtml), false);
    assert.equal(setupHtml.includes('<script'), false);
    assert.equal(setupHtml.includes(strongSecret), false);

    // 4. Wrong secret on POST /start returns 403
    const badStart = await fetch(`${srv.baseUrl}/api/auth/google/start`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: new URLSearchParams({setupSecret: 'wrong-secret-value'}).toString(),
    });
    assert.equal(badStart.status, 403);

    // 5. Valid POST /start sets HttpOnly binding cookie and returns 200 HTML on 'self' (no cross-origin 302 redirect that would violate CSP form-action 'self')
    let nextTokenEmail = 'companycareprovider@gmail.com';
    let nextEmailVerified = true;
    let nextRefreshToken: string | null = '1//0gCloudIssuedRefreshToken987654321';
    let nextScopes = [GMAIL_SEND_SCOPE, 'openid', 'email'];

    t.mock.method(gmailOAuthSetupTransport, 'createOAuthClient', () => ({
      generateAuthUrl(opts: {
        access_type: string;
        prompt: string;
        scope: string[];
        login_hint?: string;
        state: string;
      }) {
        const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
        u.searchParams.set('access_type', opts.access_type);
        u.searchParams.set('prompt', opts.prompt);
        u.searchParams.set('scope', opts.scope.join(' '));
        if (opts.login_hint) u.searchParams.set('login_hint', opts.login_hint);
        u.searchParams.set('state', opts.state);
        u.searchParams.set('redirect_uri', env.gmail.redirectUri);
        return u.toString();
      },
      async getToken() {
        return {
          tokens: {
            access_token: 'ya29.cloudAccessToken123',
            refresh_token: nextRefreshToken,
            id_token: 'mock-cloud-id-token',
            scope: nextScopes.join(' '),
          },
        };
      },
      async verifyIdToken() {
        return {
          getPayload: () => ({
            email: nextTokenEmail,
            email_verified: nextEmailVerified,
          }),
        };
      },
      async getTokenInfo() {
        return {
          email: nextTokenEmail,
          scopes: nextScopes,
        };
      },
    }));

    const startRes = await fetch(`${srv.baseUrl}/api/auth/google/start`, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'text/html,application/xhtml+xml',
        Origin: srv.baseUrl,
      },
      body: new URLSearchParams({setupSecret: strongSecret}).toString(),
    });
    assert.equal(startRes.status, 200);
    assert.equal(startRes.headers.get('location'), null);
    assert.match(startRes.headers.get('cache-control') || '', /no-store/i);
    const startCsp = startRes.headers.get('content-security-policy') || '';
    assert.match(startCsp, /form-action\s+'self'/);
    assert.equal(/form-action[^;]*\*/.test(startCsp), false);

    const startHtml = await startRes.text();
    assert.equal(startHtml.includes('<script'), false);
    assert.equal(startHtml.includes(strongSecret), false);
    const authHrefMatch = startHtml.match(/href="(https:\/\/accounts\.google\.com\/[^"]+)"/);
    assert.ok(authHrefMatch?.[1], 'Expected Google consent link in /start HTML response');
    const decodedGoogleHref = authHrefMatch[1].replace(/&amp;/g, '&');
    const googleUrl = new URL(decodedGoogleHref);
    assert.equal(googleUrl.searchParams.get('access_type'), 'offline');
    assert.equal(googleUrl.searchParams.get('prompt'), 'consent');
    assert.equal(
      googleUrl.searchParams.get('login_hint'),
      'companycareprovider@gmail.com'
    );
    assert.ok((googleUrl.searchParams.get('scope') || '').includes(GMAIL_SEND_SCOPE));
    const state1 = googleUrl.searchParams.get('state') || '';
    assert.ok(state1.length >= 32);

    const setCookie1 = startRes.headers.get('set-cookie');
    assert.match(setCookie1 || '', /HttpOnly/i);
    assert.match(setCookie1 || '', /SameSite=Lax/i);
    assert.match(setCookie1 || '', /Path=\/api\/auth\/google/i);
    const bindingCookie1 = extractCookieValue(setCookie1, GMAIL_OAUTH_COOKIE_NAME);

    // 5b. Render reverse-proxy HTTPS form submission passes csrfOriginGuard and strict CSP
    // (Use http.request so Node does not overwrite the Host header like fetch() does.)
    const renderProxyRes = await new Promise<{
      statusCode: number;
      headers: http.IncomingHttpHeaders;
      body: string;
    }>((resolve, reject) => {
      const target = new URL(`${srv.baseUrl}/api/auth/google/start`);
      const bodyStr = new URLSearchParams({setupSecret: strongSecret}).toString();
      const req = http.request(
        {
          hostname: target.hostname,
          port: target.port,
          path: target.pathname,
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'Content-Length': Buffer.byteLength(bodyStr),
            Accept: 'text/html,application/xhtml+xml',
            Host: 'volunteerly-backend.onrender.com',
            'X-Forwarded-Proto': 'https',
            Origin: 'https://volunteerly-backend.onrender.com',
            Referer: 'https://volunteerly-backend.onrender.com/api/auth/google/setup',
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
          res.on('end', () =>
            resolve({
              statusCode: res.statusCode || 0,
              headers: res.headers,
              body: Buffer.concat(chunks).toString('utf8'),
            })
          );
        }
      );
      req.on('error', reject);
      req.write(bodyStr);
      req.end();
    });
    assert.equal(renderProxyRes.statusCode, 200);
    assert.equal(renderProxyRes.headers.location, undefined);
    assert.match(
      renderProxyRes.headers['content-security-policy'] || '',
      /form-action\s+'self'/
    );
    const proxySetCookie = Array.isArray(renderProxyRes.headers['set-cookie'])
      ? renderProxyRes.headers['set-cookie'].join('; ')
      : renderProxyRes.headers['set-cookie'] || '';
    assert.match(proxySetCookie, /Secure/i);
    assert.match(renderProxyRes.body, /href="https:\/\/accounts\.google\.com\//);

    // 6. Callback rejects missing cookie or invalid state
    const missingCookieCb = await fetch(
      `${srv.baseUrl}/api/auth/google/callback?code=abc&state=${encodeURIComponent(state1)}`,
      {headers: {Accept: 'application/json'}}
    );
    assert.equal(missingCookieCb.status, 403);

    // State was single-use and consumed on that failed callback attempt -> replay with cookie also fails
    const replayCb = await fetch(
      `${srv.baseUrl}/api/auth/google/callback?code=abc&state=${encodeURIComponent(state1)}`,
      {
        headers: {
          Cookie: bindingCookie1,
          Accept: 'application/json',
        },
      }
    );
    assert.equal(replayCb.status, 403);

    // 7. Start again and test wrong Google account rejection
    const startRes2 = await fetch(`${srv.baseUrl}/api/auth/google/start`, {
      method: 'POST',
      headers: {
        'X-Gmail-Setup-Secret': strongSecret,
        Accept: 'application/json',
      },
    });
    assert.equal(startRes2.status, 200);
    const startJson2 = (await startRes2.json()) as {authorizationUrl: string};
    const state2 = new URL(startJson2.authorizationUrl).searchParams.get('state') || '';
    const bindingCookie2 = extractCookieValue(
      startRes2.headers.get('set-cookie'),
      GMAIL_OAUTH_COOKIE_NAME
    );

    nextTokenEmail = 'wrongaccount@gmail.com';
    const wrongAcctCb = await fetch(
      `${srv.baseUrl}/api/auth/google/callback?code=goodcode&state=${encodeURIComponent(state2)}`,
      {
        headers: {
          Cookie: bindingCookie2,
          Accept: 'application/json',
        },
      }
    );
    assert.equal(wrongAcctCb.status, 403);
    const wrongAcctText = await wrongAcctCb.text();
    assert.equal(wrongAcctText.includes('1//0gCloudIssuedRefreshToken987654321'), false);

    // 8. Start again and test missing gmail.send scope
    nextTokenEmail = 'companycareprovider@gmail.com';
    nextScopes = ['openid', 'email'];
    const startRes3 = await fetch(`${srv.baseUrl}/api/auth/google/start`, {
      method: 'POST',
      headers: {
        'X-Gmail-Setup-Secret': strongSecret,
        Accept: 'application/json',
      },
    });
    const state3 = new URL(
      ((await startRes3.json()) as {authorizationUrl: string}).authorizationUrl
    ).searchParams.get('state')!;
    const bindingCookie3 = extractCookieValue(
      startRes3.headers.get('set-cookie'),
      GMAIL_OAUTH_COOKIE_NAME
    );
    const badScopeCb = await fetch(
      `${srv.baseUrl}/api/auth/google/callback?code=goodcode&state=${encodeURIComponent(state3)}`,
      {
        headers: {
          Cookie: bindingCookie3,
          Accept: 'application/json',
        },
      }
    );
    assert.equal(badScopeCb.status, 400);

    // 9. Happy path: start -> callback -> callback response hides refresh token -> reveal with secret returns token ONCE -> second reveal & setup locked!
    nextScopes = [GMAIL_SEND_SCOPE, 'openid', 'email'];
    nextTokenEmail = 'companycareprovider@gmail.com';
    nextRefreshToken = '1//0gCloudIssuedRefreshToken987654321';

    const startRes4 = await fetch(`${srv.baseUrl}/api/auth/google/start`, {
      method: 'POST',
      headers: {
        'X-Gmail-Setup-Secret': strongSecret,
        Accept: 'application/json',
      },
    });
    assert.equal(startRes4.status, 200);
    const state4 = new URL(
      ((await startRes4.json()) as {authorizationUrl: string}).authorizationUrl
    ).searchParams.get('state')!;
    const bindingCookie4 = extractCookieValue(
      startRes4.headers.get('set-cookie'),
      GMAIL_OAUTH_COOKIE_NAME
    );

    const okCb = await fetch(
      `${srv.baseUrl}/api/auth/google/callback?code=finalcode&state=${encodeURIComponent(state4)}`,
      {
        headers: {
          Cookie: bindingCookie4,
        },
      }
    );
    assert.equal(okCb.status, 200);
    assert.match(okCb.headers.get('cache-control') || '', /no-store/i);
    const cbHtml = await okCb.text();
    assert.match(cbHtml, /companycareprovider@gmail\.com/);
    assert.match(cbHtml, /action="\/api\/auth\/google\/reveal"/);
    assert.equal(cbHtml.includes('1//0gCloudIssuedRefreshToken987654321'), false);
    const handoffCookie = extractCookieValue(
      okCb.headers.get('set-cookie'),
      GMAIL_OAUTH_COOKIE_NAME
    );

    // Reveal with wrong secret fails without burning handoff
    const badReveal = await fetch(`${srv.baseUrl}/api/auth/google/reveal`, {
      method: 'POST',
      headers: {
        Cookie: handoffCookie,
        'Content-Type': 'application/x-www-form-urlencoded',
        Origin: srv.baseUrl,
        Accept: 'application/json',
      },
      body: new URLSearchParams({setupSecret: 'wrong-secret'}).toString(),
    });
    assert.equal(badReveal.status, 403);

    // Reveal with correct secret + handoff cookie returns token ONCE
    const okReveal = await fetch(`${srv.baseUrl}/api/auth/google/reveal`, {
      method: 'POST',
      headers: {
        Cookie: handoffCookie,
        'Content-Type': 'application/x-www-form-urlencoded',
        Origin: srv.baseUrl,
      },
      body: new URLSearchParams({setupSecret: strongSecret}).toString(),
    });
    assert.equal(okReveal.status, 200);
    assert.match(okReveal.headers.get('cache-control') || '', /no-store/i);
    const revealHtml = await okReveal.text();
    assert.ok(revealHtml.includes('1//0gCloudIssuedRefreshToken987654321'));

    // One-time setup is now consumed/locked -> subsequent reveal and setup return 404
    const secondReveal = await fetch(`${srv.baseUrl}/api/auth/google/reveal`, {
      method: 'POST',
      headers: {
        Cookie: handoffCookie,
        'X-Gmail-Setup-Secret': strongSecret,
        Accept: 'application/json',
      },
    });
    assert.equal(secondReveal.status, 404);

    const afterSetup = await fetch(`${srv.baseUrl}/api/auth/google/setup`, {
      headers: {Accept: 'application/json'},
    });
    assert.equal(afterSetup.status, 404);
  } finally {
    resetGmailOAuthSetupStateForTests();
    await srv.close();
    env.gmail = prevGmail;
    env.gmailOAuthSetup = prevSetup;
  }
});
