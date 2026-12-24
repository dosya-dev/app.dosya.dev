/**
 * "Change plan" and "Add storage" share one chooser. Add storage hides the plan
 * cards and says the plan does not change, so its cart has to hold the plan and
 * the billing period the account has today, whatever was clicked under Change
 * plan before. The real chooser runs here: only the network is replaced.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const GB = 1024 ** 3;
const startCheckout = vi.fn();
const updateSubscription = vi.fn();
const validateCoupon = vi.fn();
const getBillingStatus = vi.fn();
const syncBilling = vi.fn();

const plan = (id: string, name: string, gb: number, monthly: number) => ({
  id, name, storage_bytes: gb * GB, storage_label: `${gb} GB`, price_monthly: monthly, price_yearly: monthly * 10,
  price_monthly_label: '', price_yearly_label: '', features: [], has_monthly: true, has_yearly: true, ai_images_max: 10, ai_documents_max: 10,
});
const CATALOG = {
  ok: true, currency: 'usd', currencies: ['usd'],
  plans: [plan('starter', 'Starter', 100, 400), plan('plus', 'Plus', 500, 1000), plan('pro', 'Pro', 2000, 2500)],
  addons: [
    { id: 'family_places', name: 'Extra family places', kind: 'family_places', storage_bytes: 0, storage_label: '0 B', price_monthly: 100, price_yearly: 1000, max_quantity: 10, has_monthly: true, has_yearly: true },
  ],
};

vi.mock('@/api/billing', () => ({
  getCatalog: async () => CATALOG,
  getBillingStatus: () => getBillingStatus(),
  startCheckout: (c: unknown) => startCheckout(c),
  updateSubscription: (c: unknown) => updateSubscription(c),
  previewSubscription: async () => ({ ok: true, amount_due: 0, currency: 'usd', charged_now: false }),
  validateCoupon: (...a: unknown[]) => validateCoupon(...a),
  syncBilling: () => syncBilling(), createPortalSession: vi.fn(), resumeSubscription: vi.fn(),
}));
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: async () => ({ card: null }) };
});
vi.mock('@/components/billing/family-card', () => ({
  FamilyCard: ({ onUnsure }: { onUnsure?: () => Promise<void> }) => <button type="button" onClick={() => { void onUnsure?.(); }}>places got no answer</button>,
}));
vi.mock('@/components/billing/ai-processing-card', () => ({ AiProcessingCard: () => null }));

import BillingPage from './billing';
import { ApiError } from '@/api/client';

vi.setConfig({ testTimeout: 20_000 });
beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

let root: Root | null = null;
let box: HTMLDivElement | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  box?.remove();
  root = null; box = null;
  vi.clearAllMocks();
  window.history.replaceState({}, '', '/billing');
});

const freeAccount = (over: Record<string, unknown> = {}) => ({
  ok: true, plan: { id: 'free', name: 'Free', storage_bytes: 5 * GB, storage_label: '5 GB', price_monthly: 0, price_yearly: null },
  usage: { used_bytes: GB, used_label: '1 GB', limit_bytes: 5 * GB, limit_label: '5 GB', pct: 20 },
  subscription: { status: null, current_period_end: null, has_subscription: false, cancel_at_period_end: false, grace_period_end: null },
  currency: 'usd', interval: 'month', items: [], referral_bonus_bytes: 0, license_grants: [], invoices: [], ...over,
});
/** Plus, paid monthly, with two extra family places. */
const subscriber = (over: Record<string, unknown> = {}) => freeAccount({
  plan: { id: 'plus', name: 'Plus', storage_bytes: 500 * GB, storage_label: '500 GB', price_monthly: 1000, price_yearly: 10000 },
  usage: { used_bytes: GB, used_label: '1 GB', limit_bytes: 500 * GB, limit_label: '500 GB', pct: 1 },
  subscription: { status: 'active', current_period_end: 1_900_000_000, has_subscription: true, cancel_at_period_end: false, grace_period_end: null },
  items: [
    { kind: 'plan', ref_id: 'plus', quantity: 1, storage_bytes: 500 * GB, total_bytes: 500 * GB, total_label: '500 GB', interval: 'month', unit_amount: 1000 },
    { kind: 'addon', ref_id: 'family_places', quantity: 2, storage_bytes: 0, total_bytes: 0, total_label: '0 B', interval: 'month', unit_amount: 100, addon_kind: 'family_places' },
  ],
  ...over,
});
const OVER_LIMIT = (limitGb: number) => ({ usage: { used_bytes: (limitGb + 1) * GB, used_label: '', limit_bytes: limitGb * GB, limit_label: '', pct: 120 } });

