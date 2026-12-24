// @vitest-environment node
// libsodium refuses the byte arrays of jsdom's TextEncoder, so this file runs without a DOM.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decryptFileManifest, decryptFolderIndex, fromB64, generateIdentityBundle, randomBytes, toHex } from '@dosya-dev/e2ee-core';
import * as client from '@dosya-dev/e2ee-client';
import type { ApiClient, CommitBody, HeadResponse, RotateBody, Session, Workspace } from '@dosya-dev/e2ee-client';

/**
 * Which key a file is sealed with when the Vault is locked, or a member is
 * removed, while the file is on its way. Real encryption against an in-memory
 * server; only `unlock` is faked, because it needs the passphrase service.
 */
type Member = { userId: string; email: string; ed25519Pub: string; x25519Pub: string };
type Grant = { wkVersion: number; sealed: string; granterEd25519Pub: string | null };

function fakeServer() {
  const heads: { version: number; signedRoot: string; rootHash: string }[] = [];
  const folders = new Map<string, HeadResponse['folderIndexes'][number]>();
  const log: { seq: number; entryBlob: string }[] = [];
  const directory = new Map<string, Member>();
  const members = new Map<string, Member>();
  const grants = new Map<string, Grant>();
  const chunks = new Map<string, Uint8Array>();
  const holds: { method: string; answered: boolean; reached: () => void; go: Promise<void> }[] = [];
  /** The steps of a write that reached the server, in order. */
  const calls: string[] = [];

  /** The next call of `method` waits: before it does anything, or (`answered`) with its work done and only the answer missing. */
  function hold(method: string, answered = false) {
    let reached!: () => void;
    let release!: () => void;
    let lose!: () => void;
    const arrived = new Promise<void>((r) => { reached = r; });
    const go = new Promise<void>((resolve, reject) => { release = resolve; lose = () => reject(new Error('Failed to fetch')); });
    holds.push({ method, answered, reached, go });
    return { arrived, release, lose };
  }
  async function gate<T>(method: string, work: () => T): Promise<T> {
    calls.push(method);
    const at = holds.findIndex((h) => h.method === method);
    if (at < 0) return work();
    const [h] = holds.splice(at, 1);
    if (h.answered) {
      const out = work();
      h.reached();
      await h.go;
      return out;
    }
    h.reached();
    await h.go;
    return work();
  }

  const top = () => heads[heads.length - 1];
  const place = (body: { signedRoot: string; rootHash: string }) => {
    const version = (top()?.version ?? 0) + 1;
    heads.push({ version, signedRoot: body.signedRoot, rootHash: body.rootHash });
    return { version };
  };
  const byId = (userId: string) => [...directory.values()].find((m) => m.userId === userId)!;

  function apiFor(userId: string): ApiClient {
    return {
      getHead: () => gate('getHead', () => (top() ? { ...top(), folderIndexes: [...folders.values()] } : null)),
      getMembershipLog: async () => [...log],
      commit: (body: CommitBody) => gate('commit', () => {
        const current = top()?.version ?? null;
        if (body.expectedPrev !== current) return { conflict: { currentVersion: current as number } };
        for (const f of body.changedFolderIndexes ?? []) folders.set(f.folderId, f);
        for (const e of body.membershipEntries ?? []) log.push(e);
        return place(body);
      }),
      async putWorkspaceGrant(_ws: string, wkVersion: number, sealed: string, granter?: string) {
        grants.set(userId, { wkVersion, sealed, granterEd25519Pub: granter ?? null });
        members.set(userId, byId(userId));
      },
      getWorkspaceGrant: async () => grants.get(userId) ?? null,
      lookupUserPubkey: async (email: string) => directory.get(email) ?? null,
      async grantMember(_ws: string, grantee: string, wkVersion: number, sealed: string, granter: string, entry: { seq: number; entryBlob: string }) {
        grants.set(grantee, { wkVersion, sealed, granterEd25519Pub: granter });
        members.set(grantee, byId(grantee));
        log.push(entry);
      },
      listMembers: async () => [...members.values()].map((m) => ({ ...m, grant: grants.get(m.userId) ?? null })),
      rotate: (body: RotateBody) => gate('rotate', () => {
        if (body.expectedPrev !== top().version) return { conflict: { currentVersion: top().version } };
        for (const f of body.changedFolderIndexes) folders.set(f.folderId, f);
        for (const g of body.grants) grants.set(g.memberUserId, { wkVersion: g.wkVersion, sealed: g.sealed, granterEd25519Pub: g.granterEd25519Pub });
        grants.delete(body.removedUserId);
        members.delete(body.removedUserId);
        log.push(body.membershipEntry);
        return place(body);
      }),
      putWorkspaceScope: async () => {},
      listMyWorkspaces: async () => [],
      chunkUploadUrl: (space: string, chunk: string) => gate('chunkUploadUrl', () => `https://r2.test/${space}/${chunk}`),
      chunkDownloadUrl: async (space: string, chunk: string) => `https://r2.test/${space}/${chunk}`,
    } as unknown as ApiClient;
  }

  return {
    hold,
    calls,
    apiFor,
    register: (m: Member) => directory.set(m.email, m),
    transport: {
      putChunk: (url: string, bytes: Uint8Array) => gate('putChunk', () => { chunks.set(url, bytes); }),
      getChunk: async (url: string) => chunks.get(url)!,
    },
    version: () => top().version,
    folder: (id: string) => folders.get(id),
    folderIds: () => [...folders.keys()],
  };
}

