import { Link } from 'react-router-dom';
import type { BillingStatus, Currency, VpnWebStatus } from '@/api/billing';
import { buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useT } from '@/lib/i18n';
import { VpnBuyCard } from './vpn-buy-card';
import { VpnWebCard } from './vpn-web-card';

/**
 * The Billing page's VPN tab. One of four states, in this order:
 *  - a VPN bought on the web: its card (renews/ends, Cancel, Resume);
 *  - the storage plan includes it: says so, links to the VPN;
 *  - bought in the App Store / Google Play: says so, links to the VPN;
 *  - none of these: the term picker to buy it on its own.
 * An older API that omits the flags gets nothing rather than a wrong offer.
 */
export function VpnBillingPanel({ data, currency, onChanged }: {
  data: BillingStatus;
  currency: Currency;
  onChanged: (next: VpnWebStatus) => void;
}) {
  const t = useT();

  if (data.vpnWeb) {
    return <VpnWebCard vpn={data.vpnWeb} currency={currency} planIncludesVpn={!!data.vpn_included_in_plan} onChanged={onChanged} />;
  }
  const note = data.vpn_included_in_plan ? t('vpn.error.alreadyInYourPlan')
    : data.vpn_store_active ? t('vpn.error.billedByStore')
    : null;
  if (note) {
    return (
      <Card className="gap-0 p-5" data-testid="vpn-billing-note">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold">{t('vpn.heading.dosyaVpn')}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{note}</p>
          </div>
          <Link to="/vpn" className={buttonVariants({ variant: 'outline' })}>{t('vpn.action.openTheVpn')}</Link>
        </div>
      </Card>
    );
  }
  if (data.vpn_included_in_plan === false && data.vpn_store_active === false) return <VpnBuyCard currency={currency} />;
  return null;
}
