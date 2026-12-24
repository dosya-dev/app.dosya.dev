import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const cancelAll = vi.fn();
vi.mock('./upload-runner', () => ({ cancelAll: () => cancelAll() }));
const teardownPersonas = vi.fn();
vi.mock('./personas-device/teardown', () => ({ teardownPersonas: () => teardownPersonas() }));

const wipePersonasDevice = vi.fn(async (_u: string | null) => {});
vi.mock('./personas-device/wipe', () => ({ wipePersonasDevice: (u: string | null) => wipePersonasDevice(u) }));

const { clearClientSession, logoutAndRedirect, logoutAndRedirectTo } = await import('./logout');
const { rememberShareDefault, readShareDefault } = await import('./share-defaults');
const { saveDraft } = await import('./text-drafts');
const { useUploads } = await import('@/stores/uploads');
const { useSession } = await import('@/stores/session');
const { hasPendingSignOut, markPendingSignOut, finishPendingSignOut } = await import('./pending-sign-out');
const { pushBrowser, removePushBrowser } = await import('./web-push.test-helper');
const { bootDashboard } = await import('./boot');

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

// The text editor keeps unsaved text in this browser, for the person who wrote it.
describe('unsaved editor text', () => {
  const drafts = () => Object.keys(localStorage).filter((k) => k.startsWith('dosya_text_draft:'));

  beforeEach(() => {
    saveDraft(localStorage, { workspaceId: 'ws1', fileId: 'f1', version: 3 }, 'Two hours of work.', 1, 'u_7');
    saveDraft(localStorage, { workspaceId: 'ws1', fileId: 'f2', version: 1 }, 'From an earlier release.', 1);
    expect(drafts()).toHaveLength(2);
  });

  it('goes with a deliberate sign-out, at once', async () => {
    const signedOut = logoutAndRedirect();
    // The tab may be closed before the server answers.
    expect(drafts()).toEqual([]);
    await signedOut;
    expect(hrefs).toEqual(['/login']);
  });

  it('stays when the session merely expired: nobody has asked about it', async () => {
    await clearClientSession();
    expect(drafts()).toHaveLength(2);
  });

  it('that cannot be removed does not block the sign-out', async () => {
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new DOMException('denied', 'SecurityError'); });
    try {
      await logoutAndRedirect();
    } finally {
      removeItem.mockRestore();
    }
    expect(hrefs).toEqual(['/login']);
  });
});

// Decoded HEIC photos are kept as small pictures in the Cache API (lib/heic-persist.ts).
describe('kept photo thumbnails', () => {
  it('go with the session, whether it was signed out or expired', async () => {
    const remove = vi.fn<(name: string) => Promise<boolean>>(async () => true);
    vi.stubGlobal('caches', { delete: remove });
    await clearClientSession();
    expect(remove.mock.calls).toEqual([['heic-thumbs-v1']]);
    await logoutAndRedirect();
    expect(remove).toHaveBeenCalledTimes(2);
    expect(hrefs).toEqual(['/login']);
  });

  it('that cannot be deleted do not block the sign-out', async () => {
    vi.stubGlobal('caches', { delete: async () => { throw new DOMException('denied', 'SecurityError'); } });
    await logoutAndRedirect();
    expect(hrefs).toEqual(['/login']);

    hrefs = [];
    vi.useFakeTimers();
    try {
      vi.stubGlobal('caches', { delete: () => new Promise(() => {}) });
      const signedOut = logoutAndRedirect();
      await vi.advanceTimersByTimeAsync(5_000);
      await signedOut;
      expect(hrefs).toEqual(['/login']);
    } finally {
      vi.useRealTimers();
    }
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

  it('goes first when the app opens, and a dead line does not keep the person from /login', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(String(url).replace(/^.*\/api\//, '/api/'));
      throw new TypeError('Failed to fetch');
    }));
    markPendingSignOut();

    const boot = await bootDashboard({
      fetchMe: useSession.getState().fetchMe,
      fetchWorkspaces: async () => ({ ok: false, workspaces: [] }),
      currentActiveId: 'ws_1',
    });

    expect(boot).toMatchObject({ authed: false, redirect: '/login' });
    expect(calls).toEqual(['/api/auth/logout', '/api/me']);
    expect(hasPendingSignOut()).toBe(true);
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

// Notifications name files and people, and this browser may be a shared one.
describe('the notifications of the browser', () => {
  afterEach(() => { removePushBrowser(); vi.useRealTimers(); });

  it('stop with the sign-out, also when it never reaches the server', async () => {
    for (const reply of [async () => new Response(null, { status: 200 }), async () => { throw new TypeError('offline'); }]) {
      const browser = pushBrowser({ subscribed: true });
      vi.stubGlobal('fetch', vi.fn(reply));
      await logoutAndRedirect();
      expect(browser.endpoint).toBeNull();
    }
    expect(hrefs).toEqual(['/login', '/login']);
  });

  it('do not hold the sign-out up when the browser does not answer', async () => {
    vi.useFakeTimers();
    const browser = pushBrowser({ subscribed: true });
    browser.unsubscribe.mockReturnValue(new Promise(() => {}));
    void logoutAndRedirect();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(browser.unsubscribe).toHaveBeenCalledTimes(1);
    expect(hrefs).toEqual(['/login']);
  });

  it('are left alone when a sign-in only ran out: the same person will sign in again', async () => {
    const browser = pushBrowser({ subscribed: true });
    await clearClientSession();
    expect(browser.endpoint).not.toBeNull();
  });
});
