import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const cancelAll = vi.fn();
vi.mock('./upload-runner', () => ({ cancelAll: () => cancelAll() }));
const teardownPersonas = vi.fn();
vi.mock('./personas-device/teardown', () => ({ teardownPersonas: () => teardownPersonas() }));

const wipePersonasDevice = vi.fn(async (_u: string | null) => {});
vi.mock('./personas-device/wipe', () => ({ wipePersonasDevice: (u: string | null) => wipePersonasDevice(u) }));

const { logoutAndRedirect, logoutAndRedirectTo } = await import('./logout');
const { rememberShareDefault, readShareDefault } = await import('./share-defaults');
const { useUploads } = await import('@/stores/uploads');
const { useSession } = await import('@/stores/session');
const { hasPendingSignOut, markPendingSignOut, finishPendingSignOut } = await import('./pending-sign-out');

let hrefs: string[] = [];

beforeEach(() => {
  hrefs = [];
  cancelAll.mockReset();
  teardownPersonas.mockReset();
  wipePersonasDevice.mockReset();
  wipePersonasDevice.mockResolvedValue(undefined);
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200 })));
  // jsdom refuses a real navigation; capture the assignment instead.
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { set href(v: string) { hrefs.push(v); }, get href() { return hrefs.at(-1) ?? ''; } },
  });
});

afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

// Fix round 2, MINOR 2: every per-account memo has to die with the session.
// The share modal's default-expiry cache is keyed by workspace id, and the
// next account to sign in on this browser may be a member of the same
// workspace with a different answer - or of none at all.
describe('logoutAndRedirect', () => {
  it('forgets the cached share defaults', async () => {
    rememberShareDefault('ws_1', 30);
    expect(readShareDefault('ws_1')).toEqual({ days: 30 });

    await logoutAndRedirect();

    expect(readShareDefault('ws_1')).toBeNull();
  });

  it('still cancels uploads, clears the queue and redirects', async () => {
    useUploads.setState({ items: [{
      id: 'u1', session_id: null, fileName: 'a', fileSize: 1, mimeType: 't', workspace_id: 'ws',
      folder_id: null, status: 'queued', progress: 0, bytesUploaded: 0,
      part_size: null, total_parts: null, uploaded_parts: [],
    }] });

    await logoutAndRedirect();

    expect(cancelAll).toHaveBeenCalledTimes(1);
    // On-device Personas: read loops, the reader worker and the listing cache go with the account.
    expect(teardownPersonas).toHaveBeenCalledTimes(1);
    expect(useUploads.getState().items).toEqual([]);
    expect(hrefs).toEqual(['/login']);
  });

  it("removes the signed-out user's personas key before leaving, and a failing wipe does not block sign-out", async () => {
    useSession.setState({ user: { id: 'u_7' } as never });
    await logoutAndRedirect();
    expect(wipePersonasDevice).toHaveBeenCalledWith('u_7');
    expect(hrefs).toEqual(['/login']);

    hrefs = [];
    wipePersonasDevice.mockResolvedValue(undefined);
    useSession.setState({ user: null });
    await logoutAndRedirect();
    // Session already cleared by a 401: the last user this tab saw is used.
    expect(wipePersonasDevice).toHaveBeenLastCalledWith('u_7');
    expect(hrefs).toEqual(['/login']);
  });

  // logoutAndRedirect is passed by reference as a click handler
  // (MaintenanceScreen's onSignOut, create-workspace's footer button), so React
  // calls it with the event. An optional destination parameter would have
  // swallowed that event as the destination, and no typecheck would have caught
  // it: `(to?: string) => Promise<void>` is assignable to `() => void`.
  it('ignores whatever a click handler passes it', async () => {
    await (logoutAndRedirect as unknown as (e: unknown) => Promise<void>)(
      new MouseEvent('click'),
    );

    expect(hrefs).toEqual(['/login']);
  });
});

describe('logoutAndRedirectTo', () => {
  it('lands on the page it was given', async () => {
    await logoutAndRedirectTo('/sign-up');

    expect(cancelAll).toHaveBeenCalledTimes(1);
    expect(hrefs).toEqual(['/sign-up']);
  });
});

// Security report 2026-11-25: a sign-out made offline redirected to /login and
// left the httpOnly session alive for the next person at the browser.
describe('a sign-out the server did not confirm', () => {
  it('is tried twice, then left owed, and the redirect still happens', async () => {
    const fetchMock = vi.fn(async () => { throw new TypeError('offline'); });
    vi.stubGlobal('fetch', fetchMock);

    await logoutAndRedirect();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(hasPendingSignOut()).toBe(true);
    expect(hrefs).toEqual(['/login']);
  });

  it('is owed after an error response too, not only a network failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 500 })));

    await logoutAndRedirect();

    expect(hasPendingSignOut()).toBe(true);
  });

  it('owes nothing when the server confirmed, even on the second try', async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    await logoutAndRedirect();

    expect(hasPendingSignOut()).toBe(false);
  });

  it('is finished later, and only when there is one to finish', async () => {
    const fetchMock = vi.fn(async (_url: string) => new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    await finishPendingSignOut();
    expect(fetchMock).not.toHaveBeenCalled();

    markPendingSignOut();
    await finishPendingSignOut();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain('/api/auth/logout');
    expect(hasPendingSignOut()).toBe(false);
  });

  it('is finished before the session is asked who is signed in', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(String(url));
      return String(url).includes('/api/auth/logout')
        ? new Response(null, { status: 200 })
        : new Response(JSON.stringify({ ok: false }), { status: 401 });
    }));
    markPendingSignOut();

    const me = await useSession.getState().fetchMe();

    expect(calls.map((u) => u.replace(/^.*\/api\//, '/api/'))).toEqual(['/api/auth/logout', '/api/me']);
    expect(me.status).toBe(401);
  });

  it('reads as signed out while the server keeps refusing the sign-out', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (
      String(url).includes('/api/auth/logout')
        ? new Response(null, { status: 500 })
        : new Response(JSON.stringify({ ok: true, user: { id: 'u_7' } }), { status: 200 })
    )));
    markPendingSignOut();

    const me = await useSession.getState().fetchMe();

    expect(me.ok).toBe(false);
    expect(me.status).toBe(401);
    expect(useSession.getState().user).toBeNull();
  });
});
