import { cancelAll } from './upload-runner';
import { useUploads } from '@/stores/uploads';
import { clearShareDefaultsCache } from './share-defaults';
import { clearAllRecents } from './search/recent';
import { broadcastLogout } from './session-expiry';
import { teardownPersonas } from './personas-device/teardown';
import { wipePersonasDevice } from './personas-device/wipe';
import { useSession } from '@/stores/session';
import { clearPendingSignOut, markPendingSignOut, requestServerSignOut } from './pending-sign-out';

// The last signed-in user this tab saw, so a session that expired (user already
// cleared by the 401) still has its personas key removed.
let lastUserId: string | null = useSession.getState().user?.id ?? null;
useSession.subscribe((s) => {
  if (s.user?.id) lastUserId = s.user.id;
});

/**
 * Logout with full client teardown, landing on `to`.
 *
 * Kills in-flight uploads and forgets this account's upload history BEFORE
 * leaving - localStorage survives the redirect, and the dock would rehydrate
 * the previous account's items for whoever logs in next. The redirect always
 * happens, even if the server call fails: the client state is already
 * destroyed, so staying logged-in-looking would be worse.
 *
 * A server call that fails is NOT forgotten, though. Only the server can end
 * the session (the cookie is httpOnly), so the request is tried twice and, if
 * it still has not been confirmed, a marker is left for pending-sign-out.ts to
 * finish the sign-out on the next load or when the network returns. Without
 * it a sign-out made offline left the session alive behind a login page.
 *
 * `to` is required, and deliberately so. Making it optional on
 * logoutAndRedirect instead would have been a quieter change and a worse one:
 * that function is passed by reference as a click handler (MaintenanceScreen's
 * `onSignOut`, create-workspace's footer button), React calls a handler with
 * the event, and `(to?: string) => …` is assignable to `() => void` - so the
 * event would have arrived as the destination with nothing to catch it.
 */
export async function logoutAndRedirectTo(to: string): Promise<void> {
  const wiped = clearClientSession();
  if ((await requestServerSignOut()) || (await requestServerSignOut())) clearPendingSignOut();
  else markPendingSignOut();
  await wiped;
  // After the server call, so the other tabs' /api/me check sees the cookie gone.
  broadcastLogout();
  window.location.href = to;
}

/**
 * The client half of a logout: everything this account left in the tab.
 * Also run when another tab's logout (or an expired session) sends this tab
 * to /login, where the server half has already happened.
 */
export function clearClientSession(): Promise<void> {
  cancelAll();
  useUploads.getState().reset();
  // Per-account memos must not outlive the account: the next person to sign in
  // on this browser may be a member of the same workspace with a different
  // answer, or of no workspace at all.
  clearShareDefaultsCache();
  clearAllRecents();
  // On-device Personas: read loops, the reader worker and the photo listing
  // cache stop first, then the user's cached personas key and sealed snapshots
  // are removed from this browser's IndexedDB. The caller waits on the returned
  // promise (it never rejects) before leaving the page.
  const userId = useSession.getState().user?.id ?? lastUserId;
  teardownPersonas();
  return wipePersonasDevice(userId);
}

/** Logout, landing on the login page. The default for every signed-in surface. */
export function logoutAndRedirect(): Promise<void> {
  return logoutAndRedirectTo('/login');
}
