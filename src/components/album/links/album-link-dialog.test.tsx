import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});
const qrToString = vi.fn();
vi.mock('qrcode', () => ({ default: { toString: (...a: unknown[]) => qrToString(...a) } }));

const { AlbumLinkDialog } = await import('./album-link-dialog');
const { ApiError } = await import('@/api/client');
const { useWorkspace } = await import('@/stores/workspace');
const { useSession } = await import('@/stores/session');
const { clearShareDefaultsCache, rememberShareDefault } = await import('@/lib/share-defaults');
const { formatDate } = await import('@/lib/format-locale');
type AlbumLink = import('@/lib/album-api').AlbumLink;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const link = (over: Partial<AlbumLink> = {}): AlbumLink => ({
  id: 'sh_1', token: 'tok1', url: 'https://dosya.dev/s/tok1', created_by: 'u_me', created_at: 1_765_000_000,
  live: true, revoked: false, expires_at: null, password_protected: false, max_downloads: null,
  lock_mode: 'none', strip_metadata: true, title: null, message: null,
  comments_on: true, reactions_on: true, show_places: false, notify_owner: true,
  counts: { views: 12, downloads: 0, comments: 3, hearts: 5 },
  can: { edit: true, revoke: true, moderate: true, see_token: true },
  ...over,
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
const writeText = vi.fn();

beforeEach(() => {
  useWorkspace.setState({ activeId: 'ws_1' });
  useSession.setState({ user: null });
  clearShareDefaultsCache();
  apiMock.mockReset();
  apiMock.mockImplementation((p: string, init?: RequestInit) => {
    if (p === '/api/albums/alb_1/links' && init?.method === 'POST') return Promise.resolve({ ok: true, link: link({ id: 'sh_new' }) });
    if (p.startsWith('/api/albums/alb_1/links/') && init?.method === 'PATCH') return Promise.resolve({ ok: true, link: link() });
    return Promise.resolve({ ok: true, links: [] });
  });
  qrToString.mockReset();
  qrToString.mockResolvedValue('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  writeText.mockReset();
  writeText.mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
});

const flush = async () => {
  for (let i = 0; i < 4; i++) {
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  }
};

async function mount(links: AlbumLink[], canCreate = true) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root!.render(
      <QueryClientProvider client={qc}>
        <AlbumLinkDialog open onOpenChange={() => {}} albumId="alb_1" albumTitle="Summer" links={links} canCreate={canCreate} />
      </QueryClientProvider>,
    );
  });
  await flush();
}

const q = <T extends HTMLElement = HTMLElement>(sel: string) => document.body.querySelector<T>(sel);
const click = async (el: Element | null) => {
  expect(el).not.toBeNull();
  await act(async () => { (el as HTMLElement).click(); });
  await flush();
};
const setValue = async (el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null, value: string) => {
  expect(el).not.toBeNull();
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el!.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
};
const calls = (path: string, method?: string) => apiMock.mock.calls.filter((c) => c[0] === path && (method === undefined || (c[1] as RequestInit | undefined)?.method === method));
const bodyOf = (c: unknown[]) => JSON.parse((c[1] as RequestInit).body as string);

