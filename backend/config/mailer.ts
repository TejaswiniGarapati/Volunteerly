import crypto from 'crypto';
import {google} from 'googleapis';
import {Resend} from 'resend';
import {sanitizeLogText} from '../middleware/errorHandler.ts';
import {env} from './env.ts';

export const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';

export type MailerHealthStatus = 'verified' | 'not_configured' | 'error';
export type MailerProvider = 'gmail_api' | 'resend' | 'none';

export interface MailerHealthReport {
  status: MailerHealthStatus;
  provider: MailerProvider;
  configured: boolean;
  gmailConfigured: boolean;
  resendConfigured: boolean;
  accessTokenObtained?: boolean;
  message: string;
}

export interface EmailSendResult {
  sent: boolean;
  messageId?: string;
  error?: string;
}

export interface ResendClientLike {
  emails: {
    send(payload: {
      from: string;
      to: string | string[];
      subject: string;
      html: string;
      text: string;
    }): Promise<{
      data: {id?: string} | null;
      error: {message?: string; statusCode?: number | null; name?: string} | null;
    }>;
  };
  domains: {
    list(): Promise<{
      data: unknown;
      error: {message?: string; statusCode?: number | null; name?: string} | null;
    }>;
  };
}

export interface GmailOAuthClientLike {
  setCredentials(credentials: {refresh_token?: string | null}): void;
  getAccessToken(): Promise<{token?: string | null} | string | null | undefined>;
  getTokenInfo(accessToken: string): Promise<{
    email?: string;
    scopes?: string[];
    expiry_date?: number;
  }>;
}

export interface GmailApiClientLike {
  users: {
    messages: {
      send(params: {
        userId: string;
        requestBody: {raw: string};
      }): Promise<{data?: {id?: string | null; threadId?: string | null}}>;
    };
  };
}

export const resendTransport = {
  createClient(apiKey: string): ResendClientLike {
    return new Resend(apiKey) as unknown as ResendClientLike;
  },
};

export const gmailTransport = {
  createOAuthClient(params: {
    clientId: string;
    clientSecret: string;
    redirectUri: string;
  }): GmailOAuthClientLike {
    return new google.auth.OAuth2(
      params.clientId,
      params.clientSecret,
      params.redirectUri
    ) as unknown as GmailOAuthClientLike;
  },
  createGmailClient(auth: GmailOAuthClientLike): GmailApiClientLike {
    return google.gmail({
      version: 'v1',
      auth: auth as unknown as Parameters<typeof google.gmail>[0]['auth'],
    }) as unknown as GmailApiClientLike;
  },
};

export function isGmailConfigured(): boolean {
  return Boolean(
    env.gmail.clientId &&
      env.gmail.clientSecret &&
      env.gmail.redirectUri &&
      env.gmail.senderEmail &&
      env.gmail.refreshToken
  );
}

export function isResendConfigured(): boolean {
  return Boolean(env.resend.apiKey && env.resend.fromEmail);
}

export function isMailerConfigured(): boolean {
  return isGmailConfigured() || isResendConfigured();
}

export function getActiveMailerProvider(): MailerProvider {
  if (isGmailConfigured()) {
    return 'gmail_api';
  }
  if (isResendConfigured()) {
    return 'resend';
  }
  return 'none';
}

function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

function encodeRfc2047Header(value: string): string {
  const cleaned = sanitizeHeaderValue(value);
  if (/^[\x20-\x7E]*$/.test(cleaned)) {
    return cleaned;
  }
  return `=?UTF-8?B?${Buffer.from(cleaned, 'utf8').toString('base64')}?=`;
}

