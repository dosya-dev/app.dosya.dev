import { useId, useState, useRef } from 'react';
import { clearPendingSignOut } from '@/lib/pending-sign-out';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Loader2, MailCheck } from 'lucide-react';
import { API_BASE } from '@/api/client';
import { TurnstileWidget, type TurnstileHandle } from '@/components/turnstile-widget';
import { resolveTurnstileToken, turnstileFailureMessage, isTurnstileRejection } from '@/lib/turnstile-submit';
import { pendingPostAuthPath } from '@/lib/redemption-claim';
import { AuthAlert } from '@/components/auth/auth-alert';
import { AuthShell, AuthHeading, AuthFootnote, AUTH_FIELD, AUTH_FIELD_ERROR, AUTH_MUTED, AUTH_SUBMIT } from '@/components/auth/auth-shell';
import { useT } from '@/lib/i18n';
import { richText } from '@/lib/rich-text';

export default function VerifyPage() {
  const t = useT();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const email = searchParams.get('email') ?? '';
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const turnstileRef = useRef<TurnstileHandle>(null);
  const codeId = useId();
  const errorId = useId();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setInfo('');
    if (!/^\d{6}$/.test(code)) { setError(t('verify.error.enterThe6DigitCodeFromYourEmail')); return; }
    setLoading(true);
    try {
      // Awaited, not read: typing six digits and hitting Enter is fast enough
      // to beat the challenge, and /api/auth/verify enforces.
      const challengeToken = await resolveTurnstileToken(turnstileRef.current);
      const res = await fetch(`${API_BASE}/api/auth/verify`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Turnstile-Token': challengeToken,
        },
        body: JSON.stringify(email ? { email, code } : { code }),
      });
      const data = await res.json();
      // Single-use token: reset on every outcome, not just failures, or a
      // retry after a wrong code fails verification instead.
      turnstileRef.current?.reset();
      if (res.ok && data.ok) {
        clearPendingSignOut();
        navigate(pendingPostAuthPath() ?? data.redirect ?? '/create-workspace');
      }
      else if (isTurnstileRejection(data)) setError(turnstileFailureMessage(turnstileRef.current));
      else setError(data.error ?? t('common.error.verificationFailed'));
    } catch {
      turnstileRef.current?.reset();
      setError(t('common.error.canTReachTheServerCheckYourConnectionAnd'));
    }
    setLoading(false);
  };

  const resend = async () => {
    setError(''); setInfo('');
    setResending(true);
    try {
      const challengeToken = await resolveTurnstileToken(turnstileRef.current);
      const res = await fetch(`${API_BASE}/api/auth/resend-verification`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Turnstile-Token': challengeToken,
        },
        body: JSON.stringify(email ? { email } : {}),
      });
      const data = await res.json();
      // Single-use token: reset on every outcome, not just failures, or a
      // retry after a failed resend fails verification instead. Shares the
      // page's one widget with submit() - both routes serve the same
      // verify-your-email flow for the same user.
      turnstileRef.current?.reset();
      if (res.ok && data.ok) setInfo(t('verify.description.aNewCodeHasBeenSentToYourEmail'));
      else if (isTurnstileRejection(data)) setError(turnstileFailureMessage(turnstileRef.current));
      else setError(data.error ?? t('verify.error.couldNotResendCode'));
    } catch {
      turnstileRef.current?.reset();
      setError(t('common.error.canTReachTheServerCheckYourConnectionAnd'));
    }
    setResending(false);
  };

  return (
    <AuthShell>
      <AuthHeading
        icon={<MailCheck className="size-[22px]" aria-hidden="true" />}
        title={t('common.heading.verifyYourEmail')}
        subtitle={email
          ? richText(
              t('verify.description.weSentA6DigitCodeToEmail', { email: '{email}' }),
              { email: <span className="font-semibold text-[#181818] dark:text-foreground">{email}</span> },
            )
          : t('verify.description.enterThe6DigitCodeWeSentToYourEmail')}
      />

      {error && <AuthAlert id={errorId} tone="error" title={error} />}
      {info && <AuthAlert tone="success" title={info} />}

      <form onSubmit={submit} className="flex flex-col gap-3.5 short:gap-2.5">
        <Label htmlFor={codeId} className="sr-only">{t('common.placeholder.6DigitCode')}</Label>
        <Input
          id={codeId}
          value={code}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          placeholder="123456"
          inputMode="numeric"
          autoComplete="one-time-code"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          autoFocus
          className={`${AUTH_FIELD} h-14 short:h-12 text-center text-2xl tracking-[10px] font-semibold ${error ? AUTH_FIELD_ERROR : ''}`}
        />
        <TurnstileWidget action="verify" appearance="interaction-only" ref={turnstileRef} />
        <Button type="submit" className={AUTH_SUBMIT} disabled={loading}>
          {loading ? <Loader2 className="size-4 animate-spin me-2" /> : null}
          {t('common.action.verifyEmail')}
        </Button>
      </form>

      <div className="flex flex-col gap-2">
        <AuthFootnote>
          {t('verify.description.didnTGetTheCode')}{' '}
          <button type="button" onClick={resend} disabled={resending} className="font-semibold text-[#181818] underline underline-offset-4 disabled:opacity-50 dark:text-foreground">
            {resending ? t('common.status.sending') : t('common.action.resendCode')}
          </button>
        </AuthFootnote>
        {/* Resending is not always the answer: a typo in the address or a
            mail server that drops us needs a person, or a fresh start. */}
        <p className={`text-center text-xs ${AUTH_MUTED} [&_a]:font-semibold [&_a]:underline [&_a]:underline-offset-4`}>
          {richText(t('verify.label.stillNothingLink1Link2', { link1: '{link1}', link2: '{link2}' }), {
            link1: (
              <a href="https://dosya.dev/contact/?topic=verification">
                {t('common.action.contactSupport')}
              </a>
            ),
            link2: (
              <Link to="/sign-up">
                {t('verify.action.useADifferentEmail')}
              </Link>
            ),
          })}
        </p>
        <AuthFootnote>
          <a href="/login">{t('common.action.backToLogin')}</a>
        </AuthFootnote>
      </div>
    </AuthShell>
  );
}
