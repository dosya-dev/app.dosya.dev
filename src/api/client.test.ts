import { describe, it, expect, vi, afterEach } from 'vitest';
import { api, apiErrorMessage, responseErrorMessage, ApiError, hasDotSegment } from './client';

// Verifies the end-to-end error path that the workspace-delete UI relies on:
// a server jsonError body must survive api() -> ApiError -> apiErrorMessage()
// and come out as the exact human-readable message (never the generic fallback).

function mockFetchOnce(status: number, body: string, contentType = 'application/json') {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      new Response(body, { status, headers: { 'Content-Type': contentType } }),
    ),
  );
}

/** Reproduce exactly what handleDelete does: call api(), catch, run apiErrorMessage. */
async function deleteAndGetMessage(): Promise<string> {
  try {
    await api<{ ok: boolean }>('/api/workspaces/ws_1', { method: 'DELETE' });
    throw new Error('expected api() to throw on a non-2xx response');
  } catch (err) {
    expect(err).toBeInstanceOf(ApiError);
    return apiErrorMessage(err, 'The workspace could not be deleted.');
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('workspace-delete error surfacing', () => {
  it('shows the "last workspace" guard message verbatim (400)', async () => {
    const serverMsg = 'Cannot delete your last workspace. You must always have at least one.';
    mockFetchOnce(400, JSON.stringify({ ok: false, error: serverMsg }));
    expect(await deleteAndGetMessage()).toBe(serverMsg);
  });

  it('shows the "members present" guard message verbatim (400)', async () => {
    const serverMsg =
      'There are members in this workspace and you cannot delete it. First you have to remove them.';
    mockFetchOnce(400, JSON.stringify({ ok: false, error: serverMsg }));
    expect(await deleteAndGetMessage()).toBe(serverMsg);
  });

  it('shows the clean batch-failure message from the hardened 500', async () => {
    const serverMsg = 'Failed to delete workspace. Please try again.';
    mockFetchOnce(500, JSON.stringify({ ok: false, error: serverMsg }));
    expect(await deleteAndGetMessage()).toBe(serverMsg);
  });

  it('never leaks a raw HTML gateway error page to the user (falls back to a safe status message)', async () => {
    mockFetchOnce(500, '<!DOCTYPE html><html><body>502 Bad Gateway</body></html>', 'text/html');
    const msg = await deleteAndGetMessage();
    expect(msg).not.toContain('<');
    expect(msg).toMatch(/Request failed \(500\)/);
  });
});

describe('api() request options', () => {
  afterEach(() => vi.unstubAllGlobals());

  /** Capture the RequestInit api() actually hands to fetch. */
  async function captureInit(options: RequestInit): Promise<RequestInit> {
    let init: RequestInit | undefined;
    vi.stubGlobal('fetch', async (_url: string, got: RequestInit) => {
      init = got;
      return new Response('{"ok":true}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    await api('/api/thing', options);
    if (!init) throw new Error('api() did not call fetch');
    return init;
  }

  it('keeps the JSON Content-Type default when the caller adds a header', async () => {
    // `...options` is spread last, so a caller-supplied `headers` object used
    // to replace the merged one wholesale and silently drop Content-Type -
    // the request then went out as text/plain and the API rejected the body.
    const init = await captureInit({ method: 'POST', headers: { 'X-Trace': 'abc' } });
    const headers = init.headers as Record<string, string>;
    expect(headers['Content-Type']).toBe('application/json');
    expect(headers['X-Trace']).toBe('abc');
  });

  it('lets the caller override Content-Type deliberately', async () => {
    const init = await captureInit({ method: 'PUT', headers: { 'Content-Type': 'text/vcard' } });
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('text/vcard');
  });

  it('always sends cookies unless the caller opts out', async () => {
    expect((await captureInit({ method: 'GET' })).credentials).toBe('include');
    expect((await captureInit({ credentials: 'omit' })).credentials).toBe('omit');
  });

  it('passes the method and body through untouched', async () => {
    const init = await captureInit({ method: 'DELETE', body: '{"a":1}' });
    expect(init.method).toBe('DELETE');
    expect(init.body).toBe('{"a":1}');
  });
});

describe('api() on a 204', () => {
  it('resolves on a 204 instead of throwing a JSON parse error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 204 })));
    await expect(api('/api/e2ee/user-keys', { method: 'DELETE' })).resolves.toBeUndefined();
  });

  it('still parses a JSON body', async () => {
    mockFetchOnce(200, JSON.stringify({ ok: true }));
    await expect(api('/api/x')).resolves.toEqual({ ok: true });
  });
});

describe('responseErrorMessage (raw-fetch download handlers)', () => {
  const json = (body: unknown, status = 400) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  it("surfaces the API's error string (empty-folder case)", async () => {
    const res = json({ ok: false, error: "This folder is empty - there's nothing to download" });
    expect(await responseErrorMessage(res, 'The folder could not be prepared.'))
      .toBe("This folder is empty - there's nothing to download");
  });

  it('falls back on a non-JSON body (HTML gateway page)', async () => {
    const res = new Response('<html>502</html>', { status: 502 });
    expect(await responseErrorMessage(res, 'The folder could not be prepared.'))
      .toBe('The folder could not be prepared.');
  });

  it('falls back when error is missing, blank, or not a string', async () => {
    expect(await responseErrorMessage(json({ ok: false }), 'fb')).toBe('fb');
    expect(await responseErrorMessage(json({ ok: false, error: '  ' }), 'fb')).toBe('fb');
    expect(await responseErrorMessage(json({ ok: false, error: 42 }), 'fb')).toBe('fb');
  });
});

describe('api() on a 429', () => {
  const refusedWith = async (headers: Record<string, string>) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"ok":false,"error":"Too many requests"}', { status: 429, headers })));
    return await api('/api/files/f1', { method: 'DELETE' }).catch((e: unknown) => e) as ApiError;
  };

  it('hands on when the server wants to be asked again, beside its words', async () => {
    const err = await refusedWith({ 'Retry-After': '42' });
    expect(err).toBeInstanceOf(ApiError);
    expect(err.retryAfter).toBe(42);
    expect(apiErrorMessage(err)).toBe('Too many requests');
  });

  it('says null when the answer does not name a number of seconds', async () => {
    expect((await refusedWith({})).retryAfter).toBeNull();
    expect((await refusedWith({ 'Retry-After': 'soon' })).retryAfter).toBeNull();
    expect(new ApiError(500, 'x').retryAfter).toBeNull();
  });

  it('is the same for the two requests that send files past api()', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 429, headers: { 'Retry-After': '9' } })));
    const { replyTicket } = await import('./support');
    const { uploadChatImages } = await import('./support-chat');
    await expect(replyTicket('t1', 'hi', [])).rejects.toMatchObject({ name: 'ApiError', status: 429, retryAfter: 9 });
    await expect(uploadChatImages([])).rejects.toMatchObject({ name: 'ApiError', status: 429, retryAfter: 9 });
  });
});

