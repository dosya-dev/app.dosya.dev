import { API_BASE } from '@/api/client';

/**
 * A sign-out the server never heard about.
 *
 * Signing out wipes this browser's state and lands on /login whatever the
 * server said (lib/logout.ts explains why it cannot stay). But the session
 * cookie is httpOnly: only POST /api/auth/logout can end it. When that request
 * failed - the device was offline, or the API answered an error - the tab
 * looked signed out while the session lived on, and the next person to open
 * app.dosya.dev on that browser was signed in as the one who had just left
 * (security report 2026-11-25).
 *
 * So a failed sign-out leaves a marker here, and the sign-out is finished the
 * first moment it can be: on the next page load, when the network returns, and
 * before anything asks GET /api/me who is signed in (stores/session.ts). The
 * marker holds no account detail, only the fact that a sign-out is owed.
 */
const KEY = 'dosya.pending-sign-out';

// localStorage throws in some privacy modes; a marker that cannot be written
// leaves the behaviour this module replaced, not a broken sign-out.
export function hasPendingSignOut(): boolean {
  try {
    return localStorage.getItem(KEY) !== null;
  } catch {
    return false;
  }
}

export function markPendingSignOut(): void {
  try {
    localStorage.setItem(KEY, String(Date.now()));
  } catch { /* see above */ }
}

/** Also called when a sign-in succeeds: the new session is not the one owed a sign-out. */
export function clearPendingSignOut(): void {
  try {
    localStorage.removeItem(KEY);
  } catch { /* see above */ }
}

/** POST /api/auth/logout. True only when the server confirmed it. */
export async function requestServerSignOut(): Promise<boolean> {
  try {
    const res = await fetch(`${API_BASE}/api/auth/logout`, {
      method: 'POST',
      credentials: 'include',
      // Lets the request outlive the redirect that follows a sign-out.
      keepalive: true,
    });
    return res.ok;
  } catch {
    return false;
  }
}

let finishing: Promise<void> | null = null;

/**
 * Finishes an owed sign-out, if there is one. Never rejects; the marker stays
 * when the server still cannot be reached. Concurrent callers share one request.
 */
export function finishPendingSignOut(): Promise<void> {
  if (!hasPendingSignOut()) return Promise.resolve();
  if (finishing) return finishing;
  finishing = requestServerSignOut()
    .then((ok) => {
      if (ok) clearPendingSignOut();
    })
    .finally(() => {
      finishing = null;
    });
  return finishing;
}

/** At app start: try now, and again whenever the network comes back. */
export function installPendingSignOutRetry(): void {
  void finishPendingSignOut();
  window.addEventListener('online', () => void finishPendingSignOut());
}
