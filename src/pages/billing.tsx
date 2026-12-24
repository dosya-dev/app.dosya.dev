import { formatDateWith } from '@/lib/format-locale';
import { useState, useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { getBillingStatus, syncBilling, createPortalSession, type BillingStatus, resumeSubscription } from '@/api/billing';
import { getFamily } from '@/api/family';
import { toast } from '@/lib/toast';
import { RefundDialog } from '@/components/billing/refund-dialog';
import { api, apiErrorMessage } from '@/api/client';
import { activeTrialEnd, formatBytes, formatCents, formatGigabytes, isCurrency } from '@/lib/billing/cart-math';
import { PlanChooser } from '@/components/billing/plan-chooser';
import { readBillingIntent } from '@/lib/checkout-intent';
import { Button } from '@/components/ui/button';
import { CancelSubscriptionDialog } from '@/components/billing/cancel-dialog';
import { Card } from '@/components/ui/card';
import { FamilyCard } from '@/components/billing/family-card';
import { AiProcessingCard } from '@/components/billing/ai-processing-card';
import { StorePlanCard, storeLayout } from '@/components/billing/store-plan-card';
import { StoreConflictCard } from '@/components/billing/store-conflict-card';
import { VpnBillingPanel } from '@/components/billing/vpn-billing-panel';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/ui/error-state';
import { EmptyState } from '@/components/ui/empty-state';
import {
  AlertTriangle, CalendarClock, CreditCard, Download, ExternalLink, PackageCheck, Receipt,
} from 'lucide-react';
import { licenseIntervalLabel, licenseProviderLabel, licenseTimeline, formatLicenseDate } from '@/lib/license-timeline';
import { cn } from '@/lib/utils';
import { useSession } from '@/stores/session';
import { useT } from '@/lib/i18n';

/** A colour per storage source, used by both the ledger dots and the bar. */
const SOURCE_COLORS = {
  plan: 'bg-primary',
  addon: 'bg-blue-500',
  package: 'bg-violet-500',
  referral: 'bg-amber-500',
} as const;

type SourceKind = keyof typeof SOURCE_COLORS;
type LedgerRow = { key: string; label: string; detail?: string; bytes: number; kind: SourceKind };

function longDate(unix: number): string {
  return formatDateWith(unix, { month: 'long', day: 'numeric', year: 'numeric' }, 'en-US');
}

function shortDate(unix: number): string {
  return formatDateWith(unix, { month: 'short', day: 'numeric', year: 'numeric' }, 'en-US');
}

export default function BillingPage() {
  const t = useT();
  const navigate = useNavigate();
  // Two tabs: Storage (the plan, add-ons, invoices) and VPN. ?tab=vpn opens the
  // VPN one, so the VPN page and checkout can link straight to it.
  const [searchParams, setSearchParams] = useSearchParams();
  const tab: 'storage' | 'vpn' = searchParams.get('tab') === 'vpn' ? 'vpn' : 'storage';
  const setTab = (next: string) => setSearchParams((prev) => {
    const params = new URLSearchParams(prev);
    if (next === 'vpn') params.set('tab', 'vpn'); else params.delete('tab');
    return params;
  }, { replace: true });
  // A family member draws on the payer's pool and must leave it before buying
  // a plan of their own (the API refuses with 409 in_family otherwise).
  const isFamilyMember = useSession((st) => st.user?.family?.role === 'member');
  const [data, setData] = useState<BillingStatus | null>(null);
  const [loading, setLoading] = useState(true);
  /** Why the first load failed; only shown while there is no billing data. */
  const [loadError, setLoadError] = useState<string | null>(null);
  // ?upgrade=1 opens the plan chooser straight away, so "Upgrade now" elsewhere
  // in the app is one click rather than "land on billing, then find the button".
  // ?plan=, ?interval= and ?promo= preselect the chooser: a purchase started on
  // dosya.dev/promo before sign-up, or the promo page sending a subscriber here
  // with its code (lib/checkout-intent.ts). A code alone also opens it.
  const [intent] = useState(() => readBillingIntent(window.location.search));
  const [showChooser, setShowChooser] = useState(
    () => new URLSearchParams(window.location.search).get('upgrade') === '1' || !!intent.promo,
  );
  // "Add storage" must not be able to swap the plan: it opens the chooser with
  // the plan cards hidden, and the chooser takes back a plan or billing period
  // clicked before. See the 2026-09-16 downgrade incident.
  const [chooserMode, setChooserMode] = useState<'plan' | 'addons'>('plan');
  const openChooser = (mode: 'plan' | 'addons') => {
    setChooserMode(mode);
    setShowChooser(true);
  };
  const [portalOpening, setPortalOpening] = useState(false);
  const [portalError, setPortalError] = useState<string | null>(null);
  const [showCancel, setShowCancel] = useState(false);
  const [showRefund, setShowRefund] = useState(false);
  const [familyMembers, setFamilyMembers] = useState(0);
  const [resuming, setResuming] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  // Card digits are the one fact /api/billing/status does not carry. Quiet extra:
  // the payment line is simply left out when it cannot be read.
  const [card, setCard] = useState<{ brand?: string; last4?: string } | null>(null);

  const openRefund = () => {
    setFamilyMembers(0);
    setShowRefund(true);
    getFamily()
      .then((f) => setFamilyMembers((f.members ?? []).filter((m) => m.status === 'active').length))
      .catch(() => {});
  };

  const reload = () => getBillingStatus().then((d) => setData(d)).catch(() => {});

  // A change that got no answer may be stored and paid for. The next cart starts
  // from `data`, so it must know, and our own copy trails the payment provider by
  // some seconds: ask there first. No page without that answer, or the next
  // change could take back what was just bought.
  const unsure = useRef(false);
  const settleUnsure = async () => {
    unsure.current = true;
    try {
      await syncBilling();
      const now = await getBillingStatus();
      unsure.current = false;
      setData(now);
    } catch (err) {
      setLoadError(apiErrorMessage(err));
      setData(null);
    }
  };

  const onResume = async () => {
    setResuming(true);
    setCancelError(null);
    try {
      await resumeSubscription();
      await reload();
    } catch (err) {
      setCancelError(apiErrorMessage(err, t('billing.error.couldNotResumeTheSubscription')));
    }
    setResuming(false);
  };

  const load = () => {
    setLoading(true);
    setLoadError(null);
    return (unsure.current ? syncBilling() : Promise.resolve())
      .then(() => getBillingStatus())
      .then((d) => { unsure.current = false; setData(d); })
      .catch((err) => setLoadError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, []);

  // Handle the return from Stripe Checkout (?success / ?canceled). New checkouts
  // land on /checkout/success instead; this stays for links issued before that.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('success')) {
      syncBilling().finally(reload);
      const timer = setTimeout(reload, 2500);
      window.history.replaceState({}, '', '/billing');
      return () => clearTimeout(timer);
    }
    if (params.get('canceled')) window.history.replaceState({}, '', '/billing');
  }, []);

  const hasSubscription = !!data?.subscription.has_subscription;
  useEffect(() => {
    if (!hasSubscription) return;
    let cancelled = false;
    api<{ card: { brand?: string; last4?: string } | null }>('/api/billing/receipt', { cache: 'no-store' })
      .then((result) => { if (!cancelled) setCard(result.card); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [hasSubscription]);

  const openPortal = () => {
    setPortalOpening(true); setPortalError(null);
    createPortalSession()
      .then(({ url }) => { window.location.href = url; })
      .catch((e) => { setPortalError(apiErrorMessage(e)); setPortalOpening(false); });
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-5xl space-y-4 p-4 sm:p-6">
        <Skeleton className="h-7 w-32" />
        <Skeleton className="h-56 w-full rounded-xl" />
        <Skeleton className="h-40 w-full rounded-xl" />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="mx-auto max-w-5xl p-4 sm:p-6">
        <ErrorState icon={CreditCard} title={t('billing.error.failedToLoadBillingInformation')} description={loadError} onRetry={load} />
      </div>
    );
  }

  const { plan, usage, subscription: sub, interval } = data;
  const licenseGrants = data.license_grants ?? [];
  // 'locked': the plan is billed by the App Store / Google Play and only changes there;
  //   Stripe invoices, cancel, refund and portal are hidden.
  // 'conflict': a Stripe base subscription is still active next to the store one, so the
  //   side-by-side card shows both and the page keeps invoices, cancel, refund and portal
  //   but nothing that adds a purchase. Chosen from billing state, not the open-conflict flag.
  const layout = storeLayout(data);
  const store = data.store;
  const storeLocked = layout === 'locked' && !!store;
  const overBytes = usage.used_bytes - usage.limit_bytes;
  const overLimit = overBytes > 0;
  const usedShare = usage.limit_bytes > 0 ? Math.min(1, usage.used_bytes / usage.limit_bytes) : 0;
  // The headline is what Stripe charges for the plan, mirrored per item. The
  // plans table holds the CURRENT list price, which a legacy, promotional or
  // custom subscription does not pay; it is only the fallback for a mirror
  // written before the unit price was recorded.
  const planItem = data.items.find((i) => i.kind === 'plan');
  const listPrice = interval === 'year' && plan.price_yearly != null ? plan.price_yearly : plan.price_monthly;
  const price = planItem?.unit_amount ?? listPrice;
  const upcoming = data.invoices.find((invoice) => invoice.status === 'upcoming') ?? null;
  // Each invoice says its own currency; one that doesn't (or names one we don't price) reads as the account's.
  const currency = isCurrency(data.currency) ? data.currency : 'usd';
  const invoiceCurrency = (c: string | null | undefined) => { const v = c?.toLowerCase(); return isCurrency(v) ? v : currency; };
  const trialEnd = activeTrialEnd(sub);

  // One row per thing that adds storage, in the order they stack.
  const ledger: LedgerRow[] = [];
  ledger.push({ key: 'plan', kind: 'plan', label: t('common.label.plannamePlan', { planName: plan.name }), bytes: plan.storage_bytes });
  // Only items that add bytes: places and Smart Search units are add-ons too, but not storage.
  for (const item of data.items.filter((i) => i.kind !== 'plan' && (i.addon_kind == null || i.addon_kind === 'storage'))) {
    ledger.push({
      key: `${item.kind}-${item.ref_id}`,
      kind: 'addon',
      label: item.kind === 'custom' ? t('billing.label.customPackage') : `${item.ref_id} × ${item.quantity}`,
      bytes: item.total_bytes,
    });
  }
  for (const grant of licenseGrants.filter((g) => g.status === 'active')) {
    ledger.push({
      key: grant.id,
      kind: 'package',
      label: grant.package_name,
      detail: licenseProviderLabel(grant.provider),
      bytes: grant.contribution_bytes,
    });
  }
  if (data.referral_bonus_bytes > 0) {
    ledger.push({ key: 'referral', kind: 'referral', label: t('billing.label.referralBonus'), bytes: data.referral_bonus_bytes });
  }
  const ledgerTotal = ledger.reduce((sum, row) => sum + row.bytes, 0);

  // Usage bar, ledger and warning: the right column of the statement card, and a card of its own when a store bills the plan.
  const usagePanel = (
  <div className="p-5">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">{t('billing.label.storageLedger')}</p>
      <p className="text-xs text-muted-foreground">
        {t('billing.description.usageusedLabelUsedOverlimitSelectTrueOverbytesOverOtherFormattedvalueFree', { usageUsed_label: usage.used_label, overLimit: String(overLimit), overBytes: formatGigabytes(overBytes), formattedValue: formatGigabytes(usage.limit_bytes - usage.used_bytes) })}
      </p>
    </div>

    <dl className="mt-3 border-t border-dashed font-mono text-[13px]">
      {ledger.map((row) => (
        <div key={row.key} className="flex items-baseline justify-between gap-3 border-b border-dashed py-2">
          <dt className="flex min-w-0 items-baseline gap-2">
            <span className={cn('size-2 shrink-0 translate-y-[-1px] rounded-sm', SOURCE_COLORS[row.kind])} aria-hidden="true" />
            <span className="truncate">{row.label}</span>
            {row.detail && <span className="shrink-0 text-muted-foreground">· {row.detail}</span>}
          </dt>
          <dd className="shrink-0 tabular-nums">{formatGigabytes(row.bytes)}</dd>
        </div>
      ))}
      <div className="flex items-baseline justify-between gap-3 border-t pt-2 font-bold">
        <dt>{t('billing.label.totalLimit')}</dt>
        <dd className="tabular-nums">{formatGigabytes(usage.limit_bytes)}</dd>
      </div>
    </dl>
    {ledgerTotal !== usage.limit_bytes && (
      <p className="mt-2 text-[11px] text-muted-foreground">
        {t('billing.description.theTotalIsWhatYourAccountIsEntitledToALine')}
      </p>
    )}

    <div className="mt-4 flex h-3 overflow-hidden rounded-full border bg-muted" role="img" aria-label={t('billing.accessibility.usageusedLabelUsedOfUsagelimitBytes', { usageUsed_label: usage.used_label, usageLimit_bytes: formatGigabytes(usage.limit_bytes) })}>
      <span className={cn('h-full', overLimit ? 'bg-destructive' : 'bg-primary')} style={{ width: `${usedShare * 100}%` }} />
      <span className="h-full bg-muted-foreground/25" style={{ width: `${(1 - usedShare) * 100}%` }} />
    </div>
    {!overLimit && usedShare >= 0.8 && (
      <p className="mt-2 flex items-center gap-1.5 text-xs text-warning">
        <AlertTriangle className="size-3.5" aria-hidden="true" />
        {t('common.label.mathroundRemaining', { MathRound: Math.round((1 - usedShare) * 100) })}
      </p>
    )}
  </div>
  );

  // Every Stripe invoice on the account (storage and VPN alike), shown on both tabs.
  const invoicesCard = (
  <Card className="gap-0 overflow-hidden py-0">
          <div className="flex items-center justify-between gap-4 border-b px-5 py-3">
            <h2 className="text-sm font-semibold">{t('billing.heading.invoices')}</h2>
            {hasSubscription && (
              <button type="button" onClick={openPortal} className="text-xs font-medium text-primary-text hover:underline underline-offset-2">
                {t('billing.action.openStripePortal')}
              </button>
            )}
          </div>
          {/* The payment provider's list could not be read: say so, never "No invoices yet". */}
          {data.invoices_error && (
            <ErrorState inline icon={Receipt} className="m-3" description={null} onRetry={() => { void reload(); }} />
          )}
          {data.invoices.length === 0 ? (
            data.invoices_error ? null : <EmptyState size="inline" icon={Receipt} className="m-3" title={t('billing.label.noInvoicesYet')} description={t('billing.empty.invoicesShowUpHereAfterYourFirstPayment')} />
          ) : (
            data.invoices.map((invoice) => (
              <div key={invoice.id} className="flex items-center gap-3 border-b px-5 py-2.5 font-mono text-[13px] last:border-b-0 hover:bg-muted/50">
                <span className="min-w-0 flex-1 truncate">
                  {shortDate(invoice.period_start)} <span className="text-muted-foreground">{t('billing.label.toInvoiceperiodEnd', { invoicePeriod_end: shortDate(invoice.period_end) })}</span>
                </span>
                <span className="shrink-0 tabular-nums">{formatCents(invoice.amount, invoiceCurrency(invoice.currency))}</span>
                <Badge variant={invoice.status === 'paid' ? 'secondary' : 'outline'} className="shrink-0 text-[10px]">
                  {invoice.status}
                </Badge>
                {invoice.pdf_url ? (
                  <a href={invoice.pdf_url} target="_blank" rel="noreferrer" className="flex size-7 shrink-0 items-center justify-center rounded hover:bg-muted" title={t('billing.action.downloadPdf')} aria-label={t('billing.action.downloadPdf')}>
                    <Download className="size-3.5 text-muted-foreground" />
                  </a>
                ) : (
                  <span className="size-7 shrink-0" aria-hidden="true" />
                )}
              </div>
            ))
          )}
        </Card>
  );

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4 sm:p-6">
      <h1 className="text-xl font-bold tracking-tight">{t('common.heading.billing')}</h1>

      <Tabs value={tab} onValueChange={(v) => setTab(String(v))}>
        <TabsList variant="line" className="w-full justify-start gap-0.5 border-b p-0 group-data-horizontal/tabs:h-auto">
          {([['storage', t('common.label.storage')], ['vpn', t('vpn.heading.vpn')]] as const).map(([value, label]) => (
            <TabsTrigger key={value} value={value} className="flex-none rounded-none px-4 py-2 text-sm group-data-horizontal/tabs:after:-bottom-px">
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {tab === 'vpn' && <>
        <VpnBillingPanel data={data} currency={currency} onChanged={(vpnWeb) => setData((d) => (d ? { ...d, vpnWeb } : d))} />
        {invoicesCard}
      </>}

      {tab === 'storage' && <>
      {/* The two states worth shouting about, each leading with the number. */}
      {overLimit && (
        <StateHero
          tone="red"
          eyebrow={t('billing.label.overTheLimit')}
          figure={formatGigabytes(usage.used_bytes)}
          caption={t('billing.label.usedOfSize', { size: formatGigabytes(usage.limit_bytes) })}
          body={t('billing.description.uploadsArePausedAcrossEveryWorkspaceNothingHasBeenDeleted')}
          bar={<><span className="h-full bg-primary" style={{ width: '96%' }} /><span className="h-full bg-destructive" style={{ width: '4%' }} /></>}
          actions={(
            <>
              {/* Extras stack on a plan. Without a subscription there is none yet, so the sizes come first. */}
              {!isFamilyMember && layout === 'none' && <Button size="sm" onClick={() => openChooser(hasSubscription ? 'addons' : 'plan')}>{t('billing.action.addStorage')}</Button>}
              <Link to="/files" className="text-sm font-medium text-muted-foreground underline underline-offset-2">{t('billing.action.freeUpSpace')}</Link>
            </>
          )}
          note={t('billing.label.overbytesOver', { overBytes: formatGigabytes(overBytes) })}
        />
      )}

      {layout !== 'locked' && sub.cancel_at_period_end && sub.current_period_end && (
        <StateHero
          tone="amber"
          eyebrow={t('common.label.endsEndsat', { endsAt: longDate(sub.current_period_end) })}
          figure={formatGigabytes(usage.limit_bytes)}
          caption={t('billing.label.untilThen')}
          body={t('billing.description.yourSubscriptionWillNotRenewYouKeepThisStorageUntilThe')}
          bar={<><span className="h-full bg-primary" style={{ width: `${usedShare * 100}%` }} /><span className="h-full bg-muted-foreground/25" style={{ width: `${(1 - usedShare) * 100}%` }} /></>}
          actions={(
            <Button size="sm" variant="outline" onClick={onResume} disabled={resuming}>
              {resuming ? t('billing.action.resuming') : t('billing.action.resumeSubscription')}
            </Button>
          )}
          note={t('billing.label.usageusedBytesInUse', { usageUsed_bytes: formatGigabytes(usage.used_bytes) })}
        />
      )}
      {cancelError && <p dir="auto" className="text-xs text-destructive">{cancelError}</p>}

      {layout === 'conflict' && store && (
        <StoreConflictCard
          store={store}
          billing={data}
          onCancel={() => setShowCancel(true)}
          onRefund={openRefund}
          openPortal={openPortal}
        />
      )}

      {storeLocked && store && (
        <>
          <StorePlanCard store={store} plan={plan} />
          <Card className="gap-0 overflow-hidden py-0" data-testid="store-usage">{usagePanel}</Card>
        </>
      )}

      {/* Statement: the subscription on the left, what it buys on the right. */}
      {!storeLocked && <Card className="gap-0 overflow-hidden py-0">
        <div className="grid md:grid-cols-[320px_minmax(0,1fr)]">
          <div className="border-b p-5 md:border-b-0 md:border-e">
            <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">{t('billing.label.subscription')}</p>
            <p className="mt-2 font-mono text-4xl font-bold tracking-[-0.03em] tabular-nums">
              {formatCents(price, currency)}
              <span className="text-sm font-medium text-muted-foreground">/{interval === 'year' ? 'yr' : 'mo'}</span>
            </p>
            <p className="mt-2 text-xs text-muted-foreground">
              {sub.current_period_end
                ? t('billing.description.plannamePlanSubcancelAtPeriodEndSelectTrueEndsOtherRenewsSubcurrentPeriodEnd', { planName: plan.name, subCancel_at_period_end: String(sub.cancel_at_period_end), subCurrent_period_end: longDate(sub.current_period_end) })
                : t('common.label.plannamePlan', { planName: plan.name })}
            </p>
            {card?.last4 && (
              <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                <CreditCard className="size-3.5" aria-hidden="true" />
                {card.brand ? card.brand.charAt(0).toUpperCase() + card.brand.slice(1) : t('common.label.card')} •••• {card.last4}
              </p>
            )}
            {trialEnd && !sub.cancel_at_period_end && (
              <p className="mt-1 text-xs text-muted-foreground">
                {upcoming
                  ? <>{t('billing.description.yourCardWillBeChargedUpcomingamountOnTrialend', { upcomingAmount: formatCents(upcoming.amount, invoiceCurrency(upcoming.currency)), trialEnd: longDate(trialEnd) })}</>
                  : <>{t('billing.description.yourCardWillBeChargedOnTrialend', { trialEnd: longDate(trialEnd) })}</>}
              </p>
            )}
            {upcoming && !trialEnd && !sub.cancel_at_period_end && (
              <p className="mt-1 text-xs text-muted-foreground">
                {t('billing.label.nextInvoiceUpcomingamountOnUpcomingperiodEnd', { upcomingAmount: formatCents(upcoming.amount, invoiceCurrency(upcoming.currency)), upcomingPeriod_end: shortDate(upcoming.period_end) })}
              </p>
            )}
            <div className="mt-3">
              {sub.cancel_at_period_end
                ? <Badge variant="outline" className="text-[10px] text-warning border-amber-200">{t('billing.status.cancelling')}</Badge>
                : trialEnd
                  ? <Badge variant="outline" className="text-[10px] text-muted-foreground">{t('billing.status.freeTrialUntilTrialend', { trialEnd: longDate(trialEnd) })}</Badge>
                  : sub.status === 'active'
                  ? <Badge variant="outline" className="text-[10px] text-(--brand-text) border-green-200">{t('common.status.active.subscription')}</Badge>
                  : <Badge variant="outline" className="text-[10px] text-muted-foreground">{hasSubscription ? sub.status ?? t('billing.status.inactive') : t('billing.status.noSubscription')}</Badge>}
            </div>

            {layout === 'conflict' ? null : isFamilyMember ? (
              <p className="mt-4 text-xs text-muted-foreground">
                {t('billing.description.youAreOnAFamilyPlanLeaveItFromTheFamily')}
              </p>
            ) : (
            <div className="mt-4 grid gap-2">
                  <Button size="sm" onClick={() => openChooser('plan')}>
                    {hasSubscription ? t('billing.action.changePlan') : t('billing.action.chooseAPlan')}
                  </Button>
                  {hasSubscription && (
                    <Button size="sm" variant="outline" onClick={() => openChooser('addons')}>{t('billing.action.addStorage')}</Button>
                  )}
                  {hasSubscription && (
                    <Button size="sm" variant="outline" onClick={openPortal} disabled={portalOpening}>
                      {portalOpening ? t('common.status.opening') : t('billing.action.managePaymentMethod')}
                    </Button>
                  )}
                {hasSubscription && (
                  <div className="flex flex-wrap items-center gap-3">
                    {!sub.cancel_at_period_end && (
                      <button
                        type="button"
                        onClick={() => setShowCancel(true)}
                        className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
                      >
                        {t('billing.action.cancelSubscription')}
                      </button>
                    )}
                    {data.refund?.eligible && (
                      <Button size="sm" variant="destructive" onClick={openRefund}>{t('billing.action.requestRefund')}</Button>
                    )}
                    {data.refund?.reason === 'already_used' && (data.refund.window_ends_at ?? 0) * 1000 > Date.now() && (
                      <a href="/contact" className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground">
                        {t('billing.action.contactSupportForARefund')}
                      </a>
                    )}
                  </div>
                )}
              </div>
            )}
            {portalError && <p dir="auto" className="mt-2 text-xs text-destructive">{portalError}</p>}
          </div>

          {usagePanel}
        </div>
      </Card>}

      {/* AI processing units, account-wide, next to the storage statement.
          Renders nothing when the plan has no AI search. */}
      <AiProcessingCard />

      {showChooser && !isFamilyMember && layout === 'none' && (
        <PlanChooser
          hasSubscription={hasSubscription}
          trialEligible={!!data.trial_eligible}
          usedBytes={usage.used_bytes}
          limitBytes={usage.limit_bytes}
          currentPlanId={plan.id}
          mode={chooserMode}
          initialCode={intent.promo}
          initial={{
            interval: !hasSubscription && intent.interval ? intent.interval : interval,
            planId: plan.id === 'free' ? (hasSubscription ? plan.id : (intent.planId ?? 'starter')) : plan.id,
            addonQty: Object.fromEntries(data.items.filter((i) => i.kind === 'addon').map((i) => [i.ref_id, i.quantity])),
          }}
          onUpdated={() => navigate('/checkout/success?change=1')}
          onClose={() => setShowChooser(false)}
          onUnsure={settleUnsure}
          onEditReservations={() => {
            // The chooser sits above the Family card: unmount it first, or the
            // scroll is aimed at where the card was and lands past it.
            flushSync(() => setShowChooser(false));
            const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
            document.getElementById('family-plan')?.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' });
          }}
        />
      )}

      {layout === 'none' && <FamilyCard onChanged={reload} onUnsure={settleUnsure} billing={data} />}

      {!storeLocked && invoicesCard}

      {licenseGrants.length > 0 && (
        <Card className="gap-0 overflow-hidden py-0">
          <div className="flex items-center justify-between gap-4 border-b px-5 py-3">
            <div>
              <h2 className="text-sm font-semibold">{t('billing.heading.redeemedPackages')}</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">{t('billing.description.storageFromRedeemedCodesAndPackages')}</p>
            </div>
            {licenseGrants.some((g) => g.provider === 'gumroad') && (
              <a
                href="https://app.gumroad.com/library"
                target="_blank"
                rel="noreferrer"
                className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-primary-text hover:underline underline-offset-2"
              >
                {t('billing.action.manageOnGumroad')} <ExternalLink className="size-3" aria-hidden="true" />
              </a>
            )}
          </div>
          {licenseGrants.map((grant) => {
            const isActive = grant.status === 'active';
            const timeline = licenseTimeline(grant);
            return (
              <div key={grant.id} className="flex items-start gap-3 border-b px-5 py-4 last:border-b-0">
                <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted">
                  <PackageCheck className="size-4 text-muted-foreground" aria-hidden="true" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-medium">{grant.package_name}</p>
                    <Badge
                      variant="outline"
                      className={
                        timeline.tone === 'renews' ? 'text-[10px] text-(--brand-text) border-green-200'
                          : timeline.tone === 'ending' ? 'text-[10px] text-warning border-amber-200'
                            : 'text-[10px] text-muted-foreground'
                      }
                    >
                      {timeline.badge}
                    </Badge>
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {t('billing.description.grantproviderHasintervalRedeemedGrantlinkedAt', { grantProvider: licenseProviderLabel(grant.provider), hasInterval: grant.interval ? 'true' : 'other', grantInterval: grant.interval ? licenseIntervalLabel(grant.interval) : '', grantLinked_at: formatLicenseDate(grant.linked_at) })}
                  </p>
                  <p
                    className={
                      timeline.tone === 'ending'
                        ? 'mt-1.5 flex items-center gap-1.5 text-xs font-medium text-warning'
                        : timeline.tone === 'renews'
                          ? 'mt-1.5 flex items-center gap-1.5 text-xs font-medium text-foreground'
                          : 'mt-1.5 flex items-center gap-1.5 text-xs text-muted-foreground'
                    }
                    title={grant.renews_at && !grant.ends_at && grant.provider === 'gumroad' ? t('billing.tooltip.estimatedFromYourPurchaseDateGumroadSetsTheExactChargeDate') : undefined}
                  >
                    <CalendarClock className="size-3.5 shrink-0" aria-hidden="true" />
                    {timeline.text}
                  </p>
                </div>
                <p className={isActive ? 'shrink-0 text-xs font-medium' : 'shrink-0 text-xs text-muted-foreground'}>
                  {t('billing.label.addsGrantcontributionBytes', { grantContribution_bytes: formatBytes(grant.contribution_bytes) })}
                </p>
              </div>
            );
          })}
        </Card>
      )}
      </>}

      {showRefund && (
        <RefundDialog
          data={data}
          familyMembers={familyMembers}
          onClose={() => setShowRefund(false)}
          onRefunded={() => {
            toast.success(t('billing.feedback.refundIssuedYourAccountIsOnTheFreePlanNow'));
            void reload();
            void useSession.getState().fetchMe();
          }}
          onStale={() => { void reload(); }}
        />
      )}

      {showCancel && (
        <CancelSubscriptionDialog
          data={data}
          onClose={() => setShowCancel(false)}
          onCancelled={reload}
        />
      )}
    </div>
  );
}

/**
 * A state that deserves the whole width: the number first, then what it means,
 * then the one or two things worth doing about it.
 */
function StateHero({ tone, eyebrow, figure, caption, body, bar, actions, note }: {
  tone: 'red' | 'amber';
  eyebrow: string;
  figure: string;
  caption: string;
  body: string;
  bar: React.ReactNode;
  actions: React.ReactNode;
  note: string;
}) {
  return (
    <Card
      className={cn(
        'gap-0 p-5',
        tone === 'red' ? 'border-destructive/40 bg-destructive/[0.04]' : 'border-amber-500/40 bg-amber-50/60 dark:bg-amber-500/[0.07]',
      )}
    >
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className={cn('text-[10px] font-semibold uppercase tracking-[0.1em]', tone === 'red' ? 'text-destructive' : 'text-amber-700 dark:text-amber-400')}>
            {eyebrow}
          </p>
          <p className={cn('mt-1.5 font-mono text-4xl font-bold leading-none tracking-[-0.04em] tabular-nums sm:text-5xl', tone === 'red' && 'text-destructive')}>
            {figure}
            <span className="ms-2 text-sm font-medium tracking-normal text-muted-foreground">{caption}</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">{actions}</div>
      </div>
      <div className="mt-4 flex h-3 overflow-hidden rounded-full border bg-muted" aria-hidden="true">{bar}</div>
      <div className="mt-3 flex flex-wrap items-start justify-between gap-x-6 gap-y-1.5">
        <p className="max-w-[70ch] text-sm text-muted-foreground">{body}</p>
        <p className="font-mono text-xs tabular-nums text-muted-foreground">{note}</p>
      </div>
    </Card>
  );
}