const wired = vi.hoisted(() => {
  const kept = new Map<string, string>();
  const localStorage = {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => { kept.set(k, v); },
    removeItem: (k: string) => { kept.delete(k); },
    clear: () => kept.clear(),
  };
  // As much of a browser as the store and libsodium look for when they load.
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: localStorage });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { localStorage, crypto: globalThis.crypto, location: { hostname: 'app.test' } } });
  return { api: null as unknown, transport: null as unknown, session: null as unknown };
});
vi.mock('@dosya-dev/e2ee-client', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  // Every unlock hands out a session of its own, as the real one does.
  unlock: async () => ({ ...(wired.session as object) }),
}));
vi.mock('@/lib/e2ee/client', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  buildE2eeClient: () => ({ api: wired.api, transport: wired.transport }),
}));
vi.mock('@/lib/toast', () => ({ toast: { success: () => {}, error: () => {}, info: () => {} } }));

const { defaultEngine, useE2ee } = await import('./e2ee');
const vault = () => useE2ee.getState();

const newSession = async (): Promise<Session> => ({ kek: await randomBytes(32), identity: await generateIdentityBundle() });
const memberOf = (userId: string, s: Session): Member => ({
  userId,
  email: `${userId}@example.com`,
  ed25519Pub: toHex(s.identity.ed25519.publicKey),
  x25519Pub: toHex(s.identity.x25519.publicKey),
});
const file = (name: string, text = name) => ({ name, arrayBuffer: async () => new TextEncoder().encode(text).slice().buffer }) as unknown as File;

let server: ReturnType<typeof fakeServer>;
let owner: Session;
let bob: Session;
let spaceId: string;
/** What Bob keeps after he is removed: the Space as he last opened it. */
let bobSpace: Workspace;

beforeEach(async () => {
  localStorage.clear();
  server = fakeServer();
  owner = await newSession();
  bob = await newSession();
  server.register(memberOf('owner', owner));
  server.register(memberOf('bob', bob));
  Object.assign(wired, { api: server.apiFor('owner'), transport: server.transport, session: owner });
  useE2ee.setState({ workspaces: [], activeWorkspaceId: null, entries: [], members: [], busy: false, error: null, errorKey: null });
  vault().__setEngine(defaultEngine());
  await vault().unlock('p');
  await vault().createWorkspace('Work');
  spaceId = vault().activeWorkspaceId!;
  expect(vault().error).toBeNull();
  await vault().inviteMember('bob@example.com');
  expect(vault().error).toBeNull();
  bobSpace = await client.openWorkspace(server.apiFor('bob'), bob, spaceId);
}, 60_000);
afterEach(() => vault().lock());

