import { api } from "@/api/client";
import { trackEvent } from "@/lib/analytics";
import { syncAnalyticsAttribution } from "./attribution";

export type Currency = "usd" | "eur";

export type CatalogPlan = {
    id: string; name: string;
    storage_bytes: number; storage_label: string;
    price_monthly: number; price_yearly: number | null;
    price_monthly_label: string; price_yearly_label: string | null;
    features: string[]; has_monthly: boolean; has_yearly: boolean;
    /** Smart Search limits per workspace; null on plans without it. Older API builds omit both. */
    ai_images_max?: number | null;
    ai_documents_max?: number | null;
};
export type AddonKind = "storage" | "family_places" | "ai_photos" | "ai_documents";
export type CatalogAddon = {
    id: string; name: string;
    /** What it sells. Older API builds omit it; treat missing as storage. */
    kind?: AddonKind;
    /** Photos (ai_photos) or documents (ai_documents) one unit adds on every workspace; 0 or absent otherwise. */
    ai_units?: number;
    storage_bytes: number; storage_label: string;
    price_monthly: number; price_yearly: number | null;
    price_monthly_label: string; price_yearly_label: string | null;
    max_quantity: number; has_monthly: boolean; has_yearly: boolean;
    /** This account can keep what it has of it (max_quantity) or lower it, not buy more. Older API builds omit it. */
    retired?: boolean;
};
export type Catalog = {
    /** The currency every price and label below is in. */
    currency: Currency;
    /** Currencies this visitor may pick: one when euros are off or the account is locked to one. */
    currencies: Currency[];
    plans: CatalogPlan[]; addons: CatalogAddon[];
};

export type SubscriptionItemView = {
    kind: "plan" | "addon" | "custom"; ref_id: string; quantity: number;
    storage_bytes: number; total_bytes: number; total_label: string; interval: "month" | "year";
    /** Cents Stripe charges per unit of this item; null until mirrored from Stripe. */
    unit_amount?: number | null;
    /** For add-on items: storage or family places. Null for plan and custom items; older API builds omit it. */
    addon_kind?: AddonKind | null;
};
export type ExternalLicenseGrantView = {
    id: string;
    provider: string;
    package_name: string;
    storage_bytes: number;
    storage_label: string;
    interval: "month" | "quarter" | "half_year" | "year" | "two_years" | "unknown" | null;
    status: "active" | "ended" | "revoked";
    linked_at: number;
    provider_end_at: number | null;
    contribution_bytes: number;
    /** When the package stops (or stopped) adding storage; null while it renews. */
    ends_at: number | null;
    /** Estimated next Gumroad charge, from the purchase date; null when unknown or ending. */
    renews_at: number | null;
};
/** The Apple / Google subscription, null unless one is serving. */
export type StoreStatus = {
    provider: "apple" | "google";
    plan_id: string;
    product_id: string;
    expires_at: number | null;
    grace_until: number | null;
    will_renew: boolean;
    period_type: string;
    environment: "production" | "sandbox";
    conflict: boolean;
    manage_url: string;
} | null;

export type BillingStatus = {
    store?: StoreStatus;
    plan: { id: string; name: string; storage_bytes: number; storage_label: string; price_monthly: number; price_yearly: number | null };
    usage: { used_bytes: number; used_label: string; limit_bytes: number; limit_label: string; pct: number };
    subscription: { status: string | null; current_period_end: number | null; has_subscription: boolean; cancel_at_period_end: boolean; grace_period_end: number | null; trial_end?: number | null };
    /** True only for an account that has never held a subscription. */
    trial_eligible?: boolean;
    /** The currency the account is billed in (or would be, before a first subscription). */
    currency: Currency;
    interval: "month" | "year";
    items: SubscriptionItemView[];
    referral_bonus_bytes: number;
    invoices: { id: string; period_start: number; period_end: number; amount: number; currency?: string | null; status: string; pdf_url: string | null }[];
    /** True when the server could not read the invoice list from the payment provider. */
    invoices_error?: boolean;
    license_grants: ExternalLicenseGrantView[];
    refund?: RefundView;
    /** The VPN bought on its own through Stripe; null without one. Older API builds omit it. */
    vpnWeb?: VpnWebStatus;
    /** The storage plan includes the VPN (paid, not in grace). Older API builds omit it. */
    vpn_included_in_plan?: boolean;
    /** An App Store / Google Play VPN is active. Older API builds omit it. */
    vpn_store_active?: boolean;
};

/** A Stripe subscription to dosya VPN on its own, separate from the storage plan. */
export type VpnWebStatus = {
    /** Term length; null when the price is not one of the four. */
    months: 1 | 3 | 6 | 12 | null;
    /** Unix seconds the paid period ends. */
    currentPeriodEnd: number;
    cancelAtPeriodEnd: boolean;
    /** Stripe status (active, trialing, past_due). Open enum. */
    status: string;
} | null;

export type RefundView = {
    eligible: boolean;
    reason: "ok" | "no_subscription" | "no_recent_payment" | "already_used";
    amount: number;
    currency: string | null;
    window_ends_at: number | null;
    charges: { id: string; amount: number; created: number; description: string }[];
};

export type CartPayload = {
    interval: "month" | "year";
    plan_id: string;
    addons: { id: string; qty: number }[];
    promo_code?: string;
    /** Set once the customer has been shown what a smaller plan replaces. */
    confirm_downgrade?: boolean;
    /** The catalog currency the cart was priced in; the server checks it against the account. */
    currency?: Currency;
};
export type CouponInfo = {
    code: string; type: "percent" | "amount"; value: number; currency: string | null; duration: string; duration_in_months: number | null;
    /** Billing periods the code may be used with; null = any. Absent from an API older than this field. */
    intervals?: ("month" | "year")[] | null;
};

