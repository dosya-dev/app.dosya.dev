// apps/web/src/pages/connect/ai.tsx
import { Fragment, useEffect, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { AuthShell, AUTH_MUTED, AUTH_OUTLINE_BUTTON, AUTH_SUBMIT } from '@/components/auth/auth-shell';
import { AuthAlert } from '@/components/auth/auth-alert';
import { Button } from '@/components/ui/button';
import { Loader2 } from 'lucide-react';
import { api, ApiError, API_BASE } from '@/api/client';
import { humanizeApiError } from '@/api/error-copy';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { rememberPostAuthPath } from '@/lib/post-auth-path';
import { AI_BRAND_MARKS, isAiBrand } from '@/lib/ai-brands';
import { Check, Lock, Monitor, ShieldCheck, TriangleAlert, X } from 'lucide-react';
import { t as translate, useT } from '@/lib/i18n';
import { richText } from '@/lib/rich-text';
import type { MessageKey } from '@/i18n/keys';
import { tidySpaces } from '@/pages/connect/carried-message';

/** What GET /api/oauth/consent returns. Every client string is untrusted:
 *  it comes from the app's own registration, so it renders as text only. */
interface ConsentView {
  client: {
    name: string; domain: string | null; redirectHost: string; redirectIsLoopback: boolean;
    /** Set by the API only for an app verified by its callback host. */
    brand?: string | null;
    by?: string | null;
  };
  scopes: { id: string; required: boolean }[];
  workspaces: { id: string; name: string }[];
}

const SCOPE_LABELS: Record<string, MessageKey> = {
  'files.read': 'connect-ai.label.readFilesAndFolders',
  'account.read': 'connect-ai.label.seeYourPlanAndStorage',
};

/** The authorization server's origin. In dev the API sits behind the Vite
 *  proxy on this origin; everywhere else it is api.dosya.dev. */
function apiOrigin(): string {
  return API_BASE ? new URL(API_BASE).origin : window.location.origin;
}

/** A resume target must be our own /authorize, or this page becomes an
 *  open redirector for anyone who can craft a link to it. */
function isOurAuthorizeUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.origin === apiOrigin() && u.pathname === '/authorize';
  } catch {
    return false;
  }
}

function errorText(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 410) return translate('connect-ai.description.thisRequestExpiredGoBackToYourAiAppAndConnect');
    try {
      const parsed = JSON.parse(err.body) as { error?: string };
      if (parsed.error) return humanizeApiError(parsed.error);
    } catch { /* non-JSON body */ }
    return translate('common.error.requestFailedErrstatusPleaseTryAgain', { errStatus: err.status });
  }
  return translate('connect-ai.error.couldNotConnectTheAppPleaseTryAgain');
}

/**
 * The footer sentence. TODO(catalog): the message uses {emphasis1} for BOTH the
 * redirect host and the account email, so the two cannot be told apart by name.
 * Every language puts the host first and the email second (checked for all of
 * them in vault-sweep.test.tsx), so the first slot is the host and the second
 * the email. Doubled spaces left by the absent optional part are collapsed in
 * the template only.
 */
function accessLine(message: string, host: string, email: string) {
  const parts = tidySpaces(message).split('{emphasis1}');
  return (
    <>
      {parts.map((part, i) => (
        <Fragment key={i}>
          {part}
          {i === 0 ? <strong>{host}</strong> : i === 1 && email ? <strong>{email}</strong> : null}
        </Fragment>
      ))}
    </>
  );
}

/**
 * /connect/ai - the consent page for connecting an AI assistant (Claude,
 * ChatGPT, or any MCP client) to one workspace, read-only.
 *
 * Two entries, both from api.dosya.dev/authorize:
 *  - `?resume=<authorize url>`: the person was not signed in. Sign in, then
 *    go back to /authorize, which now finds the session.
 *  - `?handle=<h>`: the request is validated and waiting. Show who is asking,
 *    let the person pick the workspace, and post the decision back.
 */
