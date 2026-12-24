import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { bootDashboard, TOUR_DONE_KEY, type BootDeps, type BootResult } from './boot';
import { markPendingSignOut } from './pending-sign-out';

type MeBody = Record<string, unknown>;

const okRes = (body: MeBody) => ({ ok: true, status: 200, retryAfter: null, json: async () => body });
const failedRes = (status: number, retryAfter: number | null = null, body: MeBody = { ok: false }) =>
  ({ ok: false, status, retryAfter, json: async () => body });
const unauthorizedRes = () => failedRes(401, null, { error: 'Not authenticated' });
const nonJsonRes = () => ({ ok: true, status: 200, retryAfter: null, json: async () => { throw new SyntaxError('not json'); } });

const workspaces = (ids: string[]) => async () => ({ ok: true, workspaces: ids.map((id) => ({ id })) });

describe('bootDashboard', () => {
  test('starts the workspaces request before /api/me resolves', async () => {
    let workspacesStarted = false;
    let resolveMe!: (v: ReturnType<typeof okRes>) => void;
    const me = new Promise<ReturnType<typeof okRes>>((r) => { resolveMe = r; });

    const result = bootDashboard({
      fetchMe: () => me,
      fetchWorkspaces: () => {
        workspacesStarted = true;
        return Promise.resolve({ ok: true, workspaces: [{ id: 'ws1' }] });
      },
      currentActiveId: 'ws1',
    });

    expect(workspacesStarted).toBe(true);

    resolveMe(okRes({ ok: true, user: null }));
    await expect(result).resolves.toMatchObject({ authed: true });
  });

  test('unauthenticated user is sent to /login even if the workspaces request fails', async () => {
    const result = await bootDashboard({
      fetchMe: async () => unauthorizedRes(),
      fetchWorkspaces: () => Promise.reject(new Error('401')),
      currentActiveId: '',
    });
    expect(result).toEqual({ authed: false, redirect: '/login', themePref: null, activeWorkspaceId: null, maintenance: null });
  });

  // Sentry DOSYA-WEB-J: an ok answer with no list crashed boot with
  // "s.workspaces is undefined" as an unhandled rejection.
  test('an ok workspaces answer without a list passes through instead of throwing', async () => {
    const result = await bootDashboard({
      fetchMe: async () => okRes({ ok: true, user: null }),
      fetchWorkspaces: async () => ({ ok: true } as unknown as { ok: boolean; workspaces: { id: string }[] }),
      currentActiveId: 'ws1',
    });
    expect(result).toMatchObject({ authed: true, redirect: null, activeWorkspaceId: null });
  });

  test('valid saved theme preference is returned', async () => {
    const result = await bootDashboard({
      fetchMe: async () => okRes({ ok: true, user: { ui_theme: 'default', ui_mode: 'dark' } }),
      fetchWorkspaces: workspaces(['ws1']),
      currentActiveId: 'ws1',
    });
    expect(result.themePref).toEqual({ theme: 'default', mode: 'dark' });
  });

  test('unknown theme values fall back to defaults', async () => {
    const result = await bootDashboard({
      fetchMe: async () => okRes({ ok: true, user: { ui_theme: 'neon-zebra', ui_mode: 'blink' } }),
      fetchWorkspaces: workspaces(['ws1']),
      currentActiveId: 'ws1',
    });
    expect(result.themePref).toEqual({ theme: 'default', mode: 'system' });
  });

  test('non-JSON /api/me body still authenticates, without a theme pref', async () => {
    const result = await bootDashboard({
      fetchMe: async () => nonJsonRes(),
      fetchWorkspaces: workspaces(['ws1']),
      currentActiveId: 'ws1',
    });
    expect(result.authed).toBe(true);
    expect(result.themePref).toBeNull();
    expect(result.redirect).toBeNull();
  });

  test('a user with zero workspaces is sent to /create-workspace', async () => {
    const result = await bootDashboard({
      fetchMe: async () => okRes({ ok: true, user: null }),
      fetchWorkspaces: workspaces([]),
      currentActiveId: '',
    });
    expect(result.redirect).toBe('/create-workspace');
  });

  test('stale active workspace heals to the first workspace', async () => {
    const result = await bootDashboard({
      fetchMe: async () => okRes({ ok: true, user: null }),
      fetchWorkspaces: workspaces(['ws1', 'ws2']),
      currentActiveId: 'gone',
    });
    expect(result.activeWorkspaceId).toBe('ws1');
  });

  test('valid active workspace is left untouched', async () => {
    const result = await bootDashboard({
      fetchMe: async () => okRes({ ok: true, user: null }),
      fetchWorkspaces: workspaces(['ws1', 'ws2']),
      currentActiveId: 'ws2',
    });
    expect(result.activeWorkspaceId).toBeNull();
  });

  test('workspaces API failure does not lock an authed user out', async () => {
    const result = await bootDashboard({
      fetchMe: async () => okRes({ ok: true, user: null }),
      fetchWorkspaces: () => Promise.reject(new Error('500')),
      currentActiveId: 'ws1',
    });
    expect(result.authed).toBe(true);
    expect(result.redirect).toBeNull();
    expect(result.activeWorkspaceId).toBeNull();
  });

  test('workspaces ok:false response proceeds without healing', async () => {
    const result = await bootDashboard({
      fetchMe: async () => okRes({ ok: true, user: null }),
      fetchWorkspaces: async () => ({ ok: false, workspaces: [] }),
      currentActiveId: 'ws1',
    });
    expect(result.authed).toBe(true);
    expect(result.redirect).toBeNull();
    expect(result.activeWorkspaceId).toBeNull();
  });
});