describe('api() on a 401', () => {
  it('hands the path to the session-expiry check, still throwing for the page', async () => {
    const { watchSessionExpiry } = await import('@/lib/session-expiry');
    const verify = vi.fn(async () => 200);
    const stop = watchSessionExpiry({ verify, onExpired: vi.fn() });
    try {
      mockFetchOnce(401, JSON.stringify({ ok: false, error: 'Unauthorized' }));
      await expect(api('/api/files')).rejects.toBeInstanceOf(ApiError);
      expect(verify).toHaveBeenCalledTimes(1);
    } finally {
      stop();
    }
  });
});

// Bounty report 2026-12-19 (ct_mzNt): /office/..%2Ffamily%2Fleave%23 made the
// office page POST to /api/family/leave. Dot segments are never sent.
describe('hasDotSegment', () => {
  it('catches plain and encoded dot segments before the query or fragment', () => {
    for (const p of [
      '/api/files/../family/leave#/wopi-launch',
      '/api/files/%2e%2e/auth/logout',
      '/api/files/.%2E/x',
      '/api/files/..%2Fauth%2Flogout',
      '/api/files/..\\auth/logout',
      '/api/files/./x',
      '/api/files/..',
    ]) expect(hasDotSegment(p), p).toBe(true);
  });
  it('leaves ordinary paths and dots in the query alone', () => {
    for (const p of ['/api/files/file_abc/wopi-launch', '/api/files?path=../x', '/api/files/a..b', '/api/files/.env', '/api/x#..'])
      expect(hasDotSegment(p), p).toBe(false);
  });
  it('api() refuses such a path without sending it', async () => {
    const spy = vi.fn();
    vi.stubGlobal('fetch', spy);
    await expect(api('/api/files/../family/leave#/wopi-launch', { method: 'POST' })).rejects.toThrow();
    expect(spy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
