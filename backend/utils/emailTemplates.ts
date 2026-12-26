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

// ============================================================================
// Phase 5: Event Engagement, Lifecycle, Waitlist & Digest Email Templates
// ============================================================================

export function safeEmailUrl(rawUrl?: string | null): string {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}

function formatDateReadable(value?: Date | string | null): string {
  if (!value) return 'TBD';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toUTCString();
}

function wrapVolunteerlyEmail(params: {
  heading: string;
  accentColor?: string;
  badgeText?: string;
  bodyHtml: string;
  ctaLabel?: string;
  ctaUrl?: string;
  footerNote?: string;
}): string {
  const accent = params.accentColor || '#4A7C59';
  const safeUrl = safeEmailUrl(params.ctaUrl);
  const badgeHtml = params.badgeText
    ? `<span style="display:inline-block;background:${accent}18;color:${accent};font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;padding:3px 10px;border-radius:999px;margin-bottom:8px;">${escapeHtml(params.badgeText)}</span>`
    : '';
  const ctaHtml =
    safeUrl && params.ctaLabel
      ? `<p style="margin:20px 0 8px;"><a href="${escapeHtml(safeUrl)}" style="display:inline-block;background:${accent};color:#FFFFFF;text-decoration:none;font-weight:600;font-size:14px;padding:10px 18px;border-radius:8px;">${escapeHtml(params.ctaLabel)}</a></p>`
      : '';
  const footer =
    params.footerNote ||
    'You received this email from VOLUNTEERLY. You can manage your notification preferences and quiet hours in your student dashboard.';

  return `
    <div style="font-family:Arial,Helvetica,sans-serif;color:#1C1E1C;max-width:600px;margin:0 auto;line-height:1.6;background:#FFFFFF;border:1px solid #E2E2DC;border-radius:12px;overflow:hidden;">
      <div style="background:#F7F8F6;border-bottom:1px solid #E2E2DC;padding:20px 24px;">
        <div style="font-size:12px;font-weight:700;letter-spacing:0.1em;color:${accent};margin-bottom:6px;">VOLUNTEERLY</div>
        ${badgeHtml}
        <h2 style="margin:0;color:#1C1E1C;font-size:20px;font-weight:700;">${escapeHtml(params.heading)}</h2>
      </div>
      <div style="padding:20px 24px;">
        ${params.bodyHtml}
        ${ctaHtml}
      </div>
      <div style="background:#F7F8F6;border-top:1px solid #E2E2DC;padding:14px 24px;font-size:12px;color:#5F665F;">
        ${escapeHtml(footer)}
      </div>
    </div>
  `.trim();
}

export function buildEventInvitationEmail(params: {
  recipientName: string;
  eventTitle: string;
  ngoName: string;
  category: string;
  location: string;
  isRemote: boolean;
  startDate: Date | string;
  matchScore: number;
  matchReasons: string[];
  actionUrl?: string;
}): {subject: string; html: string; text: string} {
  const modeLabel = params.isRemote ? 'Remote / Online' : params.location;
  const startLabel = formatDateReadable(params.startDate);
  const reasons = (params.matchReasons || []).slice(0, 4);
  const safeUrl = safeEmailUrl(params.actionUrl);
  const subject = `You're Invited: ${params.eventTitle} (${params.ngoName})`;

  const text = [
    `Hello ${params.recipientName},`,
    '',
    `${params.ngoName} published a volunteering opportunity that matches your interests:`,
    `Event: ${params.eventTitle}`,
    `Category: ${params.category}`,
    `When: ${startLabel}`,
    `Location: ${modeLabel}`,
    `Match Score: ${params.matchScore}%`,
    ...(reasons.length ? ['Why it matches:', ...reasons.map((r) => `- ${r}`)] : []),
    '',
    'Respond YES, NO, or MAYBE in VOLUNTEERLY (responding YES adds you to the interested list; registration confirms your seat).',
    ...(safeUrl ? [`View invitation: ${safeUrl}`] : []),
  ].join('\n');

  const reasonsHtml = reasons.length
    ? `<p style="margin:12px 0 4px;font-weight:600;">Why we matched you (${escapeHtml(String(params.matchScore))}% fit):</p>
       <ul style="margin:0 0 12px 18px;padding:0;">${reasons.map((r) => `<li style="margin:2px 0;">${escapeHtml(r)}</li>`).join('')}</ul>`
    : '';

  const html = wrapVolunteerlyEmail({
    heading: params.eventTitle,
    badgeText: 'Event Invitation',
    bodyHtml: `
      <p>Hello <strong>${escapeHtml(params.recipientName)}</strong>,</p>
      <p><strong>${escapeHtml(params.ngoName)}</strong> invited you to a volunteering opportunity matching your profile.</p>
      <div style="background:#F3F3F1;border:1px solid #E2E2DC;border-radius:8px;padding:14px;margin:14px 0;">
        <p style="margin:3px 0;"><strong>Category:</strong> ${escapeHtml(params.category)}</p>
        <p style="margin:3px 0;"><strong>When:</strong> ${escapeHtml(startLabel)}</p>
        <p style="margin:3px 0;"><strong>Location:</strong> ${escapeHtml(modeLabel)}</p>
      </div>
      ${reasonsHtml}
      <p style="font-size:13px;color:#4B524B;">You can reply YES, NO, or MAYBE anytime before the deadline. Replying YES does not automatically confirm registration.</p>
    `,
    ctaLabel: safeUrl ? 'View & Respond' : undefined,
    ctaUrl: safeUrl || undefined,
  });

  return {subject, html, text};
}