const flush = async () => { for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve(); }); };
async function open(billing: unknown) {
  getBillingStatus.mockResolvedValue(billing);
  updateSubscription.mockResolvedValue({ ok: true });
  syncBilling.mockResolvedValue({ ok: true });
  startCheckout.mockReturnValue(new Promise(() => {}));
  box = document.createElement('div');
  document.body.appendChild(box);
  root = createRoot(box);
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={['/billing']}>
        <Routes><Route path="/billing" element={<BillingPage />} /><Route path="*" element={<p>left the page</p>} /></Routes>
      </MemoryRouter>,
    );
  });
  await flush();
}
const buttons = (text: string) => [...box!.querySelectorAll('button')].filter((b) => b.textContent === text);
const press = async (text: string) => {
  expect(buttons(text).length, `no button "${text}"`).toBeGreaterThan(0);
  await act(async () => { buttons(text)[0].click(); });
  await flush();
};
const planCards = () => [...box!.querySelectorAll('[data-plan-id]')].map((c) => c.getAttribute('data-plan-id'));
const pickPlan = async (id: string) => { await act(async () => { box!.querySelector<HTMLButtonElement>(`[data-plan-id="${id}"]`)!.click(); }); await flush(); };
const pickYearly = async () => {
  const b = [...box!.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')].find((x) => x.textContent?.startsWith('Yearly'))!;
  await act(async () => { b.click(); });
  await flush();
};
const addPlace = async () => { await act(async () => { (box!.querySelector('[data-addon-id="family_places"]')!.querySelectorAll('button')[1] as HTMLButtonElement).click(); }); await flush(); };
const codeField = () => box!.querySelector<HTMLInputElement>('input[placeholder="Enter code"]')!;
const typeCode = async (code: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(codeField(), code);
    codeField().dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const promo = (code: string, value: number, intervals: string[] | null) => ({ ok: true, code, type: 'percent', value, currency: null, duration: 'once', duration_in_months: null, intervals });
const receipt = () => box!.querySelector('[data-testid="cart-receipt"]')!;
const lines = () => [...receipt().querySelectorAll('li')].map((li) => li.textContent);
const total = () => receipt().querySelector('.text-2xl')!.textContent;

describe('Add storage after something was picked under Change plan', () => {
  // The bigger plan would have been charged today: $25 + $3 instead of $10 + $3.
  it('keeps the plan the account has and sends only the extra', async () => {
    await open(subscriber());
    await press('Change plan');
    await pickPlan('pro');
    expect(lines()).toEqual(['Pro plan$25', 'Extra family places × 2$2']);

    await press('Add storage');
    expect(planCards()).toEqual([]);
    expect(lines()).toEqual(['Plus plan$10', 'Extra family places × 2$2']);

    await addPlace();
    await press('Update subscription');
    expect(updateSubscription.mock.calls).toEqual([[{ interval: 'month', plan_id: 'plus', addons: [{ id: 'family_places', qty: 3 }], promo_code: undefined, currency: 'usd' }]]);
  });

  it('keeps the billing period the account has', async () => {
    await open(subscriber());
    await press('Change plan');
    await pickYearly();
    expect(total()).toBe('$120/yr');

    await press('Add storage');
    expect(total()).toBe('$12/mo');
    await press('Update subscription');
    expect(updateSubscription.mock.calls[0][0]).toMatchObject({ interval: 'month', plan_id: 'plus' });
  });

  it('keeps the code from the link', async () => {
    window.history.replaceState({}, '', '/billing?promo=TEN');
    validateCoupon.mockResolvedValue(promo('TEN', 10, null));
    await open(subscriber());
    await pickPlan('pro');
    await press('Add storage');
    await press('Update subscription');
    expect(updateSubscription.mock.calls[0][0]).toMatchObject({ plan_id: 'plus', promo_code: 'TEN' });
  });

  it('keeps the extras and the code picked before a look at the plans', async () => {
    validateCoupon.mockResolvedValue(promo('TEN', 10, null));
    await open(subscriber());
    await press('Add storage');
    await addPlace();
    await addPlace();
    await typeCode('TEN');
    await press('Apply');
    expect(total()).toBe('$12.60/mo');

    await press('Change plan');
    await pickPlan('pro');
    await press('Add storage');
    expect(lines().slice(0, 2)).toEqual(['Plus plan$10', 'Extra family places × 4$4']);
    expect(total()).toBe('$12.60/mo');
    expect(codeField().value).toBe('TEN');
    await press('Update subscription');
    expect(updateSubscription.mock.calls[0][0]).toMatchObject({ interval: 'month', plan_id: 'plus', addons: [{ id: 'family_places', qty: 4 }], promo_code: 'TEN' });
  });

  it('keeps a code that is typed but not applied yet', async () => {
    await open(subscriber());
    await press('Change plan');
    await typeCode('TEN');
    await press('Add storage');
    expect(codeField().value).toBe('TEN');
    expect(validateCoupon).not.toHaveBeenCalled();
  });

  it('drops a code that is only for the billing period it leaves, and says why', async () => {
    validateCoupon.mockResolvedValue(promo('YEAR60', 60, ['year']));
    await open(subscriber());
    await press('Change plan');
    await pickYearly();
    await typeCode('YEAR60');
    await press('Apply');
    expect(total()).toBe('$48/yr');

    await press('Add storage');
    expect(total()).toBe('$12/mo');
    expect(box!.textContent).toContain('Code YEAR60 removed: it is for yearly billing only.');
    await press('Update subscription');
    expect(updateSubscription.mock.calls[0][0]).toMatchObject({ interval: 'month', plan_id: 'plus', promo_code: undefined });
  });
});

describe('Add storage while a change is still running', () => {
  const declined = () => new ApiError(402, JSON.stringify({ ok: false, error: 'declined', code: 'payment_refused' }));

  it('shows the refusal when it comes, and cannot send a second change before that', async () => {
    let refuse: () => void = () => {};
    await open(subscriber());
    updateSubscription.mockReturnValueOnce(new Promise((_, reject) => { refuse = () => reject(declined()); }));
    await press('Change plan');
    await pickPlan('pro');
    await press('Update subscription');

    await press('Add storage');
    expect(buttons('Update subscription')[0].disabled).toBe(true);
    await act(async () => { refuse(); });
    await flush();
    expect(box!.textContent).toContain('Your card was declined');
    expect(lines()).toEqual(['Plus plan$10', 'Extra family places × 2$2']);

    await addPlace();
    await press('Update subscription');
    expect(updateSubscription.mock.calls.map(([c]) => [c.plan_id, c.addons[0].qty])).toEqual([['pro', 2], ['plus', 3]]);
  });

  it('leaves the error of a plan that is not picked any more behind', async () => {
    await open(subscriber());
    updateSubscription.mockRejectedValueOnce(declined());
    await press('Change plan');
    await pickPlan('pro');
    await press('Update subscription');
    expect(box!.textContent).toContain('Your card was declined');
    await press('Add storage');
    expect(box!.textContent).not.toContain('Your card was declined');
  });
});

/**
 * The change may be stored and paid although its answer never came. The next
 * cart must start from what the account has by then, or it takes that back.
 */
describe('after a change that got no answer', () => {
  const place = (quantity: number) => ({ kind: 'addon', ref_id: 'family_places', quantity, storage_bytes: 0, total_bytes: 0, total_label: '0 B', interval: 'month', unit_amount: 100, addon_kind: 'family_places' });
  const planItem = (id: string, interval = 'month') => ({ kind: 'plan', ref_id: id, quantity: 1, storage_bytes: 500 * GB, total_bytes: 500 * GB, total_label: '', interval, unit_amount: 1000 });
  const onPro = () => subscriber({ plan: { id: 'pro', name: 'Pro', storage_bytes: 2000 * GB, storage_label: '2000 GB', price_monthly: 2500, price_yearly: 25000 }, items: [planItem('pro'), place(2)] });
  /** The next change is stored: from now on the account is `after`, once it was asked for. */
  const loseAnswer = (after: unknown, error: Error = new TypeError('Failed to fetch')) => {
    updateSubscription.mockRejectedValueOnce(error);
    syncBilling.mockImplementation(async () => { getBillingStatus.mockResolvedValue(after); return { ok: true }; });
  };
  const close = () => box!.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!;

  it.each([['no answer', new TypeError('Failed to fetch')], ['a server error', new ApiError(500, JSON.stringify({ ok: false, error: 'Internal error' }))]])('%s: Add storage keeps the plan that was bought', async (_, error) => {
    await open(subscriber());
    await press('Change plan');
    await pickPlan('pro');
    loseAnswer(onPro(), error);
    await press('Update subscription');
    expect(syncBilling).toHaveBeenCalledTimes(1);
    expect(box!.querySelector('.text-destructive')).not.toBeNull();

    await press('Add storage');
    expect(lines()).toEqual(['Pro plan$25', 'Extra family places × 2$2']);
    await addPlace();
    await press('Update subscription');
    expect(updateSubscription.mock.calls[1][0]).toMatchObject({ plan_id: 'pro', interval: 'month', addons: [{ id: 'family_places', qty: 3 }] });
  });

  it('keeps the billing period that was bought', async () => {
    await open(subscriber());
    await press('Change plan');
    await pickYearly();
    loseAnswer(subscriber({ interval: 'year', items: [planItem('plus', 'year'), place(2)] }));
    await press('Update subscription');
    await press('Add storage');
    expect(total()).toBe('$120/yr');
  });

  it('keeps the extras that were bought when the chooser is closed and opened again', async () => {
    await open(subscriber());
    await press('Add storage');
    await addPlace();
    loseAnswer(subscriber({ items: [planItem('plus'), place(3)] }));
    await press('Update subscription');
    await act(async () => { close().click(); });
    await press('Change plan');
    await pickPlan('pro');
    expect(lines()).toEqual(['Pro plan$25', 'Extra family places × 3$3']);
  });

  it('the same for places bought in the family dialog', async () => {
    await open(subscriber());
    syncBilling.mockImplementation(async () => { getBillingStatus.mockResolvedValue(subscriber({ items: [planItem('plus'), place(5)] })); return { ok: true }; });
    await press('places got no answer');
    await press('Change plan');
    expect(lines()).toEqual(['Plus plan$10', 'Extra family places × 5$5']);
  });

  it('waits for what the account has before anything else can be sent, also when Add storage was pressed meanwhile', async () => {
    await open(subscriber());
    await press('Change plan');
    await pickPlan('pro');
    updateSubscription.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    let known: () => void = () => {};
    syncBilling.mockReturnValue(new Promise((r) => { known = () => { getBillingStatus.mockResolvedValue(onPro()); r({ ok: true }); }; }));
    await press('Update subscription');
    await press('Add storage');
    expect(buttons('Update subscription')[0].disabled).toBe(true);
    expect(close().disabled).toBe(true);
    await act(async () => { known(); });
    await flush();
    expect(buttons('Update subscription')[0].disabled).toBe(false);
    expect(lines()[0]).toBe('Pro plan$25');
  });

  it('offers no change while it cannot find out, and Try again asks the payment provider first', async () => {
    await open(subscriber());
    await press('Add storage');
    await addPlace();
    updateSubscription.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    syncBilling.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await press('Update subscription');
    expect(box!.querySelector('[data-testid="error-state"]')).not.toBeNull();
    expect(buttons('Update subscription')).toEqual([]);

    syncBilling.mockImplementation(async () => { getBillingStatus.mockResolvedValue(subscriber({ items: [planItem('plus'), place(3)] })); return { ok: true }; });
    await press('Try again');
    expect(syncBilling).toHaveBeenCalledTimes(2);
    expect(lines()).toEqual(['Plus plan$10', 'Extra family places × 3$3']);
  });

  it('asks nothing after a refusal: it changed nothing', async () => {
    await open(subscriber());
    updateSubscription.mockRejectedValueOnce(new ApiError(400, JSON.stringify({ ok: false, error: 'Maximum 2 of Extra family places' })));
    await press('Change plan');
    await press('Update subscription');
    expect(syncBilling).not.toHaveBeenCalled();
  });

  it('cannot be closed while a change is running: a second one could be undone by the first', async () => {
    await open(subscriber());
    updateSubscription.mockReturnValueOnce(new Promise(() => {}));
    await press('Add storage');
    expect(close().disabled).toBe(false);
    await press('Update subscription');
    expect(close().disabled).toBe(true);
  });
});

describe('picks that stay', () => {
  it('pressing the same button again keeps them', async () => {
    await open(subscriber());
    await press('Change plan');
    await pickPlan('pro');
    await press('Change plan');
    expect(lines()[0]).toBe('Pro plan$25');

    await press('Add storage');
    await addPlace();
    await press('Add storage');
    expect(lines()).toEqual(['Plus plan$10', 'Extra family places × 3$3']);
  });

  it('extras picked under Add storage come along to Change plan, where the whole cart is on screen', async () => {
    await open(subscriber());
    await press('Add storage');
    await addPlace();
    await press('Change plan');
    expect(planCards()).toEqual(['starter', 'plus', 'pro']);
    expect(lines()).toEqual(['Plus plan$10', 'Extra family places × 3$3']);
  });

  it('a smaller plan still has to be confirmed', async () => {
    await open(subscriber());
    await press('Change plan');
    await pickPlan('starter');
    expect(box!.querySelector('#confirm-downgrade')).not.toBeNull();
    expect(buttons('Update subscription')[0].disabled).toBe(true);
  });
});

describe('Add storage in the over-the-limit box', () => {
  it('shows the plans to an account without a subscription', async () => {
    await open(freeAccount(OVER_LIMIT(5)));
    await press('Add storage');
    expect(planCards()).toEqual(['starter', 'plus', 'pro']);
    expect(box!.textContent).toContain('Choose your plan');
    expect(box!.textContent).not.toContain('Your plan does not change');

    await pickPlan('plus');
    await press('Continue to payment');
    expect(startCheckout.mock.calls[0][0]).toMatchObject({ plan_id: 'plus', addons: [] });
  });

  it('still opens the extras for a subscriber', async () => {
    await open(subscriber(OVER_LIMIT(500)));
    await press('Add storage');
    expect(planCards()).toEqual([]);
    expect(box!.textContent).toContain('Your plan does not change');
  });
});
