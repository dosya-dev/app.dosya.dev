import { useState, useEffect, useRef, useId, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Loader2, Eye, EyeOff, KeyRound, CircleAlert } from 'lucide-react';
import { browserSupportsWebAuthn } from '@simplewebauthn/browser';
import { API_BASE } from '@/api/client';
import { AlreadySignedInDialog } from '@/components/already-signed-in-dialog';
import { useSessionAccount } from '@/hooks/use-session-probe';
import { TurnstileWidget, type TurnstileHandle } from '@/components/turnstile-widget';
import { resolveTurnstileToken, isTurnstileRejection } from '@/lib/turnstile-submit';
import { LegalNotice } from '@/components/legal-notice';
import { pendingPostAuthPath } from '@/lib/redemption-claim';
import { consumePostAuthPath } from '@/lib/post-auth-path';
import { clearPendingSignOut, finishPendingSignOut } from '@/lib/pending-sign-out';
import { passkeySignInError, signInWithPasskey } from '@/lib/passkey-sign-in';
import { AuthAlert } from '@/components/auth/auth-alert';
import { AuthShell, AuthHeading, AuthDivider, AuthLegal, AuthProviderButtons, AUTH_FIELD, AUTH_FIELD_ERROR, AUTH_OUTLINE_BUTTON } from '@/components/auth/auth-shell';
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

/**
 * What went wrong with the last attempt, kept as data rather than a sentence
 * so the page can mark the right field, count down a lock and offer the right
 * next step. The API sends `code`; its English `error` is the fallback for
 * anything this page does not know yet.
 */
type Problem =
  | { kind: 'message'; text: string }
  | { kind: 'invalid' }
  | { kind: 'locked'; scope: 'account' | 'ip'; until: number }
  | { kind: 'rate-limited'; until: number }
  | { kind: 'unverified'; email: string }
  | { kind: 'challenge' }
  | { kind: 'challenge-unavailable' }
  | { kind: 'offline' };

type FieldErrors = { email?: string; password?: string };

interface LoginResponse {
  ok?: boolean;
  error?: string;
  code?: string;
  scope?: string;
  retry_after?: number;
  email?: string;
  redirect?: string;
}

/** Map an API refusal to the problem to show. */
function problemFrom(data: LoginResponse, status: number, email: string, t: T): Problem {
  const until = Date.now() + Math.max(1, data.retry_after ?? 60) * 1000;
  switch (data.code) {
    case 'invalid_credentials': return { kind: 'invalid' };
    case 'locked': return { kind: 'locked', scope: data.scope === 'ip' ? 'ip' : 'account', until };
    case 'rate_limited': return { kind: 'rate-limited', until };
    case 'email_unverified': return { kind: 'unverified', email: data.email ?? email };
  }
  if (status === 429 && data.retry_after) return { kind: 'rate-limited', until };
  return { kind: 'message', text: data.error ?? t('sign-in.error.signInFailed') };
}

/** "14:52" for a countdown. */
function clock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Ticks once a second while `until` is in the future; returns ms left (0 when over). */
function useCountdown(until: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!until) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [until]);
  return until ? Math.max(0, until - now) : 0;
}