export function buildEventUpdateEmail(params: {
  recipientName: string;
  eventTitle: string;
  changeType: string;
  summary: string;
  previousValues?: Record<string, unknown>;
  newValues?: Record<string, unknown>;
  actionUrl?: string;
}): {subject: string; html: string; text: string} {
  const safeUrl = safeEmailUrl(params.actionUrl);
  const labelMap: Record<string, string> = {
    startDate: 'Start Date',
    endDate: 'End Date',
    timingSlot: 'Timing Slot',
    location: 'Location',
    isRemote: 'Mode',
    registrationDeadline: 'Registration Deadline',
    maxVolunteers: 'Max Volunteers',
    minVolunteers: 'Min Volunteers',
  };

  const keys = Object.keys({
    ...(params.previousValues || {}),
    ...(params.newValues || {}),
  });

  const changes = keys.map((key) => ({
    label: labelMap[key] || key,
    prev: String(params.previousValues?.[key] ?? '—'),
    next: String(params.newValues?.[key] ?? '—'),
  }));

  const subject = `Important Event Update: ${params.eventTitle}`;
  const text = [
    `Hello ${params.recipientName},`,
    '',
    `There is an important update for '${params.eventTitle}' (${params.changeType}):`,
    params.summary,
    ...changes.map((c) => `- ${c.label}: ${c.prev} -> ${c.next}`),
    ...(safeUrl ? ['', `View event details: ${safeUrl}`] : []),
  ].join('\n');

  const tableHtml = changes.length
    ? `<table style="width:100%;border-collapse:collapse;margin:14px 0;font-size:13px;">
        <thead>
          <tr style="background:#F3F3F1;">
            <th style="text-align:left;padding:8px;border:1px solid #E2E2DC;">Field</th>
            <th style="text-align:left;padding:8px;border:1px solid #E2E2DC;">Previous</th>
            <th style="text-align:left;padding:8px;border:1px solid #E2E2DC;">Updated</th>
          </tr>
        </thead>
        <tbody>
          ${changes
            .map(
              (c) => `<tr>
                <td style="padding:8px;border:1px solid #E2E2DC;font-weight:600;">${escapeHtml(c.label)}</td>
                <td style="padding:8px;border:1px solid #E2E2DC;color:#6B7280;">${escapeHtml(c.prev)}</td>
                <td style="padding:8px;border:1px solid #E2E2DC;color:#1C1E1C;font-weight:600;">${escapeHtml(c.next)}</td>
              </tr>`
            )
            .join('')}
        </tbody>
      </table>`
    : '';

  const html = wrapVolunteerlyEmail({
    heading: `Event Updated: ${params.eventTitle}`,
    accentColor: '#B45309',
    badgeText: 'Important Update',
    bodyHtml: `
      <p>Hello <strong>${escapeHtml(params.recipientName)}</strong>,</p>
      <p>${escapeHtml(params.summary)}</p>
      ${tableHtml}
    `,
    ctaLabel: safeUrl ? 'Review Event Details' : undefined,
    ctaUrl: safeUrl || undefined,
    footerNote:
      'This is an important transactional update regarding an event you are participating in or following.',
  });

  return {subject, html, text};
}

