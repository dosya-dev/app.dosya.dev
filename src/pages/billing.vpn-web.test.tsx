import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

const getBillingStatus = vi.fn();
const api = vi.fn();

vi.mock('@/api/family', () => ({
  getFamily: vi.fn(async () => ({ ok: true, role: 'payer', limit: 5, eligible: true, pool: { used_bytes: 0, limit_bytes: 1, used_label: '0 B', limit_label: '5 GB' }, plan: { id: 'family', name: 'Family' }, payer: null, members: [] })),
  inviteFamilyMember: vi.fn(), revokeFamilyInvite: vi.fn(), removeFamilyMember: vi.fn(), leaveFamily: vi.fn(),
}));
vi.mock('@/api/billing', () => ({
  getBillingStatus: () => getBillingStatus(),
  syncBilling: vi.fn(), createPortalSession: vi.fn(), resumeSubscription: vi.fn(),
  cancelVpnWeb: vi.fn(), resumeVpnWeb: vi.fn(),
}));
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => api(...args) };
});
vi.mock('@/components/billing/plan-chooser', () => ({ PlanChooser: () => <div data-testid="plan-chooser">PlanChooser</div> }));
vi.mock('@/components/billing/family-card', () => ({ FamilyCard: () => <div data-testid="family-card">FamilyCard</div> }));
vi.mock('@/components/billing/cancel-dialog', () => ({ CancelSubscriptionDialog: () => <div>Cancel dialog</div> }));
vi.mock('@/components/billing/vpn-web-card', () => ({ VpnWebCard: ({ vpn, currency, planIncludesVpn }: { vpn: { months: number }; currency: string; planIncludesVpn?: boolean }) => <div data-testid="vpn-web-card" data-included={String(!!planIncludesVpn)}>{vpn.months}:{currency}</div> }));

vi.mock('@/components/billing/vpn-buy-card', () => ({ VpnBuyCard: ({ currency }: { currency: string }) => <div data-testid="vpn-buy-card">{currency}</div> }));

import BillingPage from './billing';

const GB = 1024 ** 3;
beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove(); root = null; container = null;
  getBillingStatus.mockReset(); api.mockReset();
  window.history.replaceState({}, '', '/billing');
});

const store = (o: Record<string, unknown> = {}) => ({
  provider: 'apple', plan_id: 'pro', product_id: 'p', expires_at: 1_800_000_000, grace_until: null,
  will_renew: true, period_type: 'normal', environment: 'production', conflict: false,
  manage_url: 'https://apps.apple.com/account/subscriptions', ...o,
});
const noSub = { subscription: { status: null, current_period_end: null, has_subscription: false, cancel_at_period_end: false, grace_period_end: null, trial_end: null } };
function status(overrides: Record<string, unknown> = {}) {
  return {
    ok: true,
    plan: { id: 'pro', name: 'Pro', storage_bytes: 1024 * GB, storage_label: '1 TB', price_monthly: 999, price_yearly: 9990 },
    usage: { used_bytes: GB, used_label: '1 GB', limit_bytes: 1024 * GB, limit_label: '1 TB', pct: 1 },
    subscription: { status: 'active', current_period_end: 1_800_000_000, has_subscription: true, cancel_at_period_end: false, grace_period_end: null, trial_end: null },
    trial_eligible: false, interval: 'month',
    items: [{ kind: 'plan', ref_id: 'pro', quantity: 1, unit_amount: 999, storage_bytes: 1024 * GB, total_bytes: 1024 * GB, total_label: '1 TB', interval: 'month' }],
    referral_bonus_bytes: 0,
    license_grants: [],
    invoices: [{ id: 'in1', period_start: 1_700_000_000, period_end: 1_702_000_000, amount: 999, status: 'paid', pdf_url: null }],
    family: { role: 'payer' },
    refund: { eligible: true },
    ...overrides,
  };
}
async function render(s: Record<string, unknown>, path = '/billing?upgrade=1&tab=vpn') {
  getBillingStatus.mockResolvedValue(s);
  api.mockResolvedValue({ card: null });
  window.history.replaceState({}, '', '/billing?upgrade=1');
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root!.render(<MemoryRouter initialEntries={[path]}><BillingPage /></MemoryRouter>); });
  for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); });
  return container.textContent!;
}

const vpnWeb = { months: 12, currentPeriodEnd: 1_800_000_000, cancelAtPeriodEnd: false, status: 'active' };

