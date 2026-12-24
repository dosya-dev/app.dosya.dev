import { afterEach, describe, expect, it, vi } from 'vitest';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

const { moveFilesToTrash, leftBehind } = await import('./batch-trash');
const { ApiError } = await import('@/api/client');

afterEach(() => { apiMock.mockReset(); });

const ids = (n: number) => Array.from({ length: n }, (_, i) => `f${i}`);
const sentIds = () => apiMock.mock.calls.map(([, init]) => (JSON.parse((init as RequestInit).body as string) as { file_ids: string[] }).file_ids);
const sent = () => sentIds().map((request) => request.length);
const refusal = new ApiError(403, JSON.stringify({ ok: false, error: 'This file is locked and cannot be deleted' }));

describe('moveFilesToTrash', () => {
  it('reports what the server moved, not what was asked', async () => {
    apiMock.mockResolvedValue({ ok: true, deleted: 1, deleted_ids: ['f0'] });
    expect(await moveFilesToTrash('ws_1', ids(3))).toEqual({ moved: 1, error: null });
    expect(apiMock).toHaveBeenCalledWith('/api/files/batch-delete', {
      method: 'POST', body: JSON.stringify({ workspace_id: 'ws_1', file_ids: ['f0', 'f1', 'f2'] }),
    });
  });

  it('sends at most 500 a request and adds the answers up', async () => {
    apiMock.mockResolvedValueOnce({ ok: true, deleted: 500 }).mockResolvedValueOnce({ ok: true, deleted: 90 });
    expect(await moveFilesToTrash('ws_1', ids(601))).toEqual({ moved: 590, error: null });
    expect(sent()).toEqual([500, 101]);
  });

  it('goes on after a request that failed, and keeps its reason', async () => {
    apiMock.mockRejectedValueOnce(refusal).mockResolvedValueOnce({ ok: true, deleted: 101 });
    expect(await moveFilesToTrash('ws_1', ids(601))).toEqual({ moved: 101, error: refusal });
    expect(sent()).toEqual([500, 101]);
  });

  it('sends nothing for nothing', async () => {
    expect(await moveFilesToTrash('ws_1', [])).toEqual({ moved: 0, error: null });
    expect(apiMock).not.toHaveBeenCalled();
  });

  it('counts a file that was in the trash before as moved: it is where it was meant to go', async () => {
    apiMock.mockResolvedValue({ ok: true, deleted: 1, deleted_ids: ['f0'], already_trashed: 1 });
    expect(await moveFilesToTrash('ws_1', ids(3))).toEqual({ moved: 2, error: null });
  });

  it('never reports more than it was asked for', async () => {
    apiMock.mockResolvedValue({ ok: true, deleted: 2, deleted_ids: ['f0', 'f1'], already_trashed: 1 });
    expect(await moveFilesToTrash('ws_1', ids(2))).toEqual({ moved: 2, error: null });
  });
});

describe('moveFilesToTrash with Live Photos', () => {
  const live = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `f${i}`, live_video_id: `v${i}` }));

  it('takes the video along and counts the photo only', async () => {
    apiMock.mockResolvedValue({ ok: true, deleted: 3, deleted_ids: ['f0', 'f1', 'v0'] });
    expect(await moveFilesToTrash('ws_1', ids(2), live(1))).toEqual({ moved: 2, error: null });
    expect(sentIds()).toEqual([['f0', 'f1', 'v0']]);
  });

  it('a video the server left where it is does not make its photo a failure', async () => {
    apiMock.mockResolvedValue({ ok: true, deleted: 1, deleted_ids: ['f0'] });
    expect(await moveFilesToTrash('ws_1', ids(1), live(1))).toEqual({ moved: 1, error: null });
  });

  it('a video that went does not stand in for its photo, nor does one that was in the trash before', async () => {
    apiMock.mockResolvedValueOnce({ ok: true, deleted: 1, deleted_ids: ['v0'] });
    expect(await moveFilesToTrash('ws_1', ids(1), live(1))).toEqual({ moved: 0, error: null });
    apiMock.mockResolvedValueOnce({ ok: true, deleted: 0, deleted_ids: [], already_trashed: 1 });
    expect(await moveFilesToTrash('ws_1', ids(1), live(1))).toEqual({ moved: 0, error: null });
  });

  it('counts a photo that was in the trash before, video and all', async () => {
    apiMock.mockResolvedValue({ ok: true, deleted: 1, deleted_ids: ['f0'], already_trashed: 2 });
    expect(await moveFilesToTrash('ws_1', ids(2), live(2))).toEqual({ moved: 1, error: null });
    apiMock.mockResolvedValue({ ok: true, deleted: 2, deleted_ids: ['f0', 'v0'], already_trashed: 2 });
    expect(await moveFilesToTrash('ws_1', ids(2), live(2))).toEqual({ moved: 2, error: null });
  });

  it('counts and sends a video once when it was picked itself', async () => {
    apiMock.mockResolvedValue({ ok: true, deleted: 2, deleted_ids: ['f0', 'v0'] });
    expect(await moveFilesToTrash('ws_1', ['f0', 'v0'], live(1))).toEqual({ moved: 2, error: null });
    expect(sentIds()).toEqual([['f0', 'v0']]);
  });

  it('never splits a photo and its video over two requests, and stays within 500 ids', async () => {
    apiMock.mockImplementation(async (_path: string, init: RequestInit) => {
      if (apiMock.mock.calls.length > 1) throw refusal;
      const { file_ids: asked } = JSON.parse(init.body as string) as { file_ids: string[] };
      return { ok: true, deleted: asked.length, deleted_ids: asked };
    });
    // Whatever the failed request held, its photos are what is said to be left.
    expect(await moveFilesToTrash('ws_1', ids(300), live(300))).toEqual({ moved: 250, error: refusal });
    expect(sent()).toEqual([500, 100]);
    for (const request of sentIds()) {
      const photos = request.filter((id) => id.startsWith('f'));
      expect(request.filter((id) => id.startsWith('v'))).toEqual(photos.map((id) => id.replace('f', 'v')));
    }
  });

  it('believes an answer without ids only as far as it goes', async () => {
    apiMock.mockResolvedValueOnce({ ok: true });
    expect(await moveFilesToTrash('ws_1', ids(2), live(2))).toEqual({ moved: 2, error: null });
    apiMock.mockResolvedValueOnce({ ok: true, deleted: 3 });
    expect(await moveFilesToTrash('ws_1', ids(2), live(2))).toEqual({ moved: 1, error: null });
  });
});

describe('leftBehind', () => {
  it('names both numbers when some went', () => {
    expect(leftBehind({ moved: 3, error: null }, 5, 'None went.')).toEqual(['Some items could not be deleted', '3 deleted, 2 failed.']);
  });

  it('adds the reason when a request was refused', () => {
    expect(leftBehind({ moved: 500, error: refusal }, 600, 'None went.'))
      .toEqual(['Some items could not be deleted', '500 deleted, 100 failed. This file is locked and cannot be deleted']);
  });

  it('says the delete failed when nothing went, with the reason if there is one', () => {
    expect(leftBehind({ moved: 0, error: null }, 2, 'None went.')).toEqual(['Delete failed', 'None went.']);
    expect(leftBehind({ moved: 0, error: refusal }, 2, 'None went.')).toEqual(['Delete failed', 'This file is locked and cannot be deleted']);
    expect(leftBehind({ moved: 0, error: new TypeError('Failed to fetch') }, 2, 'None went.')).toEqual(['Delete failed', 'None went.']);
  });
});
