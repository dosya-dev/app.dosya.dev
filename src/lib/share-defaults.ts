/**
 * The share modal's memo of each workspace's default link expiry.
 *
 * A round trip per share was wasteful for a value an admin changes about
 * never, but a cache with no way to drop it is its own bug: the admin who
 * changes the default keeps sharing with the old pre-fill until they reload,
 * and the next account to sign in on this browser inherits an answer that was
 * never theirs. So it lives here rather than inside the modal, where the
 * settings save path and logout can both reach it.
 */
interface ShareDefault { days: number | null; maxDays?: number | null }

const cache = new Map<string, ShareDefault>();

/**
 * `days` is the workspace's default, or null for "no default" (the client
 * falls back to 7). `maxDays` is the longest a link may live there, null for
 * no limit; whoever did not read it leaves it out, and it stays unknown.
 */
export function rememberShareDefault(workspaceId: string, days: number | null, maxDays?: number | null): void {
  cache.set(workspaceId, { days, maxDays });
}

/** Null when nothing is remembered for this workspace - distinct from a remembered `null`. */
export function readShareDefault(workspaceId: string): ShareDefault | null {
  return cache.get(workspaceId) ?? null;
}

export function clearShareDefaultsCache(): void {
  cache.clear();
}
