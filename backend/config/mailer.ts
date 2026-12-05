import nodemailer, {type Transporter} from 'nodemailer';
import {env} from './env.ts';

export type MailerHealthStatus = 'verified' | 'not_configured' | 'error';

export interface MailerHealthReport {
  status: MailerHealthStatus;
  message: string;
}

export function isSmtpConfigured(): boolean {
  return Boolean(env.smtp.host && env.smtp.user && env.smtp.pass);
}

function createTransporter(): Transporter | null {
  if (!isSmtpConfigured()) {
    return null;
  }

  return nodemailer.createTransport({
    host: env.smtp.host,
    port: env.smtp.port,
    secure: env.smtp.secure,
    auth: {
      user: env.smtp.user,
      pass: env.smtp.pass,
    },
    connectionTimeout: 5000,
    greetingTimeout: 5000,
  });
}

export async function checkMailerHealth(): Promise<MailerHealthReport> {
  const transporter = createTransporter();
  if (!transporter) {
    return {
      status: 'not_configured',
      message:
        'SMTP credentials (SMTP_HOST, SMTP_USER, SMTP_PASS) are missing. Approval & notification emails cannot be dispatched until configured.',
    };
  }

  try {
    await transporter.verify();
    return {
      status: 'verified',
      message: 'Nodemailer SMTP transport verified and ready.',
    };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'SMTP transport verification failed.';
    return {
      status: 'error',
      message,
    };
  }
}

export interface EmailSendResult {
  sent: boolean;
  messageId?: string;
  error?: string;
}

export async function sendTransactionalEmail(params: {
  to: string;
  subject: string;
  html: string;
  text: string;
}): Promise<EmailSendResult> {
  const transporter = createTransporter();
  if (!transporter) {
    return {
      sent: false,
      error: 'SMTP transport is not configured on the server.',
    };
  }

  try {
    const info = await transporter.sendMail({
      from: env.smtp.from || env.smtp.user,
      to: params.to,
      subject: params.subject,
      html: params.html,
      text: params.text,
    });
    return {
      sent: true,
      messageId: info.messageId,
    };
  } catch (err) {
    return {
      sent: false,
      error: err instanceof Error ? err.message : 'Failed to send email via SMTP.',
    };
  }
}
