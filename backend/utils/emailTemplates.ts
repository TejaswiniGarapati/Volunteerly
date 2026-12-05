import {escapeHtml} from './sanitize.ts';

export function buildApprovalEmail(params: {
  recipientName: string;
  roleLabel: 'Student Volunteer' | 'NGO Organizer';
  uniquePlatformId: string;
  email: string;
  temporaryPassword: string;
  expiresAt: Date;
  loginUrl: string;
}): {subject: string; html: string; text: string} {
  const subject = `VOLUNTEERLY Account Approved — Your Unique ID (${params.uniquePlatformId})`;
  const expText = params.expiresAt.toUTCString();

  const text = [
    `Hello ${params.recipientName},`,
    '',
    `Your VOLUNTEERLY ${params.roleLabel} application has been verified and approved by an Administrator.`,
    '',
    `Unique Platform ID: ${params.uniquePlatformId}`,
    `Login Email: ${params.email}`,
    `Temporary Password: ${params.temporaryPassword}`,
    `Expires At: ${expText} (48 hours, single-use only)`,
    '',
    `Sign in at: ${params.loginUrl}`,
    'You will be required to change your temporary password immediately on first login.',
  ].join('\n');

  const html = `
    <div style="font-family: Arial, sans-serif; color: #1C1E1C; max-width: 580px; margin: 0 auto; line-height: 1.6;">
      <h2 style="color: #4A7C59;">VOLUNTEERLY Account Approved</h2>
      <p>Hello <strong>${escapeHtml(params.recipientName)}</strong>,</p>
      <p>Your <strong>${escapeHtml(params.roleLabel)}</strong> registration has been verified and approved.</p>
      <div style="background: #F3F3F1; border: 1px solid #E2E2DC; border-radius: 8px; padding: 16px; margin: 16px 0;">
        <p style="margin: 4px 0;"><strong>Unique Platform ID:</strong> <code>${escapeHtml(params.uniquePlatformId)}</code></p>
        <p style="margin: 4px 0;"><strong>Login Email:</strong> ${escapeHtml(params.email)}</p>
        <p style="margin: 4px 0;"><strong>Temporary Password:</strong> <code>${escapeHtml(params.temporaryPassword)}</code></p>
        <p style="margin: 4px 0;"><strong>Expiry:</strong> ${escapeHtml(expText)} (48 hours, single-use)</p>
      </div>
      <p>Sign in at <a href="${escapeHtml(params.loginUrl)}">${escapeHtml(params.loginUrl)}</a>. You must set a permanent password on your first login.</p>
    </div>
  `;

  return {subject, html, text};
}

export function buildRejectionEmail(params: {
  recipientName: string;
  roleLabel: 'Student Volunteer' | 'NGO Organizer';
  reason: string;
}): {subject: string; html: string; text: string} {
  const subject = 'VOLUNTEERLY Verification Update — Application Not Approved';
  const text = [
    `Hello ${params.recipientName},`,
    '',
    `Your VOLUNTEERLY ${params.roleLabel} verification request was not approved.`,
    `Administrator Reason: ${params.reason}`,
  ].join('\n');

  const html = `
    <div style="font-family: Arial, sans-serif; color: #1C1E1C; max-width: 580px; margin: 0 auto; line-height: 1.6;">
      <h2>VOLUNTEERLY Verification Update</h2>
      <p>Hello <strong>${escapeHtml(params.recipientName)}</strong>,</p>
      <p>Your <strong>${escapeHtml(params.roleLabel)}</strong> application was not approved at this time.</p>
      <div style="background: #FEF2F2; border: 1px solid #FECACA; border-radius: 8px; padding: 14px; margin: 16px 0;">
        <strong>Reason:</strong> ${escapeHtml(params.reason)}
      </div>
    </div>
  `;

  return {subject, html, text};
}

export function buildRequestDocsEmail(params: {
  recipientName: string;
  roleLabel: 'Student Volunteer' | 'NGO Organizer';
  remarks: string;
  resubmitUrl: string;
  expiresAt: Date;
}): {subject: string; html: string; text: string} {
  const subject = 'VOLUNTEERLY Action Required — Additional Verification Documents Requested';
  const text = [
    `Hello ${params.recipientName},`,
    '',
    `An administrator reviewed your VOLUNTEERLY ${params.roleLabel} application and requested additional supporting documents:`,
    params.remarks,
    '',
    `Upload your documents securely here (expires ${params.expiresAt.toUTCString()}):`,
    params.resubmitUrl,
  ].join('\n');

  const html = `
    <div style="font-family: Arial, sans-serif; color: #1C1E1C; max-width: 580px; margin: 0 auto; line-height: 1.6;">
      <h2 style="color: #4A7C59;">Additional Verification Documents Requested</h2>
      <p>Hello <strong>${escapeHtml(params.recipientName)}</strong>,</p>
      <p>An administrator reviewed your <strong>${escapeHtml(params.roleLabel)}</strong> application and requested additional documentation:</p>
      <div style="background: #F3F3F1; border: 1px solid #E2E2DC; border-radius: 8px; padding: 14px; margin: 16px 0;">
        ${escapeHtml(params.remarks)}
      </div>
      <p>Submit the requested files securely using this link before ${escapeHtml(params.expiresAt.toUTCString())}:</p>
      <p><a href="${escapeHtml(params.resubmitUrl)}">${escapeHtml(params.resubmitUrl)}</a></p>
    </div>
  `;

  return {subject, html, text};
}
