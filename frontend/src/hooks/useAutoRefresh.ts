import {useEffect, useRef} from 'react';

/**
 * Lightweight visibility-aware auto-refresh hook.
 * Refreshes dashboard data when the tab becomes visible, when the browser
 * regains focus/connectivity, and on a gentle interval while visible.
 * Pauses completely when hidden to avoid unnecessary API load.
 */
export function useAutoRefresh(
  onRefresh: () => void | Promise<unknown>,
  options: {
    enabled?: boolean;
    intervalMs?: number;
  } = {}
): void {
  const {enabled = true, intervalMs = 30_000} = options;
  const callbackRef = useRef(onRefresh);
  callbackRef.current = onRefresh;

  useEffect(() => {
    if (!enabled) return;

    const triggerIfVisible = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      Promise.resolve(callbackRef.current()).catch(() => undefined);
    };

    const intervalId = window.setInterval(triggerIfVisible, intervalMs);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        triggerIfVisible();
      }
    };
    const onFocus = () => triggerIfVisible();
    const onOnline = () => triggerIfVisible();

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onOnline);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onOnline);
    };
  }, [enabled, intervalMs]);
}
