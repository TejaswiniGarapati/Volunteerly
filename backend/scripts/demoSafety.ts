import {env} from '../config/env.ts';

export const DEMO_EMAIL_DOMAIN = 'demo.volunteerly.local';
export const DEMO_SOURCE_MARKER = 'VOLUNTEERLY_SYNTHETIC_DEMO';

export interface ValidatedDemoConfig {
  demoMongoUri: string;
  databaseName: string;
  nodeEnv: string;
}

/**
 * Extracts the explicit database name from a mongodb:// or mongodb+srv:// connection string.
 */
export function parseDatabaseNameFromMongoUri(uri: string): string | null {
  const trimmed = uri.trim();
  if (!/^mongodb(\+srv)?:\/\//i.test(trimmed)) {
    return null;
  }

  // Strip scheme and optional credentials up to '@' before locating the database path '/'
  const withoutScheme = trimmed.replace(/^mongodb(\+srv)?:\/\//i, '');
  const atIdx = withoutScheme.lastIndexOf('@');
  const hostAndPath = atIdx >= 0 ? withoutScheme.slice(atIdx + 1) : withoutScheme;
  const slashIdx = hostAndPath.indexOf('/');
  if (slashIdx === -1) {
    return null;
  }

  const pathAndQuery = hostAndPath.slice(slashIdx + 1);
  const dbSegment = pathAndQuery.split('?')[0].split('/')[0].trim();
  return dbSegment || null;
}

/**
 * Normalizes host + path segment for equality comparison so minor query formatting
 * differences cannot disguise pointing DEMO_MONGODB_URI at the primary database.
 */
function normalizeMongoTarget(uri: string): string {
  const trimmed = uri.trim();
  const withoutScheme = trimmed.replace(/^mongodb(\+srv)?:\/\//i, '');
  const atIdx = withoutScheme.lastIndexOf('@');
  const hostAndPath = (atIdx >= 0 ? withoutScheme.slice(atIdx + 1) : withoutScheme).split('?')[0];
  return hostAndPath.replace(/\/+$/, '').toLowerCase();
}

/**
 * Enforces all four non-production safety guards before any demo seed or reset executes:
 *  1. NODE_ENV must not be 'production'
 *  2. ALLOW_DEMO_SEED must strictly equal 'true'
 *  3. DEMO_MONGODB_URI must point to an explicit database name ending in '_demo'
 *  4. DEMO_MONGODB_URI must never equal or target the same database as MONGODB_URI
 */
export function validateDemoEnvConfig(
  envSource: Record<string, string | undefined> = process.env
): ValidatedDemoConfig {
  const usingProcessEnv = envSource === process.env;
  const nodeEnv = (envSource.NODE_ENV || (usingProcessEnv ? env.nodeEnv : '') || 'development')
    .trim()
    .toLowerCase();
  if (nodeEnv === 'production') {
    throw new Error(
      'Demo seed/reset aborted: NODE_ENV=production is strictly forbidden.'
    );
  }

  const allowDemoSeed = (envSource.ALLOW_DEMO_SEED || '').trim().toLowerCase();
  if (allowDemoSeed !== 'true') {
    throw new Error(
      'Demo seed/reset aborted: ALLOW_DEMO_SEED must be explicitly set to "true".'
    );
  }

  const demoMongoUri = (
    envSource.DEMO_MONGODB_URI || (usingProcessEnv ? env.demoMongoUri : '')
  ).trim();
  if (!demoMongoUri) {
    throw new Error(
      'Demo seed/reset aborted: DEMO_MONGODB_URI is required and must target a dedicated *_demo database.'
    );
  }

  const databaseName = parseDatabaseNameFromMongoUri(demoMongoUri);
  if (!databaseName) {
    throw new Error(
      'Demo seed/reset aborted: DEMO_MONGODB_URI must include an explicit database name ending with "_demo" (for example .../volunteerly_demo).'
    );
  }

  if (!databaseName.endsWith('_demo')) {
    throw new Error(
      `Demo seed/reset aborted: DEMO_MONGODB_URI database name "${databaseName}" must end with "_demo".`
    );
  }

  const prodMongoUri = (
    envSource.MONGODB_URI || (usingProcessEnv ? env.mongoUri : '')
  ).trim();
  if (prodMongoUri) {
    if (demoMongoUri === prodMongoUri) {
      throw new Error(
        'Demo seed/reset aborted: DEMO_MONGODB_URI must not match MONGODB_URI.'
      );
    }

    const demoTarget = normalizeMongoTarget(demoMongoUri);
    const prodTarget = normalizeMongoTarget(prodMongoUri);
    // Also reject if MONGODB_URI points at the same host without an explicit dbName='volunteerly_demo'
    if (demoTarget === prodTarget) {
      throw new Error(
        'Demo seed/reset aborted: DEMO_MONGODB_URI targets the same host/database path as MONGODB_URI.'
      );
    }
  }

  return {
    demoMongoUri,
    databaseName,
    nodeEnv,
  };
}

export function isDemoEmail(email: string | null | undefined): boolean {
  return typeof email === 'string' && email.toLowerCase().endsWith(`@${DEMO_EMAIL_DOMAIN}`);
}
