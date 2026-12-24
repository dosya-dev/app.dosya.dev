import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});
const toasts: { kind: string; title: string; body?: string }[] = [];
vi.mock('@/lib/toast', () => ({
  toast: {
    info: (title: string, body?: string) => toasts.push({ kind: 'info', title, body }),
    error: (title: string, body?: string) => toasts.push({ kind: 'error', title, body }),
    success: (title: string, body?: string) => toasts.push({ kind: 'success', title, body }),
  },
}));

const { moveItem, trashFile } = await import('./file-actions');
const { ApiError } = await import('@/api/client');
const { t } = await import('@/lib/i18n');

// The server's rule: the first DELETE moves a file to the trash, and one on a
// file that is already there erases it, unless the request says trash_only.
let state: Record<string, 'live' | 'trashed' | 'erased'>;
const server = async (path: string, init?: RequestInit) => {
  expect(init?.method).toBe('DELETE');
  const url = new URL(path, 'https://api.test');
  const id = url.pathname.split('/').pop()!;
  if (state[id] === 'live') { state[id] = 'trashed'; return { ok: true, permanent: false }; }
  if (url.searchParams.get('trash_only') === '1') return { ok: true, already_trashed: true };
  state[id] = 'erased';
  return { ok: true, permanent: true };
};

beforeEach(() => {
  state = { photo: 'live', video: 'live' };
  apiMock.mockReset();
  apiMock.mockImplementation(server);
  toasts.length = 0;
});
afterEach(() => { apiMock.mockReset(); });

const target = { id: 'photo', name: 'IMG_1.HEIC', type: 'file' as const };
const twin = { id: 'video', name: 'IMG_1.MOV' };

describe('trashFile', () => {
  it('moves the file, and the Live Photo video with it, to the trash', async () => {
    await trashFile({ ...target, twin, withTwin: true }, t);
    expect(state).toEqual({ photo: 'trashed', video: 'trashed' });
    expect(toasts).toEqual([{ kind: 'success', title: 'Deleted', body: 'IMG_1.HEIC was deleted.' }]);
  });

  it('never erases what is already in the trash, however often it is asked', async () => {
    state = { photo: 'trashed', video: 'trashed' }; // another device was first
    await trashFile({ ...target, twin, permanent: false }, t);
    await Promise.all([trashFile({ ...target, twin }, t), trashFile({ ...target, twin }, t)]);
    expect(state).toEqual({ photo: 'trashed', video: 'trashed' });
  });

  it('erases from the trash view, and only the file that was named', async () => {
    state = { photo: 'trashed', video: 'trashed' };
    await trashFile({ ...target, twin, permanent: true }, t);
    expect(state).toEqual({ photo: 'erased', video: 'trashed' });
  });
});

describe('moveItem with a Live Photo', () => {
  const files = [{ id: 'photo', name: 'IMG_1.HEIC', live_video_id: 'video' }] as unknown as Parameters<typeof moveItem>[2];
  const move = (answers: Record<string, unknown>) => {
    apiMock.mockImplementation(async (path: string) => {
      const answer = answers[path.split('/')[3]!];
      if (answer instanceof Error) throw answer;
      return { ok: true };
    });
    return moveItem({ id: 'photo', type: 'file' }, 'f1', files, t);
  };
  const refused = (code: string, message: string) => new ApiError(400, JSON.stringify({ error: message, code }));

  it('a photo that moved is not called a failed move because its video stayed', async () => {
    expect(await move({ video: refused('locked', 'This file is locked') })).toBe(true);
    expect(toasts).toEqual([{ kind: 'info', title: 'Moved', body: '1 Live Photo video could not be moved. This file is locked' }]);
  });

  it('a video that is there already is no failure', async () => {
    expect(await move({ video: refused('same_place', 'File is already in this folder') })).toBe(true);
    expect(toasts.map((x) => x.kind)).toEqual(['success']);
  });

  it('a refused photo leaves its video where it is', async () => {
    expect(await move({ photo: refused('locked', 'This file is locked') })).toBe(false);
    expect(apiMock).toHaveBeenCalledTimes(1);
  });
});
