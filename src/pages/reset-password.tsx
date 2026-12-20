import { useId, useState, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Loader2, Eye, EyeOff, LockKeyhole } from 'lucide-react';
import { API_BASE } from '@/api/client';
import { PasswordStrengthMeter } from '@/components/password-strength-meter';
import { validatePassword } from '@/lib/validation-policy.generated';
import { translateExternal } from '@/lib/external-text';
import { TurnstileWidget, type TurnstileHandle } from '@/components/turnstile-widget';
import { resolveTurnstileToken, turnstileFailureMessage, isTurnstileRejection } from '@/lib/turnstile-submit';
import { AuthAlert } from '@/components/auth/auth-alert';
import { AuthShell, AuthHeading, AuthFootnote, AUTH_FIELD, AUTH_FIELD_ERROR, AUTH_MUTED, AUTH_SUBMIT } from '@/components/auth/auth-shell';
import { useT } from '@/lib/i18n';
import { richText } from '@/lib/rich-text';

/**
 * Reset tokens arrive in the URL fragment (`#token=…`) so they stay out of
 * browser history entries that sync across devices, server access logs, and
 * Referer headers. Links mailed before the switch still use `?token=`, so both
 * are read until those expire.
 */
function readResetToken(hash: string, searchParams: URLSearchParams): string {
  const fragment = new URLSearchParams(hash.replace(/^#/, ''));
  return fragment.get('token') ?? searchParams.get('token') ?? '';
}

export default function ResetPasswordPage() {
  const t = useT();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [token] = useState(() => readResetToken(window.location.hash, searchParams));

  // Drop the token from the address bar once it is in memory, so it is not
  // left sitting in the URL for a shoulder-surfer or a screenshot.
  useEffect(() => {
    if (!token) return;
    if (window.location.hash || searchParams.has('token')) {
      window.history.replaceState(null, '', window.location.pathname);
    }
    // Runs once - `token` is captured at mount and never changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [newPw, setNewPw] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  // The field a local check failed on (marked invalid and pointed at the
  // message); null for errors from the server, which belong to the form.
  const [errorField, setErrorField] = useState<'new' | 'confirm' | null>(null);
  const errorId = useId();
  const [loading, setLoading] = useState(false);
  // The token is single-use: a second POST while the first is in flight is
  // always refused with "already been used", and that refusal used to replace
  // the success path - the password changed while the page said it had not
  // (security report 2026-12-08, ct_pT1k). A ref, not `loading`: two submits
  // in the same tick both read the stale state.
  const inFlight = useRef(false);
  const turnstileRef = useRef<TurnstileHandle>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlight.current) return;
    setError('');
    setErrorField(null);
    if (newPw !== confirm) { setError(t('reset-password.error.passwordsDoNotMatch')); setErrorField('confirm'); return; }
    // All four clauses, not just length - the API applies the same function, so
    // a password rejected here would have been rejected there with this exact
    // sentence.
    const passwordError = validatePassword(newPw);
    if (passwordError) { setError(translateExternal(passwordError, 'error')); setErrorField('new'); return; }
    inFlight.current = true;
    setLoading(true);
    try {
      const challengeToken = await resolveTurnstileToken(turnstileRef.current);
      const res = await fetch(`${API_BASE}/api/auth/reset-password`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Turnstile-Token': challengeToken,
        },
        body: JSON.stringify({ token, new_password: newPw }),
      });
      const data = await res.json();
      // Single-use token: reset on every outcome, not just failures, or a
      // retry fails verification instead.
      turnstileRef.current?.reset();
      // An account with a second factor enrolled gets a 2FA challenge from the
      // reset, not a session (same cookie and page as login). Sending them to
      // /login would make them type the brand-new password straight back in.
      if (res.ok && data.ok) navigate(data.requires_2fa ? '/login/2fa' : '/login?reset=1');
      else if (isTurnstileRejection(data)) setError(turnstileFailureMessage(turnstileRef.current));
      else setError(data.error ?? t('reset-password.error.couldNotResetPassword'));
    } catch {
      turnstileRef.current?.reset();
      setError(t('common.error.networkError'));
    }
    inFlight.current = false;
    setLoading(false);
  };

  return (
    <AuthShell>
      <AuthHeading
        icon={<LockKeyhole className="size-[22px]" aria-hidden="true" />}
        title={t('common.heading.setANewPassword')}
        subtitle={t('reset-password.description.chooseAStrongPasswordForYourAccount')}
      />

      {!token ? (
        <AuthAlert tone="error" title={richText(t('reset-password.error.missingOrInvalidResetLinkPleaseUseTheLinkFromYour', { link1: '{link1}' }), {
          link1: <a href="/forgot-password" className="underline underline-offset-4">{t('reset-password.action.requestANewOne')}</a>,
        })} />
      ) : (
        <>
          {error && <AuthAlert id={errorId} tone="error" title={error} />}
          <form onSubmit={submit} className="flex flex-col gap-3.5 short:gap-2.5">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="new-password" className="text-sm font-semibold">{t('common.label.newPassword')}</label>
              <div className="relative">
                <Input id="new-password" type={showPassword ? 'text' : 'password'} autoComplete="new-password" aria-invalid={errorField === 'new' ? true : undefined} aria-describedby={errorField === 'new' ? errorId : undefined} placeholder="••••••••" value={newPw} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setNewPw(e.target.value)} required autoFocus className={`${AUTH_FIELD} pe-12 ${errorField === 'new' ? AUTH_FIELD_ERROR : ''}`} />
                <button type="button" onClick={() => setShowPassword((v) => !v)} aria-label={t('common.accessibility.showPassword')} aria-pressed={showPassword} aria-controls="new-password confirm-password" className={`absolute inset-y-0 inset-e-0 flex w-12 items-center justify-center rounded-e-xl ${AUTH_MUTED} hover:text-foreground transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring`}>
                  {showPassword ? <EyeOff className="size-[18px]" /> : <Eye className="size-[18px]" />}
                </button>
              </div>
              <PasswordStrengthMeter password={newPw} />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="confirm-password" className="text-sm font-semibold">{t('forgot-password.label.confirmPassword')}</label>
              <Input id="confirm-password" type={showPassword ? 'text' : 'password'} autoComplete="new-password" aria-invalid={errorField === 'confirm' ? true : undefined} aria-describedby={errorField === 'confirm' ? errorId : undefined} placeholder="••••••••" value={confirm} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setConfirm(e.target.value)} required className={`${AUTH_FIELD} ${errorField === 'confirm' ? AUTH_FIELD_ERROR : ''}`} />
            </div>
            <TurnstileWidget action="reset-password" appearance="interaction-only" ref={turnstileRef} />
            <Button type="submit" className={AUTH_SUBMIT} disabled={loading}>
              {loading ? <Loader2 className="size-4 animate-spin me-2" /> : null}
              {t('forgot-password.action.resetPassword')}
            </Button>
          </form>
        </>
      )}

      <AuthFootnote>
        <a href="/login">{t('common.action.backToLogin')}</a>
      </AuthFootnote>
    </AuthShell>
  );
}