export default function LoginPage() {
  const t = useT();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [problem, setProblem] = useState<Problem | null>(() => {
    const text = oauthErrorMessage(searchParams.get('error'), t);
    return text ? { kind: 'message', text } : null;
  });
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  // reset-password sends people here with ?reset=1 after a successful change.
  const [notice] = useState<boolean>(() => searchParams.get('reset') === '1');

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
  // this browser has never signed in.
  const [lastUsed] = useState<string | null>(() => {
    try { return localStorage.getItem('dosya_last_login_method'); } catch { return null; }
  });
  const turnstileRef = useRef<TurnstileHandle>(null);
  const account = useSessionAccount();
  const alertId = useId();
  const emailErrorId = useId();
  const passwordErrorId = useId();

  const lockUntil = problem && (problem.kind === 'locked' || problem.kind === 'rate-limited') ? problem.until : null;
  const lockLeft = useCountdown(lockUntil);
  const locked = lockUntil !== null && lockLeft > 0;
  // The lock ran out: the message has done its job.
  useEffect(() => {
    if (lockUntil !== null && lockLeft === 0) setProblem(null);
  }, [lockUntil, lockLeft]);

  const onChallengeUnavailable = useCallback(() => {
    setProblem((p) => p ?? { kind: 'challenge-unavailable' });
  }, []);

  const credentialsWrong = problem?.kind === 'invalid' || problem?.kind === 'message';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (locked) return;
    const missing: FieldErrors = {};
    if (!email.trim()) missing.email = t('sign-in.error.enterYourEmailAddress');
    if (!password) missing.password = t('sign-in.error.enterYourPassword');
    setFieldErrors(missing);
    if (missing.email || missing.password) {
      setProblem(null);
      document.getElementById(missing.email ? 'email' : 'password')?.focus();
      return;
    }
    setProblem(null);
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
      const data: LoginResponse = await res.json();
      // Single-use token: reset on every outcome, not just failures, or a
      // second attempt after a wrong password fails verification instead.
      turnstileRef.current?.reset();
      if (res.ok && data.ok) {
        // This session is new; it is not the one a failed sign-out still owes.
        clearPendingSignOut();
        navigate(pendingPostAuthPath() ?? consumePostAuthPath() ?? data.redirect ?? '/');
      } else if (isTurnstileRejection(data)) {
        setProblem(turnstileRef.current?.status() === 'unavailable' ? { kind: 'challenge-unavailable' } : { kind: 'challenge' });
      } else {
        setProblem(problemFrom(data, res.status, email, t));
      }
    } catch {
      turnstileRef.current?.reset();
      setProblem({ kind: 'offline' });
    }
    setLoading(false);
  };

  const handlePasskey = async () => {
    setProblem(null);
    setFieldErrors({});
    setPasskeyBusy(true);
    const result = await signInWithPasskey();
    if (result.status === 'ok') {
      clearPendingSignOut();
      navigate(pendingPostAuthPath() ?? consumePostAuthPath() ?? result.data.redirect ?? '/');
    } else {
      const text = passkeySignInError(result, t);
      setProblem(text ? { kind: 'message', text } : null);
    }
    setPasskeyBusy(false);
  };

  const handleGoogle = () => { try { localStorage.setItem('dosya_last_login_method', 'google'); } catch { /* */ } leaveForProvider(`${API_BASE}/api/auth/google`); };
  const handleGithub = () => { try { localStorage.setItem('dosya_last_login_method', 'github'); } catch { /* */ } window.location.href = `${API_BASE}/api/auth/github`; };
  const handleApple = () => { try { localStorage.setItem('dosya_last_login_method', 'apple'); } catch { /* */ } leaveForProvider(`${API_BASE}/api/auth/apple`); };


  const resetLink = <a href="/forgot-password">{t('sign-in.action.resetYourPassword')}</a>;
  const minutesLeft = Math.max(1, Math.ceil(lockLeft / 60000));

  const banner = (() => {
    if (!problem) {
      return notice ? (
        <AuthAlert tone="success" title={t('sign-in.description.yourPasswordHasBeenChangedSignInWithYourNewPassword')} />
      ) : null;
    }
    switch (problem.kind) {
      case 'message':
        return <AuthAlert id={alertId} tone="error" title={problem.text} />;
      case 'invalid':
        return (
          <AuthAlert id={alertId} tone="error" title={t('sign-in.error.invalidEmailOrPassword')}>
            {richText(t('sign-in.description.checkBothAndTryAgainOrLink1', { link1: '{link1}' }), { link1: resetLink })}
          </AuthAlert>
        );
      case 'locked':
        return problem.scope === 'ip' ? (
          <AuthAlert id={alertId} tone="warning" title={t('sign-in.heading.tooManyAttemptsFromThisNetwork')}>
            {t('sign-in.description.signInFromThisNetworkIsPausedTryAgainInMinutes', { minutes: minutesLeft })}
          </AuthAlert>
        ) : (
          <AuthAlert id={alertId} tone="warning" title={t('sign-in.heading.accountTemporarilyLocked')}>
            {richText(t('sign-in.description.tooManyFailedAttemptsTryAgainInMinutesOrLink1', { minutes: minutesLeft, link1: '{link1}' }), { link1: resetLink })}
          </AuthAlert>
        );
      case 'rate-limited':
        return (
          <AuthAlert id={alertId} tone="warning" title={t('sign-in.heading.tooManyAttemptsFromThisNetwork')}>
            {t('sign-in.description.signInFromThisNetworkIsPausedTryAgainInMinutes', { minutes: minutesLeft })}
          </AuthAlert>
        );
      case 'unverified':
        return (
          <AuthAlert id={alertId} tone="info" title={t('sign-in.error.pleaseVerifyYourEmailBeforeSigningIn')}>
            <p>{t('sign-in.description.enterTheCodeWeSentToEmailOrAskForANewOne', { email: problem.email })}</p>
            <a
              href={`/verify?email=${encodeURIComponent(problem.email)}`}
              className="mt-2.5 inline-flex h-9 items-center rounded-lg border border-zinc-300 bg-white px-3.5 text-[13px] font-semibold !no-underline text-zinc-900 hover:bg-zinc-50 dark:border-white/20 dark:bg-white/10 dark:text-white dark:hover:bg-white/15"
            >
              {t('common.action.verifyEmail')}
            </a>
          </AuthAlert>
        );
      case 'challenge':
        return <AuthAlert id={alertId} tone="error" title={t('sign-in.error.finishTheSecurityCheckBelowThenTryAgain')} />;
      case 'challenge-unavailable':
        return (
          <AuthAlert id={alertId} tone="warning" title={t('common.error.weCouldnTLoadTheVerificationChallengeIfYouUseAnAd')}>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-1.5 inline-flex h-9 items-center rounded-lg border border-amber-300 bg-white px-3.5 text-[13px] font-semibold text-zinc-900 hover:bg-amber-50 dark:border-amber-500/40 dark:bg-white/10 dark:text-white"
            >
              {t('common.action.reload')}
            </button>
          </AuthAlert>
        );
      case 'offline':
        return <AuthAlert id={alertId} tone="error" title={t('common.error.canTReachTheServerCheckYourConnectionAnd')} />;
    }
  })();

  const emailInvalid = Boolean(fieldErrors.email) || credentialsWrong;
  const passwordInvalid = Boolean(fieldErrors.password) || credentialsWrong;
  const describe = (fieldErrorId: string, fieldError?: string) =>
    fieldError ? fieldErrorId : credentialsWrong ? alertId : undefined;

  return (
    <AuthShell
      account={account}
      switchLine={richText(t('sign-in.label.donTHaveAnAccountLink1', { link1: '{link1}' }), {
        link1: <a href="/sign-up">{t('sign-in.action.signUp')}</a>,
      })}
      switchHref="/sign-up"
      switchLabel={t('sign-in.action.signUp')}
    >
      {/* Suppressed while the page has a banner of its own: an OAuth failure,
          or the confirmation that a password reset went through. */}
      <AlreadySignedInDialog purpose="login" account={account} suppressed={Boolean(problem || notice)} />

      <AuthHeading title={t('common.heading.welcomeBack')} subtitle={t('sign-in.description.enterYourCredentialsToAccessYourAccount')} />

      {banner}

      <AuthProviderButtons onGoogle={handleGoogle} onGithub={handleGithub} onApple={handleApple} lastUsed={lastUsed}>
        {passkeysSupported && (
          <Button variant="outline" className={AUTH_OUTLINE_BUTTON} onClick={handlePasskey} disabled={passkeyBusy}>
            {passkeyBusy ? <Loader2 className="size-[18px] animate-spin" /> : <KeyRound className="size-[18px]" />}
            {t('sign-in.action.signInWithAPasskey')}
          </Button>
        )}
      </AuthProviderButtons>

      <AuthDivider label={t('sign-in.label.orWithEmail')} />

            <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-3.5 short:gap-2.5">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="email" className="text-sm font-semibold">{t('common.label.email')}</label>
                <Input
                  id="email"
                  type="email"
                  autoComplete="email"
                  aria-invalid={emailInvalid ? true : undefined}
                  aria-describedby={describe(emailErrorId, fieldErrors.email)}
                  placeholder={t('common.placeholder.nameExampleCom')}
                  value={email}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => { setEmail(e.target.value); if (fieldErrors.email) setFieldErrors((f) => ({ ...f, email: undefined })); }}
                  required
                  className={`${AUTH_FIELD} ${emailInvalid ? AUTH_FIELD_ERROR : ''}`}
                />
                {fieldErrors.email && (
                  <p id={emailErrorId} className="flex items-center gap-1.5 text-[13px] text-red-700 dark:text-red-400">
                    <CircleAlert className="size-3.5 shrink-0" aria-hidden="true" />
                    {fieldErrors.email}
                  </p>
                )}
              </div>
              <div className="flex flex-col gap-1.5">
                <div className="flex items-baseline justify-between">
                  <label htmlFor="password" className="text-sm font-semibold">{t('common.label.password')}</label>
                  <a href="/forgot-password" className="text-[13px] text-[#5c5c5c] dark:text-muted-foreground underline underline-offset-4 hover:text-foreground">{t('sign-in.action.forgotPassword')}</a>
                </div>
                <div className="relative">
                  <Input
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    aria-invalid={passwordInvalid ? true : undefined}
                    aria-describedby={describe(passwordErrorId, fieldErrors.password)}
                    placeholder={t('sign-in.placeholder.yourPassword')}
                    value={password}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => { setPassword(e.target.value); if (fieldErrors.password) setFieldErrors((f) => ({ ...f, password: undefined })); }}
                    required
                    className={`${AUTH_FIELD} pe-12 ${passwordInvalid ? AUTH_FIELD_ERROR : ''}`}
                  />
                  <button type="button" onClick={() => setShowPassword((v) => !v)} aria-label={t('common.accessibility.showPassword')} aria-pressed={showPassword} aria-controls="password" className="absolute inset-y-0 inset-e-0 flex w-12 items-center justify-center rounded-e-xl text-[#5c5c5c] dark:text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring">
                    {showPassword ? <EyeOff className="size-[18px]" /> : <Eye className="size-[18px]" />}
                  </button>
                </div>
                {fieldErrors.password && (
                  <p id={passwordErrorId} className="flex items-center gap-1.5 text-[13px] text-red-700 dark:text-red-400">
                    <CircleAlert className="size-3.5 shrink-0" aria-hidden="true" />
                    {fieldErrors.password}
                  </p>
                )}
              </div>
              <TurnstileWidget action="login" appearance="interaction-only" ref={turnstileRef} invalid={problem?.kind === 'challenge'} onUnavailable={onChallengeUnavailable} />
              <Button type="submit" className="mt-1 h-12 short:h-11 w-full rounded-xl text-[15px] font-bold" disabled={loading || locked}>
                {loading ? <Loader2 className="size-4 animate-spin me-2" /> : null}
                {locked ? t('sign-in.action.tryAgainInTime', { time: clock(lockLeft) }) : t('sign-in.action.logIn')}
              </Button>
            </form>

      <AuthLegal>
        <LegalNotice />
      </AuthLegal>
    </AuthShell>
  );
}
