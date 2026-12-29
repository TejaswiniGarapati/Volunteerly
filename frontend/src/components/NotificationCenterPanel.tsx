import React, {useCallback, useEffect, useState} from 'react';
import {ArrowUpRight, Bell, BellOff, CheckCheck, MapPin, SlidersHorizontal} from 'lucide-react';
import {
  getNotificationPreferences,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  removePushSubscription,
  savePushSubscription,
  updateNotificationPreferences,
} from '../services/api';
import {
  resolveNotificationDeepLink,
  type NotificationUserRole,
} from '../utils/notificationLinks';

const CATEGORIES = [
  'all',
  'urgent',
  'verification',
  'compliance',
  'impact_report',
  'nearby',
  'event',
  'task',
  'attendance',
  'credit',
  'certificate',
  'safety',
  'shortage',
  'waitlist',
  'reminder',
  'feedback',
] as const;

interface NotificationItem {
  _id: string;
  title: string;
  message: string;
  type: string;
  isRead: boolean;
  emailSent?: boolean;
  deepLink?: string | null;
  eventId?: string | null;
  relatedEntityId?: string | null;
  createdAt: string;
}

interface NotificationCenterPanelProps {
  token: string | null;
  role?: NotificationUserRole | null;
  showNearbyControls?: boolean;
  onNavigate?: (deepLink: string, notification: NotificationItem) => void;
}

