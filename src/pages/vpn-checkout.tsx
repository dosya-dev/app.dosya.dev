import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { startVpnCheckout } from '@/api/billing';
import { ApiError } from '@/api/client';
import { Button, buttonVariants } from '@/components/ui/button';
import { parseVpnMonths } from '@/lib/checkout-intent';
import { useT } from '@/lib/i18n';

/*
 * The way in to buying dosya VPN on its own: /vpn-checkout?months=1|3|6|12.
 * The dosya.dev/vpn price card and the VPN page link here. It lives inside the
 * signed-in layout, so a signed-out visitor goes through login or sign-up and
 * comes back to this exact path (lib/post-auth-path.ts). It opens Stripe at
 * once; the API refuses a second subscription and says why.
 */

type Problem = 'plan_includes_vpn' | 'vpn_active' | 'vpn_payment_pending' | 'vpn_store' | 'failed';

function problemOf(err: unknown): Problem {
  if (err instanceof ApiError && err.status === 409) {
    try {
      const code = (JSON.parse(err.body) as { code?: string }).code;
      if (code === 'plan_includes_vpn' || code === 'vpn_active' || code === 'vpn_payment_pending' || code === 'vpn_store') return code;
    } catch { /* not json */ }
  }
  return 'failed';
}

export default function VpnCheckoutPage() {
  const t = useT();
  const [params] = useSearchParams();
  const months = parseVpnMonths(params.get('months'));
  const [problem, setProblem] = useState<Problem | null>(null);

  const open = useCallback(() => {
    setProblem(null);
    startVpnCheckout(months)
      .then((res) => { window.location.assign(res.url); })
      .catch((err) => setProblem(problemOf(err)));
  }, [months]);

  // Once per visit, also under StrictMode's double effect: two sessions would be two tabs' worth of Stripe.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    open();
  }, [open]);

  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 p-6 pt-16 text-center">
      <h1 className="text-xl font-bold">{t('vpn.heading.dosyaVpn')}</h1>
      {problem === null && (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden />
          {t('vpn.label.openingCheckout')}
        </p>
      )}
      {problem !== null && (
        <>
          <p role="alert" className="text-sm leading-relaxed">
            {problem === 'plan_includes_vpn' ? t('vpn.error.alreadyInYourPlan')
              : problem === 'vpn_active' ? t('vpn.error.alreadySubscribed')
              : problem === 'vpn_payment_pending' ? t('vpn.error.paymentPending')
              : problem === 'vpn_store' ? t('vpn.error.billedByStore')
              : t('vpn.error.couldNotOpenCheckout')}
          </p>
          {(problem === 'failed' || problem === 'vpn_payment_pending') && <Button onClick={open}>{t('common.action.tryAgain')}</Button>}
          {(problem === 'plan_includes_vpn' || problem === 'vpn_store') && (
            <Link to="/vpn" className={buttonVariants()}>{t('vpn.action.openTheVpn')}</Link>
          )}
          {problem === 'vpn_active' && <Link to="/billing?tab=vpn" className={buttonVariants()}>{t('vpn.action.goToBilling')}</Link>}
        </>
      )}
    </div>
  );
}