export default function ConnectAiPage() {
  const t = useT();
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const resume = params.get('resume') ?? '';
  const handle = params.get('handle') ?? '';

  const [view, setView] = useState<ConsentView | null>(null);
  const [accountEmail, setAccountEmail] = useState('');
  const [workspaceId, setWorkspaceId] = useState('');
  const [optional, setOptional] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [invalid, setInvalid] = useState(false);

  const toLogin = () => {
    rememberPostAuthPath(`${location.pathname}${location.search}`);
    navigate('/login');
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (resume) {
        if (!isOurAuthorizeUrl(resume)) { setInvalid(true); return; }
        try {
          await api('/api/me');
          if (!cancelled) window.location.assign(resume);
        } catch (e) {
          if (cancelled) return;
          if (e instanceof ApiError && e.status === 401) toLogin();
          else setError(errorText(e));
        }
        return;
      }
      if (!handle) { setInvalid(true); return; }
      try {
        const res = await api<{ ok: boolean; consent: ConsentView; account?: { email?: string } }>(`/api/oauth/consent?handle=${encodeURIComponent(handle)}`);
        if (cancelled) return;
        setView(res.consent);
        setAccountEmail(res.account?.email ?? '');
        setWorkspaceId(res.consent.workspaces.length === 1 ? res.consent.workspaces[0].id : '');
        setOptional(Object.fromEntries(res.consent.scopes.filter((s) => !s.required).map((s) => [s.id, true])));
      } catch (e) {
        if (cancelled) return;
        if (e instanceof ApiError && e.status === 401) toLogin();
        else setError(errorText(e));
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resume, handle]);

  const decide = async (decision: 'approve' | 'deny') => {
    if (!view) return;
    setBusy(true); setError('');
    try {
      const scopes = Object.entries(optional).filter(([, kept]) => kept).map(([id]) => id);
      const res = await api<{ ok: boolean; redirect: string }>('/api/oauth/consent', {
        method: 'POST',
        body: JSON.stringify(decision === 'approve'
          ? { handle, decision, workspace_id: workspaceId, scopes }
          : { handle, decision }),
      });
      // The redirect must go where this page said access would go. Anything
      // else did not come from this request, and following it would hand a
      // live authorization code to a host the person never saw.
      // Hostname, not host: the library reports redirectHost without the
      // port, and loopback clients (local MCP apps) always carry one.
      let host = '';
      try { host = new URL(res.redirect).hostname; } catch { /* malformed */ }
      if (host !== view.client.redirectHost) {
        setError(t('connect-ai.error.theServerReturnedAnUnexpectedDestination'));
        setBusy(false);
        return;
      }
      window.location.assign(res.redirect);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { toLogin(); return; }
      setError(errorText(e));
      setBusy(false);
    }
  };

  const body = () => {
    if (invalid) {
      return (
        <>
          <h1 className="text-[28px] font-bold leading-tight tracking-[-0.025em]">{t('connect-ai.error.thatLinkIsNotValid')}</h1>
          <p className={`text-[15px] ${AUTH_MUTED}`}>{t('connect-ai.description.startConnectingAgainFromYourAiApp')}</p>
        </>
      );
    }
    if (!view) {
      return error
        ? <AuthAlert tone="error" title={error} />
        : <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin" /></div>;
    }
    const c = view.client;
    const brand = isAiBrand(c.brand) ? c.brand : null;
    const mark = brand ? AI_BRAND_MARKS[brand] : null;
    // A verified app is named plainly; anything else keeps its self-declared
    // name in quotes, so it reads as a claim rather than an identity.
    const who = brand ? c.name : `\u201c${c.name}\u201d`;
    const chosen = view.workspaces.find((w) => w.id === workspaceId);
    return (
      <>
        <div className="flex items-center justify-center" aria-hidden="true">
          {mark ? (
            <span className="grid size-14 place-items-center rounded-2xl ring-1 ring-black/5 dark:ring-white/15" style={{ background: mark.tile }}>
              <svg viewBox="0 0 24 24" width="30" height="30"><path fill={mark.glyph} d={mark.path} /></svg>
            </span>
          ) : (
            <span className="grid size-14 place-items-center rounded-2xl border border-dashed border-muted-foreground/50 bg-muted">
              <Monitor className="size-7 text-muted-foreground" />
            </span>
          )}
          <span className="relative h-px w-16 border-t-2 border-dashed border-muted-foreground/40">
            <span className="absolute left-1/2 top-1/2 grid size-7 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border bg-card">
              <Lock className="size-3.5 text-muted-foreground" />
            </span>
          </span>
          <span className="grid size-14 place-items-center rounded-2xl bg-[#18181b] ring-1 ring-black/5 dark:ring-white/15">
            <svg viewBox="0 0 24 24" width="28" height="28">
              <path fill="#fafafa" d="M3 7.5A2.5 2.5 0 0 1 5.5 5h4.2l2.1 2.6h6.7A2.5 2.5 0 0 1 21 10.1v7.4A2.5 2.5 0 0 1 18.5 20h-13A2.5 2.5 0 0 1 3 17.5z" />
              <circle cx="16.6" cy="14.6" r="2.3" fill="#16a34a" />
            </svg>
          </span>
        </div>

        <h1 className="text-balance text-center text-[26px] font-bold leading-tight tracking-[-0.025em]">{t('connect-ai.heading.whoWantsToReadYourDosyaFiles', { who })}</h1>

        <div className="flex justify-center">
          {brand ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-green-600/30 bg-green-500/10 px-2.5 py-0.5 text-xs font-medium text-green-700 dark:text-green-400">
              <ShieldCheck className="size-3.5" /> {t('connect-ai.description.verifiedCredirecthostHasby', { cRedirectHost: c.redirectHost, hasBy: c.by ? 'true' : 'other', cBy: c.by ?? '' })}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-400">
              <TriangleAlert className="size-3.5" /> {t('connect-ai.label.notVerifiedSendsToCredirecthost', { cRedirectHost: c.redirectHost })}
            </span>
          )}
        </div>

        {c.redirectIsLoopback && (
          <div role="note" className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
            {t('connect-ai.description.thisSendsAccessToAnAppOnYourComputerContinueOnly')}
          </div>
        )}
        {!brand && !c.redirectIsLoopback && (
          <p className="text-center text-xs text-muted-foreground">
            {richText(
              tidySpaces(t('connect-ai.description.cdomainSelectTruePublishedByEmphasis1OtherThisAppRegisteredItself', { cDomain: c.domain ? 'true' : '' })),
              { emphasis1: <strong>{c.domain}</strong> },
            )}
          </p>
        )}

        {view.workspaces.length === 0 ? (
          <p className="text-sm text-destructive">{t('connect-ai.error.youHaveNoWorkspaceThisAppCanReadEndToEndEncryptedSpaces')}</p>
        ) : (
          <div className="space-y-1 text-sm">
            <span className="font-medium">{t('connect-ai.label.workspaceItCanRead')}</span>
            <Select
              value={workspaceId || null}
              onValueChange={(v) => setWorkspaceId(v ? String(v) : '')}
              disabled={busy}
              items={view.workspaces.map((w) => ({ value: w.id, label: w.name }))}
            >
              <SelectTrigger className="h-[46px] short:h-10 w-full rounded-xl border-[#d9d9d9] bg-white text-sm dark:border-input dark:bg-card" aria-label={t('connect-ai.accessibility.workspaceItCanRead')}>
                <SelectValue placeholder={t('connect-ai.placeholder.chooseAWorkspace')} />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                {view.workspaces.map((w) => <SelectItem key={w.id} value={w.id}>{w.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        )}

        <ul className="space-y-2 text-sm">
          {view.scopes.map((s) => (
            <li key={s.id}>
              <label className="flex items-start gap-2.5">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={s.required || optional[s.id] === true}
                  disabled={s.required || busy}
                  onChange={(e) => setOptional((o) => ({ ...o, [s.id]: e.target.checked }))}
                />
                <span>
                  {s.id === 'files.read' && chosen
                    ? richText(t('connect-ai.label.findAndReadFilesInEmphasis1'), { emphasis1: <strong>{chosen.name}</strong> })
                    : (SCOPE_LABELS[s.id] ? t(SCOPE_LABELS[s.id]) : s.id)}
                </span>
              </label>
            </li>
          ))}
          <li className="flex items-start gap-2.5 text-muted-foreground"><X className="mt-0.5 size-4 shrink-0" /> {t('connect-ai.label.changeShareOrDeleteAnything')}</li>
          <li className="flex items-start gap-2.5 text-muted-foreground"><X className="mt-0.5 size-4 shrink-0" /> {t('connect-ai.description.openYourOtherWorkspacesOrYourVault')}</li>
        </ul>

        {error && <AuthAlert tone="error" title={error} />}
        <div className="flex gap-2.5">
          <Button onClick={() => decide('approve')} disabled={busy || !workspaceId} className={`${AUTH_SUBMIT} mt-0 w-auto flex-1`}>
            {busy ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Check className="me-1.5 size-4" />}
            {t('connect-ai.action.allowBrandSelectTrueCnameOther', { brand: brand ? 'true' : '', cName: c.name })}
          </Button>
          <Button variant="outline" onClick={() => decide('deny')} disabled={busy} className={`${AUTH_OUTLINE_BUTTON} h-12 short:h-11 w-auto px-5`}>{t('common.action.deny')}</Button>
        </div>
        <p className={`text-center text-xs ${AUTH_MUTED}`}>
          {accessLine(t('connect-ai.description.accessGoesToEmphasis1AccountemailSelectTrueSignedInAsEmphasis1', { accountEmail: accountEmail ? 'true' : '' }), c.redirectHost, accountEmail)}
        </p>
      </>
    );
  };

  return (
    <AuthShell width="wide">{body()}</AuthShell>
  );
}
