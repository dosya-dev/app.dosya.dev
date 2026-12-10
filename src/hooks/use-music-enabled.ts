/**
 * Whether Music is open to this member in the active workspace: the admin
 * switched it on (`music_enabled`), the workspace is not end-to-end encrypted
 * (the server cannot read tags it cannot decrypt) and the role holds
 * `access_music`. The music routes answer 404 `music_not_enabled` otherwise,
 * so the Files bar row hides rather than leading to a dead page.
 *
 * Waits for the permission map, like the Album row, so a row never appears
 * and then vanishes.
 */
import { usePermissions } from '@/hooks/use-permissions';
import { useSession } from '@/stores/session';
import { useWorkspace } from '@/stores/workspace';

export type MusicStatus = 'loading' | 'on' | 'off' | 'error';

/**
 * "Not known yet" kept apart from off: a page shows its loading state instead
 * of saying Music is unavailable. 'error' is a permission map that failed to
 * load: we do not know, so a page offers a retry rather than claiming Music is
 * off.
 */
export function useMusicStatus(): MusicStatus {
  const wsId = useWorkspace((s) => s.activeId);
  const workspaces = useSession((s) => s.workspaces);
  const { can, isResolved, isError } = usePermissions();
  if (!workspaces || !wsId) return 'loading';
  const ws = workspaces.find((w) => w.id === wsId);
  if (!ws || ws.music_enabled !== 1 || ws.e2ee_mode) return 'off';
  if (isResolved) return can('access_music') ? 'on' : 'off';
  return isError ? 'error' : 'loading';
}

/** True only when Music is known to be on; loading and a failed permission load both hide the Files bar row. */
export function useMusicEnabled(): boolean {
  return useMusicStatus() === 'on';
}