describe('bootDashboard - maintenance', () => {
  test('a 503 with code surface_disabled becomes a maintenance boot, not logged-out', async () => {
    const res = await bootDashboard({
      fetchMe: async () => failedRes(503, null, { ok: false, code: 'surface_disabled', surface: 'web', message: 'brb' }),
      fetchWorkspaces: async () => ({ ok: true, workspaces: [] }),
      currentActiveId: '',
    });
    expect(res.authed).toBe(false);
    expect(res.redirect).toBeNull();
    expect(res.maintenance).toEqual({ surface: 'web', message: 'brb' });
  });
});

// Only a 401 says that nobody is signed in. Every other failure used to be
// taken for one, and a person with a good session landed on /login.
describe('bootDashboard - /api/me does not answer the question', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); localStorage.clear(); });

  type Me = Awaited<ReturnType<BootDeps['fetchMe']>>;
  const signedIn = () => okRes({ ok: true, user: null });
  const limited = (retryAfter: number | null) => failedRes(429, retryAfter, { ok: false, error: 'Too many requests' });
  const noAnswer = () => new TypeError('Failed to fetch');

  /**
   * Boots against an /api/me with these answers in turn, the last one
   * repeating. `asked` holds the seconds at which it was asked, `end` what
   * boot came to and when.
   */
  function boot(answers: (Me | Error)[], fetchWorkspaces: BootDeps['fetchWorkspaces'] = workspaces(['ws1'])) {
    const t0 = Date.now();
    const asked: number[] = [];
    const end: { result?: BootResult; at?: number } = {};
    void bootDashboard({
      fetchMe: async () => {
        asked.push((Date.now() - t0) / 1000);
        const answer = answers.length > 1 ? answers.shift()! : answers[0]!;
        if (answer instanceof Error) throw answer;
        return answer;
      },
      fetchWorkspaces,
      currentActiveId: 'ws1',
    }).then((result) => { end.result = result; end.at = (Date.now() - t0) / 1000; });
    return { asked, end };
  }
  const ten = 10_000;
  const tenMinutes = 600_000;
  const OPEN = { authed: true, redirect: null };
  const LOGIN = { authed: false, redirect: '/login', maintenance: null };

  test('waits at the request limit for as long as the server says, then opens the app', async () => {
    const { asked, end } = boot([limited(42), signedIn()]);
    await vi.advanceTimersByTimeAsync(41_999);
    expect(end).toEqual({});
    await vi.advanceTimersByTimeAsync(1);
    expect(asked).toEqual([0, 42]);
    expect(end).toMatchObject({ result: OPEN, at: 42 });
  });

  // The minute slides: right at its end there may be no room yet, and the
  // answer then names a whole minute more.
  test('a second refusal costs five seconds, not another minute', async () => {
    const { asked, end } = boot([limited(42), limited(60), limited(60), signedIn()]);
    await vi.advanceTimersByTimeAsync(tenMinutes);
    expect(asked).toEqual([0, 42, 47, 52]);
    expect(end.result).toMatchObject(OPEN);
  });

  test('a limit that does not end leads to /login after a minute and a half', async () => {
    const { asked, end } = boot([limited(60)]);
    await vi.advanceTimersByTimeAsync(tenMinutes);
    expect(asked).toEqual([0, 60, 65, 70, 75, 80, 85, 90]);
    expect(end).toMatchObject({ result: LOGIN, at: 90 });
  });

  test('is not in a hurry when the server says at once', async () => {
    const { asked } = boot([limited(0)]);
    await vi.advanceTimersByTimeAsync(12_000);
    expect(asked).toEqual([0, 1, 6, 11]);
  });

  test.each([
    ['a 500', failedRes(500)],
    ['a 502', failedRes(502)],
    ['a 503 that is not the switched-off app', failedRes(503)],
    ['no answer', noAnswer()],
  ])('asks again after %s', async (_name, failure) => {
    const { asked, end } = boot([failure, signedIn()]);
    await vi.advanceTimersByTimeAsync(ten);
    expect(asked).toEqual([0, 1]);
    expect(end).toMatchObject({ result: OPEN, at: 1 });
  });

  test('no answer three times: the fourth try opens the app', async () => {
    const { asked, end } = boot([noAnswer(), noAnswer(), noAnswer(), signedIn()]);
    await vi.advanceTimersByTimeAsync(ten);
    expect(asked).toEqual([0, 1, 4, 10]);
    expect(end).toMatchObject({ result: OPEN, at: 10 });
  });

  test.each([
    ['a server that stays broken', failedRes(503)],
    ['a line that stays dead', noAnswer()],
  ])('%s leads to /login after ten seconds', async (_name, failure) => {
    const { asked, end } = boot([failure]);
    await vi.advanceTimersByTimeAsync(tenMinutes);
    expect(asked).toEqual([0, 1, 4, 10]);
    expect(end).toMatchObject({ result: LOGIN, at: 10 });
  });

  test.each([
    ['a 401', unauthorizedRes()],
    ['a 403', failedRes(403)],
    ['a 429 that does not say when to come back', limited(null)],
    ['a 429 that lasts longer than a minute', limited(61)],
  ])('%s leads to /login at once', async (_name, answer) => {
    const { asked, end } = boot([answer]);
    await vi.advanceTimersByTimeAsync(0);
    expect(end).toMatchObject({ result: LOGIN, at: 0 });
    expect(asked).toEqual([0]);
    expect(vi.getTimerCount()).toBe(0);
  });

  test('a 401 is believed at once after a wait too', async () => {
    const { asked, end } = boot([failedRes(500), unauthorizedRes()]);
    await vi.advanceTimersByTimeAsync(ten);
    expect(asked).toEqual([0, 1]);
    expect(end).toMatchObject({ result: LOGIN, at: 1 });
  });

  test('so is the app being switched off, at once and after a wait', async () => {
    const off = () => failedRes(503, null, { code: 'surface_disabled', surface: 'web', message: 'brb' });
    const maintenance = { surface: 'web', message: 'brb' };
    const now = boot([off()]);
    const later = boot([noAnswer(), off()]);
    await vi.advanceTimersByTimeAsync(ten);
    expect(now.end).toMatchObject({ result: { redirect: null, maintenance }, at: 0 });
    expect(later.end).toMatchObject({ result: { redirect: null, maintenance }, at: 1 });
  });

  // No answer could open the app then: the person signed out.
  test('does not wait while a sign-out is owed to the server', async () => {
    markPendingSignOut();
    const { asked, end } = boot([noAnswer(), signedIn()]);
    await vi.advanceTimersByTimeAsync(0);
    expect(end).toMatchObject({ result: LOGIN, at: 0 });
    expect(asked).toEqual([0]);
  });

  describe('and neither does /api/workspaces', () => {
    /** Fails the given number of times, then hands on the list. */
    const failing = (times: number, ids: string[]) => {
      const fetchWorkspaces = vi.fn(async () => {
        if (fetchWorkspaces.mock.calls.length <= times) throw new Error('429');
        return { ok: true, workspaces: ids.map((id) => ({ id })) };
      });
      return fetchWorkspaces;
    };

    test('asks for the list again once the session is confirmed', async () => {
      const list = failing(1, ['ws7']);
      const { end } = boot([limited(30), signedIn()], list);
      await vi.advanceTimersByTimeAsync(29_999);
      expect(list).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(list).toHaveBeenCalledTimes(2);
      expect(end.result).toMatchObject({ ...OPEN, activeWorkspaceId: 'ws7' });
    });

    test('opens the app without a list rather than asking for a first workspace', async () => {
      const list = failing(9, []);
      const { end } = boot([limited(30), signedIn()], list);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(list).toHaveBeenCalledTimes(2);
      expect(end).toMatchObject({ result: { ...OPEN, activeWorkspaceId: null }, at: 30 });
    });

    test('keeps a list that came the first time', async () => {
      const list = failing(0, ['ws1']);
      const { end } = boot([limited(30), signedIn()], list);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(list).toHaveBeenCalledTimes(1);
      expect(end.result).toMatchObject(OPEN);
    });

    test('does not hold the app back for it when /api/me answered at once', async () => {
      const list = failing(1, ['ws1']);
      const { end } = boot([signedIn()], list);
      await vi.advanceTimersByTimeAsync(0);
      expect(list).toHaveBeenCalledTimes(1);
      expect(end).toMatchObject({ result: OPEN, at: 0 });
    });
  });
});

