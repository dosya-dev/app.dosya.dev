import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { VpnWebStatus } from '@/api/billing';
import { formatDateWith } from '@/lib/format-locale';

const cancelVpnWeb = vi.fn();
const resumeVpnWeb = vi.fn();
vi.mock('@/api/billing', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/billing')>();
  return {
    ...actual,
    cancelVpnWeb: (...a: unknown[]) => cancelVpnWeb(...a),
    resumeVpnWeb: (...a: unknown[]) => resumeVpnWeb(...a),
  };
});

const { VpnWebCard } = await import('./vpn-web-card');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const w = window as unknown as { PointerEvent?: typeof MouseEvent; MouseEvent: typeof MouseEvent };
  if (!w.PointerEvent) w.PointerEvent = w.MouseEvent;
});

const END = 1_800_000_000;
const endText = formatDateWith(END, { month: 'long', day: 'numeric', year: 'numeric' }, 'en-US');
const vpn = (o: Partial<NonNullable<VpnWebStatus>> = {}): NonNullable<VpnWebStatus> =>
  ({ months: 12, currentPeriodEnd: END, cancelAtPeriodEnd: false, status: 'active', ...o });

let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
  cancelVpnWeb.mockReset(); resumeVpnWeb.mockReset();
  document.body.innerHTML = '';
});

async function mount(v: NonNullable<VpnWebStatus>, currency: 'usd' | 'eur' = 'usd', onChanged = vi.fn(), planIncludesVpn = false) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root!.render(<VpnWebCard vpn={v} currency={currency} onChanged={onChanged} planIncludesVpn={planIncludesVpn} />); });
  return { c: container, onChanged };
}

const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };
const buttonIn = (el: ParentNode, text: string) => [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);

describe('VpnWebCard', () => {
  it('shows the term, the price and the renewal date', async () => {
    const { c } = await mount(vpn());
    expect(c.textContent).toContain('dosya VPN');
    expect(c.textContent).toContain('Yearly');
    expect(c.textContent).toContain('$49.99');
    expect(c.textContent).toContain(`Renews on ${endText}`);
    expect(buttonIn(c, 'Cancel VPN')).toBeDefined();
    expect(buttonIn(c, 'Resume VPN')).toBeUndefined();
  });

  it.each([
    [1, 'Monthly', '$4.99'],
    [3, 'Quarterly', '$13.99'],
    [6, 'Every 6 months', '$26.99'],
  ] as const)('prices the %i-month term', async (months, term, price) => {
    const { c } = await mount(vpn({ months }));
    expect(c.textContent).toContain(term);
    expect(c.textContent).toContain(price);
  });

  it('prices in euros for a euro account', async () => {
    const { c } = await mount(vpn({ months: 1 }), 'eur');
    expect(c.textContent).toContain('€4.99');
  });

  it('asks first, then cancels at period end and hands back the new state', async () => {
    const after = vpn({ cancelAtPeriodEnd: true });
    cancelVpnWeb.mockResolvedValue({ ok: true, vpnWeb: after });
    const { c, onChanged } = await mount(vpn());
    await act(async () => { buttonIn(c, 'Cancel VPN')!.click(); });
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).toContain('Are you sure?');
    expect(dialog.textContent).toContain(endText);
    expect(cancelVpnWeb).not.toHaveBeenCalled();
    await act(async () => { buttonIn(dialog, 'Cancel VPN')!.click(); });
    await settle();
    expect(cancelVpnWeb).toHaveBeenCalledTimes(1);
    expect(onChanged).toHaveBeenCalledWith(after);
  });

  it('keeping the VPN closes the question without cancelling', async () => {
    const { c } = await mount(vpn());
    await act(async () => { buttonIn(c, 'Cancel VPN')!.click(); });
    const dialog = document.querySelector('[role="dialog"]')!;
    await act(async () => { buttonIn(dialog, 'Keep the VPN')!.click(); });
    await settle();
    expect(cancelVpnWeb).not.toHaveBeenCalled();
  });

  it('while cancelling: says when it ends and offers Resume', async () => {
    const after = vpn();
    resumeVpnWeb.mockResolvedValue({ ok: true, vpnWeb: after });
    const { c, onChanged } = await mount(vpn({ cancelAtPeriodEnd: true }));
    expect(c.textContent).toContain(`Ends on ${endText}`);
    expect(buttonIn(c, 'Cancel VPN')).toBeUndefined();
    await act(async () => { buttonIn(c, 'Resume VPN')!.click(); });
    await settle();
    expect(resumeVpnWeb).toHaveBeenCalledTimes(1);
    expect(onChanged).toHaveBeenCalledWith(after);
  });

  it('shows the reason when resuming is refused', async () => {
    const { ApiError } = await import('@/api/client');
    resumeVpnWeb.mockRejectedValue(new ApiError(409, JSON.stringify({ ok: false, code: 'plan_includes_vpn', error: 'The VPN is already included in your plan.' })));
    const { c, onChanged } = await mount(vpn({ cancelAtPeriodEnd: true }));
    await act(async () => { buttonIn(c, 'Resume VPN')!.click(); });
    await settle();
    expect(c.textContent).toContain('The VPN is already included in your plan.');
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('while cancelling on a plan that includes the VPN: no Resume, says the plan covers it', async () => {
    const { c } = await mount(vpn({ cancelAtPeriodEnd: true }), 'usd', vi.fn(), true);
    expect(c.textContent).toContain(`Ends on ${endText}`);
    expect(buttonIn(c, 'Resume VPN')).toBeUndefined();
    expect(c.textContent).toContain('The VPN is already included in your plan.');
    expect(resumeVpnWeb).not.toHaveBeenCalled();
  });

  it('a renewing VPN on a plan that includes it still offers Cancel', async () => {
    const { c } = await mount(vpn(), 'usd', vi.fn(), true);
    expect(buttonIn(c, 'Cancel VPN')).toBeDefined();
  });
});
