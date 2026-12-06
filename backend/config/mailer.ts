import {Resend} from 'resend';
import {env} from './env.ts';

export type MailerHealthStatus = 'verified' | 'not_configured' | 'error';

export interface MailerHealthReport {
  status: MailerHealthStatus;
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

export const resendTransport = {
  createClient(apiKey: string): ResendClientLike {
    return new Resend(apiKey) as unknown as ResendClientLike;
  },
};

export function isResendConfigured(): boolean {
  return Boolean(env.resend.apiKey && env.resend.fromEmail);
}

export async function checkMailerHealth(): Promise<MailerHealthReport> {
  if (!isResendConfigured()) {
    return {
      status: 'not_configured',
      message:
        'Resend email credentials (RESEND_API_KEY, RESEND_FROM_EMAIL) are missing. Approval & notification emails cannot be dispatched until configured.',
    };
  }

  try {
    const client = resendTransport.createClient(env.resend.apiKey);
    const {error} = await client.domains.list();
    if (error) {
      if (error.name === 'restricted_api_key') {
        return {
          status: 'verified',
          message: 'Resend API key verified (sending-only access) and ready.',
        };
      }
      return {
        status: 'error',
        message: error.message || 'Resend API verification failed.',
      };
    }
    return {
      status: 'verified',
      message: 'Resend API transport verified and ready.',
    };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Resend transport verification failed.';
    return {
      status: 'error',
      message,
    };
  }
}

export async function sendTransactionalEmail(params: {
  to: string;
  subject: string;
  html: string;
  text: string;
}): Promise<EmailSendResult> {
  if (!isResendConfigured()) {
    return {
      sent: false,
      error:
        'Resend email service is not configured on the server (RESEND_API_KEY and RESEND_FROM_EMAIL required).',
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
        error: error.message || `Resend delivery failed (${error.name || 'unknown_error'}).`,
      };
    }

    return {
      sent: true,
      messageId: data?.id,
    };
  } catch (err) {
    return {
      sent: false,
      error: err instanceof Error ? err.message : 'Failed to send email via Resend.',
    };
  }
}