describe('bootDashboard - welcome tour', () => {
  test('sends a user who has not seen the tour to /welcome', async () => {
    const boot = await bootDashboard({
      fetchMe: async () => okRes({ ok: true, user: { tour_completed: false } }),
      fetchWorkspaces: workspaces(['ws1']),
      currentActiveId: 'ws1',
    });
    expect(boot.redirect).toBe('/welcome');
  });

  test('does not redirect a user who has finished the tour', async () => {
    const boot = await bootDashboard({
      fetchMe: async () => okRes({ ok: true, user: { tour_completed: true } }),
      fetchWorkspaces: workspaces(['ws1']),
      currentActiveId: 'ws1',
    });
    expect(boot.redirect).toBeNull();
  });

  // apps/web and apps/api deploy separately and web often goes live first. If
  // a missing flag meant "not seen", every user would be redirected to a tour
  // the API cannot yet mark finished - an infinite loop. Absent means done.
  test('treats a missing tour_completed as already completed', async () => {
    const boot = await bootDashboard({
      fetchMe: async () => okRes({ ok: true, user: {} }),
      fetchWorkspaces: workspaces(['ws1']),
      currentActiveId: 'ws1',
    });
    expect(boot.redirect).toBeNull();
  });

  // A user with no workspace has a problem to fix before a tour.
  test('prefers the create-workspace redirect over the tour', async () => {
    const boot = await bootDashboard({
      fetchMe: async () => okRes({ ok: true, user: { tour_completed: false } }),
      fetchWorkspaces: workspaces([]),
      currentActiveId: '',
    });
    expect(boot.redirect).toBe('/create-workspace');
  });

  // Healing a stale selection and showing the tour are independent. Taking the
  // tour branch must not drop the healed id, or the user comes back to a
  // selection that still points at a workspace they cannot see.
  test('still heals a stale workspace selection while redirecting to the tour', async () => {
    const boot = await bootDashboard({
      fetchMe: async () => okRes({ ok: true, user: { tour_completed: false } }),
      fetchWorkspaces: workspaces(['ws9']),
      currentActiveId: 'ws_gone',
    });
    expect(boot.redirect).toBe('/welcome');
    expect(boot.activeWorkspaceId).toBe('ws9');
  });

  test('still shows the tour when the workspaces request failed', async () => {
    const boot = await bootDashboard({
      fetchMe: async () => okRes({ ok: true, user: { tour_completed: false } }),
      fetchWorkspaces: () => Promise.reject(new Error('offline')),
      currentActiveId: 'ws1',
    });
    expect(boot.redirect).toBe('/welcome');
  });
});

