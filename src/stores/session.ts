import { create } from 'zustand';
import { api, API_BASE, BACKGROUND_HEADERS } from '@/api/client';
import { onMaintenance, type MaintenanceInfo } from '@/lib/maintenance-signal';
import { retryAfterOf } from '@/lib/request-limit';
import { setSentryUser } from '@/lib/sentry';
import { finishPendingSignOut, hasPendingSignOut } from '@/lib/pending-sign-out';
import { draftStorage, dropDraftsOfOthers } from '@/lib/text-drafts';
import { signOutOfVault } from '@/lib/vault-sign-out';

/**
 * The signed-in user and their workspace list, fetched once at boot.
 *
 * Before this store existed, the layout, the topbar and the deletion banner
 * each called GET /api/me on mount, and the layout and the sidebar each called
 * GET /api/workspaces - five requests for two answers, all racing the page's
 * own fetch on every cold load, against a D1 primary in Sydney. The boot gate
 * (lib/boot.ts) now fetches through this store, and every other consumer
 * reads what it already has.
 */
export interface SessionUser {
  id: string;
  name: string;
  email: string;
  avatar_url: string | null;
  /** Non-null while an account deletion is pending. */
  deletion_scheduled_for: number | null;
  ui_theme?: string;
  ui_mode?: string;
  /** The language saved to the account (notifications are written in it). Older API builds omit it. */
  preferred_language?: string;
  tour_completed?: boolean;
  /** Whether "Where did you hear about dosya?" is answered. Older API builds omit it. */
  heard_from_answered?: boolean;
  /** The effective (lapse-aware) plan, for the profile menu's chip. Older API builds omit it. */
  plan?: { id: string; name: string } | null;
  /** Family plan role (API 0401). Older API builds omit it. */
  family?: { role: 'none' | 'payer' | 'member' } | null;
  /** Feature gates the API turns on per account. Older API builds omit it. */
  features?: { support_chat: boolean; feedback?: boolean; office_online?: boolean };
  /** False for an Apple or Google sign-in account that never set a password. */
  has_password?: boolean;
  /**
   * The workspace "Auto-logout after inactivity" this session is bound by, in
   * minutes (the smallest across workspaces where the user is not the owner),
   * or null when none applies. Older API builds omit it.
   */
  idle_timeout_minutes?: number | null;
}

export interface SessionWorkspace {
  id: string;
  name: string;
  slug: string;
  icon_initials: string;
  icon_color: string;
  icon_image_url: string | null;
  owner_id: string;
  role_id: string;
  /** Album switched on for this workspace (admin switch). Older API builds omit it. */
  album_enabled?: 0 | 1;
  /** Album search switched on for this workspace (admin switch). Older API builds omit it. */
  album_search_enabled?: 0 | 1;
  /** Album memories switched on for this workspace (admin switch). Older API builds omit it. */
  album_memories_enabled?: 0 | 1;
  /** Album share links switched on for this workspace (admin switch). Older API builds omit it. */
  album_links_enabled?: 0 | 1;
  /** Album in Vault Spaces switched on for this workspace (admin switch), read from a Space's scope workspace; absent on older servers. */
  album_vault_enabled?: 0 | 1;
  /** Music switched on for this workspace (admin switch). Older API builds omit it. */
  music_enabled?: 0 | 1;
  /** Non-zero for an end-to-end encrypted workspace, where Album never runs. */
  e2ee_mode?: number;
  // `total` is this workspace's own ceiling (its admin cap when one is set,
  // the owner's entitlement when not) and `free` is what will actually fit -
  // never `total - used`, which cannot see the sibling workspaces draining
  // the same account pool.
  storage?: {
    used: number;
    total: number;
    free?: number;
    cap_bytes?: number | null;
    account_limit_bytes?: number;
    account_used_bytes?: number;
  } | null;
}

export interface MeResponse { ok: boolean; user?: SessionUser | null }
export interface WorkspacesResponse { ok: boolean; workspaces: SessionWorkspace[] }

