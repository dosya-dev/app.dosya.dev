/**
 * Whether Album runs inside a Vault Space (B3). It follows the Space's scope
 * workspace - the storage workspace the Space was made in - not the workspace
 * that happens to be active: Album must be switched on there (`album_enabled`)
 * and Album in Vault too (`album_vault_enabled`), and the caller must belong
 * to it. An unscoped (legacy) Space is off.
 *
 * Neither `e2ee_mode` nor `access_album` is checked: Spaces live in ordinary
 * workspaces, and Vault has no role gate.
 */
import { useE2ee, type KnownWorkspace } from '@/stores/e2ee';
import { useSession, type SessionWorkspace } from '@/stores/session';

export function albumVaultEnabledFor(
  space: Pick<KnownWorkspace, 'globalWorkspaceId'> | null | undefined,
  workspaces: readonly Pick<SessionWorkspace, 'id' | 'album_enabled' | 'album_vault_enabled'>[] | null | undefined,
): boolean {
  const scope = space?.globalWorkspaceId;
  if (!scope || !workspaces) return false;
  const ws = workspaces.find((w) => w.id === scope);
  return !!ws && ws.album_enabled === 1 && ws.album_vault_enabled === 1;
}

/** The answer for the Space open right now. */
export function useAlbumVaultEnabled(): boolean {
  const space = useE2ee((s) => s.workspaces.find((w) => w.id === s.activeWorkspaceId) ?? null);
  const workspaces = useSession((s) => s.workspaces);
  return albumVaultEnabledFor(space, workspaces);
}