describe('AlbumLinkDialog', () => {
  it('opens on the form with metadata removal on and Show places disabled; create sends strip_metadata true', async () => {
    const rest = apiMock.getMockImplementation()!;
    apiMock.mockImplementation((p: string, init?: RequestInit) => (p.endsWith('/settings') ? Promise.resolve({ ok: true, settings: null }) : rest(p, init)));
    await mount([]);
    expect(q('[data-testid="album-link-form"]')).not.toBeNull();
    expect(q('[data-testid="strip-switch"]')!.getAttribute('aria-checked')).toBe('true');
    const places = q<HTMLButtonElement>('[data-testid="places-switch"]')!;
    expect(places.disabled).toBe(true);
    expect(document.body.textContent).toContain('Turn off Remove photo metadata first.');

    await click(q('[data-action="submit-link"]'));
    const post = calls('/api/albums/alb_1/links', 'POST');
    expect(post).toHaveLength(1);
    expect(bodyOf(post[0])).toEqual({
      workspace_id: 'ws_1', lock_mode: 'none', strip_metadata: true, show_places: false,
      comments_on: true, reactions_on: true, notify_owner: true, expires_at: null,
    });
  });

  it('enables Show places only once metadata removal is off, and turning removal back on turns places off', async () => {
    await mount([]);
    await click(q('[data-testid="strip-switch"]'));
    const places = q<HTMLButtonElement>('[data-testid="places-switch"]')!;
    expect(places.disabled).toBe(false);
    await click(places);
    expect(places.getAttribute('aria-checked')).toBe('true');
    await click(q('[data-testid="strip-switch"]'));
    expect(places.disabled).toBe(true);
    expect(places.getAttribute('aria-checked')).toBe('false');
    await click(q('[data-testid="strip-switch"]'));
    await click(places);

    await click(q('[data-testid="lock-view_only"]'));
    await click(q('[data-testid="password-switch"]'));
    await setValue(q('[data-testid="password-input"]'), 'correct horse');
    await setValue(q('[data-testid="expiry-select"]'), '86400');
    await setValue(q('[data-testid="link-title"]'), '  Trip  ');
    await click(q('[data-action="submit-link"]'));
    const body = bodyOf(calls('/api/albums/alb_1/links', 'POST')[0]);
    expect(body).toMatchObject({ strip_metadata: false, show_places: true, lock_mode: 'view_only', password: 'correct horse', title: 'Trip' });
    expect(body.expires_at).toBeGreaterThan(Date.now() / 1000 + 86_000);
    expect(body).not.toHaveProperty('max_downloads');
  });

  it('copies the URL and shows the QR code', async () => {
    await mount([link()]);
    expect(q('[data-testid="album-link-url"]')).toHaveProperty('value', 'https://dosya.dev/s/tok1');
    expect(q('[data-testid="album-link-counts"]')!.textContent).toBe('12 views · 3 comments · 5 hearts');
    expect(q('[data-status="live"]')!.textContent).toBe('Live');
    await click(q('[data-action="copy-link"]'));
    expect(writeText).toHaveBeenCalledWith('https://dosya.dev/s/tok1');
    await click(q('[data-action="show-qr"]'));
    expect(qrToString.mock.calls[0][0]).toBe('https://dosya.dev/s/tok1');
    expect(q<HTMLImageElement>('[data-testid="album-link-qr"] img')!.alt).toBe('QR code');
  });

  // What was picked is not always what the link got: the server also counts the
  // workspace's longest expiry and the plan of whoever made the link.
  it('shows on each card when the link really ends', async () => {
    const at = 1_798_800_000;
    await mount([
      link({ id: 'sh_ends', expires_at: at }),
      link({ id: 'sh_stays', expires_at: null }),
      link({ id: 'sh_over', expires_at: 1_700_000_000, live: false }),
      link({ id: 'sh_off', expires_at: at, revoked: true, live: false, can: { edit: false, revoke: false, moderate: false, see_token: true } }),
    ]);
    const end = (id: string) => q(`[data-testid="album-link-${id}"] [data-testid="album-link-end"]`)?.textContent ?? null;
    expect(end('sh_ends')).toBe(`Expires ${formatDate(new Date(at * 1000), 'datetime')}`);
    expect(end('sh_ends')).toContain('2027');
    expect(end('sh_stays')).toBe('Expires Never');
    expect(end('sh_over')).toContain('2023');
    // Turned off: its end says nothing any more.
    expect(end('sh_off')).toBeNull();
  });

  it('shows a link without its token with no copy or QR', async () => {
    await mount([link({ token: null, url: null, can: { edit: true, revoke: true, moderate: true, see_token: false } })]);
    expect(q('[data-testid="album-link-sh_1"]')).not.toBeNull();
    expect(q('[data-action="copy-link"]')).toBeNull();
    expect(q('[data-action="show-qr"]')).toBeNull();
    expect(q('[data-testid="album-link-url"]')).toBeNull();
  });

  it('asks Are you sure? before revoking, then posts to the share revoke route', async () => {
    await mount([link()]);
    await click(q('[data-action="revoke-link"]'));
    expect(calls('/api/shares/sh_1/revoke')).toHaveLength(0);
    expect(q('[data-testid="album-link-revoke-dialog"]')!.textContent).toContain('Are you sure?');
    expect(q('[data-testid="album-link-revoke-dialog"]')!.textContent).toContain('You are turning this link off for good.');
    await click(q('[data-action="confirm-revoke"]'));
    const revoke = calls('/api/shares/sh_1/revoke', 'POST');
    expect(revoke).toHaveLength(1);
    expect((revoke[0][1] as RequestInit).body).toBeUndefined();
  });

  it('edits through the album route and sends only what changed', async () => {
    await mount([link({ password_protected: true, max_downloads: 5 })]);
    await click(q('[data-action="edit-link"]'));
    await click(q('[data-testid="hearts-switch"]'));
    await click(q('[data-testid="password-switch"]'));
    await click(q('[data-action="submit-link"]'));
    const patch = calls('/api/albums/alb_1/links/sh_1', 'PATCH');
    expect(patch).toHaveLength(1);
    expect(bodyOf(patch[0])).toEqual({ workspace_id: 'ws_1', reactions_on: false, password: null });
    expect(calls('/api/shares/sh_1')).toHaveLength(0);
  });

  it('marks a link that asks for a password, and only that one', async () => {
    await mount([link({ id: 'sh_pw', password_protected: true }), link({ id: 'sh_open' })]);
    expect(q('[data-testid="album-link-sh_pw"] [aria-label="Password required"]')).not.toBeNull();
    expect(q('[data-testid="album-link-sh_open"] [aria-label="Password required"]')).toBeNull();
  });

  it('a revoked link shows its tag and no actions', async () => {
    await mount([link({ id: 'sh_live' }), link({ id: 'sh_old', revoked: true, live: false, can: { edit: false, revoke: false, moderate: false, see_token: true } })]);
    const old = q('[data-testid="album-link-sh_old"]')!;
    expect(old.querySelector('[data-status="revoked"]')!.textContent).toBe('Revoked');
    expect(old.querySelector('[data-action="revoke-link"]')).toBeNull();
    expect(old.querySelector('[data-action="edit-link"]')).toBeNull();
    expect(q('[data-testid="album-link-sh_live"] [data-action="revoke-link"]')).not.toBeNull();
  });

  it('shows Edit, Revoke, copy and QR only where the link\'s can block allows them', async () => {
    await mount([
      link({ id: 'sh_editor', can: { edit: true, revoke: false, moderate: true, see_token: true } }),
      link({ id: 'sh_revoker', token: null, url: null, can: { edit: false, revoke: true, moderate: false, see_token: false } }),
    ], false);
    const editor = q('[data-testid="album-link-sh_editor"]')!;
    expect(editor.querySelector('[data-action="edit-link"]')).not.toBeNull();
    expect(editor.querySelector('[data-action="revoke-link"]')).toBeNull();
    expect(editor.querySelector('[data-action="copy-link"]')).not.toBeNull();
    const revoker = q('[data-testid="album-link-sh_revoker"]')!;
    expect(revoker.querySelector('[data-action="edit-link"]')).toBeNull();
    expect(revoker.querySelector('[data-action="revoke-link"]')).not.toBeNull();
    expect(revoker.querySelector('[data-action="copy-link"]')).toBeNull();
    expect(revoker.querySelector('[data-action="show-qr"]')).toBeNull();
    // Not allowed to create: no New link.
    expect(q('[data-action="new-link"]')).toBeNull();
  });

  it('shows the server\'s own sentence for a refused setting or a coded refusal', async () => {
    apiMock.mockImplementation(() => Promise.reject(new ApiError(400, JSON.stringify({ ok: false, error: 'Password must be at least 8 characters', code: 'share_password_too_short' }))));
    await mount([]);
    await click(q('[data-action="submit-link"]'));
    expect(q('[data-testid="album-link-error"]')!.textContent).toBe('Password must be at least 8 characters');
    apiMock.mockImplementation(() => Promise.reject(new ApiError(403, JSON.stringify({ ok: false, error: 'Share links are turned off for this workspace.', code: 'share_links_disabled' }))));
    await click(q('[data-action="submit-link"]'));
    expect(q('[data-testid="album-link-error"]')!.textContent).toBe('Share links are turned off for this workspace.');
  });

  it('says the album reached its 20 links instead of offering another', async () => {
    await mount(Array.from({ length: 20 }, (_, i) => link({ id: `sh_${i}` })));
    expect(q('[data-testid="album-link-limit"]')!.textContent).toBe('This album has reached its limit of 20 links.');
    expect(q('[data-action="new-link"]')).toBeNull();
  });

  it('shows the limit or the generic error when create is refused', async () => {
    apiMock.mockImplementation(() => Promise.reject(new ApiError(409, JSON.stringify({ ok: false, error: 'This album has reached its limit of 20 links.' }))));
    await mount([]);
    await click(q('[data-action="submit-link"]'));
    expect(q('[data-testid="album-link-error"]')!.textContent).toBe('This album has reached its limit of 20 links.');
    apiMock.mockImplementation(() => Promise.reject(new ApiError(500, '{}')));
    await click(q('[data-action="submit-link"]'));
    expect(q('[data-testid="album-link-error"]')!.textContent).toBe("We couldn't save this link. Try again.");
  });
});

