import { describe, expect, it, vi } from 'vitest';

// The SDK itself is not under test; mocking it keeps this suite free of
// network transports and lets the wiring functions be asserted directly.
const sentry = vi.hoisted(() => ({
  init: vi.fn(),
  setUser: vi.fn(),
  captureException: vi.fn(),
  reactRouterV7BrowserTracingIntegration: vi.fn(() => ({ name: 'ReactRouterV7' })),
}));
vi.mock('@sentry/react', () => sentry);

import {
  DEFAULT_SENTRY_DSN,
  initSentry,
  isSentryEnabled,
  reportRouteError,
  resolveDsn,
  scrubBreadcrumb,
  scrubEvent,
  IGNORED_ERRORS,
  setSentryUser,
  shouldReportRouteError,
} from './sentry';

/**
 * These pin the decisions that decide whether a user's crash reaches the
 * dashboard and what travels with it: which DSN, whether this build may send
 * at all, which personal fields are stripped, and which route errors are
 * noise rather than defects.
 */
describe('resolveDsn / isSentryEnabled', () => {
  it('uses the checked-in DSN when nothing is configured', () => {
    expect(resolveDsn({})).toBe(DEFAULT_SENTRY_DSN);
  });

  it('VITE_SENTRY_DSN overrides the default, trimmed', () => {
    expect(resolveDsn({ VITE_SENTRY_DSN: '  https://k@o1.ingest.de.sentry.io/2 ' })).toBe('https://k@o1.ingest.de.sentry.io/2');
  });

  it('an empty VITE_SENTRY_DSN switches reporting off, even in production', () => {
    expect(resolveDsn({ VITE_SENTRY_DSN: '' })).toBeNull();
    expect(isSentryEnabled({ VITE_SENTRY_DSN: '   ' }, false)).toBe(false);
  });

  it('production builds report; dev does not unless VITE_SENTRY_DEV=1', () => {
    expect(isSentryEnabled({}, false)).toBe(true);
    expect(isSentryEnabled({}, true)).toBe(false);
    expect(isSentryEnabled({ VITE_SENTRY_DEV: '1' }, true)).toBe(true);
    expect(isSentryEnabled({ VITE_SENTRY_DEV: '0' }, true)).toBe(false);
  });
});

describe('scrubEvent', () => {
  it('keeps only the opaque user id', () => {
    const input = {
      user: { id: 'usr_abc', email: 'a@example.com', username: 'firat', ip_address: '1.2.3.4' },
      message: 'boom',
    };
    const event = scrubEvent(input);
    expect(event.user).toEqual({ id: 'usr_abc' });
    expect(event.message).toBe('boom');
  });

  it('removes a user block that has no id', () => {
    expect(scrubEvent({ user: { email: 'a@example.com' } }).user).toBeUndefined();
  });

  it('leaves an event with no user untouched', () => {
    const input: { user?: { id?: string }; message: string } = { message: 'x' };
    expect(scrubEvent(input)).toEqual({ message: 'x' });
  });

  it('keeps the path of an address and drops its query and fragment', () => {
    const input: { user?: { id?: string }; request: { url: string } } = {
      request: { url: 'https://app.dosya.dev/search?q=passport%20scan#key=abc' },
    };
    expect(scrubEvent(input).request).toEqual({ url: 'https://app.dosya.dev/search' });
  });
});