const removeBob = () => vault().revokeMember('bob', memberOf('bob', bob).ed25519Pub);
async function removeBobElsewhere() {
  const api = server.apiFor('owner');
  const other = await client.openWorkspace(api, owner, spaceId, { selfFounded: true });
  await client.revokeAccess(api, owner, other, { userId: 'bob', ed25519Pub: memberOf('bob', bob).ed25519Pub });
}
/** What became of a write: `done`, or why it was refused. */
const outcome = (p: Promise<unknown>) => p.then(() => 'done', (e: Error) => e.message);
/** One file into the Space, past the page's own checks. */
const write = (name: string) => outcome(vault().engine.uploadFile('', name, new TextEncoder().encode(name), spaceId));

/** The names and texts a member who opens the Space from scratch finds in `folderId`. */
async function readAsOwner(folderId = '') {
  const api = server.apiFor('owner');
  const ws = await client.openWorkspace(api, owner, spaceId, { selfFounded: true });
  const deps = { api, transport: server.transport, session: owner, ws };
  const out: string[] = [];
  for (const e of (await client.listFolder(api, owner, ws, folderId)).values()) {
    if (e.kind === 'file') out.push(`${e.name}: ${new TextDecoder().decode(await client.downloadFile(deps, folderId, e.id))}`);
  }
  return out.sort();
}

/** What Bob's old key still opens in `folderId`, were the server to hand him everything. */
async function openedByBob(folderId = '') {
  const opened: string[] = [];
  const index = server.folder(folderId)!;
  await decryptFolderIndex(fromB64(index.ciphertext), bobSpace.wk, 1, spaceId, folderId, index.indexVersion, bobSpace.wkVersion).then(() => opened.push('listing'), () => {});
  const api = server.apiFor('owner');
  const ws = await client.openWorkspace(api, owner, spaceId, { selfFounded: true });
  const entries = await client.listFolder(api, owner, ws, folderId).catch(() => new Map<string, never>());
  for (const e of entries.values() as Iterable<{ name: string; kind: string; meta: { record: string } }>) {
    if (e.kind !== 'file') continue;
    const r = JSON.parse(e.meta.record) as { manifestCiphertext: string; version: number; fileId: string };
    await decryptFileManifest(fromB64(r.manifestCiphertext), bobSpace.wk, 1, spaceId, r.fileId, r.version, folderId, bobSpace.wkVersion).then(() => opened.push(e.name), () => {});
  }
  return opened;
}

