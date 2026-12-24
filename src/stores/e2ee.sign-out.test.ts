import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { KnownWorkspace } from './e2ee';

/**
 * What a sign-out leaves of the Vault in this browser, for the next account
 * and for the same person. The store, its real engine and the real clean-up
 * of the sign-out run here; only the encryption library's calls are faked.
 */
const lib = vi.hoisted(() => ({
  loaded: false,
  names: {} as Record<string, string | null>,
  holdName: null as null | { reached: () => void; go: Promise<void> },
  holdMake: null as null | { reached: () => void; go: Promise<void> },
  mine: [] as { workspaceId: string; globalWorkspaceId: string | null; createdByMe: boolean }[],
  opened: [] as [string, boolean][],
}));
vi.mock('@dosya-dev/e2ee-client', async (orig) => {
  lib.loaded = true;
  return {
    ...(await orig<Record<string, unknown>>()),
    unlock: async () => ({ kek: new Uint8Array(1), identity: { ed25519: { publicKey: new Uint8Array(32) } } }),
    createWorkspace: async (_a: unknown, _s: unknown, id: string) => {
      if (lib.holdMake) { lib.holdMake.reached(); await lib.holdMake.go; }
      return { workspaceId: id };
    },
    openWorkspace: async (_a: unknown, _s: unknown, id: string, opts: { selfFounded: boolean }) => {
      lib.opened.push([id, opts.selfFounded]);
      return { workspaceId: id };
    },
    readWorkspaceName: async (_a: unknown, _s: unknown, ws: { workspaceId: string }) => {
      if (lib.holdName) { lib.holdName.reached(); await lib.holdName.go; }
      return lib.names[ws.workspaceId] ?? null;
    },
    openHeadSnapshot: async () => ({ folder: async () => new Map() }),
    uploadFile: async () => { await new Promise(() => {}); },
  };
});
vi.mock('@/lib/e2ee/client', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  buildE2eeClient: () => ({
    api: { listMyWorkspaces: async () => lib.mine, putWorkspaceScope: async () => {}, getUserKeys: async () => ({}) },
    transport: {},
  }),
}));
vi.mock('@/lib/upload-runner', () => ({ cancelAll: () => {} }));
vi.mock('@/lib/personas-device/wipe', () => ({ wipePersonasDevice: async () => {} }));

const NAMES = ['Divorce', 'Notes on Ada'];
const kept = (): string => Object.values({ ...localStorage }).join('\n');
/** Every one of the names that is still somewhere in this browser. */
const readable = (more = '') => NAMES.filter((n) => (kept() + more).includes(n));

const LIST: KnownWorkspace[] = [
  { id: 'A', name: 'Divorce', selfFounded: true, globalWorkspaceId: 'gw-1', shared: false, stub: false },
  { id: 'T', name: 'Notes on Ada', selfFounded: false, globalWorkspaceId: 'gw-9', shared: true, stub: false },
];
const flush = async () => { for (let i = 0; i < 60; i++) await Promise.resolve(); };
function gate() {
  let reached!: () => void;
  let release!: () => void;
  const arrived = new Promise<void>((r) => { reached = r; });
  const go = new Promise<void>((r) => { release = r; });
  return { reached, go, arrived, release };
}
const answers = (status: number, body: unknown) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })));

/** A page load: what the modules held in memory is gone, what the browser stores is not. */
async function load(user: string | null) {
  vi.resetModules();
  lib.loaded = false;
  const { useSession } = await import('./session');
  if (user) useSession.setState({ user: { id: user } as never });
  const { clearClientSession } = await import('@/lib/logout');
  return { useSession, clearClientSession, openVault: async () => (await import('./e2ee')).useE2ee };
}
/** What an earlier visit of `owner` left; without one, a visit from before the list said whose it is. */
const leave = (owner?: string) => localStorage.setItem('dosya_e2ee', JSON.stringify({ state: { workspaces: LIST, ...(owner ? { ownerUserId: owner } : {}) }, version: 0 }));

beforeEach(() => {
  localStorage.clear();
  Object.assign(lib, { names: { A: 'Divorce', T: 'Notes on Ada' }, holdName: null, holdMake: null, mine: [], opened: [] });
  answers(200, { ok: true });
});
afterEach(() => vi.unstubAllGlobals());