export const getCatalog = (currency?: Currency) =>
    api<{ ok: true } & Catalog>(`/api/billing/catalog${currency ? `?currency=${currency}` : ""}`);
// no-store: after checkout/plan changes we refetch to pick up webhook-settled
// state - the browser HTTP cache must never satisfy that from the old response.
export const getBillingStatus = (currency?: Currency) =>
    api<{ ok: true } & BillingStatus>(`/api/billing/status${currency ? `?currency=${currency}` : ""}`, { cache: "no-store" });

/** Reconcile plan/items from Stripe now (webhook may lag right after checkout). */
export const syncBilling = () => api<{ ok: true }>("/api/billing/sync", { method: "POST" });
/**
 * Create a Stripe Customer Portal session - payment method and invoices only.
 * Plan switching and cancellation are deliberately turned off in the portal
 * configuration: both bypass the checks that only exist in our own flow (the
 * downgrade confirmation, add-on handling and preserved custom packages).
 */
export const createPortalSession = () => api<{ ok: true; url: string }>("/api/billing/portal", { method: "POST" });

/**
 * Opens a Stripe Checkout session. First hands the API this browser's
 * Analytics ids and consent (api/attribution.ts): the first payment that may
 * follow, possibly days later after a trial, is reported server-side and
 * needs them. Measurement never blocks a purchase: a failed write is ignored.
 */
export const startCheckout = (cart: CartPayload) =>
    syncAnalyticsAttribution(true).catch(() => false)
        .then(() => api<{ ok: true; url: string; trial?: boolean }>("/api/billing/checkout", { method: "POST", body: JSON.stringify(cart) }))
        .then((res) => {
            // The plan and period chosen, before Stripe; purchase follows on the thank-you page.
            trackEvent("begin_checkout", { plan_id: cart.plan_id, interval: cart.interval, currency: cart.currency ?? "usd", addons: cart.addons.length, coupon: Boolean(cart.promo_code) });
            return res;
        });
export const updateSubscription = (cart: CartPayload) =>
    api<{ ok: true; charged_now?: boolean }>("/api/billing/subscription", { method: "POST", body: JSON.stringify(cart) })
        .then((res) => {
            trackEvent("plan_change", { plan_id: cart.plan_id, interval: cart.interval, addons: cart.addons.length });
            return res;
        });
/** Cents one billing period costs before discounts, now and after the change; null when the server cannot tell. */
export interface RecurringTotals { recurring_before?: number | null; recurring_after?: number | null }
export const previewSubscription = (cart: CartPayload) =>
    api<{ ok: true; amount_due: number; currency: string; charged_now?: boolean } & RecurringTotals>("/api/billing/preview", { method: "POST", body: JSON.stringify(cart) });
/**
 * Given the cart's interval, a code limited to another billing period is refused here rather than at checkout.
 * Given the cart's currency, an amount code with a euro option answers in euros.
 */
export const validateCoupon = (code: string, interval?: "month" | "year", currency?: Currency) =>
    api<{ ok: true } & CouponInfo>("/api/billing/coupon/validate", { method: "POST", body: JSON.stringify({ code, interval, currency }) });

export interface CancelResult {
    ok: boolean;
    cancel_at_period_end: boolean;
    current_period_end: number | null;
}

/**
 * Schedule cancellation at the end of the paid period.
 *
 * Not the Stripe Customer Portal: this keeps the decision (and the "you keep
 * access until X" wording) inside the product, and it is reversible from the
 * same screen.
 */
export const cancelSubscription = () =>
    api<CancelResult>("/api/billing/cancel", { method: "POST", body: JSON.stringify({}) });

/** Undo a scheduled cancellation. */
export const resumeSubscription = () =>
    api<CancelResult>("/api/billing/cancel", { method: "POST", body: JSON.stringify({ resume: true }) });

/**
 * Self-serve 14-day refund: refunds the recent charges and ends the plan now.
 * `chargeIds` are the charges the dialog showed; the server answers 409
 * `amount_changed` when they no longer match what it would refund.
 */
export const requestRefund = (chargeIds: string[]) =>
    api<{ ok: true; amount: number; currency: string }>("/api/billing/refund", { method: "POST", body: JSON.stringify({ charge_ids: chargeIds }) });

/**
 * Stripe Checkout for dosya VPN on its own, for 1, 3, 6 or 12 months. Refusals
 * come back as 409 with a code: vpn_active (Stripe already bills one),
 * vpn_payment_pending (a first payment still settling), vpn_store (bought in
 * the App Store or Google Play) or plan_includes_vpn.
 */
export const startVpnCheckout = (months: 1 | 3 | 6 | 12) =>
    syncAnalyticsAttribution(true).catch(() => false)
        .then(() => api<{ ok: true; url: string }>("/api/billing/vpn/checkout", { method: "POST", body: JSON.stringify({ months }) }))
        .then((res) => {
            trackEvent("begin_checkout", { plan_id: "vpn", months });
            return res;
        });

/** Stop the VPN subscription at the end of the paid period. */
export const cancelVpnWeb = () =>
    api<{ ok: true; vpnWeb: VpnWebStatus }>("/api/billing/vpn/cancel", { method: "POST", body: JSON.stringify({}) });

/** Undo a scheduled VPN cancellation. */
export const resumeVpnWeb = () =>
    api<{ ok: true; vpnWeb: VpnWebStatus }>("/api/billing/vpn/resume", { method: "POST", body: JSON.stringify({}) });
