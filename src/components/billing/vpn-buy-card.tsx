import { useState } from 'react';
import { Check } from 'lucide-react';
import type { Currency } from '@/api/billing';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { formatCents } from '@/lib/billing/cart-math';
import type { MessageKey } from '@/i18n/keys';
import type { VpnMonths } from '@/lib/checkout-intent';
import { useT } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { VPN_PRICE_CENTS } from '@/lib/vpn-prices';

const TERMS: { months: VpnMonths; label: MessageKey }[] = [
  { months: 1, label: 'common.label.monthly' },
  { months: 3, label: 'common.label.quarterly' },
  { months: 6, label: 'common.label.every6Months' },
  { months: 12, label: 'common.label.yearly' },
];

/**
 * dosya VPN on its own, offered on the Billing page to someone without it
 * (no paid plan, no web or store VPN): pick a term, then /vpn-checkout opens
 * Stripe. The API refuses a second VPN, so this card is only a way in.
 */
export function VpnBuyCard({ currency }: { currency: Currency }) {
  const t = useT();
  const [months, setMonths] = useState<VpnMonths>(12);

  return (
    <Card className="gap-0 p-5" data-testid="vpn-buy-card">
      <h2 className="text-sm font-semibold">{t('vpn.heading.dosyaVpn')}</h2>
      <p className="mt-1 text-xs text-muted-foreground">{t('billing.vpn.description.buyOnItsOwn')}</p>
      <div
        role="radiogroup"
        aria-label={t('vpn.heading.dosyaVpn')}
        className="mt-4 grid grid-cols-2 gap-px overflow-hidden rounded-[14px] border bg-border sm:grid-cols-4"
      >
        {TERMS.map((term) => {
          const sel = term.months === months;
          return (
            <button
              key={term.months}
              type="button"
              role="radio"
              aria-checked={sel}
              data-months={term.months}
              onClick={() => setMonths(term.months)}
              className={cn(
                'grid content-start gap-0.5 p-4 text-start transition-colors',
                sel ? 'bg-primary text-primary-foreground' : 'bg-card hover:bg-muted',
              )}
            >
              <span className="flex items-center justify-between gap-2 text-xs font-medium">
                {t(term.label)}
                {sel && <Check className="size-4" aria-hidden="true" />}
              </span>
              <span className="mt-1.5 font-mono text-[15px] font-bold tabular-nums">
                {formatCents(VPN_PRICE_CENTS[term.months], currency)}
              </span>
            </button>
          );
        })}
      </div>
      <div className="mt-4 flex justify-end">
        <Button nativeButton={false} render={<a href={`/vpn-checkout?months=${months}`} />}>
          {t('billing.vpn.action.getTheVpn')}
        </Button>
      </div>
    </Card>
  );
}
