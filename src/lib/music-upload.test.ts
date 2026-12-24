import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { UploadItem } from '@/lib/upload-types';
import { useUploads } from '@/stores/uploads';
import { tooMany } from './request-limit.test-helper';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});
// The queue, with every file through already: a song's id is its name.
vi.mock('@/lib/upload-drop', () => ({
  uploadFromPicker: async (files: File[]) => {
    useUploads.setState({
      items: files.map((f, i) => ({ id: `up_${i}`, fileName: f.name, fileSize: f.size, status: 'complete', fileId: f.name }) as UploadItem),
    });
  },
}));

const { uploadSongsToAlbum } = await import('./music-upload');

beforeEach(() => { vi.useFakeTimers(); useUploads.setState({ items: [] }); });
afterEach(() => { vi.useRealTimers(); apiMock.mockReset(); });

describe('uploadSongsToAlbum', () => {
  // The first refusal used to end it, and every later song was stored but not in the album.
  it('waits at the request limit, and every song is added in the order it was picked', async () => {
    const added: string[] = [];
    let asked = 0;
    apiMock.mockImplementation(async (_path: string, init: RequestInit) => {
      if (++asked === 2 || asked === 3) throw tooMany();
      added.push(...(JSON.parse(String(init.body)) as { file_ids: string[] }).file_ids);
      return { ok: true, added: 1 };
    });
    const files = ['one', 'two', 'three'].map((name) => new File([name], name));
    const run = uploadSongsToAlbum({ workspaceId: 'ws_1', listId: 'lst_1', folderId: 'fld_1', files });
    await vi.advanceTimersByTimeAsync(10_000);

    expect(await run).toEqual(['one', 'two', 'three']);
    expect(added).toEqual(['one', 'two', 'three']);
    expect(asked).toBe(5);
  });
});
