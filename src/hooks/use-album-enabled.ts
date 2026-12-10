/**
 * Whether Album is open to this member in the active workspace: the admin
 * switched it on (`album_enabled`), the workspace is not end-to-end encrypted
 * (the server cannot read photos it cannot decrypt), and the role holds
 * `access_album`. The album routes answer 404 `album_not_enabled` otherwise,
 * so the Files bar row hides rather than leading to a dead page.
 *
 * Waits for the permission map (like the Personas row): a row that appears
 * and then vanishes for a role without the permission reads as a bug.
 */
import { usePermissions } from '@/hooks/use-permissions';
import { useSession } from '@/stores/session';
import { useWorkspace } from '@/stores/workspace';

export type AlbumStatus = 'loading' | 'on' | 'off' | 'error';

/**
 * The same answer with "not known yet" kept apart: while the workspace list
 * or the permission map is still loading this is `loading`, so a page can
 * show its loading state instead of saying Album is not available. A
 * permission map that failed to load is `error`: nobody knows yet whether
 * Album is open, so a page shows an error with Try again rather than "not
 * available". The boolean hooks below still read it as not open.
 */
export function useAlbumStatus(): AlbumStatus {
  const wsId = useWorkspace((s) => s.activeId);
  const workspaces = useSession((s) => s.workspaces);
  const { can, isResolved, isError } = usePermissions();
  if (!workspaces || !wsId) return 'loading';
  const ws = workspaces.find((w) => w.id === wsId);
  if (!ws || ws.album_enabled !== 1 || ws.e2ee_mode) return 'off';
  if (isResolved) return can('access_album') ? 'on' : 'off';
  return isError ? 'error' : 'loading';
}

export function useAlbumEnabled(): boolean {
  return useAlbumStatus() === 'on';
}

/**
 * Whether search inside Album > Photos is open: Album is on for this member
 * and the admin also switched on `album_search_enabled` for the workspace.
 * The search routes answer 404 `album_search_not_enabled` otherwise.
 */
export function useAlbumSearchEnabled(): boolean {
  const on = useAlbumEnabled();
  const wsId = useWorkspace((s) => s.activeId);
  const workspaces = useSession((s) => s.workspaces);
  return on && workspaces?.find((w) => w.id === wsId)?.album_search_enabled === 1;
}

/**
 * Whether Memories show on Album > Photos: Album is on for this member and
 * the admin also switched on `album_memories_enabled` for the workspace. The
 * Memories routes answer 404 `album_memories_not_enabled` otherwise.
 */
export function useAlbumMemoriesEnabled(): boolean {
  const on = useAlbumEnabled();
  const wsId = useWorkspace((s) => s.activeId);
  const workspaces = useSession((s) => s.workspaces);
  return on && workspaces?.find((w) => w.id === wsId)?.album_memories_enabled === 1;
}

/**
 * Whether album share links are open: Album is on for this member and the
 * admin also switched on `album_links_enabled` for the workspace. The album
 * link routes answer 404 `album_links_not_enabled` otherwise. Who may create
 * or moderate is the page's question (album access and role permissions).
 */
export function useAlbumLinksEnabled(): boolean {
  const on = useAlbumEnabled();
  const wsId = useWorkspace((s) => s.activeId);
  const workspaces = useSession((s) => s.workspaces);
  return on && workspaces?.find((w) => w.id === wsId)?.album_links_enabled === 1;
}
