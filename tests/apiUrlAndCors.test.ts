import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import cookieParser from 'cookie-parser';
import express from 'express';
import {
  csrfOriginGuard,
  isAllowedOrigin,
} from '../backend/middleware/security.ts';
import {
  buildApiUrl,
  normalizeApiBaseUrl,
  resolveApiBaseUrl,
} from '../frontend/src/services/api.ts';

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

test('Frontend API URL builder resolves Render backend URL cleanly without duplicate /api segments', () => {
  assert.equal(
    normalizeApiBaseUrl('https://volunteerly-backend.onrender.com'),
    'https://volunteerly-backend.onrender.com'
  );
  assert.equal(
    normalizeApiBaseUrl('https://volunteerly-backend.onrender.com/'),
    'https://volunteerly-backend.onrender.com'
  );
  assert.equal(
    normalizeApiBaseUrl('https://volunteerly-backend.onrender.com/api'),
    'https://volunteerly-backend.onrender.com'
  );
  assert.equal(
    normalizeApiBaseUrl('https://volunteerly-backend.onrender.com/api/'),
    'https://volunteerly-backend.onrender.com'
  );

  assert.equal(
    resolveApiBaseUrl({
      VITE_API_BASE_URL: 'https://volunteerly-backend.onrender.com',
      PROD: true,
    }),
    'https://volunteerly-backend.onrender.com'
  );
  assert.equal(
    resolveApiBaseUrl({VITE_API_BASE_URL: '', PROD: true}),
    'https://volunteerly-backend.onrender.com'
  );
  assert.equal(resolveApiBaseUrl({VITE_API_BASE_URL: '', PROD: false}), '');

  for (const endpoint of [
    '/api/auth/bootstrap-status',
    '/api/auth/me',
    '/api/auth/login',
    '/api/health',
  ]) {
    assert.equal(
      buildApiUrl(endpoint, 'https://volunteerly-backend.onrender.com'),
      `https://volunteerly-backend.onrender.com${endpoint}`
    );
    assert.equal(
      buildApiUrl(endpoint, 'https://volunteerly-backend.onrender.com/api/'),
      `https://volunteerly-backend.onrender.com${endpoint}`
    );
    assert.equal(
      buildApiUrl(endpoint, '').includes('/api/api'),
      false
    );
  }
});

test('Backend CORS and CSRF origin guard allow https://volunteerly-sand.vercel.app while rejecting untrusted origins', async () => {
  const prevCorsEnv = process.env.CORS_ALLOWED_ORIGINS;
  process.env.CORS_ALLOWED_ORIGINS = 'https://custom-preview.example.org';

  try {
    assert.equal(isAllowedOrigin('https://volunteerly-sand.vercel.app'), true);
    assert.equal(isAllowedOrigin('https://custom-preview.example.org'), true);
    assert.equal(isAllowedOrigin('https://evil.vercel.app'), false);

    const app = express();
    app.use(cookieParser());
    app.use('/api', (req, res, next) => {
      const origin = req.headers.origin;
      if (typeof origin === 'string' && isAllowedOrigin(origin, req)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader(
          'Access-Control-Allow-Methods',
          'GET,POST,PATCH,PUT,DELETE,OPTIONS'
        );
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
        res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
      }
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
      next();
    });
    app.use('/api', csrfOriginGuard);
    app.use(express.json());

    app.get('/api/auth/bootstrap-status', (_req, res) => {
      res.status(200).json({success: true, adminInitialized: false});
    });
    app.get('/api/auth/me', (_req, res) => {
      res.status(401).json({success: false, error: 'Authentication required.'});
    });
    app.post('/api/auth/login', (_req, res) => {
      res.status(200).json({success: true});
    });

    const srv = await startTestApp(app);
    try {
      const vercelOrigin = 'https://volunteerly-sand.vercel.app';

      const preflight = await fetch(`${srv.baseUrl}/api/auth/login`, {
        method: 'OPTIONS',
        headers: {
          Origin: vercelOrigin,
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'Content-Type,Authorization',
        },
      });
      assert.equal(preflight.status, 204);
      assert.equal(preflight.headers.get('access-control-allow-origin'), vercelOrigin);
      assert.equal(preflight.headers.get('access-control-allow-credentials'), 'true');
      assert.equal(
        preflight.headers.get('access-control-expose-headers'),
        'Content-Disposition'
      );

      const bootstrapRes = await fetch(`${srv.baseUrl}/api/auth/bootstrap-status`, {
        headers: {Origin: vercelOrigin},
      });
      assert.equal(bootstrapRes.status, 200);
      assert.equal(
        bootstrapRes.headers.get('access-control-allow-origin'),
        vercelOrigin
      );

      const loginRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          Origin: vercelOrigin,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({identifier: 'user@test.edu', password: 'Pass#1234'}),
      });
      assert.equal(loginRes.status, 200);
      assert.equal(loginRes.headers.get('access-control-allow-origin'), vercelOrigin);

      const evilRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          Origin: 'https://evil.vercel.app',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({identifier: 'user@test.edu', password: 'Pass#1234'}),
      });
      assert.equal(evilRes.status, 403);
      assert.equal(evilRes.headers.get('access-control-allow-origin'), null);
      assert.equal(
        ((await evilRes.json()) as {code: string}).code,
        'CSRF_ORIGIN_DENIED'
      );
    } finally {
      await srv.close();
    }
  } finally {
    if (prevCorsEnv === undefined) {
      delete process.env.CORS_ALLOWED_ORIGINS;
    } else {
      process.env.CORS_ALLOWED_ORIGINS = prevCorsEnv;
    }
  }
});
