/**
 * The price list can fail to load: no connection, a busy server. The chooser
 * says so and loads it again on request. "Loading plans" that never ends looks
 * like a slow page, and the only way out was to reload it.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const getCatalog = vi.fn();
const validateCoupon = vi.fn();
vi.mock('@/api/billing', () => ({
  getCatalog: () => getCatalog(),
  startCheckout: vi.fn(),
  updateSubscription: vi.fn(),
  previewSubscription: async () => ({ amount_due: 0, currency: 'usd' }),
  validateCoupon: (...a: unknown[]) => validateCoupon(...a),
}));

import { ApiError } from '@/api/client';
import { PlanChooser } from './plan-chooser';

const CATALOG = {
  ok: true, currency: 'usd', currencies: ['usd'],
  plans: [{ id: 'plus', name: 'Plus', storage_bytes: 500 * 1024 ** 3, storage_label: '500 GB', price_monthly: 1000, price_yearly: null, has_monthly: true, has_yearly: false }],
  addons: [],
};

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
  getCatalog.mockReset(); validateCoupon.mockReset();
});

const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };
async function render(over: Partial<React.ComponentProps<typeof PlanChooser>> = {}) {
  if (!root) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }
  await act(async () => {
    root!.render(<PlanChooser hasSubscription usedBytes={0} currentPlanId="plus" initial={{ interval: 'month', planId: 'plus', addonQty: {} }} onUpdated={() => {}} onClose={() => {}} {...over} />);
  });
  await flush();
}
const text = () => container!.textContent ?? '';
const errorState = () => container!.querySelector('[data-testid="error-state"]');
const tryAgain = async () => {
  const b = [...container!.querySelectorAll('button')].find((x) => x.textContent?.trim() === 'Try again');
  expect(b, 'no Try again').toBeDefined();
  await act(async () => { b!.click(); });
  await flush();
};

describe('plan chooser: the price list does not load', () => {
  it('says so instead of loading for ever, and shows the plans after Try again', async () => {
    getCatalog.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue(CATALOG);
    await render();
    expect(errorState()?.textContent).toContain('Failed to load plans');
    expect(text()).not.toContain('Loading plans');

    await tryAgain();
    expect(errorState()).toBeNull();
    expect(container!.querySelector('[data-plan-id="plus"]')).not.toBeNull();
  });

  it('shows that it is loading while it tries again, and the reason when that fails too', async () => {
    let fail: () => void = () => {};
    getCatalog.mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockReturnValueOnce(new Promise((_, reject) => { fail = () => reject(new ApiError(503, JSON.stringify({ ok: false, error: 'Database is busy' }))); }));
    await render();
    await tryAgain();
    expect(text()).toContain('Loading plans');
    expect(errorState()).toBeNull();

    await act(async () => { fail(); });
    await flush();
    expect(errorState()?.textContent).toContain('Failed to load plans');
    expect(errorState()?.textContent).toContain('Database is busy');
  });

  it('still says so after a press on Add storage', async () => {
    getCatalog.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue(CATALOG);
    await render();
    await render({ mode: 'addons' });
    expect(errorState()).not.toBeNull();
    await tryAgain();
    expect(container!.querySelector('[data-testid="cart-receipt"]')?.textContent).toContain('Plus plan');
  });

  it('applies the code from the link once the plans are there', async () => {
    validateCoupon.mockResolvedValue({ code: 'TEN', type: 'percent', value: 10, currency: null, duration: 'once', duration_in_months: null, intervals: null });
    getCatalog.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue(CATALOG);
    await render({ initialCode: 'TEN' });
    expect(validateCoupon).not.toHaveBeenCalled();
    await tryAgain();
    expect(validateCoupon).toHaveBeenCalledTimes(1);
    expect(text()).toContain('Code TEN applied');
  });
});
