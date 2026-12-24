import { describe, it, expect, vi, beforeEach } from 'vitest';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

const { ApiError } = await import('@/api/client');
const M = await import('./music-api');

beforeEach(() => {
  apiMock.mockReset();
  apiMock.mockResolvedValue({ ok: true });
});

const call = (i = 0) => {
  const [path, init] = apiMock.mock.calls[i] as [string, RequestInit | undefined];
  return { path, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined };
};

describe('music-api paths and bodies', () => {
  it('listMusic reads GET /api/music/lists with workspace and optional kind', async () => {
    apiMock.mockResolvedValue({ ok: true, lists: [{ id: 'ml_1' }] });
    expect(await M.listMusic('ws_1')).toEqual([{ id: 'ml_1' }]);
    expect(call().path).toBe('/api/music/lists?workspace_id=ws_1');
    await M.listMusic('ws_1', 'playlist');
    expect(call(1).path).toBe('/api/music/lists?workspace_id=ws_1&kind=playlist');
  });

  it('createMusicList posts the kind and fields, and returns the row', async () => {
    apiMock.mockResolvedValue({ ok: true, list: { id: 'ml_1' } });
    expect(await M.createMusicList('ws_1', { kind: 'playlist', title: 'Run', fileIds: ['f1'] })).toEqual({ id: 'ml_1' });
    expect(call()).toEqual({ path: '/api/music/lists', method: 'POST', body: { workspace_id: 'ws_1', kind: 'playlist', title: 'Run', file_ids: ['f1'] } });
  });

  it('getMusicList, updateMusicList and deleteMusicList use the id path', async () => {
    apiMock.mockResolvedValue({ ok: true, list: { id: 'a b' }, members: [], home_folder: null });
    const d = await M.getMusicList('ws_1', 'a b');
    expect(d.members).toEqual([]);
    expect(call().path).toBe('/api/music/lists/a%20b?workspace_id=ws_1');
    await M.updateMusicList('ws_1', 'ml_1', { title: 'New' });
    expect(call(1)).toEqual({ path: '/api/music/lists/ml_1', method: 'PATCH', body: { workspace_id: 'ws_1', title: 'New' } });
    await M.deleteMusicList('ws_1', 'ml_1', true);
    expect(call(2)).toEqual({ path: '/api/music/lists/ml_1?workspace_id=ws_1&keep_folder=1', method: 'DELETE', body: undefined });
  });

  it('listItems returns items and the hidden count', async () => {
    apiMock.mockResolvedValue({ ok: true, items: [{ file_id: 'f1' }], hidden_count: 2 });
    expect(await M.listItems('ws_1', 'ml_1')).toEqual({ items: [{ file_id: 'f1' }], hiddenCount: 2 });
  });

  it('addItems, removeItems and reorderItems send file_ids', async () => {
    apiMock.mockResolvedValue({ ok: true, added: 1, removed: 1 });
    expect(await M.addItems('ws_1', 'ml_1', ['f1'])).toBe(1);
    expect(call()).toEqual({ path: '/api/music/lists/ml_1/items', method: 'POST', body: { workspace_id: 'ws_1', file_ids: ['f1'] } });
    expect(await M.removeItems('ws_1', 'ml_1', ['f1'])).toBe(1);
    expect(call(1).method).toBe('DELETE');
    await M.reorderItems('ws_1', 'ml_1', ['f2', 'f1']);
    expect(call(2)).toEqual({ path: '/api/music/lists/ml_1/items', method: 'PUT', body: { workspace_id: 'ws_1', file_ids: ['f2', 'f1'] } });
  });

  it('setMembers sends the list the edit started from only when it is given, and answers what was stored', async () => {
    const [can, dee] = [{ principal_type: 'user' as const, principal_id: 'can', role: 'viewer' as const }, { principal_type: 'user' as const, principal_id: 'dee', role: 'editor' as const }];
    apiMock.mockResolvedValueOnce({ ok: true, members: [dee] });
    expect(await M.setMembers('ws_1', 'ml_1', [can, dee], [can])).toEqual([dee]);
    expect(call().body).toEqual({ workspace_id: 'ws_1', members: [can, dee], base: [can] });
    apiMock.mockResolvedValue({ ok: true });
    await M.setMembers('ws_1', 'ml_1', [can], []);
    expect(call(1).body).toEqual({ workspace_id: 'ws_1', members: [can], base: [] });
    // An answer that carries no list says nothing about who is on it.
    expect(await M.setMembers('ws_1', 'ml_1', [can])).toBeNull();
    expect('base' in (call(2).body as object)).toBe(false);
  });

  it('members, home folder, library, home and plays', async () => {
    apiMock.mockResolvedValue({ ok: true, members: [{ principal_id: 'u2' }] });
    expect(await M.getMembers('ws_1', 'ml_1')).toEqual([{ principal_id: 'u2' }]);
    expect(call().path).toBe('/api/music/lists/ml_1/members?workspace_id=ws_1');
    await M.setMembers('ws_1', 'ml_1', [{ principal_type: 'user', principal_id: 'u2', role: 'viewer' }]);
    expect(call(1).method).toBe('PUT');
    apiMock.mockResolvedValue({ ok: true, folder_id: 'fo_1' });
    expect(await M.ensureMusicHomeFolder('ws_1', 'ml_1')).toBe('fo_1');
    expect(call(2).path).toBe('/api/music/lists/ml_1/home-folder');
    apiMock.mockResolvedValue({ ok: true, view: 'albums', items: [], next_cursor: null, total: 0, truncated: false });
    await M.getLibrary('ws_1', { view: 'albums', q: 'x', cursor: '100' });
    expect(call(3).path).toBe('/api/music/library?workspace_id=ws_1&view=albums&q=x&cursor=100');
    apiMock.mockResolvedValue({ ok: true, recent: [], counts: { favourites: 0, recently_added: 0, most_played: 0, missing_tags: 0 } });
    expect((await M.getMusicHome('ws_1')).recent).toEqual([]);
    await M.recordPlay('ws_1', 'f1', 'ml_1');
    expect(call(5)).toEqual({ path: '/api/music/plays', method: 'POST', body: { workspace_id: 'ws_1', file_id: 'f1', list_id: 'ml_1' } });
  });
});

