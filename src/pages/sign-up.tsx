import { consumeAcquisition } from '@/lib/acquisition-context';
import { checkoutIntentPath } from '@/lib/checkout-intent';
import { rememberPostAuthPath } from '@/lib/post-auth-path';
import { trackSignUp } from '@/lib/analytics';
import { useState, useEffect, useRef, useId } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Loader2, Eye, EyeOff } from 'lucide-react';
import { API_BASE } from '@/api/client';
import { PublicNav } from '@/components/public-nav';
import { AlreadySignedInDialog } from '@/components/already-signed-in-dialog';
import { useSessionAccount } from '@/hooks/use-session-probe';
import { PasswordStrengthMeter } from '@/components/password-strength-meter';
import { validateEmail, validatePassword } from '@/lib/validation-policy.generated';
import { translateExternal } from '@/lib/external-text';
import { TurnstileWidget, type TurnstileHandle } from '@/components/turnstile-widget';
import { resolveTurnstileToken, turnstileFailureMessage, isTurnstileRejection } from '@/lib/turnstile-submit';
import { LegalLinks, LegalNotice } from '@/components/legal-notice';
import { Logo } from "@/components/brand/logo";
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

  const lastUsedBadge = (
    <span className="absolute -top-2.5 left-1/2 -translate-x-1/2 rounded-full bg-primary text-primary-foreground text-[10px] font-semibold px-2 py-0.5 leading-none whitespace-nowrap z-10">
      {t('common.label.lastUsed')}
    </span>
  );

  return (
    <div className="min-h-screen bg-background flex flex-col" style={{ backgroundImage: 'url(/grid.svg)', backgroundRepeat: 'repeat' }}>
      <div className="p-4 sm:p-6 lg:p-8">
        <PublicNav cta="login" account={account} />
      </div>
      <AlreadySignedInDialog purpose="signup" account={account} suppressed={Boolean(error)} />
      <main className="flex-1 flex items-center justify-center p-4">
        <div className="w-full max-w-md">
          <Card>
            <CardContent className="pt-8 pb-6">
              <div className="text-center mb-8">
                <a href="/" className="inline-flex items-center gap-2 font-mono italic font-semibold text-lg">
                  <Logo className="h-7 w-7" />
                  dosya.dev
                </a>
                <h1 className="text-2xl font-bold mt-2">{t('sign-up.heading.createAnAccount')}</h1>
                <p className="text-sm text-muted-foreground mt-1">{t('sign-up.description.startStoringSharingAndTransferringYourFiles')}</p>
              </div>

              {error && (
                <div id={errorId} role="alert" dir="auto" className="bg-destructive/10 border border-destructive/30 text-destructive text-sm rounded-lg px-4 py-2.5 mb-4">
                  {error}
                </div>
              )}

              <div className="space-y-3 mb-6">
                <div className="relative">
                  <Button variant="outline" className="w-full h-11 text-sm font-medium gap-2" onClick={handleGoogle} type="button">
                    <svg className="size-5" viewBox="0 0 16 16" fill="none"><path d="M8 6.54541V9.6436H12.3054C12.1164 10.64 11.549 11.4836 10.6981 12.0509L13.2945 14.0655C14.8072 12.6691 15.68 10.6182 15.68 8.18185C15.68 7.61459 15.6291 7.06908 15.5345 6.5455L8 6.54541Z" fill="#4285F4"/><path d="M3.51576 9.52246L2.93018 9.97071L0.857422 11.5852C2.17378 14.1961 4.87176 15.9998 7.99901 15.9998C10.159 15.9998 11.9698 15.287 13.2935 14.0653L10.6972 12.0507C9.98443 12.5307 9.07533 12.8216 7.99901 12.8216C5.91902 12.8216 4.1518 11.418 3.51903 9.52708L3.51576 9.52246Z" fill="#34A853"/><path d="M0.858119 4.41455C0.312695 5.49087 0 6.70543 0 7.99996C0 9.29448 0.312695 10.509 0.858119 11.5854C0.858119 11.5926 3.51998 9.51991 3.51998 9.51991C3.35998 9.03991 3.26541 8.53085 3.26541 7.99987C3.26541 7.46889 3.35998 6.95984 3.51998 6.47984L0.858119 4.41455Z" fill="#FBBC05"/><path d="M7.99918 3.18545C9.17737 3.18545 10.2246 3.59271 11.061 4.37818L13.3519 2.0873C11.9628 0.792777 10.1592 0 7.99918 0C4.87193 0 2.17378 1.79636 0.857422 4.41455L3.5192 6.48001C4.15189 4.58908 5.91919 3.18545 7.99918 3.18545Z" fill="#EA4335"/></svg>
                    {t('common.action.continueWithGoogle')}
                  </Button>
                  {lastUsed === 'google' && lastUsedBadge}
                </div>
                <div className="relative">
                  <Button variant="outline" className="w-full h-11 text-sm font-medium gap-2 bg-black text-white hover:bg-black/85 hover:text-white dark:bg-white dark:text-black dark:hover:bg-white/90 dark:hover:text-black" onClick={handleGithub} type="button">
                    <svg className="size-5" viewBox="0 0 16 16" fill="currentColor"><path fillRule="evenodd" clipRule="evenodd" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>
                    {t('common.action.continueWithGitHub')}
                  </Button>
                  {lastUsed === 'github' && lastUsedBadge}
                </div>
                <div className="relative">
                  <Button variant="outline" className="w-full h-11 text-sm font-medium gap-2 bg-black text-white hover:bg-black/85 dark:bg-white dark:text-black dark:hover:bg-white/90" onClick={handleApple} type="button">
                    <svg className="size-5" viewBox="0 0 24 24" fill="currentColor"><path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.8-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M13 3.5c.73-.83 1.94-1.46 2.94-1.5.13 1.17-.34 2.35-1.04 3.19-.69.85-1.83 1.51-2.95 1.42-.15-1.15.41-2.35 1.05-3.11z"/></svg>
                    {t('common.action.continueWithApple')}
                  </Button>
                  {lastUsed === 'apple' && lastUsedBadge}
                </div>
              </div>

              {emailSignupOpen === true && (<>
              <div className="relative mb-6">
                <div className="absolute inset-0 flex items-center"><span className="w-full border-t" /></div>
                <div className="relative flex justify-center text-xs uppercase"><span className="bg-card px-2 text-muted-foreground">{t('common.label.or')}</span></div>
              </div>

              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="space-y-2">
                  <label htmlFor="name" className="text-sm font-medium">{t('common.label.name.person')}</label>
                  <Input id="name" type="text" autoComplete="name" placeholder={t('sign-up.placeholder.janeDoe')} value={name} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setName(e.target.value)} required className="h-10" />
                </div>
                <div className="space-y-2">
                  <label htmlFor="email" className="text-sm font-medium">{t('common.label.email')}</label>
                  <Input id="email" type="email" autoComplete="email" aria-invalid={errorField === 'email' ? true : undefined} aria-describedby={errorField === 'email' ? errorId : undefined} placeholder={t('common.placeholder.nameExampleCom')} value={email} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setEmail(e.target.value)} required className="h-10" />
                </div>
                <div className="space-y-2">
                  <label htmlFor="password" className="text-sm font-medium">{t('common.label.password')}</label>
                  <div className="relative">
                    <Input id="password" type={showPassword ? 'text' : 'password'} autoComplete="new-password" aria-invalid={errorField === 'password' ? true : undefined} aria-describedby={errorField === 'password' ? errorId : undefined} placeholder="••••••••" value={password} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setPassword(e.target.value)} required className="h-10 pe-10" />
                    <button type="button" onClick={() => setShowPassword((v) => !v)} aria-label={t('common.accessibility.showPassword')} aria-pressed={showPassword} aria-controls="password" className="absolute inset-y-0 inset-e-0 flex items-center justify-center w-10 rounded-e-lg text-muted-foreground hover:text-foreground transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring">
                      {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                    </button>
                  </div>
                  <PasswordStrengthMeter password={password} />
                </div>
                <label className="flex items-start gap-2 text-sm text-muted-foreground">
                  <Checkbox checked={terms} onCheckedChange={(checked) => setTerms(checked)} aria-invalid={errorField === 'terms' ? true : undefined} aria-describedby={errorField === 'terms' ? errorId : undefined} className="mt-0.5 size-4" />
                  <span>
                    {t('sign-up.label.iAgreeToThe')} <LegalLinks />
                  </span>
                </label>
                <TurnstileWidget action="signup" ref={turnstileRef} />
                <Button type="submit" className="w-full h-10" disabled={loading}>
                  {loading ? <Loader2 className="size-4 animate-spin me-2" /> : null}
                  {t('sign-up.action.createAccount')}
                </Button>
              </form>
              </>)}

              {/* Covers the OAuth buttons above the form, which create a real
                  account without ever touching the consent checkbox. */}
              <LegalNotice className="mt-6" />

              <p className="mt-4 text-center text-sm text-muted-foreground">
                {richText(t('sign-up.label.alreadyHaveAnAccountLink1', { link1: '{link1}' }), {
                  link1: <a href="/login" className="font-medium underline underline-offset-4 hover:text-foreground">{t('sign-up.action.logIn')}</a>,
                })}
              </p>
            </CardContent>
          </Card>
        </div>
      </main>
    </div>
  );
}
