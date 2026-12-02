import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { fetchSurvey, markShown, answerSurvey, skipSurvey, type ClientSurvey, type SurveyAnswer } from '@/api/feedback';
import { useSession } from '@/stores/session';
import { useUploads, uploadSummary } from '@/stores/uploads';
import { useLocale } from '@/lib/i18n';

const LAST_FETCH_KEY = 'dosya.survey.lastFetch';
const FETCH_EVERY_MS = 6 * 60 * 60 * 1000;
const IDLE_MS = 20_000;

/**
 * Dashboard and Files only: never sign-in, onboarding, vault unlock, the viewer or share pages.
 * The file viewer is an overlay on /files (`?view=<id>`), so that route is not a main screen.
 */
export const isMainScreen = (pathname: string, search = '') =>
  (pathname === '/' || pathname.startsWith('/files')) && !new URLSearchParams(search).has('view');

const tabVisible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';

function defaultStorage(): Storage | undefined {
  try { return window.localStorage; } catch { return undefined; }
}

export interface UseSurveyOptions {
  now?: () => number;
  idleMs?: number;
  storage?: Storage;
}

/**
 * Decides when to ask the API for a survey and when to show it. One request per
 * launch and at most every 6 h; the card appears after `idleMs` on a main screen
 * with no upload running and the tab in view, once per page session. The API's
 * `shown` call has the last word: a false answer shows nothing.
 */
export function useSurvey({ now = Date.now, idleMs = IDLE_MS, storage }: UseSurveyOptions = {}) {
  const { pathname, search } = useLocation();
  const { locale } = useLocale();
  const enabled = useSession((s) => !!s.user && s.user.features?.feedback !== false);
  const uploadActive = useUploads((s) => uploadSummary(s.items).anyActive);

  const [visible, setVisible] = useState(tabVisible);
  const [pending, setPending] = useState<ClientSurvey | null>(null);
  const [shown, setShown] = useState<ClientSurvey | null>(null);
  const shownThisSession = useRef(false);
  const nowRef = useRef(now);
  const storageRef = useRef(storage);
  useEffect(() => { nowRef.current = now; storageRef.current = storage; });

  useEffect(() => {
    const onChange = () => setVisible(tabVisible());
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);

  // Fetch: on launch, and again when the tab comes back after 6 h. The request
  // is never cancelled by a re-run (tab hidden, locale change, StrictMode): the
  // result is kept and the show-gating below decides when to render it.
  // lastFetch is stamped only after a response, so a lost request is retried.
  const mounted = useRef(false);
  const inFlight = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (!enabled || !visible || pending || shownThisSession.current || inFlight.current) return;
    const store = storageRef.current ?? defaultStorage();
    try {
      const last = Number(store?.getItem(LAST_FETCH_KEY));
      if (last && nowRef.current() - last < FETCH_EVERY_MS) return;
    } catch { /* storage blocked: fall through and ask */ }
    inFlight.current = true;
    fetchSurvey(locale)
      .then((s) => {
        try { store?.setItem(LAST_FETCH_KEY, String(nowRef.current())); } catch { /* optional */ }
        if (mounted.current && s) setPending(s);
      })
      .catch(() => { /* optional */ })
      .finally(() => { inFlight.current = false; });
  }, [enabled, visible, pending, locale]);

  // Idle wait: restarts on route change, upload activity or the tab being hidden.
  const onMain = isMainScreen(pathname, search);
  useEffect(() => {
    if (!pending || shownThisSession.current || !onMain || uploadActive || !visible) return;
    const timer = setTimeout(async () => {
      shownThisSession.current = true;
      let ok = false;
      try { ok = await markShown(pending.id); } catch { /* treat as not shown */ }
      setPending(null);
      if (ok) setShown(pending);
    }, idleMs);
    return () => clearTimeout(timer);
  }, [pending, onMain, uploadActive, visible, idleMs]);

  const onAnswer = useCallback(async (answers: SurveyAnswer[]) => {
    if (!shown) return;
    const id = shown.id;
    setShown(null);
    try { await answerSurvey(id, answers); } catch { /* best effort: the card is already gone */ }
  }, [shown]);

  /** Skip, optionally keeping what was already answered (earlier questions of a multi-question survey). */
  const onSkip = useCallback(async (answers: SurveyAnswer[] = []) => {
    if (!shown) return;
    const id = shown.id;
    setShown(null);
    if (answers.length) { try { await answerSurvey(id, answers); } catch { /* best effort */ } }
    try { await skipSurvey(id); } catch { /* best effort */ }
  }, [shown]);

  return { survey: shown && onMain ? shown : null, onAnswer, onSkip, onClose: onSkip };
}