describe('signing out', () => {
  it('takes the names of the Spaces out of this browser, and locks the Vault', async () => {
    leave('ada');
    const { clearClientSession, openVault } = await load('ada');
    const vault = await openVault();
    await vault.getState().unlock('p');
    await vault.getState().openWorkspace('A');
    await flush();
    expect(readable()).toEqual(NAMES);
    await clearClientSession();
    expect(readable(JSON.stringify(vault.getState()))).toEqual([]);
    expect(vault.getState()).toMatchObject({ status: 'locked', activeWorkspaceId: null, entries: [], members: [], sending: {} });
  });

  it('also when the Vault was not opened since the page was loaded, and does not load it for that', async () => {
    for (const owner of ['ada', undefined]) {
      leave(owner);
      const { clearClientSession } = await load('ada');
      await clearClientSession();
      expect(readable()).toEqual([]);
      expect(lib.loaded).toBe(false);
    }
  });

  it('and no name comes back with an answer that was still on its way', async () => {
    leave('ada');
    lib.mine = [{ workspaceId: 'N', globalWorkspaceId: 'gw-1', createdByMe: true }];
    lib.names = { N: 'Notes on Ada' };
    const { clearClientSession, openVault } = await load('ada');
    const vault = await openVault();
    await vault.getState().unlock('p');
    const name = (lib.holdName = gate());
    const make = (lib.holdMake = gate());
    await vault.getState().refreshMyWorkspaces();
    const making = vault.getState().createWorkspace('Divorce');
    await Promise.all([name.arrived, make.arrived]);
    await clearClientSession();
    name.release();
    make.release();
    await making;
    await flush();
    expect(readable()).toEqual([]);
  });

  it('does the same when the session ends by itself', async () => {
    leave('ada');
    const { useSession } = await load('ada');
    answers(401, { error: 'Not authenticated' });
    await useSession.getState().fetchMe();
    expect(readable()).toEqual([]);

    leave('ada');
    const { useSession: session, openVault } = await load('ada');
    const vault = await openVault();
    await vault.getState().unlock('p');
    await session.getState().fetchMe();
    expect(readable(JSON.stringify(vault.getState()))).toEqual([]);
    expect(vault.getState().status).toBe('locked');
  });

  it('and when that is noticed on the login page, before anybody signs in', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    for (const [status, left] of [[200, NAMES], [502, NAMES], [401, []]] as const) {
      leave('ada');
      await load(null);
      const { useSessionAccount } = await import('@/hooks/use-session-probe');
      answers(status, { ok: status === 200, user: { id: 'ada' } });
      const root = createRoot(document.createElement('div'));
      const Page = () => createElement('p', null, useSessionAccount().status);
      await act(async () => { root.render(createElement(Page)); });
      await act(flush);
      expect([status, readable()]).toEqual([status, left]);
      act(() => root.unmount());
    }
  });

  it('but not when the server cannot be asked', async () => {
    leave('ada');
    const { useSession } = await load('ada');
    answers(502, 'gateway');
    await useSession.getState().fetchMe();
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
    await useSession.getState().fetchMe().catch(() => {});
    expect(readable()).toEqual(NAMES);
  });

  it('leaves a browser that cannot store anything, or holds something unreadable, signed out all the same', async () => {
    localStorage.setItem('dosya_e2ee', '{"state":{"workspaces":[{"id":"A","name":"Divorce"');
    const { clearClientSession } = await load('ada');
    await clearClientSession();
    expect(readable()).toEqual([]);
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    await clearClientSession();
    get.mockRestore();
  });
});

describe('the same person, signed in again', () => {
  it('finds their Spaces, is still known as the one who made them, and reads their names in the Spaces', async () => {
    leave('ada');
    await (await load('ada')).clearClientSession();
    const vault = await (await load('ada')).openVault();
    const { spaceLabel } = await import('./e2ee');
    expect(vault.getState().workspaces).toEqual([
      { id: 'A', name: 'Space', selfFounded: true, globalWorkspaceId: 'gw-1', shared: false, stub: true },
      { id: 'T', name: 'Shared Space', selfFounded: false, globalWorkspaceId: 'gw-9', shared: true, stub: true },
    ]);
    lib.mine = [{ workspaceId: 'A', globalWorkspaceId: 'gw-1', createdByMe: true }, { workspaceId: 'T', globalWorkspaceId: 'gw-9', createdByMe: false }];
    await vault.getState().unlock('p');
    await vault.getState().refreshMyWorkspaces();
    await vi.waitFor(() => expect(vault.getState().workspaces.map((w) => spaceLabel(w))).toEqual(NAMES));
    lib.opened = [];
    await vault.getState().openWorkspace('A');
    expect(lib.opened).toEqual([['A', true]]);
    // And this browser remembers them until the next sign-out.
    expect(readable()).toEqual(NAMES);
  });

  it('also without the page having been loaded in between', async () => {
    leave('ada');
    const { useSession, openVault } = await load('ada');
    const vault = await openVault();
    answers(401, {});
    await useSession.getState().fetchMe();
    answers(200, { ok: true, user: { id: 'ada' } });
    await useSession.getState().fetchMe();
    lib.mine = [];
    await vault.getState().unlock('p');
    await vault.getState().openWorkspace('A');
    await vi.waitFor(() => expect(readable()).toEqual(['Divorce']));
  });
});

describe('another account in the same browser', () => {
  it('starts with no Spaces but its own, whoever signed out before it or did not', async () => {
    for (const signOut of [true, false]) {
      leave('ada');
      if (signOut) await (await load('ada')).clearClientSession();
      const vault = await (await load('bob')).openVault();
      expect(vault.getState().workspaces).toEqual([]);
      expect(kept()).not.toContain('"A"');
      lib.mine = [{ workspaceId: 'B', globalWorkspaceId: 'gw-1', createdByMe: true }];
      await vault.getState().unlock('p');
      await vault.getState().refreshMyWorkspaces();
      expect(vault.getState().workspaces.map((w) => w.id)).toEqual(['B']);
    }
  });

  it('also when it signs in without the page being loaded again', async () => {
    leave('ada');
    const { useSession, openVault } = await load('ada');
    const vault = await openVault();
    await vault.getState().unlock('p');
    await vault.getState().openWorkspace('A');
    vault.setState({ recoveryKeyOnce: 'ab12' });
    const upload = vault.getState().uploadFiles([{ name: '1.txt', arrayBuffer: async () => new ArrayBuffer(1) } as unknown as File]);
    useSession.setState({ user: { id: 'bob' } as never });
    expect(vault.getState()).toMatchObject({ status: 'locked', workspaces: [], activeWorkspaceId: null, sending: {}, recoveryKeyOnce: null, hasIdentity: null });
    void upload;
  });
});

describe('a list from before it said whose it is', () => {
  it('belongs to whoever is signed in when it is first read', async () => {
    leave();
    const vault = await (await load('ada')).openVault();
    expect(vault.getState().workspaces).toEqual(LIST);
    const next = await (await load('bob')).openVault();
    expect(next.getState().workspaces).toEqual([]);
  });
});