export function buildEventCancellationEmail(params: {
  recipientName: string;
  eventTitle: string;
  reason: string;
  actionUrl?: string;
}): {subject: string; html: string; text: string} {
  const safeUrl = safeEmailUrl(params.actionUrl);
  const subject = `Event Cancelled: ${params.eventTitle}`;
  const text = [
    `Hello ${params.recipientName},`,
    '',
    `The event '${params.eventTitle}' has been cancelled by the organizing NGO.`,
    `Reason: ${params.reason}`,
    'Any active registration for this event has been cancelled automatically.',
    ...(safeUrl ? ['', `Explore other opportunities: ${safeUrl}`] : []),
  ].join('\n');

  const html = wrapVolunteerlyEmail({
    heading: `Event Cancelled: ${params.eventTitle}`,
    accentColor: '#B91C1C',
    badgeText: 'Cancellation Notice',
    bodyHtml: `
      <p>Hello <strong>${escapeHtml(params.recipientName)}</strong>,</p>
      <p>The organizing NGO has cancelled <strong>${escapeHtml(params.eventTitle)}</strong>.</p>
      <div style="background:#FEF2F2;border:1px solid #FECACA;border-radius:8px;padding:14px;margin:14px 0;">
        <strong>Reason:</strong> ${escapeHtml(params.reason)}
      </div>
      <p>Any active registration you held for this event has been cancelled automatically.</p>
    `,
    ctaLabel: safeUrl ? 'Find Other Events' : undefined,
    ctaUrl: safeUrl || undefined,
    footerNote:
      'This is a critical transactional notice and cannot be suppressed by quiet hours or promotional pause.',
  });

  return {subject, html, text};
}

export function buildRegistrationConfirmationEmail(params: {
  recipientName: string;
  eventTitle: string;
  startDate?: Date | string | null;
  location?: string;
  statusLabel?: string;
  actionUrl?: string;
}): {subject: string; html: string; text: string} {
  const safeUrl = safeEmailUrl(params.actionUrl);
  const statusLabel = params.statusLabel || 'Submitted (Pending NGO Approval)';
  const subject = `Registration Confirmation: ${params.eventTitle}`;
  const text = [
    `Hello ${params.recipientName},`,
    '',
    `We received your registration for '${params.eventTitle}'.`,
    `Status: ${statusLabel}`,
    ...(params.startDate ? [`Date: ${formatDateReadable(params.startDate)}`] : []),
    ...(params.location ? [`Location: ${params.location}`] : []),
    ...(safeUrl ? ['', `View your registrations: ${safeUrl}`] : []),
  ].join('\n');

  const html = wrapVolunteerlyEmail({
    heading: 'Registration Received',
    badgeText: 'Registration Confirmation',
    bodyHtml: `
      <p>Hello <strong>${escapeHtml(params.recipientName)}</strong>,</p>
      <p>Your registration for <strong>${escapeHtml(params.eventTitle)}</strong> has been recorded.</p>
      <div style="background:#F3F3F1;border:1px solid #E2E2DC;border-radius:8px;padding:14px;margin:14px 0;">
        <p style="margin:3px 0;"><strong>Status:</strong> ${escapeHtml(statusLabel)}</p>
        ${params.startDate ? `<p style="margin:3px 0;"><strong>Date:</strong> ${escapeHtml(formatDateReadable(params.startDate))}</p>` : ''}
        ${params.location ? `<p style="margin:3px 0;"><strong>Location:</strong> ${escapeHtml(params.location)}</p>` : ''}
      </div>
    `,
    ctaLabel: safeUrl ? 'View My Registrations' : undefined,
    ctaUrl: safeUrl || undefined,
    footerNote: 'This is a transactional confirmation for your VOLUNTEERLY account.',
  });

  return {subject, html, text};
}

