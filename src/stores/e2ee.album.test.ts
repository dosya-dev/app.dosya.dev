import { describe, it, expect, vi, beforeEach } from 'vitest';

// The engine's e2ee-client calls, faked: a folder map per folder id.
const folders = new Map<string, Map<string, { id: string; name: string; kind: 'file' | 'folder'; contentRef: string; meta: Record<string, never>; writerId: string; timestamp: number }>>();
const updateFile = vi.fn(async () => {});
const commitFolderOps = vi.fn(async () => {});
const listFolderMock = vi.fn(async (_a: unknown, _s: unknown, _w: unknown, folderId: string) => new Map(folders.get(folderId) ?? []));
// One verified head per batch: count how often a fresh one is opened.
const openHeadSnapshot = vi.fn(async (a: unknown, s: unknown, w: unknown) => ({ headVersion: 1, folder: (id: string) => listFolderMock(a, s, w, id) }));
const downloadFile = vi.fn(async (..._a: unknown[]) => new Uint8Array([7]));
const uploadFile = vi.fn(async (..._a: unknown[]) => ({ fileId: 'up1' }));
vi.mock('@dosya-dev/e2ee-client', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    unlock: async () => ({ kek: new Uint8Array(1), identity: { ed25519: { publicKey: new Uint8Array(32) } } }),
    openWorkspace: async (_a: unknown, _s: unknown, id: string) => ({ workspaceId: id }),
    listFolderAt: async (a: unknown, s: unknown, w: unknown, folderId: string) => ({ state: await listFolderMock(a, s, w, folderId), headVersion: 1, spaceName: null }),
    updateFile: (...a: unknown[]) => (updateFile as (...x: unknown[]) => Promise<void>)(...a),
    openHeadSnapshot: (...a: [unknown, unknown, unknown]) => openHeadSnapshot(...a),
    downloadFile: (...a: unknown[]) => downloadFile(...a),
    uploadFile: (...a: unknown[]) => uploadFile(...a),
    commitFolderOps: (...a: unknown[]) => (commitFolderOps as (...x: unknown[]) => Promise<void>)(...a),
  };
});

const vaultAlbumUploaded = vi.fn(async (_p: unknown) => {});
vi.mock('@/lib/vault-album/uploaded', () => ({ vaultAlbumUploaded: (p: unknown) => vaultAlbumUploaded(p) }));

const { defaultEngine, useE2ee } = await import('./e2ee');
type E2eeEngine = import('./e2ee').E2eeEngine;
const { StaleWriteError } = await import('@/lib/vault-album/store.generated');
const { useSession } = await import('@/stores/session');

function entry(id: string, name: string, kind: 'file' | 'folder' = 'folder', contentRef = '') {
  return { id, name, kind, contentRef, meta: {}, writerId: 'w', timestamp: 1 };
}

beforeEach(() => {
  folders.clear();
  updateFile.mockClear();
  commitFolderOps.mockClear();
  openHeadSnapshot.mockClear();
  downloadFile.mockClear();
  vaultAlbumUploaded.mockReset();
  vaultAlbumUploaded.mockResolvedValue(undefined);
  localStorage.clear();
});

async function openEngine(spaceId = 'sp1') {
  const engine = defaultEngine();
  await engine.unlock('pw');
  await engine.openWorkspace(spaceId, true);
  return engine;
}

describe('listFolder hides the album system folder', () => {
  it("hides album-sys under '' and 'root', and keeps a person's own .album folder", async () => {
    for (const root of ['', 'root']) {
      folders.set(root, new Map([
        ['album-sys', entry('album-sys', '.album')],
        [`mine-${root}`, entry(`mine-${root}`, '.album')],
        [`f-${root}`, entry(`f-${root}`, 'a.jpg', 'file', 'ab'.repeat(32))],
      ]));
    }
    const engine = await openEngine();
    for (const root of ['', 'root']) {
      const ids = (await engine.listFolder(root)).map((e) => e.id);
      expect(ids).toEqual(['mine-', 'f-', 'mine-root', 'f-root']);
    }
  });

  it('albumOps().list is unfiltered (the store must see its own folder)', async () => {
    folders.set('root', new Map([['album-sys', entry('album-sys', '.album')]]));
    const engine = await openEngine();
    expect((await engine.albumOps!('u1').list('root')).map((e) => e.id)).toEqual(['album-sys']);
  });
});