export const NotificationCenterPanel: React.FC<NotificationCenterPanelProps> = ({
  token,
  role,
  showNearbyControls = false,
  onNavigate,
}) => {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [selectedType, setSelectedType] = useState<string>('all');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [showPrefs, setShowPrefs] = useState(false);
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [prefs, setPrefs] = useState({
    pushEnabled: false,
    emailEnabled: true,
    nearbyEventsEnabled: true,
    nearbyRadiusKm: 25,
    pausePromotional: false,
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await listNotifications(token, {
        type: selectedType === 'all' ? undefined : selectedType,
        unreadOnly,
        limit: 20,
      });
      setItems((data.notifications || []) as NotificationItem[]);
      setUnreadCount(Number(data.unreadCount || 0));
    } catch {
      // keep existing UI state on transient failure
    } finally {
      setLoading(false);
    }
  }, [token, selectedType, unreadOnly]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    getNotificationPreferences(token)
      .then((res) => {
        if (res?.preferences) {
          setPrefs({
            pushEnabled: Boolean(res.preferences.pushEnabled),
            emailEnabled: res.preferences.emailEnabled !== false,
            nearbyEventsEnabled: res.preferences.nearbyEventsEnabled !== false,
            nearbyRadiusKm: Number(res.preferences.nearbyRadiusKm || 25),
            pausePromotional: Boolean(res.preferences.pausePromotional),
          });
        }
      })
      .catch(() => undefined);
  }, [token]);

  const handleMarkRead = async (id: string) => {
    await markNotificationRead(token, id).catch(() => undefined);
    await load();
  };

  const handleMarkAll = async () => {
    await markAllNotificationsRead(token).catch(() => undefined);
    await load();
  };

  const handleSavePrefs = async () => {
    setStatusMsg(null);
    try {
      await updateNotificationPreferences(token, prefs);
      setStatusMsg('Notification preferences saved.');
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Unable to save preferences.');
    }
  };

  const handleToggleBrowserPush = async () => {
    setStatusMsg(null);
    if (prefs.pushEnabled) {
      await removePushSubscription(token).catch(() => undefined);
      setPrefs((p) => ({...p, pushEnabled: false}));
      setStatusMsg('Browser push notifications disabled.');
      return;
    }
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setStatusMsg('This browser does not support desktop push notifications.');
      return;
    }
    try {
      const permission = await window.Notification.requestPermission();
      if (permission !== 'granted') {
        setStatusMsg('Browser notification permission was denied.');
        return;
      }
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.register('/sw.js');
        const existingSub = await reg.pushManager?.getSubscription?.();
        if (existingSub) {
          const json = existingSub.toJSON();
          await savePushSubscription(token, {
            endpoint: existingSub.endpoint,
            keys: json.keys,
          });
        }
      }
      await updateNotificationPreferences(token, {pushEnabled: true});
      setPrefs((p) => ({...p, pushEnabled: true}));
      setStatusMsg('Browser push permission enabled and service worker registered.');
    } catch {
      setStatusMsg('Could not register push subscription right now.');
    }
  };

  return (
    <div className="rounded-xl border border-border-subtle bg-surface p-5 space-y-4 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Bell className="h-5 w-5 text-sage shrink-0" />
          <h3 className="text-base font-semibold text-ink-primary">Notification Center</h3>
          {unreadCount > 0 && (
            <span className="rounded-md bg-sage px-2 py-0.5 text-xs font-semibold text-white">
              {unreadCount} unread
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowPrefs((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border-subtle bg-canvas px-3 py-1.5 text-xs font-medium text-ink-primary hover:bg-surface-muted transition-colors cursor-pointer"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Preferences
          </button>
          <button
            type="button"
            onClick={() => void handleMarkAll()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border-subtle bg-canvas px-3 py-1.5 text-xs font-medium text-ink-primary hover:bg-surface-muted transition-colors cursor-pointer"
          >
            <CheckCheck className="h-3.5 w-3.5" />
            Mark all read
          </button>
        </div>
      </div>

      {showPrefs && (
        <div className="rounded-xl border border-border-subtle bg-canvas p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-ink-primary">Browser Push Alerts</span>
            <button
              type="button"
              onClick={() => void handleToggleBrowserPush()}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition-colors cursor-pointer ${
                prefs.pushEnabled
                  ? 'bg-sage text-white hover:bg-sage-hover'
                  : 'border border-border-subtle bg-surface text-ink-primary hover:bg-surface-muted'
              }`}
            >
              {prefs.pushEnabled ? <Bell className="h-3.5 w-3.5" /> : <BellOff className="h-3.5 w-3.5" />}
              {prefs.pushEnabled ? 'Push Enabled' : 'Enable Browser Push'}
            </button>
          </div>
          <label className="flex items-center justify-between gap-2 cursor-pointer">
            <span className="text-ink-primary">Email notifications</span>
            <input
              type="checkbox"
              checked={prefs.emailEnabled}
              onChange={(e) => setPrefs((p) => ({...p, emailEnabled: e.target.checked}))}
              className="accent-sage"
            />
          </label>
          {showNearbyControls && (
            <>
              <label className="flex items-center justify-between gap-2 cursor-pointer">
                <span className="inline-flex items-center gap-1.5 text-ink-primary">
                  <MapPin className="h-3.5 w-3.5 text-sage shrink-0" />
                  <span>Nearby event alerts (coarse location only, never shared)</span>
                </span>
                <input
                  type="checkbox"
                  checked={prefs.nearbyEventsEnabled}
                  onChange={(e) => setPrefs((p) => ({...p, nearbyEventsEnabled: e.target.checked}))}
                  className="accent-sage shrink-0"
                />
              </label>
              <label className="flex items-center justify-between gap-2">
                <span className="text-ink-primary">Discovery radius (km)</span>
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={prefs.nearbyRadiusKm}
                  onChange={(e) =>
                    setPrefs((p) => ({...p, nearbyRadiusKm: Number(e.target.value || 25)}))
                  }
                  className="w-20 rounded-lg border border-border-subtle bg-surface px-2 py-1 text-right text-ink-primary focus:outline-none focus:border-sage"
                />
              </label>
            </>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="text-[11px] text-ink-secondary">
              {statusMsg || 'Manage delivery channels and alert frequency.'}
            </span>
            <button
              type="button"
              onClick={() => void handleSavePrefs()}
              className="rounded-lg bg-sage px-3 py-1.5 font-medium text-white hover:bg-sage-hover transition-colors cursor-pointer"
            >
              Save
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        {CATEGORIES.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setSelectedType(cat)}
            className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium capitalize transition-colors cursor-pointer ${
              selectedType === cat
                ? 'border-sage bg-sage text-white'
                : 'border-border-subtle bg-canvas text-ink-secondary hover:bg-surface-muted hover:text-ink-primary'
            }`}
          >
            {cat}
          </button>
        ))}
        <label className="sm:ml-auto inline-flex items-center gap-1.5 text-xs text-ink-secondary cursor-pointer">
          <input
            type="checkbox"
            checked={unreadOnly}
            onChange={(e) => setUnreadOnly(e.target.checked)}
            className="accent-sage"
          />
          Unread only
        </label>
      </div>

      <div className="divide-y divide-border-subtle rounded-xl border border-border-subtle overflow-hidden">
        {loading && items.length === 0 ? (
          <p className="p-4 text-xs text-ink-secondary">Loading notifications...</p>
        ) : items.length === 0 ? (
          <p className="p-4 text-xs text-ink-secondary">No notifications in this filter.</p>
        ) : (
          items.map((n) => {
            const deepLink = resolveNotificationDeepLink(n, role);
            return (
              <div
                key={n._id}
                className={`flex flex-col sm:flex-row sm:items-start justify-between gap-3 p-3.5 text-xs ${
                  n.isRead ? 'bg-surface' : 'bg-[#F0FDF4]/60'
                }`}
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded border border-border-subtle bg-surface-muted px-1.5 py-0.5 text-[10px] font-semibold uppercase text-ink-secondary">
                      {n.type.replace(/_/g, ' ')}
                    </span>
                    <span className="font-semibold text-ink-primary">{n.title}</span>
                    {n.emailSent && (
                      <span className="text-[10px] font-medium text-[#166534]">Email sent</span>
                    )}
                  </div>
                  <p className="text-ink-secondary break-words">{n.message}</p>
                  <div className="flex flex-wrap items-center gap-3">
                    <p className="text-[10px] text-ink-secondary/80">
                      {new Date(n.createdAt).toLocaleString()}
                    </p>
                    {deepLink && onNavigate && (
                      <button
                        type="button"
                        onClick={() => {
                          if (!n.isRead) {
                            void handleMarkRead(n._id);
                          }
                          onNavigate(deepLink, n);
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-sage hover:underline cursor-pointer"
                      >
                        <span>View details</span>
                        <ArrowUpRight className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
                {!n.isRead && (
                  <button
                    type="button"
                    onClick={() => void handleMarkRead(n._id)}
                    className="shrink-0 self-start rounded-lg border border-border-subtle bg-canvas px-2.5 py-1 text-[11px] font-medium text-ink-primary hover:bg-surface-muted transition-colors cursor-pointer"
                  >
                    Mark read
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