export function buildWaitlistUpdateEmail(params: {
  recipientName: string;
  eventTitle: string;
  stage: 'placed' | 'seat_offered' | 'seat_accepted' | 'seat_expired';
  waitlistPosition?: number | null;
  expiresAt?: Date | string | null;
  actionUrl?: string;
}): {subject: string; html: string; text: string} {
  const safeUrl = safeEmailUrl(params.actionUrl);
  const copyMap = {
    placed: {
      subject: `Waitlist Confirmed: ${params.eventTitle}`,
      heading: 'Added to Waitlist',
      badge: 'Waitlist Update',
      accent: '#4A7C59',
      body: `You have been placed on the waitlist for '${params.eventTitle}'${params.waitlistPosition ? ` at position #${params.waitlistPosition}` : ''}. We will notify you immediately if a seat opens.`,
    },
    seat_offered: {
      subject: `Action Required — Seat Offered: ${params.eventTitle}`,
      heading: 'A Volunteer Seat Is Available!',
      badge: 'Expiring Seat Offer',
      accent: '#B45309',
      body: `Good news! A seat opened up for '${params.eventTitle}'. Please accept your offer before ${formatDateReadable(params.expiresAt)} to secure your spot.`,
    },
    seat_accepted: {
      subject: `Seat Confirmed: ${params.eventTitle}`,
      heading: 'Waitlist Seat Confirmed',
      badge: 'Confirmed',
      accent: '#4A7C59',
      body: `You accepted your waitlist offer for '${params.eventTitle}'. Your registration is now approved.`,
    },
    seat_expired: {
      subject: `Waitlist Offer Expired: ${params.eventTitle}`,
      heading: 'Seat Offer Window Expired',
      badge: 'Waitlist Update',
      accent: '#6B7280',
      body: `Your temporary seat offer for '${params.eventTitle}' expired and was rotated to the back of the waitlist queue so another waiting student could accept.`,
    },
  };
  const cfg = copyMap[params.stage];
  const text = [
    `Hello ${params.recipientName},`,
    '',
    cfg.body,
    ...(safeUrl ? ['', `Manage registration: ${safeUrl}`] : []),
  ].join('\n');

  const html = wrapVolunteerlyEmail({
    heading: cfg.heading,
    badgeText: cfg.badge,
    accentColor: cfg.accent,
    bodyHtml: `
      <p>Hello <strong>${escapeHtml(params.recipientName)}</strong>,</p>
      <p>${escapeHtml(cfg.body)}</p>
    `,
    ctaLabel: safeUrl ? (params.stage === 'seat_offered' ? 'Accept Seat Offer' : 'View Event') : undefined,
    ctaUrl: safeUrl || undefined,
    footerNote:
      'This is a transactional waitlist update for your VOLUNTEERLY registration.',
  });

  return {subject: cfg.subject, html, text};
}

export function buildApplicationStatusEmail(params: {
  recipientName: string;
  eventTitle: string;
  outcome: 'approved' | 'rejected';
  reason?: string;
  actionUrl?: string;
}): {subject: string; html: string; text: string} {
  const safeUrl = safeEmailUrl(params.actionUrl);
  const isApproved = params.outcome === 'approved';
  const subject = isApproved
    ? `Registration Approved: ${params.eventTitle}`
    : `Registration Update: ${params.eventTitle}`;

  const text = [
    `Hello ${params.recipientName},`,
    '',
    isApproved
      ? `Your registration for '${params.eventTitle}' has been approved by the organizing NGO.`
      : `Your registration for '${params.eventTitle}' was not approved.${params.reason ? ` Reason: ${params.reason}` : ''}`,
    ...(safeUrl ? ['', `View details: ${safeUrl}`] : []),
  ].join('\n');

  const html = wrapVolunteerlyEmail({
    heading: isApproved ? 'Registration Approved' : 'Registration Not Approved',
    badgeText: isApproved ? 'Approved' : 'Application Update',
    accentColor: isApproved ? '#4A7C59' : '#B91C1C',
    bodyHtml: `
      <p>Hello <strong>${escapeHtml(params.recipientName)}</strong>,</p>
      <p>${
        isApproved
          ? `Your volunteer registration for <strong>${escapeHtml(params.eventTitle)}</strong> has been approved.`
          : `Your volunteer application for <strong>${escapeHtml(params.eventTitle)}</strong> was not approved.`
      }</p>
      ${
        !isApproved && params.reason
          ? `<div style="background:#FEF2F2;border:1px solid #FECACA;border-radius:8px;padding:12px;margin:14px 0;"><strong>Reason:</strong> ${escapeHtml(params.reason)}</div>`
          : ''
      }
    `,
    ctaLabel: safeUrl ? 'Open Dashboard' : undefined,
    ctaUrl: safeUrl || undefined,
    footerNote: 'This is a transactional registration decision notice from VOLUNTEERLY.',
  });

  return {subject, html, text};
}

