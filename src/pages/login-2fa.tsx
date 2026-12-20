import { useId, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '@/api/client';
import { Button } from '@/components/ui/button';
import { AuthAlert } from '@/components/auth/auth-alert';
import { AuthShell, AuthHeading, AUTH_FIELD, AUTH_FIELD_ERROR, AUTH_MUTED, AUTH_SUBMIT } from '@/components/auth/auth-shell';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Lock, Loader2, ArrowLeft } from 'lucide-react';
import { pendingPostAuthPath } from '@/lib/redemption-claim';
import { consumePostAuthPath } from '@/lib/post-auth-path';
import { clearPendingSignOut } from '@/lib/pending-sign-out';
import { useT } from '@/lib/i18n';

export default function Login2faPage() {
  const t = useT();
  const navigate = useNavigate();
  const [code, setCode] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [showRecovery, setShowRecovery] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const codeId = useId();
  const recoveryId = useId();
  const errorId = useId();
  const invalid = error ? { 'aria-invalid': true as const, 'aria-describedby': errorId } : {};

  const handleVerify = async () => {
    const value = showRecovery ? recoveryCode.trim() : code.trim();
    if (!value) { setError(t('two-factor.error.enterACode')); return; }
    setError('');
    setSubmitting(true);
    try {
      const res = await api<{ ok: boolean; redirect?: string; error?: string }>('/api/auth/2fa/verify', {
        method: 'POST',
        body: JSON.stringify(showRecovery ? { code: value, is_recovery: true } : { code: value }),
      });
      if (res.ok) {
        clearPendingSignOut();
        navigate(pendingPostAuthPath() ?? consumePostAuthPath() ?? res.redirect ?? '/');
      } else {
        setError(res.error ?? t('common.error.verificationFailed'));
      }
    } catch (e: unknown) {
      try {
        const body = JSON.parse(e && typeof e === 'object' && 'body' in e && typeof e.body === 'string' ? e.body : '{}') as { error?: string };
        setError(body.error || t('common.error.verificationFailed'));
      } catch {
        setError(t('common.error.verificationFailed'));
      }
    }
    setSubmitting(false);
  };

  return (
    <AuthShell>
      <AuthHeading
        icon={<Lock className="size-[22px]" aria-hidden="true" />}
        title={t('common.heading.twoFactorAuthentication')}
        subtitle={showRecovery ? t('two-factor.label.enterARecoveryCode') : t('two-factor.label.enterThe6DigitCodeToContinue')}
      />

      {error && <AuthAlert id={errorId} tone="error" title={error} />}

      {!showRecovery ? (
        <div className="flex flex-col gap-3.5 short:gap-2.5">
          <Label htmlFor={codeId} className="sr-only">{t('common.placeholder.6DigitCode')}</Label>
          <Input
            id={codeId}
            type="text"
            value={code}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            onKeyDown={(e) => e.key === 'Enter' && handleVerify()}
            placeholder="000000"
            maxLength={6}
            inputMode="numeric"
            autoComplete="one-time-code"
            className={`${AUTH_FIELD} h-14 short:h-12 text-center text-2xl tracking-[0.3em] font-mono ${error ? AUTH_FIELD_ERROR : ''}`}
            {...invalid}
            autoFocus
          />
          <Button className={AUTH_SUBMIT} onClick={handleVerify} disabled={submitting}>
            {submitting && <Loader2 className="size-4 animate-spin me-1.5" />}
            {t('two-factor.action.verify')}
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-3.5 short:gap-2.5">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={recoveryId} className="text-sm font-semibold">{t('two-factor.label.recoveryCode')}</Label>
            <Input
              id={recoveryId}
              type="text"
              value={recoveryCode}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setRecoveryCode(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleVerify()}
              placeholder={t('two-factor.placeholder.xxxxXxxx')}
              maxLength={9}
              autoComplete="off"
              className={`${AUTH_FIELD} font-mono ${error ? AUTH_FIELD_ERROR : ''}`}
              {...invalid}
              autoFocus
            />
          </div>
          <Button className={AUTH_SUBMIT} onClick={handleVerify} disabled={submitting}>
            {submitting && <Loader2 className="size-4 animate-spin me-1.5" />}
            {t('two-factor.action.useRecoveryCode')}
          </Button>
        </div>
      )}

      <div className="flex flex-col items-center gap-2.5">
        <button
          type="button"
          className={`text-sm font-semibold underline underline-offset-4 ${AUTH_MUTED} hover:text-[#181818] dark:hover:text-foreground`}
          onClick={() => { setShowRecovery(!showRecovery); setError(''); }}
        >
          {showRecovery ? t('two-factor.action.useAuthenticatorCode') : t('two-factor.action.useARecoveryCodeInstead')}
        </button>
        <Link to="/login" className={`inline-flex items-center gap-1 text-sm ${AUTH_MUTED} hover:text-[#181818] dark:hover:text-foreground`}>
          <ArrowLeft className="size-3.5 rtl:-scale-x-100" /> {t('common.action.backToLogin')}
        </Link>
      </div>
    </AuthShell>
  );
}
