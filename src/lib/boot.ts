import type { ThemePref } from '@/lib/theme';
import { isThemeId, isMode, DEFAULT_THEME, DEFAULT_MODE } from '@/lib/themes';

// Set by welcome.tsx's finish() right before it navigates away, regardless of
// whether the PATCH that marks the tour complete actually succeeded. Read
// here so a sustained PATCH failure cannot trap a user ping-ponging between
// / and /welcome for the rest of the session - /api/me will keep reporting
// tour_completed:false, but this flag is the local escape hatch.
export const TOUR_DONE_KEY = 'dosya_tour_done';

// Dashboard boot sequence. Fires /api/me and /api/workspaces together instead
// of serially - on cold loads far from the D1 primary each round trip is
// expensive, and the workspaces answer is only *used* once /api/me confirms
// the session, so there is no reason to wait for one before starting the other.

interface MeResponseLike {
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}

interface WorkspacesResponse {
  ok: boolean;
  workspaces: { id: string }[];
}

export interface BootDeps {
  fetchMe: () => Promise<MeResponseLike>;
  fetchWorkspaces: () => Promise<WorkspacesResponse>;
  currentActiveId: string;
}

export interface BootResult {
  authed: boolean;
  redirect: '/login' | '/create-workspace' | '/welcome' | null;
  themePref: ThemePref | null;
  /** Non-null when the persisted selection is missing/stale and should heal to this id. */
  activeWorkspaceId: string | null;
  /** Non-null when /api/me answered 503 surface_disabled: the web app itself is switched off. */
  maintenance: { surface: string; message: string | null } | null;
}

const LOGGED_OUT: BootResult = { authed: false, redirect: '/login', themePref: null, activeWorkspaceId: null, maintenance: null };

// sessionStorage throws in some privacy modes (Safari private browsing with
// certain settings, third-party-storage lockdowns). A throw here must not
// break boot - falling back to "not done locally" just means the normal
// /api/me-driven redirect decides instead.
function tourDoneLocally(): boolean {
  try {
    return sessionStorage.getItem(TOUR_DONE_KEY) === '1';
  } catch {
    return false;
  }
}

export async function bootDashboard(deps: BootDeps): Promise<BootResult> {
  const mePromise = deps.fetchMe();
  // Start immediately and absorb failures here: if /api/me says logged-out,
  // this in-flight request is abandoned and must not surface as an unhandled
  // rejection. An authed user with a failing workspaces API passes through
  // rather than being locked out of the app.
  const workspacesPromise: Promise<WorkspacesResponse | null> = deps
    .fetchWorkspaces()
    .catch(() => null);

  let me: MeResponseLike;
  try {
    me = await mePromise;
  } catch {
    return LOGGED_OUT;
  }
  if (!me.ok) {
    if (me.status === 503) {
      try {
        const body = (await me.json()) as { code?: unknown; surface?: unknown; message?: unknown };
        if (body?.code === 'surface_disabled') {
          return {
            authed: false,
            redirect: null,
            themePref: null,
            activeWorkspaceId: null,
            maintenance: {
              surface: typeof body.surface === 'string' ? body.surface : 'web',
              message: typeof body.message === 'string' ? body.message : null,
            },
          };
        }
      } catch { /* not json */ }
    }
    return LOGGED_OUT;
  }

  let themePref: ThemePref | null = null;
  let tourCompleted = true;
  try {
    const data = (await me.json()) as {
      user?: { ui_theme?: unknown; ui_mode?: unknown; tour_completed?: unknown } | null;
    };
    if (data?.user) {
      themePref = {
        theme: isThemeId(data.user.ui_theme) ? data.user.ui_theme : DEFAULT_THEME,
        mode: isMode(data.user.ui_mode) ? data.user.ui_mode : DEFAULT_MODE,
      };
      // Absent means completed on purpose. apps/web and apps/api deploy
      // separately, so a web build can go live against an API that does not
      // send this field yet; defaulting the other way would redirect everyone
      // into a tour the API cannot mark finished.
      tourCompleted = data.user.tour_completed !== false;
    }
  } catch { /* body already consumed / not json */ }

  let healedWorkspaceId: string | null = null;
  const ws = await workspacesPromise;
  // `ok` alone is not enough: an answer with no list (Sentry DOSYA-WEB-J,
  // "s.workspaces is undefined", 2026-12-06) crashed boot with an unhandled
  // rejection. Without a list there is nothing to decide from, so it passes
  // through like a failed request does.
  if (ws?.ok && Array.isArray(ws.workspaces)) {
    if (ws.workspaces.length === 0) {
      // A user with no workspace has a real problem to fix; that beats a tour.
      return { authed: true, redirect: '/create-workspace', themePref, activeWorkspaceId: null, maintenance: null };
    }
    if (!ws.workspaces.some((w) => w.id === deps.currentActiveId)) {
      healedWorkspaceId = ws.workspaces[0].id;
    }
  }

  // /welcome is registered OUTSIDE DashboardLayout, so it never re-enters this
  // gate. That is what makes redirecting from here safe.
  if (!tourCompleted && !tourDoneLocally()) {
    return { authed: true, redirect: '/welcome', themePref, activeWorkspaceId: healedWorkspaceId, maintenance: null };
  }

  return { authed: true, redirect: null, themePref, activeWorkspaceId: healedWorkspaceId, maintenance: null };
}