// A setting that is filled in wrongly is refused where it was typed. Left out
// of the request instead, it would make a link that is more open than the
// person asked for, and nothing would say so.
describe('AlbumLinkDialog settings it cannot use', () => {
  const POST = '/api/albums/alb_1/links';
  const PATCH = '/api/albums/alb_1/links/sh_1';
  const LIMIT_ERROR = 'Download limit must be a whole number of at least 1.';
  const submit = () => click(q('[data-action="submit-link"]'));
  const field = (testId: string) => q<HTMLInputElement>(`[data-testid="${testId}"]`)!;
  /** The error a field points at, or null while it has none. */
  const errorOf = (testId: string) => {
    const input = field(testId);
    if (input.getAttribute('aria-invalid') !== 'true') return null;
    return document.getElementById(input.getAttribute('aria-describedby') ?? '')?.textContent ?? '';
  };

  it.each([['nothing', ''], ['only spaces', '   ']])('creates no link with the password switched on and %s typed', async (_what, typed) => {
    await mount([]);
    await click(q('[data-testid="password-switch"]'));
    await setValue(field('password-input'), typed);
    q('[data-action="submit-link"]')!.focus();
    await submit();
    expect(calls(POST, 'POST')).toHaveLength(0);
    expect(errorOf('password-input')).toBe('Password required');
    expect(document.activeElement).toBe(field('password-input'));
  });

  it('saves nothing when a password is switched on for an open link and left empty', async () => {
    await mount([link()]);
    await click(q('[data-action="edit-link"]'));
    await click(q('[data-testid="hearts-switch"]'));
    await click(q('[data-testid="password-switch"]'));
    await submit();
    expect(calls(PATCH, 'PATCH')).toHaveLength(0);
    expect(errorOf('password-input')).toBe('Password required');
    expect(document.activeElement).toBe(field('password-input'));
  });

  // The server reads a blank password as "take it off", so it must never be sent.
  it.each([['an empty', ''], ['a blank', '   ']])('keeps the password of a protected link with %s field', async (_what, typed) => {
    await mount([link({ password_protected: true })]);
    await click(q('[data-action="edit-link"]'));
    await setValue(field('password-input'), typed);
    await click(q('[data-testid="hearts-switch"]'));
    await submit();
    const patch = calls(PATCH, 'PATCH');
    expect(patch).toHaveLength(1);
    expect(bodyOf(patch[0])).toEqual({ workspace_id: 'ws_1', reactions_on: false });
  });

  it.each(['0', '-3', '1.5'])('creates no link with a download limit of %s', async (typed) => {
    await mount([]);
    await setValue(field('max-downloads'), typed);
    q('[data-action="submit-link"]')!.focus();
    await submit();
    expect(calls(POST, 'POST')).toHaveLength(0);
    expect(errorOf('max-downloads')).toBe(LIMIT_ERROR);
    expect(document.activeElement).toBe(field('max-downloads'));
  });

  // A number field hands over "" for text that is not a number, which reads
  // like "no limit"; the browser says so only through `validity.badInput`.
  it('creates no link when the download limit holds something that is not a number', async () => {
    await mount([]);
    Object.defineProperty(field('max-downloads'), 'validity', { configurable: true, value: { badInput: true, valid: false } });
    await submit();
    expect(calls(POST, 'POST')).toHaveLength(0);
    expect(errorOf('max-downloads')).toBe(LIMIT_ERROR);
    // Emptied again: the value was "" all along, so only the edit itself tells.
    Object.defineProperty(field('max-downloads'), 'validity', { configurable: true, value: { badInput: false, valid: true } });
    await act(async () => { field('max-downloads').dispatchEvent(new Event('input', { bubbles: true })); });
    expect(errorOf('max-downloads')).toBeNull();
    await submit();
    expect(bodyOf(calls(POST, 'POST')[0])).not.toHaveProperty('max_downloads');
  });

  it('does not take the limit off a link when the new one is refused', async () => {
    await mount([link({ max_downloads: 5 })]);
    await click(q('[data-action="edit-link"]'));
    await setValue(field('max-downloads'), '0');
    await submit();
    expect(calls(PATCH, 'PATCH')).toHaveLength(0);
    expect(errorOf('max-downloads')).toBe(LIMIT_ERROR);
  });

  it('sends the number the limit field holds, not its first digits', async () => {
    await mount([]);
    await setValue(field('max-downloads'), '1e3');
    await submit();
    expect(bodyOf(calls(POST, 'POST')[0]).max_downloads).toBe(1000);
  });

  it('points at both fields when both are wrong, and moves to the first', async () => {
    await mount([]);
    await click(q('[data-testid="password-switch"]'));
    await setValue(field('max-downloads'), '0');
    await submit();
    expect(errorOf('password-input')).toBe('Password required');
    expect(errorOf('max-downloads')).toBe(LIMIT_ERROR);
    expect(document.activeElement).toBe(field('password-input'));
  });

  it('drops an error as soon as its field changes, and the link goes out once both are right', async () => {
    await mount([]);
    await click(q('[data-testid="password-switch"]'));
    await setValue(field('max-downloads'), '0');
    await submit();
    await setValue(field('password-input'), 'correct horse');
    expect(errorOf('password-input')).toBeNull();
    expect(errorOf('max-downloads')).toBe(LIMIT_ERROR);
    await setValue(field('max-downloads'), '3');
    expect(errorOf('max-downloads')).toBeNull();
    await submit();
    expect(bodyOf(calls(POST, 'POST')[0])).toMatchObject({ password: 'correct horse', max_downloads: 3 });
  });

  it('turning the password off again answers the error and makes an open link', async () => {
    await mount([]);
    await click(q('[data-testid="password-switch"]'));
    await submit();
    await click(q('[data-testid="password-switch"]'));
    await submit();
    expect(calls(POST, 'POST')).toHaveLength(1);
    expect(bodyOf(calls(POST, 'POST')[0])).not.toHaveProperty('password');
  });

  // A view only link has no download limit, and the form takes the field away.
  it('is not held up by a limit it no longer shows, and does not touch the one the link has', async () => {
    await mount([link({ max_downloads: 5 })]);
    await click(q('[data-action="edit-link"]'));
    await setValue(field('max-downloads'), '0');
    await click(q('[data-testid="lock-view_only"]'));
    await submit();
    expect(bodyOf(calls(PATCH, 'PATCH')[0])).toEqual({ workspace_id: 'ws_1', lock_mode: 'view_only' });
  });
});

