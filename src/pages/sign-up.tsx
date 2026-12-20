import { consumeAcquisition } from '@/lib/acquisition-context';
import { checkoutIntentPath } from '@/lib/checkout-intent';
import { rememberPostAuthPath } from '@/lib/post-auth-path';
import { trackSignUp } from '@/lib/analytics';
import { useState, useEffect, useRef, useId } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Loader2, Eye, EyeOff } from 'lucide-react';
import { API_BASE } from '@/api/client';
import { AlreadySignedInDialog } from '@/components/already-signed-in-dialog';
import { useSessionAccount } from '@/hooks/use-session-probe';
import { PasswordStrengthMeter } from '@/components/password-strength-meter';
import { validateEmail, validatePassword } from '@/lib/validation-policy.generated';
import { translateExternal } from '@/lib/external-text';
import { TurnstileWidget, type TurnstileHandle } from '@/components/turnstile-widget';
import { resolveTurnstileToken, turnstileFailureMessage, isTurnstileRejection } from '@/lib/turnstile-submit';
import { LegalLinks, LegalNotice } from '@/components/legal-notice';
import { AuthAlert } from '@/components/auth/auth-alert';
import { AuthShell, AuthHeading, AuthDivider, AuthLegal, AuthProviderButtons, AUTH_FIELD, AUTH_FIELD_ERROR, AUTH_MUTED } from '@/components/auth/auth-shell';
import { useT } from '@/lib/i18n';
import { richText } from '@/lib/rich-text';
import { computeDeviceSignal } from '@/lib/device-signal';

