import { useEffect, useState } from 'react';
import { api } from '@/api/client';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { lastActivity, noteActivity, subscribeActivity } from '@/lib/idle-activity';
import { logoutAndRedirect } from '@/lib/logout';
import { useT } from '@/lib/i18n';
import { useSession } from '@/stores/session';

/** How long before the deadline the warning opens. */
export const WARN_BEFORE_MS = 2 * 60_000;

/**
 * Warns before the workspace "Auto-logout after inactivity" signs this session
 * out (WCAG 2.2.1: a timeout must be announced, with a simple way to extend
 * it). The API enforces the timeout lazily, on the first request after the
 * deadline (apps/api/src/middleware.ts); without this, the next click after a
 * coffee break simply landed on the sign-in page.
 *
 * The minutes come from GET /api/me (idle_timeout_minutes, null for owners and
 * for anyone not bound), the clock from lib/idle-activity.ts. "Stay signed in"
 * makes one foreground request, which the API records as activity.
 */
export function IdleWarning() {
  const t = useT();
  const minutes = useSession((s) => s.user?.idle_timeout_minutes ?? null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!minutes || minutes <= 0) { setOpen(false); return; }
    const timeoutMs = minutes * 60_000;
    let timer: number | undefined;
    const schedule = () => {
      window.clearTimeout(timer);
      // Boot already made requests, so this is only 0 in an odd embed; count from now then.
      const since = lastActivity() || Date.now();
      const warnAt = since + timeoutMs - WARN_BEFORE_MS;
      const wait = warnAt - Date.now();
      if (wait <= 0) { setOpen(true); return; }
      // Activity elsewhere (another tab, a request here) moves the deadline, so
      // a warning already shown closes again.
      setOpen(false);
      timer = window.setTimeout(schedule, wait);
    };
    schedule();
    const stop = subscribeActivity(schedule);
    return () => { window.clearTimeout(timer); stop(); };
  }, [minutes]);

  const staySignedIn = async () => {
    setBusy(true);
    try {
      // Any authenticated foreground request counts; this one is cheap and
      // cached. A session already gone answers 401, and session-expiry sends
      // the tab to /login.
      await api('/api/me');
      noteActivity();
    } catch { /* the 401 path is handled by lib/session-expiry */ }
    setBusy(false);
  };

  if (!minutes) return null;

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) void staySignedIn(); }}>
      <DialogContent showCloseButton={false} className="sm:max-w-sm" data-testid="idle-warning">
        <DialogHeader>
          <DialogTitle>{t('common.heading.stillThere')}</DialogTitle>
          <DialogDescription>{t('common.description.weSignYouOutSoonWithoutActivity')}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => void logoutAndRedirect()}>{t('common.action.signOut')}</Button>
          <Button onClick={() => void staySignedIn()} disabled={busy} autoFocus>{t('common.action.staySignedIn')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
