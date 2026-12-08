import { useState, useEffect, useRef, useId } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Loader2, Eye, EyeOff, KeyRound } from 'lucide-react';
import { browserSupportsWebAuthn } from '@simplewebauthn/browser';
import { API_BASE } from '@/api/client';
import { PublicNav } from '@/components/public-nav';
import { AlreadySignedInDialog } from '@/components/already-signed-in-dialog';
import { useSessionAccount } from '@/hooks/use-session-probe';
import { TurnstileWidget, type TurnstileHandle } from '@/components/turnstile-widget';
import { resolveTurnstileToken, turnstileFailureMessage, isTurnstileRejection } from '@/lib/turnstile-submit';
import { LegalNotice } from '@/components/legal-notice';
import { pendingPostAuthPath } from '@/lib/redemption-claim';
import { consumePostAuthPath } from '@/lib/post-auth-path';
import { clearPendingSignOut, finishPendingSignOut } from '@/lib/pending-sign-out';
import { passkeySignInError, signInWithPasskey } from '@/lib/passkey-sign-in';
import { Logo } from "@/components/brand/logo";
import { useT } from '@/lib/i18n';
import { richText } from '@/lib/rich-text';
import type { T } from '@/i18n/translator';

// OAuth callbacks redirect here as /login?error=<provider>_<reason> on failure.
const PROVIDER_LABELS = {
  github: 'sign-in.label.github',
  google: 'sign-in.label.google',
  apple: 'sign-in.label.apple',
} as const;

/**
 * Leaves for Google or Apple. A sign-out this browser still owes the server is
 * finished first, so it cannot end the session the provider is about to open.
 */
function leaveForProvider(url: string): void {
  void finishPendingSignOut().finally(() => {
    clearPendingSignOut();
    window.location.href = url;
  });
}

function oauthErrorMessage(code: string | null, t: T): string {
  if (!code) return '';
  const sep = code.indexOf('_');
  if (sep === -1) return '';
  const providerKey = (PROVIDER_LABELS as Record<string, (typeof PROVIDER_LABELS)[keyof typeof PROVIDER_LABELS]>)[code.slice(0, sep)];
  if (!providerKey) return '';
  const provider = t(providerKey);
  const reason = code.slice(sep + 1);
  switch (reason) {
    case 'no_email':
      return t('sign-in.error.weCouldnTGetAnEmailAddressFromYourProviderAccountMake', { provider });
    case 'denied':
      return t('sign-in.description.providerSignInWasCancelledPleaseTryAgain', { provider });
    case 'failed':
      return t('sign-in.error.providerSignInFailedPleaseTryAgainOrUseAnotherSignInMethod', { provider });
    default:
      return t('sign-in.description.providerSignInDidnTWorkPleaseTryAgain', { provider });
  }
}