/**
 * What the boot gate reads off GET /api/me: the status, the Retry-After header
 * in seconds, and the body parsed exactly once. Shaped like the slice of a
 * Response bootDashboard consumes.
 */
export interface MeFetchResult {
  ok: boolean;
  status: number;
  retryAfter: number | null;
  json: () => Promise<unknown>;
}

interface SessionState {
  user: SessionUser | null;
  /**
   * Null until the first successful list. The sidebar fetches on its own only
   * in that state (the boot's list failed, or the sidebar is rendered without
   * the boot, as in tests), and goes on until there is one.
   */
  workspaces: SessionWorkspace[] | null;
  /**
   * Non-null while the web surface is switched off (a 503 surface_disabled
   * from either the boot gate's /api/me or any later API call). Set by
   * dashboard-layout from the boot result, or asynchronously by any api()
   * call via maintenance-signal.ts - a request made mid-session can discover
   * the outage before the next boot would.
   */
  maintenance: MaintenanceInfo | null;
  setMaintenance: (m: MaintenanceInfo | null) => void;
  /** GET /api/me, once. Stores the user on success, clears it on a 401. */
  fetchMe: () => Promise<MeFetchResult>;
  /**
   * GET /api/workspaces. Concurrent callers share one request. `background`: a
   * repeat, not the person opening the app (see BACKGROUND_HEADERS).
   */
  fetchWorkspaces: (background?: boolean) => Promise<WorkspacesResponse>;
}

let workspacesInFlight: Promise<WorkspacesResponse> | null = null;

export const useSession = create<SessionState>((set) => ({
  user: null,
  workspaces: null,
  maintenance: null,
  setMaintenance: (m) => set({ maintenance: m }),

  fetchMe: async () => {
    // A raw fetch rather than api(): the boot gate tells a 401 (signed out)
    // apart from a network failure by the response, and api() throws on both.
    //
    // A sign-out this browser still owes the server goes first: otherwise the
    // session it was meant to end answers this request as signed in.
    await finishPendingSignOut();
    const res = await fetch(`${API_BASE}/api/me`, { credentials: 'include' });
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    const me = body as MeResponse | null;
    // Still owed (the server keeps refusing the sign-out) and the session
    // answers: the person signed out, so this browser treats it as gone. A
    // new sign-in clears the marker.
    if (res.ok && hasPendingSignOut()) {
      set({ user: null });
      setSentryUser(null);
      signOutOfVault();
      return { ok: false, status: 401, retryAfter: null, json: async () => null };
    }
    // Crash reports carry the opaque account id (never the email or name);
    // a 401 clears it so a shared machine's next user is not tagged.
    if (res.ok && me?.ok && me.user) {
      set({ user: me.user });
      setSentryUser(me.user.id);
      // Unsaved editor text outlives a session that expired, for the person
      // who wrote it and nobody else.
      dropDraftsOfOthers(draftStorage(), me.user.id);
    } else if (res.status === 401) {
      set({ user: null });
      setSentryUser(null);
      // A session can run out while no tab is open: then this is the first to know.
      signOutOfVault();
    }
    return { ok: res.ok, status: res.status, retryAfter: retryAfterOf(res), json: async () => body };
  },

  fetchWorkspaces: (background = false) => {
    if (workspacesInFlight) return workspacesInFlight;
    const p = (async () => {
      try {
        const data = await api<WorkspacesResponse>('/api/workspaces', background ? { headers: BACKGROUND_HEADERS } : {});
        // Only a real list is stored: an `ok` answer without one would put
        // `undefined` where every reader expects null or an array (Sentry
        // DOSYA-WEB-J).
        if (data.ok && Array.isArray(data.workspaces)) set({ workspaces: data.workspaces });
        return data;
      } finally {
        workspacesInFlight = null;
      }
    })();
    workspacesInFlight = p;
    return p;
  },
}));

// Registered once, at module load, so api/client.ts can report a
// surface_disabled response without importing this store (see
// maintenance-signal.ts for why that import would be circular).
onMaintenance((m) => useSession.getState().setMaintenance(m));
