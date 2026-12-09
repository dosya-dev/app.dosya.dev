/** A Vault with one open Space whose album calls hit an in-memory fake (tests only). */
import { useE2ee, type E2eeEngine } from '@/stores/e2ee';
import { useSession } from '@/stores/session';
import { fakeSpace, type FakeSpace } from './fake-ops.test-helper';

export function fakeVaultEngine(spaces: Record<string, FakeSpace>, over: Partial<E2eeEngine> = {}): E2eeEngine {
  return {
    hasIdentity: async () => true, setup: async () => ({ recoveryKeyHex: '' }), unlock: async () => {}, lock: () => {},
    createWorkspace: async () => {}, readWorkspaceName: async () => null, readWorkspaceNameById: async () => null,
    renameWorkspace: async () => {}, setWorkspaceScope: async () => {}, openWorkspace: async () => {},
    listFolder: async () => [], uploadFile: async () => ({ fileId: 'f_new' }),
    downloadFile: async (folderId, id) => spaces[useE2ee.getState().activeWorkspaceId ?? '']?.download(folderId, id) ?? new Uint8Array(),
    listMembers: async () => [], inviteMember: async () => {}, revokeMember: async () => {}, listMyWorkspaces: async () => [],
    unlockWithRecoveryKey: async () => {}, destroyIdentity: async () => {},
    albumOps: () => {
      const s = spaces[useE2ee.getState().activeWorkspaceId ?? ''];
      if (!s) throw new Error('no space');
      return s;
    },
    ...over,
  };
}

/** Unlock with Spaces sp1 and sp2 (both scoped to gw1), sp1 open, Album in Vault `flag`. */
export function openVault(opts: { flag?: boolean; spaces?: Record<string, FakeSpace>; engine?: Partial<E2eeEngine> } = {}) {
  const spaces = opts.spaces ?? { sp1: fakeSpace(), sp2: fakeSpace() };
  useSession.setState({
    user: { id: 'u1' } as never,
    workspaces: [{ id: 'gw1', album_enabled: 1, album_vault_enabled: opts.flag === false ? 0 : 1 } as never],
  });
  useE2ee.getState().__setEngine(fakeVaultEngine(spaces, opts.engine));
  useE2ee.setState({
    status: 'unlocked',
    activeWorkspaceId: 'sp1',
    entries: [],
    workspaces: [
      { id: 'sp1', name: 'One', selfFounded: true, shared: false, globalWorkspaceId: 'gw1' },
      { id: 'sp2', name: 'Two', selfFounded: true, shared: false, globalWorkspaceId: 'gw1' },
    ],
  });
  return spaces;
}
