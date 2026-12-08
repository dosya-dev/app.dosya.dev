import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { HeardFromStep } from '@/components/tour/heard-from-step';
import { useSession } from '@/stores/session';
import { useUploads, uploadSummary } from '@/stores/uploads';
import { useT } from '@/lib/i18n';

// Where someone has arrived and is not in the middle of something.
const PROMPT_PATHS = new Set(['/', '/files']);

// How long "Thanks!" stays before the strip goes.
const THANKS_MS = 2500;

export const dismissKey = (userId: string) => `dosya.heardFromPrompt.dismissed.${userId}`;

function wasDismissed(userId: string | undefined): boolean {
  if (!userId) return false;
  try { return localStorage.getItem(dismissKey(userId)) === '1'; } catch { return false; }
}

/**
 * The one-time dashboard ask of "Where did you hear about dosya?", for people
 * who skipped it in the welcome tour or signed up before it existed (12-07).
 *
 * Shown only when the API says it is unanswered (`heard_from_answered: false`;
 * an older API that omits the field shows nothing) and the tour is done, so a
 * new user is not asked twice in a row. "Not now" is remembered in this
 * browser only: the question is optional and an API change for a dismissal
 * flag is not worth it. Answering anywhere hides it everywhere, because the
 * flag comes from the API.
 */
export default function HeardFromPrompt() {
  const t = useT();
  const { pathname } = useLocation();
  const user = useSession((s) => s.user);
  const uploading = useUploads((s) => uploadSummary(s.items).anyActive);
  const [dismissed, setDismissed] = useState(() => wasDismissed(user?.id));
  const [answered, setAnswered] = useState(false);

  useEffect(() => { setDismissed(wasDismissed(user?.id)); }, [user?.id]);

  useEffect(() => {
    if (!answered) return;
    const timer = setTimeout(() => {
      // Mark it answered in the session, so it stays gone on the next page
      // without another GET /api/me.
      useSession.setState((s) => (s.user ? { user: { ...s.user, heard_from_answered: true } } : s));
    }, THANKS_MS);
    return () => clearTimeout(timer);
  }, [answered]);

  const notNow = () => {
    setDismissed(true);
    if (user) {
      try { localStorage.setItem(dismissKey(user.id), '1'); } catch { /* privacy mode: hidden for this visit only */ }
    }
  };

  if (!user || user.heard_from_answered !== false || user.tour_completed === false || dismissed) return null;
  if (!PROMPT_PATHS.has(pathname) || uploading) return null;

  return (
    <div className="flex items-start gap-2 px-4 py-2 border-b" data-testid="heard-from-prompt">
      <div className="flex-1 min-w-0">
        <HeardFromStep variant="strip" onAnswered={() => setAnswered(true)} />
      </div>
      {!answered && (
        <Button
          variant="ghost"
          size="sm"
          className="h-7 text-xs shrink-0 gap-1"
          onClick={notNow}
          data-testid="heard-from-prompt-dismiss"
        >
          <X className="size-3" aria-hidden="true" /> {t('profile.action.notNow')}
        </Button>
      )}
    </div>
  );
}
