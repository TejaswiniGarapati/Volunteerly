import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Bell,
  Check,
  CheckCheck,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';
import {
  fetchNotificationsApi,
  markAllNotificationsReadApi,
  markNotificationReadApi,
  type NotificationDto,
  type PaginationDto,
} from '../services/api';

const SEEN_TOASTS_KEY = 'volunteerly_seen_toast_ids_v1';
const MAX_STORED_TOAST_IDS = 150;

type NotificationFilter = 'all' | 'unread' | 'important' | 'promotional';

interface NotificationBellProps {
  token: string | null;
  onSessionExpired?: () => void;
  onNavigate?: (deepLink: string, notification: NotificationDto) => void;
}

function formatNotificationTime(iso?: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatTypeLabel(type: string): string {
  switch (type) {
    case 'verification':
      return 'Verification';
    case 'event':
      return 'Event';
    case 'event_update':
      return 'Event Update';
    case 'invitation':
      return 'Invitation';
    case 'waitlist':
      return 'Waitlist';
    case 'reminder':
      return 'Reminder';
    case 'task':
      return 'Task';
    case 'attendance':
      return 'Attendance';
    case 'credit':
      return 'Credits';
    case 'certificate':
      return 'Certificate';
    default:
      return 'Update';
  }
}

export function isImportantNotification(item: NotificationDto): boolean {
  return (
    item.priority === 'important' ||
    item.type === 'event_update' ||
    item.type === 'waitlist' ||
    item.type === 'verification'
  );
}

export function isPromotionalNotification(item: NotificationDto): boolean {
  return item.category === 'promotional' || item.type === 'invitation';
}

function readSeenToastIds(): Set<string> {
  if (typeof window === 'undefined' || !window.sessionStorage) {
    return new Set();
  }
  try {
    const raw = window.sessionStorage.getItem(SEEN_TOASTS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

function saveSeenToastIds(ids: Set<string>): void {
  if (typeof window === 'undefined' || !window.sessionStorage) {
    return;
  }
  try {
    const arr = Array.from(ids).slice(-MAX_STORED_TOAST_IDS);
    window.sessionStorage.setItem(SEEN_TOASTS_KEY, JSON.stringify(arr));
  } catch {
    // Ignore storage quota errors
  }
}

function resolveNotificationDeepLink(item: NotificationDto): string | null {
  if (item.deepLink && item.deepLink.startsWith('/')) {
    return item.deepLink;
  }
  if (item.type === 'invitation') {
    return `/dashboard?tab=invitations${
      item.relatedEntityId ? `&invitationId=${encodeURIComponent(item.relatedEntityId)}` : ''
    }`;
  }
  if (item.type === 'event_update' || item.type === 'waitlist' || item.type === 'event') {
    return `/dashboard?tab=registrations${
      item.eventId ? `&eventId=${encodeURIComponent(item.eventId)}` : ''
    }`;
  }
  if (item.type === 'task') return '/dashboard?tab=tasks';
  if (item.type === 'attendance') return '/dashboard?tab=attendance';
  if (item.type === 'credit') return '/dashboard?tab=credits';
  if (item.type === 'certificate') return '/dashboard?tab=certificates';
  return null;
}

export function NotificationBell({
  token,
  onSessionExpired,
  onNavigate,
}: NotificationBellProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const seenToastIdsRef = useRef<Set<string>>(readSeenToastIds());
  const baselineLoadedRef = useRef(false);

  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<NotificationFilter>('all');
  const [page, setPage] = useState(1);

  const [notifications, setNotifications] = useState<NotificationDto[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [pagination, setPagination] = useState<PaginationDto>({
    page: 1,
    limit: 10,
    total: 0,
    totalPages: 1,
  });

  const [toasts, setToasts] = useState<NotificationDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [markingId, setMarkingId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);

  const handleApiError = useCallback(
    (err: unknown, fallback: string): string => {
      const status = (err as {status?: number} | null)?.status;
      if (status === 401) {
        onSessionExpired?.();
      }
      return err instanceof Error ? err.message : fallback;
    },
    [onSessionExpired]
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item._id !== id));
  }, []);

  const loadNotifications = useCallback(
    async (opts?: {silent?: boolean}) => {
      if (!opts?.silent) {
        setLoading(true);
      }
      setError(null);
      try {
        const res = await fetchNotificationsApi(token, {
          page,
          limit: 10,
          unreadOnly: filter === 'unread',
        });
        setNotifications(res.notifications);
        setUnreadCount(res.unreadCount);
        setPagination(res.pagination);

        // Non-repeating toast pop-ups: seed existing IDs on initial load,
        // and only toast truly new unread arrivals on subsequent polls.
        if (!baselineLoadedRef.current) {
          for (const item of res.notifications) {
            seenToastIdsRef.current.add(item._id);
          }
          saveSeenToastIds(seenToastIdsRef.current);
          baselineLoadedRef.current = true;
        } else if (opts?.silent) {
          const fresh = res.notifications.filter(
            (item) => !item.isRead && !seenToastIdsRef.current.has(item._id)
          );
          if (fresh.length > 0) {
            for (const item of fresh) {
              seenToastIdsRef.current.add(item._id);
            }
            saveSeenToastIds(seenToastIdsRef.current);
            setToasts((prev) => {
              const existingIds = new Set(prev.map((t) => t._id));
              const next = [
                ...fresh.filter((item) => !existingIds.has(item._id)),
                ...prev,
              ].slice(0, 3);
              return next;
            });
          }
        }
      } catch (err) {
        setError(handleApiError(err, 'Unable to load notifications.'));
      } finally {
        if (!opts?.silent) {
          setLoading(false);
        }
      }
    },
    [token, page, filter, handleApiError]
  );

  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications]);

  useEffect(() => {
    const timer = setInterval(() => {
      void loadNotifications({silent: true});
    }, 45_000);
    return () => clearInterval(timer);
  }, [loadNotifications]);

  useEffect(() => {
    if (toasts.length === 0) return;
    const timer = setTimeout(() => {
      setToasts((prev) => prev.slice(0, Math.max(0, prev.length - 1)));
    }, 7000);
    return () => clearTimeout(timer);
  }, [toasts]);

  useEffect(() => {
    if (!open) return;

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    }

    function handlePointerDown(e: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handlePointerDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [open]);

  const visibleNotifications = useMemo(() => {
    if (filter === 'important') {
      return notifications.filter((item) => isImportantNotification(item));
    }
    if (filter === 'promotional') {
      return notifications.filter((item) => isPromotionalNotification(item));
    }
    return notifications;
  }, [notifications, filter]);

  const handleMarkRead = async (notification: NotificationDto) => {
    if (notification.isRead) return;
    setMarkingId(notification._id);
    setError(null);
    try {
      const res = await markNotificationReadApi(token, notification._id);
      setUnreadCount(res.unreadCount);
      setNotifications((prev) =>
        filter === 'unread'
          ? prev.filter((item) => item._id !== notification._id)
          : prev.map((item) =>
              item._id === notification._id ? {...item, isRead: true} : item
            )
      );
      if (filter === 'unread') {
        await loadNotifications({silent: true});
      }
    } catch (err) {
      setError(handleApiError(err, 'Failed to mark notification as read.'));
    } finally {
      setMarkingId(null);
    }
  };

  const handleMarkAllRead = async () => {
    if (unreadCount === 0) return;
    setMarkingAll(true);
    setError(null);
    try {
      const res = await markAllNotificationsReadApi(token);
      setUnreadCount(res.unreadCount);
      setNotifications((prev) =>
        filter === 'unread' ? [] : prev.map((item) => ({...item, isRead: true}))
      );
      if (filter === 'unread') {
        setPage(1);
        await loadNotifications({silent: true});
      }
    } catch (err) {
      setError(handleApiError(err, 'Failed to mark all notifications as read.'));
    } finally {
      setMarkingAll(false);
    }
  };

  const handleDeepLinkOpen = async (item: NotificationDto) => {
    const deepLink = resolveNotificationDeepLink(item);
    if (!item.isRead) {
      void handleMarkRead(item);
    }
    dismissToast(item._id);
    setOpen(false);
    if (deepLink && onNavigate) {
      onNavigate(deepLink, item);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) {
            void loadNotifications();
          }
        }}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={
          unreadCount > 0
            ? `Notifications (${unreadCount} unread)`
            : 'Notifications'
        }
        className="relative px-3 py-2 min-h-[40px] text-xs font-medium text-ink-primary bg-surface-muted border border-border-subtle rounded-lg hover:bg-[#EAEAE5] transition-colors inline-flex items-center gap-1.5 cursor-pointer"
      >
        <Bell className="w-4 h-4 text-ink-primary" />
        <span className="hidden sm:inline">Notifications</span>
        {unreadCount > 0 && (
          <span
            data-testid="notification-unread-badge"
            className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 text-[10px] font-mono font-semibold text-white bg-sage rounded-full tabular-nums"
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {/* Non-repeating Pop-up Toasts */}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          aria-label="New notification alerts"
          className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 w-[min(360px,calc(100vw-2rem))]"
        >
          {toasts.map((toast) => {
            const important = isImportantNotification(toast);
            const deepLink = resolveNotificationDeepLink(toast);
            return (
              <div
                key={toast._id}
                role="status"
                className={`rounded-xl border shadow-lg p-3.5 bg-surface ${
                  important
                    ? 'border-[#FCD34D] border-l-4 border-l-[#B45309]'
                    : 'border-border-subtle border-l-4 border-l-sage'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-wide font-semibold">
                      {important ? (
                        <AlertTriangle className="w-3 h-3 text-[#B45309] shrink-0" />
                      ) : (
                        <Sparkles className="w-3 h-3 text-sage shrink-0" />
                      )}
                      <span className={important ? 'text-[#92400E]' : 'text-sage'}>
                        {important ? 'Important Update' : formatTypeLabel(toast.type)}
                      </span>
                    </div>
                    <div className="text-xs font-semibold text-ink-primary mt-1">
                      {toast.title}
                    </div>
                    <p className="text-xs text-ink-secondary mt-0.5 line-clamp-2">
                      {toast.message}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => dismissToast(toast._id)}
                    aria-label="Dismiss notification alert"
                    className="p-1 text-ink-secondary hover:text-ink-primary rounded cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                {deepLink && onNavigate && (
                  <button
                    type="button"
                    onClick={() => void handleDeepLinkOpen(toast)}
                    className="mt-2 text-[11px] font-medium text-sage hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    <span>Open update</span>
                    <ArrowUpRight className="w-3 h-3" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {open && (
        <div
          role="dialog"
          aria-label="Notifications feed"
          className="fixed sm:absolute left-4 right-4 sm:left-auto sm:right-0 top-16 sm:top-full sm:mt-2 sm:w-[420px] max-h-[82vh] flex flex-col bg-surface border border-border-subtle rounded-xl shadow-lg z-50 overflow-hidden"
        >
          {/* Header */}
          <div className="px-4 py-3 border-b border-border-subtle bg-surface-muted/60 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-sm font-semibold text-ink-primary">
                Notifications
              </div>
              <div className="text-[11px] text-ink-secondary">
                {unreadCount > 0
                  ? `${unreadCount} unread update${unreadCount === 1 ? '' : 's'}`
                  : 'All caught up'}
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={unreadCount === 0 || markingAll}
                onClick={() => void handleMarkAllRead()}
                className="px-2.5 py-1.5 text-[11px] font-medium text-ink-primary bg-surface border border-border-subtle rounded-md hover:bg-surface-muted disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
              >
                <CheckCheck className="w-3.5 h-3.5 text-sage" />
                <span>{markingAll ? 'Updating...' : 'Mark all read'}</span>
              </button>
              <button
                type="button"
                onClick={() => void loadNotifications()}
                disabled={loading}
                aria-label="Refresh notifications"
                className="p-1.5 text-ink-secondary hover:text-ink-primary rounded-md border border-border-subtle bg-surface cursor-pointer disabled:opacity-50"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`}
                />
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close notifications"
                className="p-1.5 text-ink-secondary hover:text-ink-primary rounded-md cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Filter Bar */}
          <div className="px-4 py-2 border-b border-border-subtle flex items-center gap-1 bg-canvas/60 overflow-x-auto">
            {(
              [
                {id: 'all', label: 'All'},
                {id: 'unread', label: `Unread (${unreadCount})`},
                {id: 'important', label: 'Important'},
                {id: 'promotional', label: 'Invites & Promo'},
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setFilter(tab.id);
                  setPage(1);
                }}
                className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
                  filter === tab.id
                    ? 'bg-surface text-ink-primary border border-border-subtle shadow-sm'
                    : 'text-ink-secondary hover:text-ink-primary'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Content */}
          <div className="flex-1 overflow-y-auto divide-y divide-border-subtle">
            {error && (
              <div className="p-4 bg-[#FEF2F2] text-xs text-[#991B1B] flex items-center justify-between gap-2">
                <span>{error}</span>
                <button
                  type="button"
                  onClick={() => void loadNotifications()}
                  className="font-medium underline shrink-0 cursor-pointer"
                >
                  Retry
                </button>
              </div>
            )}

            {loading ? (
              <div className="p-4 space-y-3">
                {[1, 2, 3].map((k) => (
                  <div
                    key={k}
                    className="h-16 rounded-lg bg-surface-muted animate-pulse"
                  />
                ))}
              </div>
            ) : visibleNotifications.length === 0 ? (
              <div className="p-8 text-center space-y-1.5">
                <Bell className="w-7 h-7 text-ink-secondary mx-auto opacity-60" />
                <div className="text-sm font-medium text-ink-primary">
                  {filter === 'unread'
                    ? 'No unread notifications'
                    : filter === 'important'
                      ? 'No important updates on this page'
                      : filter === 'promotional'
                        ? 'No invitation or promotional updates on this page'
                        : 'No notifications yet'}
                </div>
                <p className="text-xs text-ink-secondary">
                  Event invitations, schedule changes, waitlist offers, attendance, credits, and certificates appear here.
                </p>
              </div>
            ) : (
              visibleNotifications.map((item) => {
                const isUnread = !item.isRead;
                const important = isImportantNotification(item);
                const promo = isPromotionalNotification(item);
                const deepLink = resolveNotificationDeepLink(item);
                return (
                  <div
                    key={item._id}
                    className={`p-3.5 transition-colors ${
                      isUnread
                        ? important
                          ? 'bg-[#FFFBEB]/70 border-l-2 border-l-[#B45309]'
                          : 'bg-[#F0FDF4]/60 border-l-2 border-l-sage'
                        : 'bg-surface'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center flex-wrap gap-1.5 min-w-0">
                        {isUnread && (
                          <span
                            aria-label="Unread"
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              important ? 'bg-[#B45309]' : 'bg-sage'
                            }`}
                          />
                        )}
                        <span
                          className={`text-[10px] font-mono uppercase tracking-wide font-semibold ${
                            important
                              ? 'text-[#92400E]'
                              : promo
                                ? 'text-ink-secondary'
                                : 'text-sage'
                          }`}
                        >
                          {important ? 'Important · ' : promo ? 'Promotional · ' : ''}
                          {formatTypeLabel(item.type)}
                        </span>
                        <span className="text-[10px] font-mono text-ink-secondary">
                          · {formatNotificationTime(item.createdAt)}
                        </span>
                      </div>

                      {isUnread && (
                        <button
                          type="button"
                          disabled={markingId === item._id}
                          onClick={() => void handleMarkRead(item)}
                          className="text-[11px] font-medium text-sage hover:underline inline-flex items-center gap-0.5 shrink-0 cursor-pointer disabled:opacity-50"
                        >
                          <Check className="w-3 h-3" />
                          <span>
                            {markingId === item._id ? 'Saving...' : 'Mark read'}
                          </span>
                        </button>
                      )}
                    </div>

                    <div
                      className={`text-xs mt-1 ${
                        isUnread
                          ? 'font-semibold text-ink-primary'
                          : 'font-medium text-ink-primary'
                      }`}
                    >
                      {item.title}
                    </div>
                    <p className="text-xs text-ink-secondary mt-0.5 leading-relaxed">
                      {item.message}
                    </p>

                    <div className="mt-2 flex items-center justify-between gap-2">
                      <span className="text-[10px] font-mono text-ink-secondary">
                        {item.emailSent ? 'Email confirmed' : 'In-app update'}
                      </span>
                      {deepLink && onNavigate && (
                        <button
                          type="button"
                          onClick={() => void handleDeepLinkOpen(item)}
                          className="text-[11px] font-medium text-sage hover:underline inline-flex items-center gap-1 cursor-pointer"
                        >
                          <span>View details</span>
                          <ArrowUpRight className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Pagination Footer */}
          {pagination.totalPages > 1 && (
            <div className="px-4 py-2.5 border-t border-border-subtle bg-surface-muted/50 flex items-center justify-between text-xs text-ink-secondary">
              <span className="font-mono tabular-nums">
                Page {pagination.page} / {pagination.totalPages} ({pagination.total})
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={pagination.page <= 1 || loading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="px-2.5 py-1 border border-border-subtle rounded bg-surface disabled:opacity-40 cursor-pointer"
                >
                  Prev
                </button>
                <button
                  type="button"
                  disabled={pagination.page >= pagination.totalPages || loading}
                  onClick={() =>
                    setPage((p) => Math.min(pagination.totalPages, p + 1))
                  }
                  className="px-2.5 py-1 border border-border-subtle rounded bg-surface disabled:opacity-40 cursor-pointer"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
