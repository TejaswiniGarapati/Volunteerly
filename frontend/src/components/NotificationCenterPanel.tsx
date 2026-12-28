import React, {useCallback, useEffect, useState} from 'react';
import {Bell, BellOff, CheckCheck, MapPin, SlidersHorizontal} from 'lucide-react';
import {
  getNotificationPreferences,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  removePushSubscription,
  savePushSubscription,
  updateNotificationPreferences,
} from '../services/api';

const CATEGORIES = [
  'all',
  'urgent',
  'verification',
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
  createdAt: string;
}

interface NotificationCenterPanelProps {
  token: string | null;
  showNearbyControls?: boolean;
}

export const NotificationCenterPanel: React.FC<NotificationCenterPanelProps> = ({
  token,
  showNearbyControls = false,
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
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Bell className="h-5 w-5 text-indigo-600" />
          <h3 className="text-base font-semibold text-slate-900">Notification Center</h3>
          {unreadCount > 0 && (
            <span className="rounded-full bg-indigo-600 px-2 py-0.5 text-xs font-semibold text-white">
              {unreadCount} unread
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowPrefs((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Preferences
          </button>
          <button
            type="button"
            onClick={handleMarkAll}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <CheckCheck className="h-3.5 w-3.5" />
            Mark all read
          </button>
        </div>
      </div>

      {showPrefs && (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-slate-800">Browser Push Alerts</span>
            <button
              type="button"
              onClick={handleToggleBrowserPush}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium ${
                prefs.pushEnabled
                  ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                  : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
              }`}
            >
              {prefs.pushEnabled ? <Bell className="h-3.5 w-3.5" /> : <BellOff className="h-3.5 w-3.5" />}
              {prefs.pushEnabled ? 'Push Enabled' : 'Enable Browser Push'}
            </button>
          </div>
          <label className="flex items-center justify-between gap-2">
            <span className="text-slate-700">Email notifications</span>
            <input
              type="checkbox"
              checked={prefs.emailEnabled}
              onChange={(e) => setPrefs((p) => ({...p, emailEnabled: e.target.checked}))}
            />
          </label>
          {showNearbyControls && (
            <>
              <label className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 text-slate-700">
                  <MapPin className="h-3.5 w-3.5 text-indigo-500" />
                  Nearby event alerts (coarse location only, never shared)
                </span>
                <input
                  type="checkbox"
                  checked={prefs.nearbyEventsEnabled}
                  onChange={(e) => setPrefs((p) => ({...p, nearbyEventsEnabled: e.target.checked}))}
                />
              </label>
              <label className="flex items-center justify-between gap-2">
                <span className="text-slate-700">Discovery radius (km)</span>
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={prefs.nearbyRadiusKm}
                  onChange={(e) =>
                    setPrefs((p) => ({...p, nearbyRadiusKm: Number(e.target.value || 25)}))
                  }
                  className="w-20 rounded border border-slate-300 px-2 py-1 text-right"
                />
              </label>
            </>
          )}
          <div className="flex items-center justify-between gap-2 pt-1">
            <span className="text-[11px] text-slate-500">
              {statusMsg || 'Server-initiated background VAPID push requires VAPID keys on Render.'}
            </span>
            <button
              type="button"
              onClick={handleSavePrefs}
              className="rounded-lg bg-indigo-600 px-3 py-1.5 font-medium text-white hover:bg-indigo-700"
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
            className={`rounded-full px-2.5 py-1 text-[11px] font-medium capitalize transition ${
              selectedType === cat
                ? 'bg-indigo-600 text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            {cat}
          </button>
        ))}
        <label className="ml-auto inline-flex items-center gap-1.5 text-xs text-slate-600">
          <input
            type="checkbox"
            checked={unreadOnly}
            onChange={(e) => setUnreadOnly(e.target.checked)}
          />
          Unread only
        </label>
      </div>

      <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
        {loading && items.length === 0 ? (
          <p className="p-4 text-xs text-slate-500">Loading notifications...</p>
        ) : items.length === 0 ? (
          <p className="p-4 text-xs text-slate-500">No notifications in this filter.</p>
        ) : (
          items.map((n) => (
            <div
              key={n._id}
              className={`flex items-start justify-between gap-3 p-3 text-xs ${
                n.isRead ? 'bg-white' : 'bg-indigo-50/40'
              }`}
            >
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-700">
                    {n.type}
                  </span>
                  <span className="font-semibold text-slate-900">{n.title}</span>
                  {n.emailSent && (
                    <span className="text-[10px] text-emerald-700">Email sent</span>
                  )}
                </div>
                <p className="text-slate-600">{n.message}</p>
                <p className="text-[10px] text-slate-400">
                  {new Date(n.createdAt).toLocaleString()}
                </p>
              </div>
              {!n.isRead && (
                <button
                  type="button"
                  onClick={() => handleMarkRead(n._id)}
                  className="shrink-0 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                >
                  Mark read
                </button>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
};