describe('locking the Vault while a file is on its way', { timeout: 60_000 }, () => {
  it('stops that file too: nothing is written after the lock, not even once the Vault is unlocked again', async () => {
    const before = server.version();
    const put = server.hold('putChunk');
    const upload = vault().uploadFiles([file('1.txt'), file('2.txt')]);
    await put.arrived;
    vault().lock();
    await vault().unlock('p');
    await vault().openWorkspace(spaceId);
    put.release();
    await upload;
    expect(server.version()).toBe(before);
    expect(server.folder('')).toBeUndefined();
  });

  it.each(['nothing', 'chunkUploadUrl', 'putChunk', 'getHead'])('ends it where it is: no further step reaches the server (%s on its way)', async (step) => {
    const held = step === 'nothing' ? null : server.hold(step, true);
    const writing = write('1.txt');
    await held?.arrived;
    vault().lock();
    server.calls.length = 0;
    held?.release();
    expect(await writing).toBe('e2ee: locked');
    expect(server.calls).toEqual([]);
  });

  it.each(['new', 'written over'])('stops a file of the Vault album the same way (%s)', async (how) => {
    const album = vault().engine.albumOps!('me');
    const id = await album.upload('', 'index.json', new Uint8Array([1]));
    const [{ contentRef }] = await album.list('');
    const before = server.version();
    const put = server.hold('putChunk');
    const writing = outcome(how === 'new' ? album.upload('', 'more.json', new Uint8Array([2])) : album.update('', id, new Uint8Array([2]), contentRef));
    await put.arrived;
    vault().lock();
    await vault().unlock('p');
    put.release();
    expect(await writing).toBe('e2ee: locked');
    expect(server.version()).toBe(before);
  });

  it.each(['a new name', 'an album folder', 'an album deletion'])('and every other change of the Space (%s)', async (what) => {
    const album = vault().engine.albumOps!('me');
    const id = await album.upload('', 'index.json', new Uint8Array([1]));
    await album.list('');
    const before = server.version();
    const head = server.hold('getHead', true);
    const writing = outcome(
      what === 'a new name' ? vault().engine.renameWorkspace('Other')
        : what === 'an album folder' ? album.ensureFolder('', 'f1', 'Folder')
          : album.remove('', id),
    );
    await head.arrived;
    vault().lock();
    server.calls.length = 0;
    head.release();
    expect(await writing).toBe('e2ee: locked');
    expect(server.calls).toEqual([]);
    expect(server.version()).toBe(before);
  });

  it('and forgets the keys of the Space it went to: nothing goes in until it is opened again', async () => {
    vault().lock();
    await vault().unlock('p');
    expect(await write('1.txt')).toBe('e2ee: no active workspace');
    await vault().openWorkspace(spaceId);
    expect(await write('1.txt')).toBe('done');
    expect(await readAsOwner()).toEqual(['1.txt: 1.txt']);
  });

  it('and leaves the unlock screen without the failure of that upload', async () => {
    const put = server.hold('putChunk');
    const upload = vault().uploadFiles([file('1.txt')]);
    await put.arrived;
    vault().lock();
    put.release();
    await upload;
    expect(vault()).toMatchObject({ status: 'locked', busy: false, error: null, entries: [], members: [], activeWorkspaceId: null });
  });
});