describe('albumOps', () => {
  it('update throws StaleWriteError when the contentRef moved, and writes when it did not', async () => {
    const ref = 'cd'.repeat(32);
    folders.set('album-sys-albums', new Map([['a1', entry('a1', 'al_1.json', 'file', ref)]]));
    const ops = (await openEngine()).albumOps!('u1');
    await expect(ops.update('album-sys-albums', 'a1', new Uint8Array([1]), 'ef'.repeat(32))).rejects.toBeInstanceOf(StaleWriteError);
    expect(updateFile).not.toHaveBeenCalled();
    await ops.update('album-sys-albums', 'a1', new Uint8Array([1]), ref);
    expect(updateFile).toHaveBeenCalledTimes(1);
  });

  it('ensureFolder puts the folder with its fixed id under the parent, and skips it when listed', async () => {
    const ops = (await openEngine()).albumOps!('u1');
    await ops.ensureFolder('root', 'album-sys', '.album');
    expect(commitFolderOps).toHaveBeenCalledTimes(1);
    const [, , , parent, opsArg] = commitFolderOps.mock.calls[0] as unknown as [unknown, unknown, unknown, string, { entry: { id: string; kind: string } }[]];
    expect(parent).toBe('root');
    expect(opsArg[0].entry).toMatchObject({ id: 'album-sys', kind: 'folder' });
    folders.set('root', new Map([['album-sys', entry('album-sys', '.album')]]));
    await ops.ensureFolder('root', 'album-sys', '.album');
    expect(commitFolderOps).toHaveBeenCalledTimes(1);
  });

  it('a batch of reads shares one verified head; a write drops it', async () => {
    folders.set('album-sys-thumbs', new Map([['t0', entry('t0', 'thumbs-0.bin', 'file', 'ab'.repeat(32))], ['t1', entry('t1', 'thumbs-1.bin', 'file', 'cd'.repeat(32))]]));
    const ops = (await openEngine()).albumOps!('u1');
    await ops.list('album-sys-thumbs');
    await Promise.all([ops.download('album-sys-thumbs', 't0'), ops.download('album-sys-thumbs', 't1'), ops.list('album-sys-photos')]);
    expect(openHeadSnapshot).toHaveBeenCalledTimes(1);
    // The downloads read their folder out of that same head.
    const snaps = downloadFile.mock.calls.map((c) => (c[3] as { snapshot: unknown }).snapshot);
    expect(snaps[0]).toBe(snaps[1]);
    expect(snaps[0]).toBe(await openHeadSnapshot.mock.results[0]!.value);
    await ops.upload('album-sys-thumbs', 'thumbs-2.bin', new Uint8Array([1]));
    await ops.list('album-sys-thumbs');
    expect(openHeadSnapshot).toHaveBeenCalledTimes(2);
  });

  it('an upload through the main engine drops the album head; list({fresh}) skips it too', async () => {
    const engine = await openEngine();
    const ops = engine.albumOps!('u1');
    await ops.list('root');
    await ops.list('root');
    expect(openHeadSnapshot).toHaveBeenCalledTimes(1);
    await engine.uploadFile('root', 'p.jpg', new Uint8Array([1]));
    await ops.list('root');
    expect(openHeadSnapshot).toHaveBeenCalledTimes(2);
    await ops.list('root', { fresh: true });
    expect(openHeadSnapshot).toHaveBeenCalledTimes(3);
  });

  it('so does opening the Space again', async () => {
    const engine = await openEngine();
    const ops = engine.albumOps!('u1');
    await ops.list('root');
    await engine.openWorkspace('sp1', true);
    await ops.list('root');
    expect(openHeadSnapshot).toHaveBeenCalledTimes(2);
  });

  it('a verified head is reused only for a short window', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const ops = (await openEngine()).albumOps!('u1');
      await ops.list('root');
      vi.setSystemTime(Date.now() + 1000);
      await ops.list('root');
      expect(openHeadSnapshot).toHaveBeenCalledTimes(1);
      vi.setSystemTime(Date.now() + 2500);
      await ops.list('root');
      expect(openHeadSnapshot).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejects every call once another Space is opened or the Vault locks', async () => {
    const engine = await openEngine('sp1');
    const ops = engine.albumOps!('u1');
    expect(ops.canWrite()).toBe(true);
    await engine.openWorkspace('sp2', true);
    expect(ops.canWrite()).toBe(false);
    await expect(ops.list('root')).rejects.toThrow(/album space closed/);
    await engine.openWorkspace('sp1', true);
    await expect(ops.list('root')).resolves.toEqual([]);
    engine.lock();
    await expect(ops.list('root')).rejects.toThrow(/album space closed/);
  });
});

