/**
 * The open Space's album store (B3), one per Space open, plus the teardown
 * that runs on Space switch and on lock: thumbnail blob URLs are revoked,
 * the album queries are dropped from the in-memory query cache, and any
 * running backfill is told to stop. Nothing here is ever persisted.
 */
import { useE2ee } from '@/stores/e2ee';
import { useSession } from '@/stores/session';
import { createVaultAlbumStore, type VaultAlbumStore, type VaultFileOps } from './store.generated';

export interface VaultAlbumContext {
  spaceId: string;
  ops: VaultFileOps;
  store: VaultAlbumStore;
}

let current: { key: string; engine: unknown; ctx: VaultAlbumContext } | null = null;
const closeListeners = new Set<() => void>();

/** The open Space's store, or null while locked, with no Space open, or with an engine that has no album calls. */
export function vaultAlbumContext(): VaultAlbumContext | null {
  const s = useE2ee.getState();
  const spaceId = s.status === 'unlocked' ? s.activeWorkspaceId : null;
  const me = useSession.getState().user?.id ?? '';
  if (!spaceId || !s.engine.albumOps) return null;
  const key = `${spaceId}\u0000${me}`;
  if (current && current.key === key && current.engine === s.engine) return current.ctx;
  let ops: VaultFileOps;
  try {
    ops = s.engine.albumOps(me);
  } catch {
    return null;
  }
  const store = createVaultAlbumStore(ops, { now: () => Date.now(), newId: () => crypto.randomUUID() });
  current = { key, engine: s.engine, ctx: { spaceId, ops, store } };
  return current.ctx;
}

/** Runs `fn` whenever the open Space changes or the Vault locks. Returns the unsubscribe. */
export function onVaultSpaceClosed(fn: () => void): () => void {
  closeListeners.add(fn);
  return () => closeListeners.delete(fn);
}

function closeSpace() {
  current = null;
  for (const fn of [...closeListeners]) {
    try {
      fn();
    } catch {
      // one listener never stops the others
    }
  }
}

useE2ee.subscribe((s, prev) => {
  if (s.activeWorkspaceId !== prev.activeWorkspaceId || (s.status !== prev.status && s.status !== 'unlocked') || s.engine !== prev.engine) closeSpace();
});