// A request that names no end gets the workspace's default, so the form shows
// that default from the start, and "Never" has to be said, not left out.
describe('AlbumLinkDialog when a new link ends', () => {
  const POST = '/api/albums/alb_1/links';
  const PATCH = '/api/albums/alb_1/links/sh_1';
  const SETTINGS = '/api/workspaces/ws_1/settings';
  const DAY = 86_400;
  const LOCKED_ON_FREE = ['never', '2592000', '7776000'];

  /** What the settings request answers; every other request answers as before. */
  const settingsAnswer = (answer: () => Promise<unknown>) => {
    const rest = apiMock.getMockImplementation()!;
    apiMock.mockImplementation((p: string, init?: RequestInit) => (p === SETTINGS ? answer() : rest(p, init)));
  };
  const workspaceDefault = (days: number | null, longest: number | null = null) =>
    settingsAnswer(() => Promise.resolve({ ok: true, settings: { default_share_expiry_days: days, share_max_expiry_days: longest } }));
  const onFreePlan = () => useSession.setState({ user: { id: 'u_me', plan: { id: 'free', name: 'Free' } } as never });
  /** What the form says while it does not know the workspace's settings. */
  const NOT_KNOWN = 'Default share link expiry';
  const FREE_HINT = 'Free plan links last up to 7 days.';

  const select = () => q<HTMLSelectElement>('[data-testid="expiry-select"]')!;
  const shown = () => select().selectedOptions[0]?.textContent;
  const locked = () => [...select().options].filter((o) => o.disabled).map((o) => o.value);
  const created = async () => {
    await click(q('[data-action="submit-link"]'));
    const post = calls(POST, 'POST');
    expect(post).toHaveLength(1);
    return bodyOf(post[0]) as { expires_at?: number | null };
  };
  const daysLeft = (body: { expires_at?: number | null }) => (body.expires_at! - Date.now() / 1000) / DAY;

  it('starts on the workspace default and sends it', async () => {
    workspaceDefault(30);
    await mount([]);
    expect(shown()).toBe('30 days');
    expect(daysLeft(await created())).toBeCloseTo(30, 2);
  });

  it('offers a default that is none of the usual choices, and keeps offering it', async () => {
    workspaceDefault(14);
    await mount([]);
    expect(shown()).toBe('14 days');
    const own = select().value;
    await setValue(select(), '3600');
    expect(shown()).toBe('1 hour');
    await setValue(select(), own);
    expect(shown()).toBe('14 days');
    expect(daysLeft(await created())).toBeCloseTo(14, 2);
  });

  it('starts on Never without a default, and says so', async () => {
    workspaceDefault(null);
    await mount([]);
    expect(shown()).toBe('Never');
    expect(await created()).toHaveProperty('expires_at', null);
  });

  // A longest expiry below the default is a state the settings accept, and the
  // server cuts every new link down to it, one that should never end as well.
  it.each([
    ['below the default', 30, 7, '7 days', 7],
    ['above the default', 30, 90, '30 days', 30],
    ['without a default', null, 90, '90 days', 90],
    ['that is none of the usual choices', null, 45, '45 days', 45],
  ])('starts on what the link will get with a longest expiry %s', async (_what, days, longest, label, expected) => {
    workspaceDefault(days, longest);
    await mount([]);
    expect(shown()).toBe(label);
    expect(daysLeft(await created())).toBeCloseTo(expected, 2);
  });

  // The server refuses an end past 3650 days from its own now, and the clock
  // of this computer may be ahead of it.
  it('starts a day short of the longest default there is, so that the server takes it', async () => {
    workspaceDefault(3650);
    await mount([]);
    expect(daysLeft(await created())).toBeCloseTo(3649, 2);
  });

  it('makes a link that never ends although the workspace has a default', async () => {
    workspaceDefault(30);
    await mount([]);
    await setValue(select(), 'never');
    expect(await created()).toHaveProperty('expires_at', null);
  });

  // The server then applies the workspace's default, so "Never" would be a claim
  // the form cannot make.
  it.each([['a paid', false], ['the Free', true]])('names no end and claims none while the default could not be read, on %s plan', async (_what, free) => {
    if (free) onFreePlan();
    settingsAnswer(() => Promise.reject(new ApiError(503, '{}')));
    await mount([]);
    expect(shown()).toBe(NOT_KNOWN);
    expect(select().value).toBe('');
    expect(await created()).not.toHaveProperty('expires_at');
  });

  it('claims no end while the settings are on their way, and the real one once they are there', async () => {
    let answer: (v: unknown) => void = () => {};
    settingsAnswer(() => new Promise((resolve) => { answer = resolve; }));
    await mount([]);
    expect(shown()).toBe(NOT_KNOWN);
    await act(async () => { answer({ ok: true, settings: { default_share_expiry_days: 30, share_max_expiry_days: null } }); });
    await flush();
    expect(shown()).toBe('30 days');
    expect([...select().options].map((o) => o.textContent)).not.toContain(NOT_KNOWN);
    expect(daysLeft(await created())).toBeCloseTo(30, 2);
  });

  it('names no end again when a choice is taken back while the default is not known', async () => {
    settingsAnswer(() => Promise.reject(new ApiError(503, '{}')));
    await mount([]);
    await setValue(select(), 'never');
    await setValue(select(), '');
    expect(shown()).toBe(NOT_KNOWN);
    expect(await created()).not.toHaveProperty('expires_at');
  });

  // The share dialog remembers the default alone, and that is half the answer.
  it('asks for the longest expiry when only the default is remembered', async () => {
    rememberShareDefault('ws_1', 30);
    workspaceDefault(30, 7);
    await mount([]);
    expect(calls(SETTINGS)).toHaveLength(1);
    expect(shown()).toBe('7 days');
  });

  it.each([['never', null], ['86400', 1]])('sends the picked %s although the default could not be read', async (value, days) => {
    settingsAnswer(() => Promise.reject(new ApiError(503, '{}')));
    await mount([]);
    await setValue(select(), value);
    const body = await created();
    if (days === null) expect(body).toHaveProperty('expires_at', null);
    else expect(daysLeft(body)).toBeCloseTo(days, 2);
  });

  it.each([['1 hour', '3600'], ['Never', 'never']])('keeps %s when the default arrives after it was picked', async (label, value) => {
    let answer: (v: unknown) => void = () => {};
    settingsAnswer(() => new Promise((resolve) => { answer = resolve; }));
    await mount([]);
    await setValue(select(), '86400');
    await setValue(select(), value);
    await act(async () => { answer({ ok: true, settings: { default_share_expiry_days: 30 } }); });
    await flush();
    expect(shown()).toBe(label);
    const body = await created();
    if (value === 'never') expect(body).toHaveProperty('expires_at', null);
    else expect(daysLeft(body)).toBeCloseTo(1 / 24, 2);
  });

  it('asks for the default once, not for every link', async () => {
    workspaceDefault(30);
    await mount([link()]);
    expect(calls(SETTINGS)).toHaveLength(0);
    await click(q('[data-action="new-link"]'));
    await click(q('[data-action="submit-link"]'));
    await click(q('[data-action="new-link"]'));
    expect(shown()).toBe('30 days');
    expect(calls(SETTINGS)).toHaveLength(1);
  });

  // The server ends a Free member's link after 7 days, whatever was asked.
  it.each([
    ['no default', null, null, '7 days', 7],
    ['a longer default', 30, null, '7 days', 7],
    ['a shorter default', 1, null, '24 hours', 1],
    ['a shorter default of its own', 3, null, '3 days', 3],
    ['a shorter longest expiry', 30, 3, '3 days', 3],
    ['a longer longest expiry', null, 90, '7 days', 7],
  ])('offers at most 7 days on the Free plan with %s', async (_what, days, longest, label, expected) => {
    onFreePlan();
    workspaceDefault(days, longest);
    await mount([]);
    expect(shown()).toBe(label);
    expect(locked()).toEqual(LOCKED_ON_FREE);
    expect(q('[data-testid="album-link-form"]')!.textContent).toContain(FREE_HINT);
    expect(daysLeft(await created())).toBeCloseTo(expected, 2);
  });

  it('locks nothing on a paid plan', async () => {
    useSession.setState({ user: { plan: { id: 'pro', name: 'Pro' } } as never });
    workspaceDefault(null);
    await mount([]);
    expect(locked()).toEqual([]);
    expect(q('[data-testid="album-link-form"]')!.textContent).not.toContain(FREE_HINT);
  });

  it('leaves the end of an existing link alone, on the Free plan too', async () => {
    onFreePlan();
    workspaceDefault(30);
    await mount([link({ expires_at: null })]);
    await click(q('[data-action="edit-link"]'));
    expect(calls(SETTINGS)).toHaveLength(0);
    expect(select().value).toBe('');
    expect(shown()).toBe('Never');
    await click(q('[data-testid="hearts-switch"]'));
    await click(q('[data-action="submit-link"]'));
    expect(bodyOf(calls(PATCH, 'PATCH')[0])).toEqual({ workspace_id: 'ws_1', reactions_on: false });
  });

  it('offers a longer end neither for an existing link on the Free plan, and says why', async () => {
    onFreePlan();
    await mount([link({ expires_at: Math.floor(Date.now() / 1000) + 3 * DAY })]);
    await click(q('[data-action="edit-link"]'));
    expect(locked()).toEqual(LOCKED_ON_FREE);
    expect(q('[data-testid="album-link-form"]')!.textContent).toContain(FREE_HINT);
    expect(document.getElementById(select().getAttribute('aria-describedby')!)!.textContent).toBe(FREE_HINT);
    await setValue(select(), '604800');
    await click(q('[data-action="submit-link"]'));
    expect(daysLeft(bodyOf(calls(PATCH, 'PATCH')[0]))).toBeCloseTo(7, 2);
  });

  // The server goes by the plan of whoever made the link.
  it('locks nothing on a link somebody else made', async () => {
    onFreePlan();
    await mount([link({ created_by: 'u_owner', expires_at: null })]);
    await click(q('[data-action="edit-link"]'));
    expect(locked()).toEqual([]);
    expect(q('[data-testid="album-link-form"]')!.textContent).not.toContain(FREE_HINT);
  });
});
