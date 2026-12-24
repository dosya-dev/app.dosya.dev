import { describe, it, expect } from 'vitest';
import { collectTrash, confirmNameMatches, trashPagePath, TRASH_PAGE_SIZE, type TrashPage } from './empty-trash';
import type { FileItem, FolderItem } from '@/lib/file-types';

const file = (id: string, uploaded_by = 'me') => ({ id, uploaded_by }) as FileItem;
const folder = (id: string, over: Partial<FolderItem> = {}) => ({ id, is_trash_root: true, created_by: 'me', ...over }) as FolderItem;
const everything = { file: () => true, folder: () => true };
const pageOf = (n: number, from = 0) => Array.from({ length: n }, (_, i) => file(`f${from + i}`));

describe('trashPagePath', () => {
  it('asks for the trash root of one workspace at the largest page size', () => {
    const url = new URL(trashPagePath('ws1', 3), 'https://x.test');
    expect(url.pathname).toBe('/api/files');
    expect(Object.fromEntries(url.searchParams)).toEqual({ workspace_id: 'ws1', deleted: '1', page: '3', per_page: String(TRASH_PAGE_SIZE) });
  });
});

describe('collectTrash', () => {
  it('reads every page, not only the first', async () => {
    const pages: TrashPage[] = [
      { folders: [], files: pageOf(TRASH_PAGE_SIZE), pagination: { total_pages: 3 } },
      { folders: [], files: pageOf(TRASH_PAGE_SIZE, TRASH_PAGE_SIZE), pagination: { total_pages: 3 } },
      { folders: [], files: pageOf(7, 2 * TRASH_PAGE_SIZE), pagination: { total_pages: 3 } },
    ];
    const asked: number[] = [];
    const out = await collectTrash(async (p) => { asked.push(p); return pages[p - 1]; }, everything);
    expect(asked).toEqual([1, 2, 3]);
    expect(out.fileIds).toHaveLength(2 * TRASH_PAGE_SIZE + 7);
    expect(out.skipped).toBe(0);
  });

  it('stops after a full last page when the server says it was the last', async () => {
    const asked: number[] = [];
    await collectTrash(async (p) => { asked.push(p); return { folders: [], files: pageOf(TRASH_PAGE_SIZE), pagination: { total_pages: 1 } }; }, everything);
    expect(asked).toEqual([1]);
  });

  // The server cuts the pages first and then leaves out what this member may
  // not see, so a page in the middle can be short, or empty.
  it('goes on after a page that is not full while the server says there are more', async () => {
    const pages: TrashPage[] = [
      { folders: [], files: pageOf(TRASH_PAGE_SIZE - 1, 1), pagination: { total_pages: 3 } },
      { folders: [], files: pageOf(TRASH_PAGE_SIZE, TRASH_PAGE_SIZE), pagination: { total_pages: 3 } },
      { folders: [], files: pageOf(300, 2 * TRASH_PAGE_SIZE), pagination: { total_pages: 3 } },
    ];
    const asked: number[] = [];
    const out = await collectTrash(async (p) => { asked.push(p); return pages[p - 1]; }, everything);
    expect(asked).toEqual([1, 2, 3]);
    expect(out.fileIds).toHaveLength(2 * TRASH_PAGE_SIZE + 299);
  });

  it('goes on after a page on which nothing may be shown', async () => {
    const pages: TrashPage[] = [
      { folders: [], files: [], pagination: { total_pages: 2 } },
      { folders: [], files: pageOf(4, TRASH_PAGE_SIZE), pagination: { total_pages: 2 } },
    ];
    const out = await collectTrash(async (p) => pages[p - 1], everything);
    expect(out.fileIds).toEqual(['f500', 'f501', 'f502', 'f503']);
  });

  it('ends at the first page that is not full when the answer has no page count', async () => {
    const asked: number[] = [];
    const out = await collectTrash(async (p) => { asked.push(p); return { folders: [], files: p === 1 ? pageOf(TRASH_PAGE_SIZE) : pageOf(3, TRASH_PAGE_SIZE) }; }, everything);
    expect(asked).toEqual([1, 2]);
    expect(out.fileIds).toHaveLength(TRASH_PAGE_SIZE + 3);
  });

  it('counts a folder once although every page repeats it', async () => {
    const folders = [folder('d1'), folder('d2')];
    const out = await collectTrash(async (p) => (
      p === 1 ? { folders, files: pageOf(TRASH_PAGE_SIZE), pagination: { total_pages: 2 } } : { folders, files: pageOf(1, TRASH_PAGE_SIZE), pagination: { total_pages: 2 } }
    ), everything);
    expect(out.folderIds).toEqual(['d1', 'd2']);
  });

  it('leaves out what this member may not purge and says how many', async () => {
    const out = await collectTrash(async () => ({
      folders: [folder('mine'), folder('theirs', { created_by: 'other' }), folder('inner', { is_trash_root: false })],
      files: [file('a'), file('b', 'other')],
    }), { file: (f) => f.uploaded_by === 'me', folder: (f) => f.created_by === 'me' });
    expect(out.fileIds).toEqual(['a']);
    expect(out.folderIds).toEqual(['mine']);
    expect(out.skipped).toBe(3);
  });

  it('an empty trash is an empty answer', async () => {
    expect(await collectTrash(async () => ({ folders: [], files: [] }), everything)).toEqual({ fileIds: [], folderIds: [], skipped: 0 });
  });

  it('stops paging once asked to', async () => {
    let stop = false;
    const asked: number[] = [];
    await collectTrash(async (p) => { asked.push(p); stop = true; return { folders: [], files: pageOf(TRASH_PAGE_SIZE), pagination: { total_pages: 9 } }; }, everything, { shouldStop: () => stop });
    expect(asked).toEqual([1]);
  });

  it('a failed page rejects instead of confirming a partial count', async () => {
    await expect(collectTrash(async () => { throw new Error('offline'); }, everything)).rejects.toThrow('offline');
  });
});

describe('confirmNameMatches', () => {
  it('accepts the exact name, forgiving surrounding spaces', () => {
    expect(confirmNameMatches('Acme', 'Acme')).toBe(true);
    expect(confirmNameMatches('  Acme ', 'Acme')).toBe(true);
  });
  it('rejects a different case, a partial name and an empty box', () => {
    expect(confirmNameMatches('acme', 'Acme')).toBe(false);
    expect(confirmNameMatches('Acm', 'Acme')).toBe(false);
    expect(confirmNameMatches('', 'Acme')).toBe(false);
  });
  it('never matches when the workspace name is unknown', () => {
    expect(confirmNameMatches('', '')).toBe(false);
    expect(confirmNameMatches(' ', ' ')).toBe(false);
  });
});
