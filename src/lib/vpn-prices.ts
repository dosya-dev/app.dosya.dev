import type { VpnMonths } from '@/lib/checkout-intent';

/**
 * What dosya VPN on its own costs, in cents, per term. The same numbers in
 * dollars and euros; they mirror the Stripe prices the API checks out with
 * (and the App Store / Google Play prices).
 */
export const VPN_PRICE_CENTS: Record<VpnMonths, number> = { 1: 499, 3: 1399, 6: 2699, 12: 4999 };
