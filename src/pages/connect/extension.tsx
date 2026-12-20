// apps/web/src/pages/connect/extension.tsx
import { useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Loader2 } from 'lucide-react';
import { api, ApiError } from '@/api/client';
import { humanizeApiError } from '@/api/error-copy';
import { rememberPostAuthPath } from '@/lib/post-auth-path';
import { AuthShell, AUTH_MUTED, AUTH_SUBMIT, AUTH_OUTLINE_BUTTON } from '@/components/auth/auth-shell';
import { AuthAlert } from '@/components/auth/auth-alert';
import { t as translate, useT } from '@/lib/i18n';
import type { MessageKey } from '@/i18n/keys';

const BROWSER_NAMES: Record<string, MessageKey> = {
  chrome: 'common.label.chrome', edge: 'common.label.edge', firefox: 'common.label.firefox', safari: 'common.label.safari',
};

/**
 * Mirrors api/client.ts's apiErrorMessage, read straight from error-copy.ts
 * instead of the client module: this page's test mocks @/api/client down to
 * `{ ApiError, API_BASE, api }` (it stands in for the network, not the error
 * copy), so importing apiErrorMessage from there would resolve to undefined
 * under that mock.
 */
function extensionErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    try {
      const parsed = JSON.parse(err.body) as { error?: string };
      if (parsed.error) return humanizeApiError(parsed.error);
    } catch { /* non-JSON body */ }
    if (err.body && !err.body.trimStart().startsWith('<')) return err.body;
    return translate('common.error.requestFailedErrstatusPleaseTryAgain', { errStatus: err.status });
  }
  return translate('connect-extension.error.couldNotConnectTheExtensionPleaseTryAgain');
}

/**
 * /connect/extension - the Allow page the "Save to dosya" browser extension
 * opens. The four query fields are the extension's PKCE challenge, its CSRF
 * state and its callback; the API validates every one of them. A signed-out
 * visitor goes through the normal login (2FA, passkeys, social login
 * untouched) and is brought back here by lib/post-auth-path.ts.
 */
export default function ConnectExtensionPage() {
  const t = useT();
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const client = params.get('client') ?? '';
  const codeChallenge = params.get('code_challenge') ?? '';
  const state = params.get('state') ?? '';
  const redirectUri = params.get('redirect_uri') ?? '';
  const browserKey = BROWSER_NAMES[client];
  const browser = browserKey ? t(browserKey) : undefined;
  const complete = Boolean(browser && codeChallenge && state && redirectUri);

  const allow = async () => {
    setBusy(true); setError('');
    try {
      const res = await api<{ ok: boolean; redirect: string }>('/api/auth/extension/authorize', {
        method: 'POST',
        body: JSON.stringify({ client, code_challenge: codeChallenge, state, redirect_uri: redirectUri }),
      });
      // The API derives the callback from the redirect_uri in THIS page's query
      // (it refuses any uri not listed exactly), so a redirect that does not
      // extend the one we sent did not come from our request. Navigating to it
      // anyway would make this page an open redirector carrying a live code.
      if (!res.redirect.startsWith(redirectUri + '?')) {
        setError(t('connect-extension.error.theServerReturnedAnUnexpectedCallback'));
        setBusy(false);
        return;
      }
      window.location.assign(res.redirect);
    } catch (e: unknown) {
      if (e instanceof ApiError && e.status === 401) {
        rememberPostAuthPath(`${location.pathname}${location.search}`);
        navigate('/login');
        return;
      }
      setError(extensionErrorMessage(e));
      setBusy(false);
    }
  };

  return (
    <AuthShell width="wide">
            {complete ? (
              <>
                <h1 className="text-[28px] short:text-[24px] font-bold leading-tight tracking-[-0.025em]">{t('connect-extension.heading.connectSaveToDosyaForBrowser', { browser: browser ?? '' })}</h1>
                <p className={`text-sm ${AUTH_MUTED}`}>
                  {t('connect-extension.description.theExtensionWillBeAbleToAsYou')}
                </p>
                <ul className="list-disc space-y-1 ps-5 text-sm">
                  <li>{t('connect-extension.label.saveFilesIntoYourFolders')}</li>
                  <li>{t('common.label.createFolders')}</li>
                  <li>{t('connect-extension.description.createAShareLinkForAFileItSaved')}</li>
                </ul>
                <p className={`text-sm ${AUTH_MUTED}`}>
                  {t('connect-extension.error.itCannotDeleteRenameOrMoveFilesChangeYourAccountOr')}
                </p>
                {error && <AuthAlert tone="error" title={error} />}
                <div className="flex gap-2">
                  <Button onClick={allow} disabled={busy} className={`${AUTH_SUBMIT} mt-0 w-auto flex-1`}>
                    {busy ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : null}
                    {t('common.action.allow')}
                  </Button>
                  <Button variant="outline" onClick={() => navigate('/')} disabled={busy} className={`${AUTH_OUTLINE_BUTTON} h-12 short:h-11 w-auto px-5`}>{t('common.cancel')}</Button>
                </div>
              </>
            ) : (
              <>
                <h1 className="text-[28px] short:text-[24px] font-bold leading-tight tracking-[-0.025em]">{t('connect-extension.heading.thisLinkIsIncomplete')}</h1>
                <p className={`text-sm ${AUTH_MUTED}`}>
                  {t('connect-extension.description.openTheSignInFromTheSaveToDosyaExtensionSPopupNot')}
                </p>
              </>
            )}
          </AuthShell>
  );
}