describe('billing: dosya VPN bought on its own', () => {
  it('shows the VPN card when the status carries a web VPN subscription, in the account currency', async () => {
    await render(status({ vpnWeb, currency: 'eur' }));
    expect(container!.querySelector('[data-testid="vpn-web-card"]')?.textContent).toBe('12:eur');
  });

  it('shows it on a free account and on a store-billed plan too', async () => {
    await render(status({ ...noSub, vpnWeb }));
    expect(container!.querySelector('[data-testid="vpn-web-card"]')).not.toBeNull();
    act(() => root!.unmount()); container?.remove(); root = null; container = null;
    await render(status({ ...noSub, store: store(), vpnWeb }));
    expect(container!.querySelector('[data-testid="vpn-web-card"]')).not.toBeNull();
  });

  it('has no VPN card without one (null, or an older API that omits the field)', async () => {
    await render(status({ vpnWeb: null }));
    expect(container!.querySelector('[data-testid="vpn-web-card"]')).toBeNull();
    act(() => root!.unmount()); container?.remove(); root = null; container = null;
    await render(status());
    expect(container!.querySelector('[data-testid="vpn-web-card"]')).toBeNull();
  });

  it('passes vpn_included_in_plan to the card (it hides Resume), false when the API omits it', async () => {
    await render(status({ vpnWeb, vpn_included_in_plan: true }));
    expect(container!.querySelector('[data-testid="vpn-web-card"]')?.getAttribute('data-included')).toBe('true');
    act(() => root!.unmount()); container?.remove(); root = null; container = null;
    await render(status({ vpnWeb }));
    expect(container!.querySelector('[data-testid="vpn-web-card"]')?.getAttribute('data-included')).toBe('false');
  });
});

describe('billing: buy dosya VPN on its own', () => {
  const buy = () => container!.querySelector('[data-testid="vpn-buy-card"]');
  const reset = () => { act(() => root!.unmount()); container?.remove(); root = null; container = null; };

  it('offers it to someone without the VPN, in the account currency', async () => {
    await render(status({ ...noSub, vpn_included_in_plan: false, vpn_store_active: false, vpnWeb: null, currency: 'eur' }));
    expect(buy()?.textContent).toBe('eur');
  });

  it('hides it when the plan includes it, a store VPN is active, or a web VPN exists', async () => {
    await render(status({ vpn_included_in_plan: true, vpn_store_active: false, vpnWeb: null }));
    expect(buy()).toBeNull(); reset();
    await render(status({ ...noSub, vpn_included_in_plan: false, vpn_store_active: true, vpnWeb: null }));
    expect(buy()).toBeNull(); reset();
    await render(status({ ...noSub, vpn_included_in_plan: false, vpn_store_active: false, vpnWeb }));
    expect(buy()).toBeNull();
  });

  it('hides it when an older API omits the flags', async () => {
    await render(status({ ...noSub }));
    expect(buy()).toBeNull();
  });
});

describe('billing: Storage and VPN tabs', () => {
  const reset = () => { act(() => root!.unmount()); container?.remove(); root = null; container = null; };
  const q = (id: string) => container!.querySelector(`[data-testid="${id}"]`);

  it('opens on Storage: the plan is there, the VPN cards are not', async () => {
    await render(status({ ...noSub, vpn_included_in_plan: false, vpn_store_active: false, vpnWeb }), '/billing?upgrade=1');
    expect(q('plan-chooser')).not.toBeNull();
    expect(q('vpn-web-card')).toBeNull();
    expect(q('vpn-buy-card')).toBeNull();
  });

  it('?tab=vpn opens the VPN tab, without the plan chooser', async () => {
    await render(status({ ...noSub, vpn_included_in_plan: false, vpn_store_active: false, vpnWeb: null }));
    expect(q('vpn-buy-card')).not.toBeNull();
    expect(q('plan-chooser')).toBeNull();
  });

  it('says the plan includes it, or that the store bills it', async () => {
    await render(status({ vpn_included_in_plan: true, vpn_store_active: false, vpnWeb: null }));
    expect(q('vpn-billing-note')?.textContent).toContain('already included in your plan');
    reset();
    await render(status({ ...noSub, vpn_included_in_plan: false, vpn_store_active: true, vpnWeb: null }));
    expect(q('vpn-billing-note')?.textContent).toContain('App Store or Google Play');
  });

  it('shows the invoices on the VPN tab too', async () => {
    await render(status({ ...noSub, vpn_included_in_plan: false, vpn_store_active: false, vpnWeb: null }));
    expect(container!.textContent).toContain('Invoices');
    expect(container!.textContent).toContain('$9.99');
  });

  it('switches tabs from the tab bar', async () => {
    await render(status({ ...noSub, vpn_included_in_plan: false, vpn_store_active: false, vpnWeb: null }), '/billing?upgrade=1');
    const vpnTab = [...container!.querySelectorAll('[role="tab"]')].find((el) => el.textContent === 'VPN') as HTMLElement;
    expect(vpnTab).toBeTruthy();
    await act(async () => { vpnTab.click(); });
    expect(q('vpn-buy-card')).not.toBeNull();
    expect(q('plan-chooser')).toBeNull();
  });
});
