import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { ApiError } from '@/api/client';

const startVpnCheckout = vi.fn();
vi.mock('@/api/billing', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/billing')>();
  return { ...actual, startVpnCheckout: (...a: unknown[]) => startVpnCheckout(...a) };
});

const { default: VpnCheckoutPage } = await import('./vpn-checkout');

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

const realLocation = window.location;
let root: Root | null = null;
let container: HTMLDivElement | null = null;
let assign = vi.fn();

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
  startVpnCheckout.mockReset();
  Object.defineProperty(window, 'location', { value: realLocation, configurable: true });
});

async function render(path: string) {
  assign = vi.fn();
  Object.defineProperty(window, 'location', { value: { ...realLocation, assign }, configurable: true });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root!.render(<MemoryRouter initialEntries={[path]}><VpnCheckoutPage /></MemoryRouter>); });
  for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); });
  return container;
}

const refusal = (code: string, error = 'Refused.') => new ApiError(409, JSON.stringify({ ok: false, error, code }));
const link = (c: HTMLElement, href: string) => [...c.querySelectorAll('a')].find((a) => a.getAttribute('href') === href);

describe('VpnCheckoutPage', () => {
  it('starts checkout for the term in the link and sends the browser to Stripe', async () => {
    startVpnCheckout.mockResolvedValue({ ok: true, url: 'https://checkout.stripe.com/c/pay/cs_test_1' });
    await render('/vpn-checkout?months=6');
    expect(startVpnCheckout).toHaveBeenCalledTimes(1);
    expect(startVpnCheckout).toHaveBeenCalledWith(6);
    expect(assign).toHaveBeenCalledWith('https://checkout.stripe.com/c/pay/cs_test_1');
  });

  it('buys the yearly term when the link has no term or a wrong one', async () => {
    startVpnCheckout.mockResolvedValue({ ok: true, url: 'https://checkout.stripe.com/x' });
    await render('/vpn-checkout?months=2');
    expect(startVpnCheckout).toHaveBeenCalledWith(12);
  });

  it('says the plan already includes the VPN and links to the VPN page', async () => {
    startVpnCheckout.mockRejectedValue(refusal('plan_includes_vpn', 'The VPN is already included in your plan.'));
    const c = await render('/vpn-checkout?months=1');
    expect(assign).not.toHaveBeenCalled();
    expect(c.textContent).toContain('The VPN is already included in your plan.');
    expect(link(c, '/vpn')).toBeDefined();
  });

  it('sends someone who already pays for the VPN to Billing', async () => {
    startVpnCheckout.mockRejectedValue(refusal('vpn_active'));
    const c = await render('/vpn-checkout?months=12');
    expect(c.textContent).toContain('You already have a dosya VPN subscription.');
    expect(link(c, '/billing?tab=vpn')).toBeDefined();
  });

  it('says a first payment is still settling (incomplete subscription) and offers Try again', async () => {
    startVpnCheckout.mockRejectedValue(refusal('vpn_payment_pending'));
    const c = await render('/vpn-checkout?months=12');
    expect(assign).not.toHaveBeenCalled();
    expect(c.textContent).toContain("Your last payment for dosya VPN didn't go through yet. Try again in a few minutes, or contact support if it keeps happening.");
    expect(c.textContent).not.toContain('You already have a dosya VPN subscription.');
    expect([...c.querySelectorAll('button')].some((b) => b.textContent?.trim() === 'Try again')).toBe(true);
  });

  it('says a store subscription is managed in the store', async () => {
    startVpnCheckout.mockRejectedValue(refusal('vpn_store'));
    const c = await render('/vpn-checkout?months=12');
    expect(c.textContent).toContain('App Store or Google Play');
    expect(link(c, '/vpn')).toBeDefined();
  });

  it('offers Try again when checkout could not open, and tries once more', async () => {
    startVpnCheckout.mockRejectedValueOnce(new ApiError(502, JSON.stringify({ ok: false, error: 'Stripe lookup failed' })));
    const c = await render('/vpn-checkout?months=3');
    expect(c.textContent).toContain('We could not open checkout.');
    startVpnCheckout.mockResolvedValue({ ok: true, url: 'https://checkout.stripe.com/y' });
    const retry = [...c.querySelectorAll('button')].find((b) => b.textContent?.includes('Try again'))!;
    await act(async () => { retry.click(); });
    for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); });
    expect(startVpnCheckout).toHaveBeenCalledTimes(2);
    expect(startVpnCheckout).toHaveBeenLastCalledWith(3);
    expect(assign).toHaveBeenCalledWith('https://checkout.stripe.com/y');
  });

  it('lives inside the signed-in layout, so a signed-out visitor goes through login and comes back', () => {
    const router = readFileSync(resolve(__dirname, '../router.tsx'), 'utf8');
    const route = router.indexOf("{ path: '/vpn-checkout', element: <VpnCheckoutPage /> }");
    expect(route).toBeGreaterThan(router.indexOf('element: <DashboardLayout />'));
    expect(route).toBeLessThan(router.indexOf("{ path: '/login', element: <LoginPage /> }"));
  });
});
