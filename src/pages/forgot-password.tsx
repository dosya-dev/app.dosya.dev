import { useId, useState, useRef } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Loader2, MailCheck } from 'lucide-react';
import { API_BASE } from '@/api/client';
import { PublicNav } from '@/components/public-nav';
import { TurnstileWidget, type TurnstileHandle } from '@/components/turnstile-widget';
import { resolveTurnstileToken, turnstileFailureMessage, isTurnstileRejection } from '@/lib/turnstile-submit';
import { Logo } from "@/components/brand/logo";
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
    <div className="min-h-screen bg-background flex flex-col" style={{ backgroundImage: 'url(/grid.svg)', backgroundRepeat: 'repeat' }}>
      <div className="p-4 sm:p-6 lg:p-8"><PublicNav cta="login" /></div>
      <main className="flex-1 flex items-center justify-center p-4">
        <div className="w-full max-w-md">
          <Card>
            <CardContent className="pt-8 pb-6">
              <div className="text-center mb-8">
                <a href="/" className="inline-flex items-center gap-2 font-mono italic font-semibold text-lg">
                  <Logo className="h-7 w-7" />
                  dosya.dev
                </a>
                <h1 className="text-2xl font-bold mt-2">{t('forgot-password.heading.resetYourPassword')}</h1>
                <p className="text-sm text-muted-foreground mt-1">
                  {t('forgot-password.description.enterYourAccountEmailAndWeLlSendYouAResetLink')}
                </p>
              </div>

              {sent ? (
                <div role="status" className="text-center">
                  <div className="mx-auto w-12 h-12 rounded-full bg-green-500/10 flex items-center justify-center mb-4">
                    <MailCheck className="size-6 text-(--brand-text) dark:text-green-400" />
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {richText(t('forgot-password.description.ifAnAccountExistsForEmailAPasswordResetLinkIs', { email: '{email}' }), {
                      email: <span className="font-medium text-foreground">{email}</span>,
                    })}
                  </p>
                </div>
              ) : (
                <>
                  {error && <div id={errorId} role="alert" dir="auto" className="bg-destructive/10 border border-destructive/30 text-destructive text-sm rounded-lg px-4 py-2.5 mb-4">{error}</div>}
                  <form onSubmit={submit} className="space-y-4">
                    <div className="space-y-2">
                      <label htmlFor="email" className="text-sm font-medium">{t('common.label.email')}</label>
                      <Input id="email" type="email" autoComplete="email" aria-invalid={error ? true : undefined} aria-describedby={error ? errorId : undefined} placeholder={t('common.placeholder.nameExampleCom')} value={email} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setEmail(e.target.value)} required autoFocus className="h-10" />
                    </div>
                    <TurnstileWidget action="forgot-password" ref={turnstileRef} />
                    <Button type="submit" className="w-full h-10" disabled={loading}>
                      {loading ? <Loader2 className="size-4 animate-spin me-2" /> : null}
                      {t('forgot-password.action.sendResetLink')}
                    </Button>
                  </form>
                </>
              )}

              <p className="mt-6 text-center text-sm text-muted-foreground">
                {richText(t('forgot-password.label.rememberedItLink1', { link1: '{link1}' }), {
                  link1: <a href="/login" className="font-medium underline underline-offset-4 hover:text-foreground">{t('common.action.backToLogin')}</a>,
                })}
              </p>
            </CardContent>
          </Card>
        </div>
      </main>
    </div>
  );
}
