import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { cancelVpnWeb, resumeVpnWeb, type Currency, type VpnWebStatus } from '@/api/billing';
import { ApiError, apiErrorMessage } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { formatCents } from '@/lib/billing/cart-math';
import { formatDateWith } from '@/lib/format-locale';
import { useT } from '@/lib/i18n';
import { VPN_PRICE_CENTS } from '@/lib/vpn-prices';

type Vpn = NonNullable<VpnWebStatus>;

const longDate = (unix: number) => formatDateWith(unix, { month: 'long', day: 'numeric', year: 'numeric' }, 'en-US');

/** A 409 plan_includes_vpn: the storage plan now carries the VPN, so the separate one cannot come back. */
function planIncludesVpn(err: unknown): boolean {
  if (!(err instanceof ApiError) || err.status !== 409) return false;
  try { return (JSON.parse(err.body) as { code?: string }).code === 'plan_includes_vpn'; } catch { return false; }
}

/**
 * dosya VPN bought on its own through Stripe: term, price, when it renews or
 * ends, and Cancel (at period end, after asking) or Resume. Billed separately
 * from the storage plan, so it never touches the plan's own cancel flow.
 */
export function VpnWebCard({ vpn, currency, onChanged, planIncludesVpn: included = false }: {
  vpn: Vpn;
  currency: Currency;
  onChanged: (next: VpnWebStatus) => void;
  /** The storage plan carries the VPN (status vpn_included_in_plan): Resume would be refused, so it is hidden. */
  planIncludesVpn?: boolean;
}) {
  const t = useT();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ends = longDate(vpn.currentPeriodEnd);

  const term = vpn.months === 1 ? t('common.label.monthly')
    : vpn.months === 3 ? t('common.label.quarterly')
    : vpn.months === 6 ? t('common.label.every6Months')
    : vpn.months === 12 ? t('common.label.yearly')
    : null;

  const cancel = () => {
    setBusy(true);
    setError(null);
    cancelVpnWeb()
      .then((res) => { setAsking(false); setBusy(false); onChanged(res.vpnWeb); })
      .catch((err) => { setError(apiErrorMessage(err, t('billing.vpn.error.couldNotCancel'))); setBusy(false); });
  };

  const resume = () => {
    setBusy(true);
    setError(null);
    resumeVpnWeb()
      .then((res) => { setBusy(false); onChanged(res.vpnWeb); })
      .catch((err) => {
        setError(planIncludesVpn(err) ? t('vpn.error.alreadyInYourPlan') : apiErrorMessage(err, t('billing.vpn.error.couldNotResume')));
        setBusy(false);
      });
  };

  return (
    <Card className="gap-0 p-5" data-testid="vpn-web-card">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">{t('vpn.heading.dosyaVpn')}</h2>
          <p className="mt-1 text-xs text-muted-foreground">{t('billing.vpn.description.billedOnItsOwn')}</p>
          {vpn.months !== null && (
            <p className="mt-3 font-mono text-2xl font-bold tracking-[-0.03em] tabular-nums">
              {formatCents(VPN_PRICE_CENTS[vpn.months], currency)}
              {term && <span className="ms-2 font-sans text-sm font-medium tracking-normal text-muted-foreground">{term}</span>}
            </p>
          )}
          <p className="mt-2 text-sm text-muted-foreground">
            {vpn.cancelAtPeriodEnd ? t('billing.vpn.label.endsOn', { date: ends }) : t('billing.vpn.label.renewsOn', { date: ends })}
          </p>
        </div>
        {vpn.cancelAtPeriodEnd && included ? (
          <p className="max-w-xs text-sm text-muted-foreground">{t('vpn.error.alreadyInYourPlan')}</p>
        ) : vpn.cancelAtPeriodEnd ? (
          <Button variant="outline" onClick={resume} disabled={busy}>
            {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {t('billing.vpn.action.resumeVpn')}
          </Button>
        ) : (
          <Button variant="outline" onClick={() => { setError(null); setAsking(true); }}>{t('billing.vpn.action.cancelVpn')}</Button>
        )}
      </div>
      {error && !asking && <p dir="auto" role="alert" className="mt-3 text-sm text-destructive">{error}</p>}

      {asking && (
        <Dialog open onOpenChange={(o) => { if (!o && !busy) setAsking(false); }}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t('common.heading.areYouSure')}</DialogTitle>
              <DialogDescription>{t('billing.vpn.description.cancelConfirm', { date: ends })}</DialogDescription>
            </DialogHeader>
            {error && <p dir="auto" role="alert" className="text-sm text-destructive">{error}</p>}
            <DialogFooter>
              <Button variant="outline" onClick={() => setAsking(false)} disabled={busy}>{t('billing.vpn.action.keepVpn')}</Button>
              <Button variant="destructive" onClick={cancel} disabled={busy}>
                {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
                {busy ? t('common.status.cancelling') : t('billing.vpn.action.cancelVpn')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </Card>
  );
}
