import { vi } from 'vitest';

/**
 * A browser that can show notifications, for jsdom, which has no service
 * worker. It holds one push subscription at most, as a real one does, and
 * every new one gets a new address.
 */
export function pushBrowser({ subscribed = false, permission = 'granted' as NotificationPermission } = {}) {
  let made = 0;
  let current: { endpoint: string } | null = null;
  const make = () => {
    const endpoint = `https://fcm.googleapis.com/fcm/send/${++made}`;
    const sub = {
      endpoint,
      toJSON: () => ({ endpoint, expirationTime: null, keys: { p256dh: 'p', auth: 'a' } }),
      unsubscribe: () => browser.unsubscribe().then(() => { if (current === sub) current = null; return true; }),
    };
    return sub;
  };
  const browser = {
    permission,
    /** What the browser does before it lets go of a subscription. */
    unsubscribe: vi.fn(async () => {}),
    subscribe: vi.fn(async () => (current ??= make())),
    askPermission: vi.fn(async () => browser.permission),
    /** Where a message for this browser goes, null while it gets none. */
    get endpoint() { return current?.endpoint ?? null; },
  };
  if (subscribed) current = make();

  const registration = { pushManager: { getSubscription: async () => current, subscribe: browser.subscribe } };
  vi.stubGlobal('PushManager', class {});
  vi.stubGlobal('Notification', { get permission() { return browser.permission; }, requestPermission: browser.askPermission });
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { ready: Promise.resolve(registration), getRegistration: async () => registration },
  });
  return browser;
}

/** Back to the jsdom browser without any of it. The globals go with vi.unstubAllGlobals(). */
export function removePushBrowser() {
  Reflect.deleteProperty(navigator, 'serviceWorker');
}