export default function SignUpPage() {
  useEffect(() => { consumeAcquisition(import.meta.env.VITE_ACQUISITION_MEASUREMENT_ENABLED === 'true'); }, []);
  const t = useT();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [terms, setTerms] = useState(false);
  const [error, setError] = useState('');
  // Which field a local check failed on, so that field is marked invalid and
  // points at the message. Null for errors that belong to the whole form.
  const [errorField, setErrorField] = useState<'terms' | 'email' | 'password' | null>(null);
  const errorId = useId();
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  // Null when this browser has never signed in - badging Google as "Last used"
  // in that case asserts a history we do not have.
  const [lastUsed] = useState<string | null>(() => {
    try { return localStorage.getItem('dosya_last_login_method'); } catch { return null; }
  });
  const turnstileRef = useRef<TurnstileHandle>(null);
  // Email sign-up is switched on and off from the admin dashboard; the API
  // refuses it when off (apps/api/src/lib/email-signup.ts). Null while asking,
  // so the form never flashes up and vanishes. If the question itself fails,
  // show the form: the server still has the final say.
  const [emailSignupOpen, setEmailSignupOpen] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    fetch(`${API_BASE}/api/auth/signup`, { credentials: 'omit' })
      .then((r) => r.json())
      .then((d: { email_signup?: unknown }) => { if (live) setEmailSignupOpen(d.email_signup !== false); })
      .catch(() => { if (live) setEmailSignupOpen(true); });
    return () => { live = false; };
  }, []);
  // One probe for the page; see the same line in login.tsx.
  const account = useSessionAccount();

  useEffect(() => {
    const r = searchParams.get('ref');
    if (r) sessionStorage.setItem('dosya_ref', r);
  }, [searchParams]);

  // A purchase started on dosya.dev/promo (?plan=&billing=&promo=): resume it
  // in Billing once the account exists, instead of landing on the free plan
  // with the code lost. See lib/checkout-intent.ts.
  useEffect(() => {
    const path = checkoutIntentPath(searchParams);
    if (path) rememberPostAuthPath(path);
  }, [searchParams]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setErrorField(null);
    if (!terms) { setError(t('sign-up.error.pleaseAcceptTheTermsOfServiceToContinue')); setErrorField('terms'); return; }
    // The shared policy, not a hand-written subset of it. This page used to
    // check the length clause only and let the other three round-trip, so
    // "12345678" was caught locally but "password123" was not - and the type=
    // "email" attribute is looser than the server's regex and disappears
    // entirely under a scripted POST. Both now fail here with the sentence the
    // API would have returned.
    const emailError = validateEmail(email.trim());
    if (emailError) { setError(translateExternal(emailError, 'error')); setErrorField('email'); return; }
    const passwordError = validatePassword(password, email.trim());
    if (passwordError) { setError(translateExternal(passwordError, 'error')); setErrorField('password'); return; }
    setLoading(true);
    try {
      const ref = searchParams.get('ref') ?? sessionStorage.getItem('dosya_ref') ?? undefined;
      const [challengeToken, deviceId] = await Promise.all([
        resolveTurnstileToken(turnstileRef.current),
        computeDeviceSignal(),
      ]);
      const res = await fetch(`${API_BASE}/api/auth/signup`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Turnstile-Token': challengeToken,
        },
        // `terms` is required by the API, which records it against the new
        // user row. Submitting is gated on the checkbox above, so this is
        // always true by the time we get here - it is sent explicitly rather
        // than assumed server-side so the acceptance is the client's claim.
        // `device_id` feeds the sign-up cooldown (lib/device-signal.ts).
        body: JSON.stringify({
          name, email, password, terms: true,
          ...(ref ? { ref } : {}),
          ...(deviceId ? { device_id: deviceId } : {}),
        }),
      });
      const data = await res.json();
      // Single-use token: reset on every outcome, not just failures, or a
      // retry after a rejected sign-up fails verification instead.
      turnstileRef.current?.reset();
      if (res.ok && data.ok) {
        try { sessionStorage.removeItem('dosya_ref'); } catch { /* */ }
        trackSignUp('password');
        navigate(data.redirect ?? '/verify');
      } else if (isTurnstileRejection(data)) {
        setError(turnstileFailureMessage(turnstileRef.current));
      } else {
        setError(data.error ?? t('sign-up.error.signUpFailed'));
      }
    } catch {
      turnstileRef.current?.reset();
      setError(t('common.error.networkError'));
    }
    setLoading(false);
  };

  const handleGoogle = () => {
    try { localStorage.setItem('dosya_last_login_method', 'google'); } catch { /* */ }
    const ref = searchParams.get('ref') ?? sessionStorage.getItem('dosya_ref') ?? undefined;
    window.location.href = `${API_BASE}/api/auth/google${ref ? `?ref=${encodeURIComponent(ref)}` : ''}`;
  };
  const handleGithub = () => {
    try { localStorage.setItem('dosya_last_login_method', 'github'); } catch { /* */ }
    const ref = searchParams.get('ref') ?? sessionStorage.getItem('dosya_ref') ?? undefined;
    window.location.href = `${API_BASE}/api/auth/github${ref ? `?ref=${encodeURIComponent(ref)}` : ''}`;
  };
  const handleApple = () => {
    try { localStorage.setItem('dosya_last_login_method', 'apple'); } catch { /* */ }
    const ref = searchParams.get('ref') ?? sessionStorage.getItem('dosya_ref') ?? undefined;
    window.location.href = `${API_BASE}/api/auth/apple${ref ? `?ref=${encodeURIComponent(ref)}` : ''}`;
  };

  return (
    <AuthShell
      account={account}
      switchLine={richText(t('sign-up.label.alreadyHaveAnAccountLink1', { link1: '{link1}' }), {
        link1: <a href="/login">{t('sign-up.action.logIn')}</a>,
      })}
      switchHref="/login"
      switchLabel={t('sign-up.action.logIn')}
    >
      <AlreadySignedInDialog purpose="signup" account={account} suppressed={Boolean(error)} />

      <AuthHeading title={t('sign-up.heading.createAnAccount')} subtitle={t('sign-up.description.startStoringSharingAndTransferringYourFiles')} />

      {error && <AuthAlert id={errorId} tone="error" title={error} />}

      <AuthProviderButtons onGoogle={handleGoogle} onGithub={handleGithub} onApple={handleApple} lastUsed={lastUsed} />

      {emailSignupOpen === true && (<>
        <AuthDivider label={t('sign-in.label.orWithEmail')} />

        <form onSubmit={handleSubmit} className="flex flex-col gap-3.5 short:gap-2.5">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="name" className="text-sm font-semibold">{t('common.label.name.person')}</label>
            <Input id="name" type="text" autoComplete="name" placeholder={t('sign-up.placeholder.janeDoe')} value={name} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setName(e.target.value)} required className={AUTH_FIELD} />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="email" className="text-sm font-semibold">{t('common.label.email')}</label>
            <Input id="email" type="email" autoComplete="email" aria-invalid={errorField === 'email' ? true : undefined} aria-describedby={errorField === 'email' ? errorId : undefined} placeholder={t('common.placeholder.nameExampleCom')} value={email} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setEmail(e.target.value)} required className={`${AUTH_FIELD} ${errorField === 'email' ? AUTH_FIELD_ERROR : ''}`} />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="password" className="text-sm font-semibold">{t('common.label.password')}</label>
            <div className="relative">
              <Input id="password" type={showPassword ? 'text' : 'password'} autoComplete="new-password" aria-invalid={errorField === 'password' ? true : undefined} aria-describedby={errorField === 'password' ? errorId : undefined} placeholder="••••••••" value={password} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setPassword(e.target.value)} required className={`${AUTH_FIELD} pe-12 ${errorField === 'password' ? AUTH_FIELD_ERROR : ''}`} />
              <button type="button" onClick={() => setShowPassword((v) => !v)} aria-label={t('common.accessibility.showPassword')} aria-pressed={showPassword} aria-controls="password" className="absolute inset-y-0 inset-e-0 flex w-12 items-center justify-center rounded-e-xl text-[#5c5c5c] dark:text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring">
                      {showPassword ? <EyeOff className="size-[18px]" /> : <Eye className="size-[18px]" />}
                    </button>
            </div>
            <PasswordStrengthMeter password={password} />
          </div>
          <label className={`flex items-start gap-2.5 text-sm ${AUTH_MUTED} [&_a]:!text-[#181818] dark:[&_a]:!text-foreground`}>
            <Checkbox checked={terms} onCheckedChange={(checked) => setTerms(checked)} aria-invalid={errorField === 'terms' ? true : undefined} aria-describedby={errorField === 'terms' ? errorId : undefined} className="mt-0.5 size-4" />
            <span>
              {t('sign-up.label.iAgreeToThe')} <LegalLinks />
            </span>
          </label>
          <TurnstileWidget action="signup" appearance="interaction-only" ref={turnstileRef} />
          <Button type="submit" className="mt-1 h-12 short:h-11 w-full rounded-xl text-[15px] font-bold" disabled={loading}>
            {loading ? <Loader2 className="size-4 animate-spin me-2" /> : null}
            {t('sign-up.action.createAccount')}
          </Button>
        </form>
      </>)}

      {/* Covers the OAuth buttons above the form, which create a real
          account without ever touching the consent checkbox. */}
      <AuthLegal>
        <LegalNotice />
      </AuthLegal>
    </AuthShell>
  );
}
