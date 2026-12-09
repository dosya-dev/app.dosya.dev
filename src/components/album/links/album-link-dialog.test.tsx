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
      comments_on: true, reactions_on: true, notify_owner: true,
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