describe('removing a member while an upload runs', { timeout: 60_000 }, () => {
  it('the file on its way and the ones after it are sealed for the members who are left', async () => {
    const put = server.hold('putChunk');
    const upload = vault().uploadFiles([file('1.txt'), file('2.txt')]);
    await put.arrived;
    await removeBob();
    put.release();
    await upload;
    expect(vault().error).toBeNull();
    expect(await readAsOwner()).toEqual(['1.txt: 1.txt', '2.txt: 2.txt']);
    expect(await openedByBob()).toEqual([]);
  });

  it('also when the Space was opened again in between', async () => {
    const put = server.hold('putChunk');
    const upload = vault().uploadFiles([file('1.txt'), file('2.txt')]);
    await put.arrived;
    await vault().openWorkspace(spaceId);
    await removeBob();
    put.release();
    await upload;
    expect(vault().error).toBeNull();
    expect(await readAsOwner()).toEqual(['1.txt: 1.txt', '2.txt: 2.txt']);
    expect(await openedByBob()).toEqual([]);
  });

  it('also when the file was sealed just before the removal', async () => {
    const put = server.hold('putChunk');
    const upload = vault().uploadFiles([file('1.txt')]);
    await put.arrived;
    const head = server.hold('getHead');
    put.release();
    await head.arrived; // sealed, and about to be added to the folder
    const removal = removeBob();
    head.release();
    await Promise.all([upload, removal]);
    expect(vault().error).toBeNull();
    expect(await readAsOwner()).toEqual(['1.txt: 1.txt']);
    expect(await openedByBob()).toEqual([]);
  });

  it.each(['once', 'twice'])('also when the server has removed the member and its answer is still on the way (asked %s)', async (often) => {
    const rotated = server.hold('rotate', true);
    const removal = removeBob();
    await rotated.arrived;
    const again = often === 'twice' ? removeBob() : undefined;
    const upload = vault().uploadFiles([file('1.txt')]);
    // Give the upload every chance to finish before the answer is in.
    await Promise.race([upload, new Promise((r) => setTimeout(r, 1500))]);
    rotated.release();
    await Promise.all([removal, again, upload]);
    expect(vault().error).toBeNull();
    expect(await readAsOwner()).toEqual(['1.txt: 1.txt']);
    expect(await openedByBob()).toEqual([]);
  });

  it('and also when that answer never arrives: the new key is looked up', async () => {
    const rotated = server.hold('rotate', true);
    const removal = removeBob();
    await rotated.arrived;
    const upload = vault().uploadFiles([file('1.txt')]);
    rotated.lose();
    await Promise.all([removal, upload]);
    expect(await readAsOwner()).toEqual(['1.txt: 1.txt']);
    expect(await openedByBob()).toEqual([]);
  });

  it.each([
    'a file', 'a file into an empty folder', 'a new name',
    'an album folder', 'an album folder in an empty one', 'an album file', 'an album file written over', 'an album deletion',
  ])('and so is every change after the member was removed on another device (%s)', async (what) => {
    const album = vault().engine.albumOps!('me');
    const id = await album.upload('', 'index.json', new Uint8Array([1]));
    const [{ contentRef }] = await album.list('');
    await removeBobElsewhere();
    const bytes = new Uint8Array([2]);
    const change: Record<string, () => Promise<unknown>> = {
      'a file': () => vault().engine.uploadFile('', '1.txt', bytes),
      'a file into an empty folder': () => vault().engine.uploadFile('f1', '1.txt', bytes),
      'a new name': () => vault().engine.renameWorkspace('Renamed'),
      'an album folder': () => album.ensureFolder('', 'f1', 'Folder'),
      'an album folder in an empty one': () => album.ensureFolder('f1', 'f2', 'Folder'),
      'an album file': () => album.upload('f1', 'more.json', bytes),
      'an album file written over': () => album.update('', id, bytes, contentRef),
      'an album deletion': () => album.remove('', id),
    };
    const before = server.version();
    expect(await outcome(change[what]())).toBe('done');
    expect(server.version()).toBe(before + 1);
    for (const folderId of server.folderIds()) {
      expect([folderId, await openedByBob(folderId)]).toEqual([folderId, []]);
      if (folderId !== 'root') await readAsOwner(folderId);
    }
    // And the Space goes on as before: the next member can be removed as well.
    expect(await vault().engine.readWorkspaceName()).toBe(what === 'a new name' ? 'Renamed' : 'Work');
    expect(await outcome(vault().engine.inviteMember('bob@example.com'))).toBe('done');
    expect(await outcome(vault().engine.revokeMember('bob', memberOf('bob', bob).ed25519Pub))).toBe('done');
  });

  it('and opening the Space again during the removal does not bring the old key back', async () => {
    const rotate = server.hold('rotate');
    const removal = removeBob();
    await rotate.arrived;
    // Everything this opening reads is from before the removal, and it is done after it.
    const logRead = vi.spyOn(wired.api as ApiClient, 'getMembershipLog');
    let late!: () => void;
    const log = await (wired.api as ApiClient).getMembershipLog(spaceId);
    logRead.mockImplementationOnce(() => new Promise((r) => { late = () => r(log); }));
    const reopened = vault().openWorkspace(spaceId);
    await vi.waitFor(() => expect(late).toBeTypeOf('function'));
    rotate.release();
    await removal;
    late();
    await reopened;
    await vault().uploadFiles([file('1.txt')]);
    expect(vault().error).toBeNull();
    expect(await readAsOwner()).toEqual(['1.txt: 1.txt']);
    expect(await openedByBob()).toEqual([]);
  });
});