export default function LoginPage() {
  const t = useT();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>(() => oauthErrorMessage(searchParams.get('error'), t));
  // reset-password sends people here with ?reset=1 after a successful change.
  // Nothing read it, so the confirmation the flow promised never appeared and
  // users could not tell whether the reset had actually gone through.
  const [notice] = useState<string>(() =>
    searchParams.get('reset') === '1'
      ? t('sign-in.description.yourPasswordHasBeenChangedSignInWithYourNewPassword')
      : '',
  );

  // Strip the one-shot params from the URL after capturing them, so a manual
  // refresh doesn't resurface the banner.
  useEffect(() => {
    if (searchParams.has('error') || searchParams.has('reset')) {
      searchParams.delete('error');
      searchParams.delete('reset');
      setSearchParams(searchParams, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [passkeysSupported] = useState(() => browserSupportsWebAuthn());
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  // Which OAuth method was used last (for the "Last used" badge). Null when
  // this browser has never signed in - showing "Last used" over Google in that
  // case is a claim about the user's history that we simply do not have.
  const [lastUsed] = useState<string | null>(() => {
    try { return localStorage.getItem('dosya_last_login_method'); } catch { return null; }
  });
  const turnstileRef = useRef<TurnstileHandle>(null);
  // One probe for the page: the navbar's CTA and the already-signed-in dialog
  // both read it, rather than each fetching GET /api/me.
  const account = useSessionAccount();
  const errorId = useId();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const challengeToken = await resolveTurnstileToken(turnstileRef.current);
      const res = await fetch(`${API_BASE}/api/auth/login`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Turnstile-Token': challengeToken,
        },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      // Single-use token: reset on every outcome, not just failures, or a
      // second attempt after a wrong password fails verification instead.
      turnstileRef.current?.reset();
      if (res.ok && data.ok) {
        // This session is new; it is not the one a failed sign-out still owes.
        clearPendingSignOut();
        navigate(pendingPostAuthPath() ?? consumePostAuthPath() ?? data.redirect ?? '/');
      } else if (isTurnstileRejection(data)) {
        setError(turnstileFailureMessage(turnstileRef.current));
      } else {
        setError(data.error ?? t('sign-in.error.signInFailed'));
      }
    } catch {
      turnstileRef.current?.reset();
      setError(t('common.error.canTReachTheServerCheckYourConnectionAnd'));
    }
    setLoading(false);
  };

  const handlePasskey = async () => {
    setError('');
    setPasskeyBusy(true);
    const result = await signInWithPasskey();
    if (result.status === 'ok') {
      clearPendingSignOut();
      navigate(pendingPostAuthPath() ?? consumePostAuthPath() ?? result.data.redirect ?? '/');
    } else {
      setError(passkeySignInError(result, t));
    }
    setPasskeyBusy(false);
  };

  const handleGoogle = () => { try { localStorage.setItem('dosya_last_login_method', 'google'); } catch { /* */ } leaveForProvider(`${API_BASE}/api/auth/google`); };
  const handleGithub = () => { try { localStorage.setItem('dosya_last_login_method', 'github'); } catch { /* */ } window.location.href = `${API_BASE}/api/auth/github`; };
  const handleApple = () => { try { localStorage.setItem('dosya_last_login_method', 'apple'); } catch { /* */ } leaveForProvider(`${API_BASE}/api/auth/apple`); };

  const lastUsedBadge = (
    <span className="absolute -top-2.5 left-1/2 -translate-x-1/2 rounded-full bg-primary text-primary-foreground text-[10px] font-semibold px-2 py-0.5 leading-none whitespace-nowrap z-10">
      {t('common.label.lastUsed')}
    </span>
  );

  return (
    <div className="min-h-screen bg-background flex flex-col" style={{ backgroundImage: 'url(/grid.svg)', backgroundRepeat: 'repeat' }}>
      <div className="p-4 sm:p-6 lg:p-8">
        <PublicNav cta="signup" account={account} />
      </div>
      {/* Suppressed while the page has a banner of its own: an OAuth failure,
          or the confirmation that a password reset went through. Both ask the
          visitor to do something here, so neither gets covered. */}
      <AlreadySignedInDialog purpose="login" account={account} suppressed={Boolean(error || notice)} />
      <main className="flex-1 flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        <Card>
          <CardContent className="pt-8 pb-6">
            <div className="text-center mb-8">
              <a href="/" className="inline-flex items-center gap-2 font-mono italic font-semibold text-lg">
                <Logo className="h-7 w-7" />
                dosya.dev
              </a>
              <h1 className="text-2xl font-bold mt-2">{t('common.heading.welcomeBack')}</h1>
              <p className="text-sm text-muted-foreground mt-1">{t('sign-in.description.enterYourCredentialsToAccessYourAccount')}</p>
            </div>

            {notice && !error && (
              <div role="status" className="bg-green-500/10 border border-green-500/30 text-green-700 dark:text-green-400 text-sm rounded-lg px-4 py-2.5 mb-4">
                {notice}
              </div>
            )}

            {error && (
              <div id={errorId} role="alert" dir="auto" className="bg-destructive/10 border border-destructive/30 text-destructive text-sm rounded-lg px-4 py-2.5 mb-4">
                {error}
              </div>
            )}

            <div className="space-y-3 mb-6">
              <div className="relative">
              <Button variant="outline" className="w-full h-11 text-sm font-medium gap-2" onClick={handleGoogle}>
                <svg className="size-5" viewBox="0 0 16 16" fill="none"><path d="M8 6.54541V9.6436H12.3054C12.1164 10.64 11.549 11.4836 10.6981 12.0509L13.2945 14.0655C14.8072 12.6691 15.68 10.6182 15.68 8.18185C15.68 7.61459 15.6291 7.06908 15.5345 6.5455L8 6.54541Z" fill="#4285F4"/><path d="M3.51576 9.52246L2.93018 9.97071L0.857422 11.5852C2.17378 14.1961 4.87176 15.9998 7.99901 15.9998C10.159 15.9998 11.9698 15.287 13.2935 14.0653L10.6972 12.0507C9.98443 12.5307 9.07533 12.8216 7.99901 12.8216C5.91902 12.8216 4.1518 11.418 3.51903 9.52708L3.51576 9.52246Z" fill="#34A853"/><path d="M0.858119 4.41455C0.312695 5.49087 0 6.70543 0 7.99996C0 9.29448 0.312695 10.509 0.858119 11.5854C0.858119 11.5926 3.51998 9.51991 3.51998 9.51991C3.35998 9.03991 3.26541 8.53085 3.26541 7.99987C3.26541 7.46889 3.35998 6.95984 3.51998 6.47984L0.858119 4.41455Z" fill="#FBBC05"/><path d="M7.99918 3.18545C9.17737 3.18545 10.2246 3.59271 11.061 4.37818L13.3519 2.0873C11.9628 0.792777 10.1592 0 7.99918 0C4.87193 0 2.17378 1.79636 0.857422 4.41455L3.5192 6.48001C4.15189 4.58908 5.91919 3.18545 7.99918 3.18545Z" fill="#EA4335"/></svg>
                {t('common.action.continueWithGoogle')}
              </Button>
              {lastUsed === 'google' && lastUsedBadge}
              </div>
              <div className="relative">
              <Button variant="outline" className="w-full h-11 text-sm font-medium gap-2 bg-black text-white hover:bg-black/85 hover:text-white dark:bg-white dark:text-black dark:hover:bg-white/90 dark:hover:text-black" onClick={handleGithub}>
                <svg className="size-5" viewBox="0 0 16 16" fill="currentColor"><path fillRule="evenodd" clipRule="evenodd" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>
                {t('common.action.continueWithGitHub')}
              </Button>
              {lastUsed === 'github' && lastUsedBadge}
              </div>
              <div className="relative">
              <Button variant="outline" className="w-full h-11 text-sm font-medium gap-2 bg-black text-white hover:bg-black/85 dark:bg-white dark:text-black dark:hover:bg-white/90" onClick={handleApple}>
                <svg className="size-5" viewBox="0 0 24 24" fill="currentColor"><path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.8-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M13 3.5c.73-.83 1.94-1.46 2.94-1.5.13 1.17-.34 2.35-1.04 3.19-.69.85-1.83 1.51-2.95 1.42-.15-1.15.41-2.35 1.05-3.11z"/></svg>
                {t('common.action.continueWithApple')}
              </Button>
              {lastUsed === 'apple' && lastUsedBadge}
              </div>
              {passkeysSupported && (
                <Button variant="outline" className="w-full h-11 text-sm font-medium gap-2" onClick={handlePasskey} disabled={passkeyBusy}>
                  {passkeyBusy ? <Loader2 className="size-5 animate-spin" /> : <KeyRound className="size-5" />}
                  {t('sign-in.action.signInWithAPasskey')}
                </Button>
              )}
            </div>

            <div className="relative mb-6">
              <div className="absolute inset-0 flex items-center"><span className="w-full border-t" /></div>
              <div className="relative flex justify-center text-xs uppercase"><span className="bg-card px-2 text-muted-foreground">{t('common.label.or')}</span></div>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <label htmlFor="email" className="text-sm font-medium">{t('common.label.email')}</label>
                <Input id="email" type="email" autoComplete="email" aria-invalid={error ? true : undefined} aria-describedby={error ? errorId : undefined} placeholder={t('common.placeholder.nameExampleCom')} value={email} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setEmail(e.target.value)} required className="h-10" />
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label htmlFor="password" className="text-sm font-medium">{t('common.label.password')}</label>
                  <a href="/forgot-password" className="text-sm text-muted-foreground hover:text-foreground underline-offset-4 hover:underline">{t('sign-in.action.forgotPassword')}</a>
                </div>
                <div className="relative">
                  <Input id="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" aria-invalid={error ? true : undefined} aria-describedby={error ? errorId : undefined} placeholder="••••••••" value={password} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setPassword(e.target.value)} required className="h-10 pe-10" />
                  <button type="button" onClick={() => setShowPassword((v) => !v)} aria-label={t('common.accessibility.showPassword')} aria-pressed={showPassword} aria-controls="password" className="absolute inset-y-0 inset-e-0 flex items-center justify-center w-10 rounded-e-lg text-muted-foreground hover:text-foreground transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring">
                    {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                  </button>
                </div>
              </div>
              <TurnstileWidget action="login" ref={turnstileRef} />
              <Button type="submit" className="w-full h-10" disabled={loading}>
                {loading ? <Loader2 className="size-4 animate-spin me-2" /> : null}
                {t('sign-in.action.logIn')}
              </Button>
            </form>

            <LegalNotice className="mt-6" />

            <p className="mt-4 text-center text-sm text-muted-foreground">
              {richText(t('sign-in.label.donTHaveAnAccountLink1', { link1: '{link1}' }), {
                link1: <a href="/sign-up" className="font-medium underline underline-offset-4 hover:text-foreground">{t('sign-in.action.signUp')}</a>,
              })}
            </p>
          </CardContent>
        </Card>
      </div>
      </main>
    </div>
  );
}
