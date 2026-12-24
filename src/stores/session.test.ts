import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

const { useSession } = await import('./session');
const { saveDraft } = await import('@/lib/text-drafts');

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

const user = { id: 'u1', name: 'Ada', email: 'ada@example.test', avatar_url: null, deletion_scheduled_for: null };

describe('session store', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    useSession.setState({ user: null, workspaces: null });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
    apiMock.mockReset();
  });

  it('fetchMe stores the user and hands the boot gate the parsed body', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { ok: true, user }));
    const res = await useSession.getState().fetchMe();
    expect(res.ok).toBe(true);
    expect(await res.json()).toEqual({ ok: true, user });
    expect(useSession.getState().user).toEqual(user);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('fetchMe clears the user on a 401 and reports ok:false', async () => {
    useSession.setState({ user });
    fetchMock.mockResolvedValue(jsonResponse(401, { error: 'Not authenticated' }));
    const res = await useSession.getState().fetchMe();
    expect(res.ok).toBe(false);
    expect(res.status).toBe(401);
    expect(useSession.getState().user).toBeNull();
  });

  // Boot waits as told; asking once is all this does, for whoever calls it.
  it('fetchMe hands on when the server wants to be asked again', async () => {
    useSession.setState({ user });
    fetchMock.mockResolvedValue(jsonResponse(429, { ok: false, error: 'Too many requests' }, { 'Retry-After': '42' }));
    expect(await useSession.getState().fetchMe()).toMatchObject({ ok: false, status: 429, retryAfter: 42 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(useSession.getState().user).toEqual(user);

    fetchMock.mockResolvedValue(jsonResponse(500, { ok: false }));
    expect((await useSession.getState().fetchMe()).retryAfter).toBeNull();
  });

  it('fetchMe survives a non-JSON body without touching the stored user', async () => {
    useSession.setState({ user });
    fetchMock.mockResolvedValue(new Response('<html>gateway</html>', { status: 502 }));
    const res = await useSession.getState().fetchMe();
    expect(res.ok).toBe(false);
    expect(await res.json()).toBeNull();
    expect(useSession.getState().user).toEqual(user);
  });

  it("fetchMe removes what other people left unsaved in the text editor, and only that", async () => {
    const texts = () => Object.values({ ...localStorage }).map((v) => JSON.parse(v as string).text as string).sort();
    const at = { workspaceId: 'ws1', version: 3 };
    localStorage.clear();
    saveDraft(localStorage, { ...at, fileId: 'f1' }, 'mine', 1, 'u1');
    saveDraft(localStorage, { ...at, fileId: 'f2' }, "somebody else's", 1, 'u2');
    saveDraft(localStorage, { ...at, fileId: 'f3' }, 'from an earlier release', 1);

    // An expired session says nothing about who comes next.
    fetchMock.mockResolvedValue(jsonResponse(401, { error: 'Not authenticated' }));
    await useSession.getState().fetchMe();
    expect(texts()).toHaveLength(3);

    fetchMock.mockResolvedValue(jsonResponse(200, { ok: true, user }));
    await useSession.getState().fetchMe();
    expect(texts()).toEqual(['from an earlier release', 'mine']);
    localStorage.clear();
  });

  it('fetchWorkspaces stores the list and shares one request between concurrent callers', async () => {
    let resolve!: (v: unknown) => void;
    apiMock.mockReturnValue(new Promise((r) => { resolve = r; }));
    const a = useSession.getState().fetchWorkspaces();
    const b = useSession.getState().fetchWorkspaces();
    resolve({ ok: true, workspaces: [{ id: 'ws1' }, { id: 'ws2' }] });
    const [ra, rb] = await Promise.all([a, b]);
    expect(ra).toBe(rb);
    expect(apiMock).toHaveBeenCalledTimes(1);
    expect(useSession.getState().workspaces?.map((w) => w.id)).toEqual(['ws1', 'ws2']);

    // The next call after settlement is a fresh request, not the stale promise.
    apiMock.mockResolvedValue({ ok: true, workspaces: [{ id: 'ws3' }] });
    await useSession.getState().fetchWorkspaces();
    expect(apiMock).toHaveBeenCalledTimes(2);
    expect(useSession.getState().workspaces?.map((w) => w.id)).toEqual(['ws3']);
  });

  // The server does not count it as something the person did, so a tab that
  // keeps asking for the list still signs itself out after a time of nothing.
  it('fetchWorkspaces marks a request the app repeats on its own', async () => {
    apiMock.mockResolvedValue({ ok: true, workspaces: [] });
    await useSession.getState().fetchWorkspaces();
    await useSession.getState().fetchWorkspaces(true);
    expect(apiMock.mock.calls).toEqual([
      ['/api/workspaces', {}],
      ['/api/workspaces', { headers: { 'X-Dosya-Background': '1' } }],
    ]);
  });

  it('fetchWorkspaces leaves the stored list alone when the API says ok:false or throws', async () => {
    useSession.setState({ workspaces: [{ id: 'kept' } as never] });
    apiMock.mockResolvedValue({ ok: false, workspaces: [] });
    await useSession.getState().fetchWorkspaces();
    expect(useSession.getState().workspaces?.map((w) => w.id)).toEqual(['kept']);

    apiMock.mockRejectedValue(new Error('network'));
    await expect(useSession.getState().fetchWorkspaces()).rejects.toThrow('network');
    expect(useSession.getState().workspaces?.map((w) => w.id)).toEqual(['kept']);
  });

  // Sentry DOSYA-WEB-J: an ok answer without a list must not store undefined.
  it('fetchWorkspaces leaves the stored list alone when an ok answer carries no list', async () => {
    useSession.setState({ workspaces: [{ id: 'kept' } as never] });
    apiMock.mockResolvedValue({ ok: true });
    await useSession.getState().fetchWorkspaces();
    expect(useSession.getState().workspaces?.map((w) => w.id)).toEqual(['kept']);
  });
});