function fakeEngine(over: Partial<E2eeEngine>): E2eeEngine {
  return {
    hasIdentity: async () => true, setup: async () => ({ recoveryKeyHex: '' }), unlock: async () => {}, lock: () => {},
    createWorkspace: async () => {}, readWorkspaceName: async () => null, readWorkspaceNameById: async () => null,
    renameWorkspace: async () => {}, setWorkspaceScope: async () => {}, openWorkspace: async () => {},
    listFolder: async () => [], uploadFile: async () => ({ fileId: 'f_new' }), downloadFile: async () => new Uint8Array(),
    listMembers: async () => [], inviteMember: async () => {}, revokeMember: async () => {}, listMyWorkspaces: async () => [],
    unlockWithRecoveryKey: async () => {}, destroyIdentity: async () => {},
    ...over,
  };
}

function photo(name = 'beach.jpg') {
  const f = new File([new Uint8Array([1, 2, 3])], name, { type: 'image/jpeg' });
  // jsdom's File has no arrayBuffer.
  (f as unknown as { arrayBuffer: () => Promise<ArrayBuffer> }).arrayBuffer = async () => new Uint8Array([1, 2, 3]).buffer;
  return f;
}

function setFlag(on: boolean) {
  useSession.setState({ workspaces: [{ id: 'gw1', album_enabled: 1, album_vault_enabled: on ? 1 : 0 } as never] });
  useE2ee.setState({
    status: 'unlocked',
    activeWorkspaceId: 'sp1',
    workspaces: [{ id: 'sp1', name: 'S', selfFounded: true, shared: false, globalWorkspaceId: 'gw1' }],
  });
}

describe('uploadFiles hands photos to the Vault album index', () => {
  it('calls vaultAlbumUploaded with the new file id when the flag is on', async () => {
    useE2ee.getState().__setEngine(fakeEngine({}));
    setFlag(true);
    await useE2ee.getState().uploadFiles([photo()], 'fold');
    await vi.waitFor(() => expect(vaultAlbumUploaded).toHaveBeenCalledTimes(1));
    expect(vaultAlbumUploaded.mock.calls[0][0]).toMatchObject({ fileId: 'f_new', folderId: 'fold', name: 'beach.jpg' });
  });

  it('does not when the flag is off, nor for a file that is not an image', async () => {
    useE2ee.getState().__setEngine(fakeEngine({}));
    setFlag(false);
    await useE2ee.getState().uploadFiles([photo()]);
    setFlag(true);
    await useE2ee.getState().uploadFiles([photo('notes.txt')]);
    await new Promise((r) => setTimeout(r, 20));
    expect(vaultAlbumUploaded).not.toHaveBeenCalled();
  });

  it('an index failure still reports the upload as done', async () => {
    useE2ee.getState().__setEngine(fakeEngine({}));
    setFlag(true);
    vaultAlbumUploaded.mockRejectedValue(new Error('index broke'));
    await useE2ee.getState().uploadFiles([photo()]);
    await vi.waitFor(() => expect(vaultAlbumUploaded).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 10));
    expect(useE2ee.getState().error).toBeNull();
    expect(useE2ee.getState().busy).toBe(false);
  });
});