describe('createMusicList partial failure', () => {
  it('throws PartialCreateError carrying the created list and the cause when a later chunk fails', async () => {
    const ids = Array.from({ length: 501 }, (_, i) => `f${i}`);
    const full = new ApiError(409, JSON.stringify({ ok: false, error: 'list_full', max: 5000 }));
    apiMock.mockResolvedValueOnce({ ok: true, list: { id: 'ml_9' } }).mockRejectedValueOnce(full);
    const err = await M.createMusicList('ws_1', { kind: 'playlist', title: 'Big', fileIds: ids }).catch((e) => e);
    expect(err).toBeInstanceOf(M.PartialCreateError);
    expect(err.list).toEqual({ id: 'ml_9' });
    expect(err.cause).toBeInstanceOf(M.ListFullError);
  });
});

describe('music-api errors', () => {
  it('throws StaleOrderError on 409 stale_order', async () => {
    apiMock.mockRejectedValue(new ApiError(409, JSON.stringify({ ok: false, error: 'stale_order' })));
    await expect(M.reorderItems('ws_1', 'ml_1', ['f1'])).rejects.toBeInstanceOf(M.StaleOrderError);
  });

  it('throws ListFullError on 409 list_full with the max', async () => {
    apiMock.mockRejectedValue(new ApiError(409, JSON.stringify({ ok: false, error: 'list_full', max: 5000 })));
    const err = await M.addItems('ws_1', 'ml_1', ['f1']).catch((e) => e);
    expect(err).toBeInstanceOf(M.ListFullError);
    expect(err.max).toBe(5000);
  });

  it('isMusicNotEnabled recognises 404 music_not_enabled', () => {
    expect(M.isMusicNotEnabled(new ApiError(404, JSON.stringify({ error: 'music_not_enabled' })))).toBe(true);
    expect(M.isMusicNotEnabled(new ApiError(404, '{}'))).toBe(false);
  });
});
