export type NotificationUserRole = 'student' | 'ngo' | 'admin';

export interface NotificationLinkInput {
  type?: string | null;
  deepLink?: string | null;
  eventId?: string | null;
  relatedEntityId?: string | null;
  metadata?: Record<string, unknown> | null;
}

const VALID_STUDENT_TABS = new Set([
  'discover',
  'invitations',
  'registrations',
  'tasks',
  'attendance',
  'credits',
  'certificates',
  'feedback',
  'notifications',
  'profile',
  'compliance',
]);

const VALID_NGO_TABS = new Set([
  'events',
  'analytics',
  'notifications',
  'profile',
  'compliance',
]);

const VALID_ADMIN_TABS = new Set([
  'verifications',
  'exceptions',
  'recruitment',
  'analytics',
  'automation',
  'notifications',
]);

function isSafeRelativeLink(raw?: string | null): raw is string {
  if (!raw || typeof raw !== 'string') return false;
  if (!raw.startsWith('/') || raw.startsWith('//')) return false;
  return true;
}

function buildQueryLink(tab: string, params?: Record<string, string | null | undefined>): string {
  const qs = new URLSearchParams({tab});
  if (params) {
    for (const [key, value] of Object.entries(params)) {
      if (value && typeof value === 'string' && value.trim()) {
        qs.set(key, value.trim());
      }
    }
  }
  return `/dashboard?${qs.toString()}`;
}

/**
 * Resolves a role-aware, guaranteed-valid deep link for any notification item.
 * Returns null if no valid destination exists so the UI never renders a dead "View details" button.
 */
export function resolveNotificationDeepLink(
  item: NotificationLinkInput,
  role?: NotificationUserRole | null
): string | null {
  const effectiveRole: NotificationUserRole = role || 'student';

  if (isSafeRelativeLink(item.deepLink)) {
    try {
      const parsed = new URL(item.deepLink, 'https://volunteerly.local');
      const tab = parsed.searchParams.get('tab');
      if (!tab) return null;
      if (effectiveRole === 'student' && VALID_STUDENT_TABS.has(tab)) {
        return `${parsed.pathname}${parsed.search}`;
      }
      if (effectiveRole === 'ngo' && VALID_NGO_TABS.has(tab)) {
        return `${parsed.pathname}${parsed.search}`;
      }
      if (effectiveRole === 'admin' && VALID_ADMIN_TABS.has(tab)) {
        return `${parsed.pathname}${parsed.search}`;
      }
      // Fall through to role-specific mapping if a server link targeted a different role's tab.
    } catch {
      return null;
    }
  }

  const type = String(item.type || '').toLowerCase();
  const eventId = item.eventId || undefined;
  const entityId = item.relatedEntityId || undefined;
  const metaTaskId =
    typeof item.metadata?.taskId === 'string' && item.metadata.taskId.trim()
      ? item.metadata.taskId.trim()
      : undefined;
  const taskId = type === 'task' ? metaTaskId || entityId : undefined;

  if (effectiveRole === 'admin') {
    switch (type) {
      case 'verification':
      case 'compliance':
        return buildQueryLink('exceptions', {userId: entityId});
      case 'impact_report':
        return buildQueryLink('analytics', {eventId, reportId: entityId});
      case 'feedback':
        return buildQueryLink('analytics', {eventId, feedbackId: entityId});
      case 'safety':
      case 'shortage':
      case 'event':
      case 'event_update':
      case 'urgent':
      case 'waitlist':
        return buildQueryLink('recruitment', {eventId});
      case 'reminder':
        return buildQueryLink('automation', {eventId});
      case 'task':
        return buildQueryLink('verifications', {eventId, taskId});
      case 'attendance':
      case 'credit':
      case 'certificate':
        return buildQueryLink('verifications', {eventId});
      default:
        return null;
    }
  }

  if (effectiveRole === 'ngo') {
    switch (type) {
      case 'compliance':
        return buildQueryLink('compliance');
      case 'verification':
        return buildQueryLink('profile');
      case 'impact_report':
        return buildQueryLink('analytics', {eventId, reportId: entityId});
      case 'feedback':
        return buildQueryLink('analytics', {eventId, feedbackId: entityId});
      case 'task':
        return buildQueryLink('events', {eventId, taskId});
      case 'event':
      case 'event_update':
      case 'waitlist':
      case 'reminder':
      case 'shortage':
      case 'safety':
      case 'urgent':
      case 'attendance':
      case 'credit':
      case 'certificate':
      case 'invitation':
        return buildQueryLink('events', {eventId});
      default:
        return null;
    }
  }

  // Student role
  switch (type) {
    case 'compliance':
      return buildQueryLink('compliance');
    case 'verification':
      return buildQueryLink('profile');
    case 'invitation':
      return buildQueryLink('invitations', {invitationId: entityId, eventId});
    case 'nearby':
      return buildQueryLink('discover', {eventId});
    case 'event':
    case 'event_update':
    case 'waitlist':
    case 'reminder':
    case 'safety':
    case 'shortage':
    case 'urgent':
      return buildQueryLink('registrations', {eventId});
    case 'task':
      return buildQueryLink('tasks', {eventId, taskId});
    case 'attendance':
      return buildQueryLink('attendance', {eventId});
    case 'credit':
      return buildQueryLink('credits', {eventId});
    case 'certificate':
      return buildQueryLink('certificates', {eventId});
    case 'feedback':
      return buildQueryLink('feedback', {eventId, feedbackId: entityId});
    default:
      return null;
  }
}