describe('opening the Space again while an upload runs', { timeout: 60_000 }, () => {
  it('neither that upload nor a second one gets in the way of the other', async () => {
    const put = server.hold('putChunk');
    const first = vault().uploadFiles([file('1.txt'), file('2.txt')]);
    await put.arrived;
    await vault().openWorkspace(spaceId);
    await vault().uploadFiles([file('3.txt'), file('4.txt'), file('5.txt')]);
    put.release();
    await first;
    expect(vault().error).toBeNull();
    expect(vault().entries.map((e) => e.name).sort()).toEqual(['1.txt', '2.txt', '3.txt', '4.txt', '5.txt']);
    expect(await readAsOwner()).toHaveLength(5);
  });

  it('and the file on its way is not sealed again for it: the key is the same', async () => {
    const put = server.hold('putChunk');
    const writing = write('1.txt');
    await put.arrived;
    await vault().engine.openWorkspace(spaceId, true);
    server.calls.length = 0;
    put.release();
    expect(await writing).toBe('done');
    expect(server.calls).toEqual(['getHead', 'commit']);
  });
});

describe('the top of a Space, where the phone keeps its files in a folder of another name', { timeout: 60_000 }, () => {
  /** As the phone app writes: into the folder called `root`. */
  async function fromPhone(name: string, text = name) {
    const api = server.apiFor('owner');
    const ws = await client.openWorkspace(api, owner, spaceId, { selfFounded: true });
    await client.uploadFile({ api, transport: server.transport, session: owner, ws }, 'root', name, new TextEncoder().encode(text));
  }
  const listed = async (folderId?: string) => {
    await vault().refreshFolder(folderId);
    expect(vault().error).toBeNull();
    return vault().entries;
  };
  /** What pressing Download on a row saves. */
  async function saved(entry: { id: string; name: string; folderId?: string }) {
    let text: string | null = null;
    useE2ee.setState({ saver: (_name: string, bytes: Uint8Array) => { text = new TextDecoder().decode(bytes); } });
    await vault().downloadEntry(entry.id, entry.name, entry.folderId);
    return text;
  }

  it('shows the files of both, once each, and opens every one of them', async () => {
    await fromPhone('phone.txt');
    await vault().uploadFiles([file('web.txt')]);
    const entries = await listed();
    expect(entries.map((e) => e.name).sort()).toEqual(['phone.txt', 'web.txt']);
    for (const e of entries) expect(await saved(e)).toBe(e.name);
  });

  it('tells two files of one name apart', async () => {
    await fromPhone('same.txt', 'the phone one');
    await vault().uploadFiles([file('same.txt', 'the web one')]);
    const texts: (string | null)[] = [];
    for (const e of await listed()) texts.push(await saved(e));
    expect(texts.sort()).toEqual(['the phone one', 'the web one']);
  });

  it('asks the server no more often than for one folder, and an upload stays where this app puts it', async () => {
    await fromPhone('phone.txt');
    await vault().uploadFiles([file('web.txt')]);
    expect(await readAsOwner('')).toEqual(['web.txt: web.txt']);
    expect(await readAsOwner('root')).toEqual(['phone.txt: phone.txt']);
    server.calls.length = 0;
    await listed();
    expect(server.calls).toEqual(['getHead']);
  });

  it('keeps the hidden album folder hidden, and other folders to themselves', async () => {
    const put = (parent: string, id: string, name: string) => client.commitFolderOps(server.apiFor('owner'), owner, ws, parent, [
      { type: 'put', entry: { id, name, kind: 'folder', contentRef: '', meta: {}, writerId: 'self', timestamp: 1 } },
    ]);
    const ws = await client.openWorkspace(server.apiFor('owner'), owner, spaceId, { selfFounded: true });
    await put('root', 'album-sys', '.album');
    await put('root', 'f-1', 'Trip');
    await fromPhone('phone.txt');
    expect((await listed()).map((e) => e.name).sort()).toEqual(['Trip', 'phone.txt']);
    expect(await listed('f-1')).toEqual([]);
  });

  it('also after a member was removed on another device', async () => {
    await fromPhone('phone.txt');
    await vault().uploadFiles([file('web.txt')]);
    await removeBobElsewhere();
    const entries = await listed();
    expect(entries.map((e) => e.name).sort()).toEqual(['phone.txt', 'web.txt']);
    for (const e of entries) expect(await saved(e)).toBe(e.name);
  });
});