describe('bootDashboard - local tour-done escape hatch', () => {
  afterEach(() => {
    sessionStorage.removeItem(TOUR_DONE_KEY);
  });

  // A persistently failing PATCH would otherwise mean /api/me keeps saying
  // tour_completed:false forever, ping-ponging the user between / and
  // /welcome with no way into the app. welcome.tsx's finish() sets this flag
  // before navigating regardless of PATCH outcome; boot.ts must honor it.
  test('does not redirect to /welcome when the local flag is set, even though the API says incomplete', async () => {
    sessionStorage.setItem(TOUR_DONE_KEY, '1');
    const boot = await bootDashboard({
      fetchMe: async () => okRes({ ok: true, user: { tour_completed: false } }),
      fetchWorkspaces: workspaces(['ws1']),
      currentActiveId: 'ws1',
    });
    expect(boot.redirect).toBeNull();
  });

  test('still redirects to /welcome when the local flag is absent', async () => {
    const boot = await bootDashboard({
      fetchMe: async () => okRes({ ok: true, user: { tour_completed: false } }),
      fetchWorkspaces: workspaces(['ws1']),
      currentActiveId: 'ws1',
    });
    expect(boot.redirect).toBe('/welcome');
  });

  test('the local flag does not override create-workspace', async () => {
    sessionStorage.setItem(TOUR_DONE_KEY, '1');
    const boot = await bootDashboard({
      fetchMe: async () => okRes({ ok: true, user: { tour_completed: false } }),
      fetchWorkspaces: workspaces([]),
      currentActiveId: '',
    });
    expect(boot.redirect).toBe('/create-workspace');
  });
});
