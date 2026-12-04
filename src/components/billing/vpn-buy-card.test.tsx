import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { VpnBuyCard } from './vpn-buy-card';

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => { if (root) act(() => root!.unmount()); container?.remove(); root = null; container = null; });

function render(currency: 'usd' | 'eur' = 'usd') {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(<VpnBuyCard currency={currency} />));
  return container;
}
const link = () => container!.querySelector('a')!.getAttribute('href');
const radio = (m: number) => container!.querySelector<HTMLButtonElement>(`[data-months="${m}"]`)!;

describe('VpnBuyCard', () => {
  it('shows the four store prices and starts on 12 months', () => {
    const c = render();
    for (const p of ['$4.99', '$13.99', '$26.99', '$49.99']) expect(c.textContent).toContain(p);
    expect(radio(12).getAttribute('aria-checked')).toBe('true');
    expect(link()).toBe('/vpn-checkout?months=12');
  });

  it('sends the picked term to checkout', () => {
    render();
    act(() => radio(3).click());
    expect(radio(3).getAttribute('aria-checked')).toBe('true');
    expect(radio(12).getAttribute('aria-checked')).toBe('false');
    expect(link()).toBe('/vpn-checkout?months=3');
  });

  it('shows euro prices at the same numbers', () => {
    expect(render('eur').textContent).toContain('49.99');
    expect(container!.textContent).toContain('€');
  });
});
