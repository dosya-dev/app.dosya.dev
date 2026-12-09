import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { openVault } from './vault-env.test-helper';
import { vaultAlbumContext } from './context';
import { __queuedForTest, __setUploadedMakeThumb, vaultAlbumUploaded } from './uploaded';
import type { MakeThumb } from './backfill';

const thumbOk: MakeThumb = async () => ({
  meta: { takenAt: 1_600_000_000, lat: null, lng: null, width: 40, height: 30, orientation: 1 },
  thumb: { bytes: new Uint8Array([7]), ext: 'webp' },
});

beforeEach(() => __setUploadedMakeThumb(null));
afterEach(() => __setUploadedMakeThumb(null));

describe('vaultAlbumUploaded', () => {
  it('makes the thumbnail at once and queues only ids and the thumbnail, never the photo bytes', async () => {
    const spaces = openVault();
    const make = vi.fn(thumbOk);
    __setUploadedMakeThumb(make);
    const big = new Uint8Array(4 * 1024 * 1024);
    const a = spaces.sp1.addFile('', 'a.jpg', big);
    const b = spaces.sp1.addFile('', 'b.jpg', big);
    const done = Promise.all([
      vaultAlbumUploaded({ fileId: a, folderId: '', name: 'a.jpg', bytes: big }),
      vaultAlbumUploaded({ fileId: b, folderId: '', name: 'b.jpg', bytes: big }),
    ]);
    // Thumbnailed on hand-over, before the batch runs.
    expect(make).toHaveBeenCalledTimes(2);
    const queued = __queuedForTest();
    expect(queued).toHaveLength(2);
    for (const q of queued) {
      expect(Object.keys(q).sort()).toEqual(['fileId', 'folderId', 'name', 'prepared']);
      expect(Object.values(q).some((v) => v instanceof Uint8Array)).toBe(false);
    }
    await done;
    const index = await vaultAlbumContext()!.store.readIndex();
    expect(index.map((e) => e.fileId).sort()).toEqual([a, b].sort());
    expect(index.every((e) => e.thumb?.startsWith('0/'))).toBe(true);
    // Never decoded again, never downloaded.
    expect(make).toHaveBeenCalledTimes(2);
    expect(spaces.sp1.calls.filter((c) => c.op === 'download' && (c.id === a || c.id === b))).toEqual([]);
  });

  it('lists fresh, so a photo uploaded after a head snapshot was opened is still indexed', async () => {
    const spaces = openVault();
    __setUploadedMakeThumb(thumbOk);
    const sp = spaces.sp1;
    const realList = sp.list.bind(sp);
    const staleList = async (id: string, o?: { fresh?: boolean }) => (o?.fresh || id !== '' ? realList(id) : []);
    (sp as { list: unknown }).list = staleList;
    const a = sp.addFile('', 'a.jpg');
    await vaultAlbumUploaded({ fileId: a, folderId: '', name: 'a.jpg', bytes: new Uint8Array([1]) });
    expect((await vaultAlbumContext()!.store.readIndex()).map((e) => e.fileId)).toEqual([a]);
  });

  it('a photo whose thumbnail failed is skipped; the rest of the batch is indexed', async () => {
    const spaces = openVault();
    const a = spaces.sp1.addFile('', 'a.jpg');
    const b = spaces.sp1.addFile('', 'b.jpg');
    __setUploadedMakeThumb(async (bytes, name) => (name === 'a.jpg' ? Promise.reject(new Error('decode')) : thumbOk(bytes, name)));
    await Promise.all([
      vaultAlbumUploaded({ fileId: a, folderId: '', name: 'a.jpg', bytes: new Uint8Array([1]) }),
      vaultAlbumUploaded({ fileId: b, folderId: '', name: 'b.jpg', bytes: new Uint8Array([1]) }),
    ]);
    expect((await vaultAlbumContext()!.store.readIndex()).map((e) => e.fileId)).toEqual([b]);
  });
});
