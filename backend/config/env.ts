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
  resend: {
    apiKey: string;
    fromEmail: string;
  };
  gmail: {
    clientId: string;
    clientSecret: string;
    redirectUri: string;
    senderEmail: string;
    refreshToken: string;
  };
  gmailOAuthSetup: {
    enabled: boolean;
    secret: string;
  };
  adminBootstrapKey: string;
  dataGovIn: {
    apiKey: string;
    mcaResourceId: string;
  };
  automationCronSecret: string;
  platformTimezone: string;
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
  resend: {
    apiKey: process.env.RESEND_API_KEY?.trim() || '',
    fromEmail: process.env.RESEND_FROM_EMAIL?.trim() || '',
  },
  gmail: {
    clientId: process.env.GMAIL_CLIENT_ID?.trim() || '',
    clientSecret: process.env.GMAIL_CLIENT_SECRET?.trim() || '',
    redirectUri: process.env.GMAIL_REDIRECT_URI?.trim() || '',
    senderEmail: process.env.GMAIL_SENDER_EMAIL?.trim() || '',
    refreshToken: process.env.GMAIL_REFRESH_TOKEN?.trim() || '',
  },
  gmailOAuthSetup: {
    enabled: process.env.GMAIL_OAUTH_SETUP_ENABLED?.trim().toLowerCase() === 'true',
    secret: process.env.GMAIL_OAUTH_SETUP_SECRET?.trim() || '',
  },
  adminBootstrapKey: process.env.ADMIN_BOOTSTRAP_KEY?.trim() || '',
  dataGovIn: {
    apiKey: process.env.DATA_GOV_IN_API_KEY?.trim() || '',
    mcaResourceId: process.env.DATA_GOV_IN_MCA_RESOURCE_ID?.trim() || '',
  },
  automationCronSecret: process.env.AUTOMATION_CRON_SECRET?.trim() || '',
  platformTimezone: process.env.PLATFORM_TIMEZONE?.trim() || 'Asia/Kolkata',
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
  gmailConfigured: boolean;
  resendConfigured: boolean;
  mailerConfigured: boolean;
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

  const gmailConfigured = Boolean(
    env.gmail.clientId &&
      env.gmail.clientSecret &&
      env.gmail.redirectUri &&
      env.gmail.senderEmail &&
      env.gmail.refreshToken
  );
  const resendConfigured = Boolean(env.resend.apiKey && env.resend.fromEmail);
  const mailerConfigured = gmailConfigured || resendConfigured;

  if (!mailerConfigured) {
    const gmailStarted = Boolean(
      env.gmail.clientId ||
        env.gmail.clientSecret ||
        env.gmail.redirectUri ||
        env.gmail.senderEmail ||
        env.gmail.refreshToken
    );
    if (gmailStarted) {
      if (!env.gmail.clientId) missingVariables.push('GMAIL_CLIENT_ID');
      if (!env.gmail.clientSecret) missingVariables.push('GMAIL_CLIENT_SECRET');
      if (!env.gmail.redirectUri) missingVariables.push('GMAIL_REDIRECT_URI');
      if (!env.gmail.senderEmail) missingVariables.push('GMAIL_SENDER_EMAIL');
      if (!env.gmail.refreshToken) missingVariables.push('GMAIL_REFRESH_TOKEN');
    } else {
      if (!env.resend.apiKey) missingVariables.push('RESEND_API_KEY');
      if (!env.resend.fromEmail) missingVariables.push('RESEND_FROM_EMAIL');
    }
  }

  return {
    mongoConfigured: Boolean(env.mongoUri),
    jwtSecretConfigured: Boolean(env.jwtSecret && env.jwtSecret.length >= 16),
    adminBootstrapKeyConfigured: Boolean(env.adminBootstrapKey),
    cloudinaryConfigured: Boolean(
      env.cloudinary.cloudName && env.cloudinary.apiKey && env.cloudinary.apiSecret
    ),
    gmailConfigured,
    resendConfigured,
    mailerConfigured,
    dataGovInMcaConfigured: Boolean(
      env.dataGovIn.apiKey && env.dataGovIn.mcaResourceId
    ),
    missingVariables,
  };
}
