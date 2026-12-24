// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  __resetAnalyticsForTests,
  analyticsActive,
  analyticsConsented,
  initAnalytics,
  installActivityListeners,
  recordApiActivity,
  trackEvent,
  trackPageView,
  trackUpload,
  getAnalyticsIds,
  trackCheckoutComplete,
  trackSignUp,
} from './analytics';

const ID = 'G-TEST123456';

type Pushed = IArguments[];
function pushed(): Pushed {
  return ((window as unknown as { dataLayer?: Pushed }).dataLayer ?? []);
}
function events(name: string) {
  return pushed().filter((a) => a[0] === 'event' && a[1] === name).map((a) => a[2] as Record<string, unknown>);
}

/** Every event names its page, without a query. */
const HERE = { page_location: `${window.location.origin}/`, page_path: '/' };

function clearCookie() {
  document.cookie = 'dosya_analytics_consent=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/';
}

beforeEach(() => {
  __resetAnalyticsForTests();
  clearCookie();
  localStorage.clear();
  document.querySelectorAll('script[src*="googletagmanager"]').forEach((s) => s.remove());
});
afterEach(() => {
  __resetAnalyticsForTests();
  clearCookie();
});

describe('consent gate', () => {
  it('reads only the exact accepted value', () => {
    expect(analyticsConsented('dosya_analytics_consent=1')).toBe(true);
    expect(analyticsConsented('dosya_analytics_consent=0')).toBe(false);
    expect(analyticsConsented('dosya_analytics_consent=true')).toBe(false);
    expect(analyticsConsented('other=1; dosya_analytics_consent=1; x=2')).toBe(true);
    expect(analyticsConsented('')).toBe(false);
    expect(analyticsConsented('xdosya_analytics_consent=1')).toBe(false);
  });

  it('loads nothing without consent, even with an id', () => {
    expect(initAnalytics(ID, '')).toBe(false);
    expect(analyticsActive()).toBe(false);
    expect(document.querySelector('script[src*="googletagmanager"]')).toBeNull();
    expect((window as unknown as { gtag?: unknown }).gtag).toBeUndefined();
  });

  it('loads nothing without a well-formed id, even with consent', () => {
    expect(initAnalytics(undefined, 'dosya_analytics_consent=1')).toBe(false);
    expect(initAnalytics('', 'dosya_analytics_consent=1')).toBe(false);
    expect(initAnalytics('UA-12345-1', 'dosya_analytics_consent=1')).toBe(false);
    expect(document.querySelector('script[src*="googletagmanager"]')).toBeNull();
  });

  it('loads the tag from googletagmanager with consent and an id, once', () => {
    expect(initAnalytics(ID, 'dosya_analytics_consent=1')).toBe(true);
    expect(initAnalytics(ID, 'dosya_analytics_consent=1')).toBe(true);
    const scripts = document.querySelectorAll('script[src*="googletagmanager"]');
    expect(scripts).toHaveLength(1);
    expect((scripts[0] as HTMLScriptElement).src).toBe(`https://www.googletagmanager.com/gtag/js?id=${ID}`);
    const config = pushed().find((a) => a[0] === 'config');
    expect(config?.[1]).toBe(ID);
    expect((config?.[2] as Record<string, unknown>).send_page_view).toBe(false);
    expect((config?.[2] as Record<string, unknown>).allow_google_signals).toBe(false);
    const consent = pushed().find((a) => a[0] === 'consent') ?? [];
    expect((consent[2] as Record<string, unknown>).ad_personalization).toBe('denied');
  });
});

