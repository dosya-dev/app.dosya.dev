import { describe, expect, it } from 'vitest';
import { checkoutIntentPath, parseVpnMonths, readBillingIntent } from './checkout-intent';

describe('checkoutIntentPath', () => {
  it('turns the promo page sign-up link into a Billing path', () => {
    const q = new URLSearchParams('plan=tb4&billing=yearly&promo=synology30');
    expect(checkoutIntentPath(q)).toBe('/billing?upgrade=1&plan=tb4&interval=year&promo=SYNOLOGY30');
  });

  it('is null for a plain sign-up link', () => {
    expect(checkoutIntentPath(new URLSearchParams(''))).toBeNull();
    expect(checkoutIntentPath(new URLSearchParams('ref=abc'))).toBeNull();
    expect(checkoutIntentPath(new URLSearchParams('billing=yearly'))).toBeNull();
  });

  it('drops values of the wrong shape instead of passing them on', () => {
    const q = new URLSearchParams('plan=../x&billing=weekly&promo=<script>');
    expect(checkoutIntentPath(q)).toBeNull();
    expect(checkoutIntentPath(new URLSearchParams('plan=free'))).toBeNull();
  });

  it('keeps a code without a plan', () => {
    expect(checkoutIntentPath(new URLSearchParams('promo=NAS30'))).toBe('/billing?upgrade=1&promo=NAS30');
  });
});

describe('the VPN on its own', () => {
  it('turns ?vpn=N on sign-up into the VPN checkout path', () => {
    expect(checkoutIntentPath(new URLSearchParams('vpn=3'))).toBe('/vpn-checkout?months=3');
    expect(checkoutIntentPath(new URLSearchParams('vpn=1'))).toBe('/vpn-checkout?months=1');
    expect(checkoutIntentPath(new URLSearchParams('vpn=12'))).toBe('/vpn-checkout?months=12');
  });

  it('sends a term that is not sold to the yearly one', () => {
    expect(checkoutIntentPath(new URLSearchParams('vpn=2'))).toBe('/vpn-checkout?months=12');
    expect(checkoutIntentPath(new URLSearchParams('vpn='))).toBe('/vpn-checkout?months=12');
  });

  it('leaves the plan and promo links alone', () => {
    expect(checkoutIntentPath(new URLSearchParams('plan=tb4&billing=yearly'))).toBe('/billing?upgrade=1&plan=tb4&interval=year');
  });

  it('parseVpnMonths keeps 1, 3, 6 and 12 and makes anything else 12', () => {
    expect([1, 3, 6, 12].map((n) => parseVpnMonths(String(n)))).toEqual([1, 3, 6, 12]);
    for (const raw of [null, '', '2', '0', '-1', '12abc', '1.0', 'abc', ' 6']) expect(parseVpnMonths(raw)).toBe(12);
  });
});

describe('readBillingIntent', () => {
  it('reads what checkoutIntentPath wrote', () => {
    const path = checkoutIntentPath(new URLSearchParams('plan=business&billing=monthly&promo=nas30'))!;
    expect(readBillingIntent(path.slice(path.indexOf('?')))).toEqual({ planId: 'business', interval: 'month', promo: 'NAS30' });
  });

  it('is empty for an ordinary Billing visit', () => {
    expect(readBillingIntent('')).toEqual({});
    expect(readBillingIntent('?upgrade=1')).toEqual({});
  });
});
