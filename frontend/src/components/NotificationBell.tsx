import {useCallback, useEffect, useRef, useState} from 'react';
import {Bell, Check, CheckCheck, RefreshCw, X} from 'lucide-react';
import {
  fetchNotificationsApi,
  markAllNotificationsReadApi,
  markNotificationReadApi,
  type NotificationDto,
  type PaginationDto,
} from '../services/api';

interface NotificationBellProps {
  token: string | null;
  onSessionExpired?: () => void;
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

export function NotificationBell({
  token,
  onSessionExpired,
}: NotificationBellProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [page, setPage] = useState(1);

  const [notifications, setNotifications] = useState<NotificationDto[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [pagination, setPagination] = useState<PaginationDto>({
    page: 1,
    limit: 10,
    total: 0,
    totalPages: 1,
  });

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
          unreadOnly,
        });
        setNotifications(res.notifications);
        setUnreadCount(res.unreadCount);
        setPagination(res.pagination);
      } catch (err) {
        setError(handleApiError(err, 'Unable to load notifications.'));
      } finally {
        if (!opts?.silent) {
          setLoading(false);
        }
      }
    },
    [token, page, unreadOnly, handleApiError]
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

  const handleMarkRead = async (notification: NotificationDto) => {
    if (notification.isRead) return;
    setMarkingId(notification._id);
    setError(null);
    try {
      const res = await markNotificationReadApi(token, notification._id);
      setUnreadCount(res.unreadCount);
      setNotifications((prev) =>
        unreadOnly
          ? prev.filter((item) => item._id !== notification._id)
          : prev.map((item) =>
              item._id === notification._id ? {...item, isRead: true} : item
            )
      );
      if (unreadOnly) {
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
        unreadOnly ? [] : prev.map((item) => ({...item, isRead: true}))
      );
      if (unreadOnly) {
        setPage(1);
        await loadNotifications({silent: true});
      }
    } catch (err) {
      setError(handleApiError(err, 'Failed to mark all notifications as read.'));
    } finally {
      setMarkingAll(false);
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

      {open && (
        <div
          role="dialog"
          aria-label="Notifications feed"
          className="fixed sm:absolute left-4 right-4 sm:left-auto sm:right-0 top-16 sm:top-full sm:mt-2 sm:w-[400px] max-h-[80vh] flex flex-col bg-surface border border-border-subtle rounded-xl shadow-lg z-50 overflow-hidden"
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
          <div className="px-4 py-2 border-b border-border-subtle flex items-center gap-1 bg-canvas/60">
            <button
              type="button"
              onClick={() => {
                setUnreadOnly(false);
                setPage(1);
              }}
              className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                !unreadOnly
                  ? 'bg-surface text-ink-primary border border-border-subtle shadow-sm'
                  : 'text-ink-secondary hover:text-ink-primary'
              }`}
            >
              All
            </button>
            <button
              type="button"
              onClick={() => {
                setUnreadOnly(true);
                setPage(1);
              }}
              className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                unreadOnly
                  ? 'bg-surface text-ink-primary border border-border-subtle shadow-sm'
                  : 'text-ink-secondary hover:text-ink-primary'
              }`}
            >
              Unread ({unreadCount})
            </button>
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
            ) : notifications.length === 0 ? (
              <div className="p-8 text-center space-y-1.5">
                <Bell className="w-7 h-7 text-ink-secondary mx-auto opacity-60" />
                <div className="text-sm font-medium text-ink-primary">
                  {unreadOnly ? 'No unread notifications' : 'No notifications yet'}
                </div>
                <p className="text-xs text-ink-secondary">
                  {unreadOnly
                    ? 'You have read all recent platform updates.'
                    : 'Verification decisions, event updates, attendance logs, credits, and certificates will appear here.'}
                </p>
              </div>
            ) : (
              notifications.map((item) => {
                const isUnread = !item.isRead;
                return (
                  <div
                    key={item._id}
                    className={`p-3.5 transition-colors ${
                      isUnread
                        ? 'bg-[#F0FDF4]/60 border-l-2 border-l-sage'
                        : 'bg-surface'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {isUnread && (
                          <span
                            aria-label="Unread"
                            className="w-2 h-2 rounded-full bg-sage shrink-0"
                          />
                        )}
                        <span className="text-[10px] font-mono uppercase tracking-wide text-sage font-semibold">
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