describe('where it happened', () => {
  const at = (address: string) => window.history.replaceState(null, '', address);
  /** The addresses the tag would use for this command: its own, or the last ones set for the page. */
  const sentFrom = (index: number) => {
    const all = pushed();
    let page: Record<string, unknown> = {};
    for (const a of all.slice(0, index)) if (a[0] === 'set') page = { ...page, ...(a[1] as object) };
    return { ...page, ...(a2(all[index])) };
  };
  const a2 = (a: IArguments) => a[2] as Record<string, unknown>;
  const here = window.location.origin;
  afterEach(() => { at('/'); vi.restoreAllMocks(); });

  it('is the path without the search words, for every event', () => {
    at('/search?q=passport+scan#results');
    initAnalytics(ID, 'dosya_analytics_consent=1');
    installActivityListeners();
    trackEvent('share_create');
    recordApiActivity('POST', '/api/folders');
    trackUpload(5);
    trackSignUp();
    trackCheckoutComplete({ currency: 'usd', amountCents: 1, trial: false });
    const link = document.createElement('a');
    link.href = '/api/files/file_1/download';
    link.addEventListener('click', (e) => e.preventDefault());
    document.body.appendChild(link);
    link.click();
    link.remove();
    const names = pushed().flatMap((a, i) => (a[0] === 'event' ? [[a[1], sentFrom(i).page_location, a2(a).page_location]] : []));
    expect(names).toEqual(
      ['share_create', 'folder_create', 'file_upload', 'sign_up', 'checkout_complete', 'file_download']
        .map((n) => [n, `${here}/search`, `${here}/search`]),
    );
    expect(JSON.stringify(pushed().map((a) => [...a]))).not.toContain('passport');
  });

  it('is set before the tag starts, so what it sends on its own has no search words either', () => {
    at('/family/join/tok_secret?q=passport');
    initAnalytics(ID, 'dosya_analytics_consent=1');
    const config = pushed().findIndex((a) => a[0] === 'config');
    expect(sentFrom(config).page_location).toBe(`${here}/family/join/:id`);
    expect(a2(pushed()[config])).not.toHaveProperty('page_location');
    at('/folder/fld_123?q=passport');
    trackPageView('/folder/fld_123');
    const view = pushed().findIndex((a) => a[1] === 'page_view');
    expect(pushed().slice(0, view).filter((a) => a[0] === 'set').at(-1)![1]).toMatchObject({ page_location: `${here}/folder/:id` });
  });

  it('says where the visit came from without its query', () => {
    const from = vi.spyOn(document, 'referrer', 'get');
    for (const [referrer, sent] of [
      [`${here}/shared/lnk_1?q=passport`, `${here}/shared/:id`],
      ['https://www.example.com/a/b?q=passport#x', 'https://www.example.com/a/b'],
      ['', ''],
      ['android-app://com.example.mail/', ''],
      ['not an address?q=passport', ''],
    ]) {
      __resetAnalyticsForTests();
      from.mockReturnValue(referrer);
      initAnalytics(ID, 'dosya_analytics_consent=1');
      expect(sentFrom(pushed().findIndex((a) => a[0] === 'config')).page_referrer ?? '', referrer).toBe(sent);
      expect(JSON.stringify(pushed().map((a) => [...a]))).not.toContain('passport');
    }
  });
});

describe('events', () => {
  it('are dropped while analytics is inactive', () => {
    trackPageView('/files');
    trackSignUp();
    trackCheckoutComplete({ planId: 'pro', currency: 'usd', amountCents: 1499, trial: false });
    expect(events('checkout_complete')).toHaveLength(0);
    expect(pushed()).toHaveLength(0);
  });

  it('page_view carries the path only, never a query string', () => {
    initAnalytics(ID, 'dosya_analytics_consent=1');
    trackPageView('/files');
    const [view] = events('page_view');
    expect(view.page_path).toBe('/files');
    expect(String(view.page_location)).not.toContain('?');
  });

  it('sign_up names its method', () => {
    initAnalytics(ID, 'dosya_analytics_consent=1');
    trackSignUp();
    expect(events('sign_up')[0]).toEqual({ method: 'password', ...HERE });
  });

  it('checkout_complete carries plan, interval, currency, value and the trial flag, nothing else', () => {
    initAnalytics(ID, 'dosya_analytics_consent=1');
    trackCheckoutComplete({ planId: 'pro', interval: 'year', currency: 'eur', amountCents: 3999, trial: false });
    trackCheckoutComplete({ planId: 'starter', currency: 'usd', amountCents: 0, trial: true });
    expect(events('checkout_complete')).toEqual([
      { plan_id: 'pro', interval: 'year', currency: 'EUR', value: 39.99, trial: false, ...HERE },
      { plan_id: 'starter', interval: 'unknown', currency: 'USD', value: 0, trial: true, ...HERE },
    ]);
  });

  it('never sends the acquisition purchase itself: that is the API webhook\'s job', () => {
    initAnalytics(ID, 'dosya_analytics_consent=1');
    trackCheckoutComplete({ planId: 'pro', interval: 'month', currency: 'usd', amountCents: 449, trial: false });
    expect(events('purchase')).toHaveLength(0);
  });

  it('getAnalyticsIds asks the tag through gtag get and answers null when it never replies', async () => {
    expect(await getAnalyticsIds()).toBeNull();
    initAnalytics(ID, 'dosya_analytics_consent=1');
    const pending = getAnalyticsIds(50);
    const gets = pushed().filter((a) => a[0] === 'get');
    expect(gets.map((a) => [a[1], a[2]])).toEqual([[ID, 'client_id'], [ID, 'session_id']]);
    (gets[0][3] as (v: unknown) => void)('1234.5678');
    (gets[1][3] as (v: unknown) => void)(1799999000);
    expect(await pending).toEqual({ clientId: '1234.5678', sessionId: '1799999000' });
    expect(await getAnalyticsIds(20)).toBeNull();
  });
});