describe('scrubBreadcrumb', () => {
  const request = (url: string) => ({ category: 'xhr', type: 'http', data: { method: 'PUT', url, status_code: 201 } });

  it("cuts a file's name out of the address of a request and keeps the rest", () => {
    const query = new URLSearchParams({ workspace_id: 'ws_1', file_name: 'Payslip Jane & Joe=#1.pdf', folder_id: 'fld_1' });
    const crumb = request(`https://api.dosya.dev/api/upload/file?${query}`);
    expect(scrubBreadcrumb(crumb)).toEqual(
      request('https://api.dosya.dev/api/upload/file?workspace_id=ws_1&file_name=[Filtered]&folder_id=fld_1'),
    );
    // The SDK still works with the object it handed over.
    expect(crumb.data.url).toContain('Payslip');
  });

  it('cuts it out wherever it stands', () => {
    expect(scrubBreadcrumb(request('/api/upload/file?file_name=a.txt')).data?.url).toBe('/api/upload/file?file_name=[Filtered]');
    expect(scrubBreadcrumb(request('/api/x?file_name=a.txt#top')).data?.url).toBe('/api/x?file_name=[Filtered]#top');
  });

  it.each([
    request('https://api.dosya.dev/api/upload/init'),
    request('https://api.dosya.dev/api/files?workspace_id=ws_1&page=2'),
    { category: 'navigation', data: { from: '/files', to: '/uploads' } },
    { category: 'ui.click', message: 'button.save' },
  ])('leaves %j alone', (crumb) => {
    expect(scrubBreadcrumb(crumb)).toEqual(crumb);
  });
});

describe('shouldReportRouteError', () => {
  it('skips a 404 route response - a bad URL is not a defect', () => {
    expect(shouldReportRouteError({ status: 404, statusText: 'Not Found', data: null })).toBe(false);
  });

  it('skips a stale-chunk load error - the reload path owns those', () => {
    expect(shouldReportRouteError(new TypeError('Failed to fetch dynamically imported module: /assets/x.js'))).toBe(false);
  });

  it('skips nothing-at-all', () => {
    expect(shouldReportRouteError(undefined)).toBe(false);
    expect(shouldReportRouteError(null)).toBe(false);
  });

  it('reports a real render error and a non-404 route response', () => {
    expect(shouldReportRouteError(new Error('Cannot read properties of undefined'))).toBe(true);
    expect(shouldReportRouteError({ status: 500, statusText: 'Server Error', data: null })).toBe(true);
  });

  it('reportRouteError forwards only what shouldReportRouteError allows', () => {
    reportRouteError({ status: 404 });
    expect(sentry.captureException).not.toHaveBeenCalled();
    const err = new Error('render exploded');
    reportRouteError(err);
    expect(sentry.captureException).toHaveBeenCalledWith(err, { extra: { source: 'router' } });
  });
});

describe('IGNORED_ERRORS', () => {
  it('matches the Outlook link-scanner rejection and nothing of ours', () => {
    const matches = (m: string) => IGNORED_ERRORS.some((r) => r.test(m));
    expect(matches('Non-Error promise rejection captured with value: Object Not Found Matching Id:1, MethodName:update, ParamCount:4')).toBe(true);
    expect(matches('Object Not Found Matching Id:3, MethodName:simulateEvent, ParamCount:21')).toBe(true);
    expect(matches('Object not found')).toBe(false);
    expect(matches("TypeError: Cannot read properties of undefined (reading 'id')")).toBe(false);
  });
});

describe('init and user wiring', () => {
  it('initialises once with the privacy options and the router integration', () => {
    initSentry({}, false);
    initSentry({}, false);
    expect(sentry.init).toHaveBeenCalledTimes(1);
    const options = sentry.init.mock.calls[0][0];
    expect(options.dsn).toBe(DEFAULT_SENTRY_DSN);
    expect(options.enabled).toBe(true);
    expect(options.environment).toBe('production');
    expect(options.dataCollection).toEqual({ userInfo: false, httpBodies: [], urlQueryParams: { deny: ['file_name'] } });
    expect(options.beforeSend).toBe(scrubEvent);
    // The SDK asks `beforeSend` about errors only; traces have their own hook.
    expect(options.beforeSendTransaction).toBe(scrubEvent);
    expect(options.transport).toBeTypeOf('function');
    expect(options.beforeBreadcrumb).toBe(scrubBreadcrumb);
    expect(options.ignoreErrors).toBe(IGNORED_ERRORS);
    expect(options.integrations).toEqual([{ name: 'ReactRouterV7' }]);
  });

  it('setSentryUser sends the id only and clears with null', () => {
    setSentryUser('usr_1');
    expect(sentry.setUser).toHaveBeenLastCalledWith({ id: 'usr_1' });
    setSentryUser(null);
    expect(sentry.setUser).toHaveBeenLastCalledWith(null);
  });
});
