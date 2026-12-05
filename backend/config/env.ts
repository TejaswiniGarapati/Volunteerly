import dotenv from 'dotenv';

dotenv.config();

export interface ServerConfig {
  port: number;
  nodeEnv: string;
  appUrl: string;
  mongoUri: string;
  demoMongoUri: string;
  jwtSecret: string;
  cloudinary: {
    cloudName: string;
    apiKey: string;
    apiSecret: string;
  };
  smtp: {
    host: string;
    port: number;
    secure: boolean;
    user: string;
    pass: string;
    from: string;
  };
  adminBootstrapKey: string;
  dataGovIn: {
    apiKey: string;
    mcaResourceId: string;
  };
}

export const env: ServerConfig = {
  port: Number(process.env.PORT) || 3000,
  nodeEnv: process.env.NODE_ENV || 'development',
  appUrl: process.env.APP_URL?.trim() || 'http://localhost:3000',
  mongoUri: process.env.MONGODB_URI?.trim() || '',
  demoMongoUri: process.env.DEMO_MONGODB_URI?.trim() || '',
  jwtSecret: process.env.JWT_SECRET?.trim() || '',
  cloudinary: {
    cloudName: process.env.CLOUDINARY_CLOUD_NAME?.trim() || '',
    apiKey: process.env.CLOUDINARY_API_KEY?.trim() || '',
    apiSecret: process.env.CLOUDINARY_API_SECRET?.trim() || '',
  },
  smtp: {
    host: process.env.SMTP_HOST?.trim() || '',
    port: Number(process.env.SMTP_PORT) || 587,
    secure: process.env.SMTP_SECURE === 'true',
    user: process.env.SMTP_USER?.trim() || '',
    pass: process.env.SMTP_PASS?.trim() || '',
    from: process.env.SMTP_FROM?.trim() || process.env.SMTP_USER?.trim() || '',
  },
  adminBootstrapKey: process.env.ADMIN_BOOTSTRAP_KEY?.trim() || '',
  dataGovIn: {
    apiKey: process.env.DATA_GOV_IN_API_KEY?.trim() || '',
    mcaResourceId: process.env.DATA_GOV_IN_MCA_RESOURCE_ID?.trim() || '',
  },
};

export function getCertificateSigningSecretEnv(): string {
  return process.env.CERTIFICATE_SIGNING_SECRET?.trim() || '';
}

export function requireJwtSecret(): string {
  if (!env.jwtSecret || env.jwtSecret.length < 16) {
    const err = new Error(
      'Persistent JWT_SECRET is not configured on the server (minimum 16 characters required). Authentication is disabled until JWT_SECRET is set.'
    ) as Error & {statusCode?: number};
    err.statusCode = 503;
    throw err;
  }
  return env.jwtSecret;
}

export interface EnvDiagnostics {
  mongoConfigured: boolean;
  jwtSecretConfigured: boolean;
  adminBootstrapKeyConfigured: boolean;
  cloudinaryConfigured: boolean;
  smtpConfigured: boolean;
  dataGovInMcaConfigured: boolean;
  missingVariables: string[];
}

export function getEnvDiagnostics(): EnvDiagnostics {
  const missingVariables: string[] = [];

  if (!env.mongoUri) missingVariables.push('MONGODB_URI');
  if (!env.jwtSecret || env.jwtSecret.length < 16) missingVariables.push('JWT_SECRET');
  if (!env.adminBootstrapKey) missingVariables.push('ADMIN_BOOTSTRAP_KEY');
  if (!env.cloudinary.cloudName) missingVariables.push('CLOUDINARY_CLOUD_NAME');
  if (!env.cloudinary.apiKey) missingVariables.push('CLOUDINARY_API_KEY');
  if (!env.cloudinary.apiSecret) missingVariables.push('CLOUDINARY_API_SECRET');
  if (!env.smtp.host) missingVariables.push('SMTP_HOST');
  if (!env.smtp.user) missingVariables.push('SMTP_USER');
  if (!env.smtp.pass) missingVariables.push('SMTP_PASS');

  return {
    mongoConfigured: Boolean(env.mongoUri),
    jwtSecretConfigured: Boolean(env.jwtSecret && env.jwtSecret.length >= 16),
    adminBootstrapKeyConfigured: Boolean(env.adminBootstrapKey),
    cloudinaryConfigured: Boolean(
      env.cloudinary.cloudName && env.cloudinary.apiKey && env.cloudinary.apiSecret
    ),
    smtpConfigured: Boolean(env.smtp.host && env.smtp.user && env.smtp.pass),
    dataGovInMcaConfigured: Boolean(
      env.dataGovIn.apiKey && env.dataGovIn.mcaResourceId
    ),
    missingVariables,
  };
}
