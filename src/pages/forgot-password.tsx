import { useId, useState, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Loader2, KeyRound } from 'lucide-react';
import { API_BASE } from '@/api/client';
import { TurnstileWidget, type TurnstileHandle } from '@/components/turnstile-widget';
import { resolveTurnstileToken, turnstileFailureMessage, isTurnstileRejection } from '@/lib/turnstile-submit';
import { AuthAlert } from '@/components/auth/auth-alert';
import { AuthShell, AuthHeading, AuthFootnote, AUTH_FIELD, AUTH_FIELD_ERROR, AUTH_SUBMIT } from '@/components/auth/auth-shell';
import { useT } from '@/lib/i18n';
import { richText } from '@/lib/rich-text';

export default function ForgotPasswordPage() {
  const t = useT();
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  const [loading, setLoading] = useState(false);
  const turnstileRef = useRef<TurnstileHandle>(null);
  const errorId = useId();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const challengeToken = await resolveTurnstileToken(turnstileRef.current);
      const res = await fetch(`${API_BASE}/api/auth/forgot-password`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Turnstile-Token': challengeToken,
        },
        body: JSON.stringify({ email }),
      });
      const data = await res.json();
      // Single-use token: reset on every outcome, not just failures, or a
      // retry fails verification instead.
      turnstileRef.current?.reset();
      if (res.ok && data.ok) setSent(true);
      else if (isTurnstileRejection(data)) setError(turnstileFailureMessage(turnstileRef.current));
      else setError(data.error ?? t('forgot-password.error.couldNotSendResetLink'));
    } catch {
      turnstileRef.current?.reset();
      setError(t('common.error.networkError'));
    }
    setLoading(false);
  };

  return (
    <AuthShell
      switchLine={richText(t('sign-in.label.donTHaveAnAccountLink1', { link1: '{link1}' }), {
        link1: <a href="/sign-up">{t('sign-in.action.signUp')}</a>,
      })}
      switchHref="/sign-up"
      switchLabel={t('sign-in.action.signUp')}
    >
      <AuthHeading
        icon={<KeyRound className="size-[22px]" aria-hidden="true" />}
        title={t('forgot-password.heading.resetYourPassword')}
        subtitle={t('forgot-password.description.enterYourAccountEmailAndWeLlSendYouAResetLink')}
      />

      {sent ? (
        <AuthAlert
          tone="success"
          title={richText(t('forgot-password.description.ifAnAccountExistsForEmailAPasswordResetLinkIs', { email: '{email}' }), {
            email: <span className="font-bold">{email}</span>,
          })}
        />
      ) : (
        <>
          {error && <AuthAlert id={errorId} tone="error" title={error} />}
          <form onSubmit={submit} className="flex flex-col gap-3.5 short:gap-2.5">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="email" className="text-sm font-semibold">{t('common.label.email')}</label>
              <Input id="email" type="email" autoComplete="email" aria-invalid={error ? true : undefined} aria-describedby={error ? errorId : undefined} placeholder={t('common.placeholder.nameExampleCom')} value={email} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setEmail(e.target.value)} required autoFocus className={`${AUTH_FIELD} ${error ? AUTH_FIELD_ERROR : ''}`} />
            </div>
            <TurnstileWidget action="forgot-password" appearance="interaction-only" ref={turnstileRef} />
            <Button type="submit" className={AUTH_SUBMIT} disabled={loading}>
              {loading ? <Loader2 className="size-4 animate-spin me-2" /> : null}
              {t('forgot-password.action.sendResetLink')}
            </Button>
          </form>
        </>
      )}

      <AuthFootnote>
        {richText(t('forgot-password.label.rememberedItLink1', { link1: '{link1}' }), {
          link1: <a href="/login">{t('common.action.backToLogin')}</a>,
        })}
      </AuthFootnote>
    </AuthShell>
  );
}