export function buildImportantVolunteeringUpdateEmail(params: {
  recipientName: string;
  title: string;
  message: string;
  badgeText?: string;
  actionUrl?: string;
}): {subject: string; html: string; text: string} {
  const safeUrl = safeEmailUrl(params.actionUrl);
  const subject = `VOLUNTEERLY: ${params.title}`;
  const text = [
    `Hello ${params.recipientName},`,
    '',
    params.message,
    ...(safeUrl ? ['', `View in VOLUNTEERLY: ${safeUrl}`] : []),
  ].join('\n');

  const html = wrapVolunteerlyEmail({
    heading: params.title,
    badgeText: params.badgeText || 'Volunteering Update',
    bodyHtml: `
      <p>Hello <strong>${escapeHtml(params.recipientName)}</strong>,</p>
      <p>${escapeHtml(params.message)}</p>
    `,
    ctaLabel: safeUrl ? 'View Details' : undefined,
    ctaUrl: safeUrl || undefined,
    footerNote: 'This is an important account update from VOLUNTEERLY.',
  });

  return {subject, html, text};
}

export function buildDigestEmail(params: {
  recipientName: string;
  frequency: 'daily' | 'weekly';
  periodLabel: string;
  items: Array<{title: string; summary: string; url?: string}>;
  actionUrl?: string;
}): {subject: string; html: string; text: string} {
  const safeUrl = safeEmailUrl(params.actionUrl);
  const label = params.frequency === 'daily' ? 'Daily' : 'Weekly';
  const subject = `Your ${label} VOLUNTEERLY Summary (${params.periodLabel})`;

  const text = [
    `Hello ${params.recipientName},`,
    '',
    `Here is your ${label.toLowerCase()} summary of ${params.items.length} volunteering update(s) for ${params.periodLabel}:`,
    '',
    ...params.items.map((item, idx) => `${idx + 1}. ${item.title} — ${item.summary}`),
    ...(safeUrl ? ['', `Open VOLUNTEERLY: ${safeUrl}`] : []),
  ].join('\n');

  const itemsHtml = params.items
    .map((item) => {
      const itemUrl = safeEmailUrl(item.url);
      return `<li style="margin:10px 0;padding:10px;background:#F7F8F6;border:1px solid #E2E2DC;border-radius:8px;list-style:none;">
        <div style="font-weight:700;color:#1C1E1C;">${
          itemUrl
            ? `<a href="${escapeHtml(itemUrl)}" style="color:#1C1E1C;text-decoration:none;">${escapeHtml(item.title)}</a>`
            : escapeHtml(item.title)
        }</div>
        <div style="font-size:13px;color:#4B524B;margin-top:3px;">${escapeHtml(item.summary)}</div>
      </li>`;
    })
    .join('');

  const html = wrapVolunteerlyEmail({
    heading: `${label} Volunteering Summary`,
    badgeText: params.periodLabel,
    bodyHtml: `
      <p>Hello <strong>${escapeHtml(params.recipientName)}</strong>,</p>
      <p>You have <strong>${params.items.length}</strong> update(s) matched to your preferences:</p>
      <ul style="padding:0;margin:14px 0;">${itemsHtml}</ul>
    `,
    ctaLabel: safeUrl ? 'Open VOLUNTEERLY' : undefined,
    ctaUrl: safeUrl || undefined,
  });

  return {subject, html, text};
}
