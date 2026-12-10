import { api } from '@/api/client';
import { currentLocale, onLocaleChange } from '@/lib/i18n';
import { useSession } from '@/stores/session';

/**
 * Saves the language this browser shows to the account, so the server writes
 * notifications in it (PUT /api/me/language). The choice itself still lives
 * in this browser (locale-store.ts); this only tells the server.
 *
 * Sends when a signed-in user's language differs from the one GET /api/me
 * reported, and again whenever it changes. Each user/language pair is sent at
 * most once per page load; a failed send is retried on the next change.
 */
let lastSent: string | null = null;

function push(): void {
  const user = useSession.getState().user;
  if (!user) return;
  const locale = currentLocale();
  const key = `${user.id}:${locale}`;
  if (key === lastSent) return;
  lastSent = key;
  if (user.preferred_language === locale) return;
  api('/api/me/language', { method: 'PUT', body: JSON.stringify({ locale }) })
    .then(() => {
      const now = useSession.getState().user;
      if (now?.id === user.id) useSession.setState({ user: { ...now, preferred_language: locale } });
    })
    .catch(() => {
      if (lastSent === key) lastSent = null;
    });
}

/** Starts syncing; returns the stop function. */
export function startAccountLocaleSync(): () => void {
  push();
  const offLocale = onLocaleChange(push);
  const offSession = useSession.subscribe(push);
  return () => {
    offLocale();
    offSession();
  };
}

/** Test seam. */
export function __resetAccountLocaleSync(): void {
  lastSent = null;
}