export function buildGmailRawMessage(params: {
  from: string;
  to: string;
  subject: string;
  text: string;
  html: string;
}): string {
  const fromEmail = sanitizeHeaderValue(params.from);
  const toEmail = sanitizeHeaderValue(params.to);
  const subjectHeader = encodeRfc2047Header(params.subject);
  const boundary = `volunteerly-${crypto.randomBytes(12).toString('hex')}`;

  const textBase64 = Buffer.from(params.text, 'utf8').toString('base64');
  const htmlBase64 = Buffer.from(params.html, 'utf8').toString('base64');

  const mimeLines = [
    `From: VOLUNTEERLY <${fromEmail}>`,
    `To: ${toEmail}`,
    `Subject: ${subjectHeader}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    textBase64,
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    htmlBase64,
    `--${boundary}--`,
  ];

  return Buffer.from(mimeLines.join('\r\n'), 'utf8').toString('base64url');
}

function extractAccessTokenString(
  tokenResult: {token?: string | null} | string | null | undefined
): string {
  if (typeof tokenResult === 'string') {
    return tokenResult.trim();
  }
  if (tokenResult && typeof tokenResult === 'object' && typeof tokenResult.token === 'string') {
    return tokenResult.token.trim();
  }
  return '';
}

function extractSafeGoogleError(err: unknown, fallback: string): string {
  const googleErr = err as {
    response?: {data?: {error_description?: string; error?: {message?: string} | string}};
    message?: string;
  };
  const apiMessage =
    googleErr?.response?.data?.error_description ||
    (typeof googleErr?.response?.data?.error === 'object'
      ? googleErr.response.data.error?.message
      : googleErr?.response?.data?.error) ||
    (err instanceof Error ? err.message : fallback);
  return sanitizeLogText(String(apiMessage || fallback));
}

async function checkGmailHealth(): Promise<MailerHealthReport> {
  const gmailConfigured = isGmailConfigured();
  const resendConfigured = isResendConfigured();
  let accessTokenObtained = false;

  try {
    const authClient = gmailTransport.createOAuthClient({
      clientId: env.gmail.clientId,
      clientSecret: env.gmail.clientSecret,
      redirectUri: env.gmail.redirectUri,
    });
    authClient.setCredentials({refresh_token: env.gmail.refreshToken});

    const tokenResponse = await authClient.getAccessToken();
    const accessToken = extractAccessTokenString(tokenResponse);
    if (!accessToken) {
      return {
        status: 'error',
        provider: 'gmail_api',
        configured: gmailConfigured,
        gmailConfigured,
        resendConfigured,
        accessTokenObtained: false,
        message: 'Gmail API OAuth token refresh returned an empty access token.',
      };
    }

    accessTokenObtained = true;

    const tokenInfo = await authClient.getTokenInfo(accessToken);
    if (Array.isArray(tokenInfo.scopes) && !tokenInfo.scopes.includes(GMAIL_SEND_SCOPE)) {
      return {
        status: 'error',
        provider: 'gmail_api',
        configured: gmailConfigured,
        gmailConfigured,
        resendConfigured,
        accessTokenObtained: true,
        message:
          'Gmail API OAuth token is missing the required https://www.googleapis.com/auth/gmail.send permission.',
      };
    }

    if (
      tokenInfo.email &&
      tokenInfo.email.trim().toLowerCase() !== env.gmail.senderEmail.trim().toLowerCase()
    ) {
      return {
        status: 'error',
        provider: 'gmail_api',
        configured: gmailConfigured,
        gmailConfigured,
        resendConfigured,
        accessTokenObtained: true,
        message:
          'Gmail API OAuth token account does not match the configured GMAIL_SENDER_EMAIL.',
      };
    }

    return {
      status: 'verified',
      provider: 'gmail_api',
      configured: gmailConfigured,
      gmailConfigured,
      resendConfigured,
      accessTokenObtained: true,
      message: 'Gmail API OAuth 2.0 transport verified and ready.',
    };
  } catch (err) {
    return {
      status: 'error',
      provider: 'gmail_api',
      configured: gmailConfigured,
      gmailConfigured,
      resendConfigured,
      accessTokenObtained,
      message: extractSafeGoogleError(err, 'Gmail API OAuth 2.0 verification failed.'),
    };
  }
}

async function sendViaGmailApi(params: {
  to: string;
  subject: string;
  html: string;
  text: string;
}): Promise<EmailSendResult> {
  try {
    const authClient = gmailTransport.createOAuthClient({
      clientId: env.gmail.clientId,
      clientSecret: env.gmail.clientSecret,
      redirectUri: env.gmail.redirectUri,
    });
    authClient.setCredentials({refresh_token: env.gmail.refreshToken});

    const tokenResponse = await authClient.getAccessToken();
    const accessToken = extractAccessTokenString(tokenResponse);
    if (!accessToken) {
      return {
        sent: false,
        error: 'Gmail API OAuth token refresh failed to issue an access token.',
      };
    }

    const gmailClient = gmailTransport.createGmailClient(authClient);
    const raw = buildGmailRawMessage({
      from: env.gmail.senderEmail,
      to: params.to,
      subject: params.subject,
      text: params.text,
      html: params.html,
    });

    const response = await gmailClient.users.messages.send({
      userId: 'me',
      requestBody: {raw},
    });

    const messageId = response?.data?.id || undefined;
    if (!messageId) {
      return {
        sent: false,
        error: 'Gmail API send response did not return a message ID.',
      };
    }

    return {
      sent: true,
      messageId,
    };
  } catch (err) {
    return {
      sent: false,
      error: extractSafeGoogleError(err, 'Failed to send email via Gmail API.'),
    };
  }
}

export async function checkMailerHealth(): Promise<MailerHealthReport> {
  const gmailConfigured = isGmailConfigured();
  const resendConfigured = isResendConfigured();

  if (gmailConfigured) {
    return checkGmailHealth();
  }

  if (!resendConfigured) {
    return {
      status: 'not_configured',
      provider: 'none',
      configured: false,
      gmailConfigured: false,
      resendConfigured: false,
      message:
        'Email credentials (Gmail API OAuth or RESEND_API_KEY/RESEND_FROM_EMAIL) are missing. Approval & notification emails cannot be dispatched until configured.',
    };
  }

  try {
    const client = resendTransport.createClient(env.resend.apiKey);
    const {error} = await client.domains.list();
    if (error) {
      if (error.name === 'restricted_api_key') {
        return {
          status: 'verified',
          provider: 'resend',
          configured: true,
          gmailConfigured: false,
          resendConfigured: true,
          message: 'Resend API key verified (sending-only access) and ready.',
        };
      }
      return {
        status: 'error',
        provider: 'resend',
        configured: true,
        gmailConfigured: false,
        resendConfigured: true,
        message: sanitizeLogText(error.message || 'Resend API verification failed.'),
      };
    }
    return {
      status: 'verified',
      provider: 'resend',
      configured: true,
      gmailConfigured: false,
      resendConfigured: true,
      message: 'Resend API transport verified and ready.',
    };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Resend transport verification failed.';
    return {
      status: 'error',
      provider: 'resend',
      configured: true,
      gmailConfigured: false,
      resendConfigured: true,
      message: sanitizeLogText(message),
    };
  }
}

export async function sendTransactionalEmail(params: {
  to: string;
  subject: string;
  html: string;
  text: string;
}): Promise<EmailSendResult> {
  if (isGmailConfigured()) {
    return sendViaGmailApi(params);
  }

  if (!isResendConfigured()) {
    return {
      sent: false,
      error:
        'Transactional email service is not configured on the server (configure Gmail API OAuth credentials or RESEND_API_KEY and RESEND_FROM_EMAIL).',
    };
  }

  try {
    const client = resendTransport.createClient(env.resend.apiKey);
    const {data, error} = await client.emails.send({
      from: env.resend.fromEmail,
      to: params.to,
      subject: params.subject,
      html: params.html,
      text: params.text,
    });

    if (error) {
      return {
        sent: false,
        error: sanitizeLogText(
          error.message || `Resend delivery failed (${error.name || 'unknown_error'}).`
        ),
      };
    }

    return {
      sent: true,
      messageId: data?.id,
    };
  } catch (err) {
    return {
      sent: false,
      error: sanitizeLogText(
        err instanceof Error ? err.message : 'Failed to send email via Resend.'
      ),
    };
  }
}
