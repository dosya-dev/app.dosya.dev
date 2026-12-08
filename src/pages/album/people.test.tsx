import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});
vi.mock('@/lib/personas-device/engine-host', () => import('@/lib/personas-device/__fixtures__/fake-host'));

const { fakeHost, card, READY } = await import('@/lib/personas-device/__fixtures__/fake-host');
const { default: AlbumLayout, albumOnboardedKey } = await import('./layout');
const { default: AlbumPeoplePage } = await import('./people');
const { useWorkspace } = await import('@/stores/workspace');
const { useSession } = await import('@/stores/session');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;

const ws = (id: string) => ({
  id, name: id, slug: id, icon_initials: 'W', icon_color: '#000', icon_image_url: null, owner_id: 'u1', role_id: 'r',
  album_enabled: 1, e2ee_mode: 0,
});

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(albumOnboardedKey('ws_1'), '1');
  fakeHost.reset();
  fakeHost.engine.personas = [card('p1', 'Emma', { photo_count: 9 })];
  useWorkspace.setState({ activeId: 'ws_1' });
  useSession.setState({ user: { id: 'u1' }, workspaces: [ws('ws_1')] } as never);
  apiMock.mockReset();
  apiMock.mockImplementation((p: unknown) => {
    if (typeof p === 'string' && p.startsWith('/api/me/permissions')) {
      return Promise.resolve({
        ok: true, user_id: 'u1', role_id: 'r', role_name: 'R', is_builtin: false, root_folder_id: null, root_folder_name: null,
        permissions: { access_files: true, access_album: true },
      });
    }
    return Promise.resolve({ ok: true });
  });
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
  useSession.setState({ workspaces: null });
  document.body.innerHTML = '';
});

const flush = async () => {
  for (let i = 0; i < 4; i++) {
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    await act(async () => { for (let j = 0; j < 10; j++) await Promise.resolve(); });
  }
};

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

async function mount(path = '/album/people') {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root!.render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/album" element={<AlbumLayout />}>
              <Route path="photos" element={<p>photos page</p>} />
              <Route path="people" element={<AlbumPeoplePage />} />
              <Route path="people/setup" element={<AlbumPeoplePage setup />} />
            </Route>
            <Route path="/personas" element={<p>personas page</p>} />
          </Routes>
          <Where />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await flush();
}

const text = () => container!.textContent ?? '';
const where = () => container!.querySelector('[data-testid="where"]')!.textContent;
const tabs = () => [...container!.querySelectorAll<HTMLAnchorElement>('nav[data-album-tabs] a')];
const h1 = () => container!.querySelector('h1')?.textContent;

describe('Album People tab', () => {
  it('links to /album/people and stays in the Album shell', async () => {
    await mount('/album/photos');
    const people = tabs().find((a) => a.textContent?.trim() === 'People')!;
    expect(people.getAttribute('href')).toBe('/album/people');
    await act(async () => { people.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })); });
    await flush();
    expect(where()).toBe('/album/people');
    expect(tabs().length).toBe(5);
    expect(people.getAttribute('aria-current')).toBe('page');
    expect(text()).not.toContain('personas page');
  });

  it('shows the Personas onboarding inside Album until Personas is ready; its button opens /album/people/setup with the Vault setup', async () => {
    fakeHost.set({ status: { state: 'needs_identity' } });
    await mount();
    expect(tabs().length).toBe(5);
    expect(h1()).toBe('Know who’s in your photos, and keep it to yourself');
    expect(container!.querySelector('input[type="password"]')).toBeNull();
    await act(async () => { [...container!.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Set up Vault passphrase')!.click(); });
    await flush();
    expect(where()).toBe('/album/people/setup');
    expect(tabs().length).toBe(5);
    expect(tabs().find((a) => a.textContent?.trim() === 'People')!.getAttribute('aria-current')).toBe('page');
    expect(text()).toContain('Personas uses your Vault passphrase to protect your people. Set it up to continue.');
    expect(container!.querySelector('input[type="password"]')).toBeTruthy();
    // Back returns to the onboarding.
    await act(async () => { [...container!.querySelectorAll('a')].find((a) => a.textContent === 'Go back')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })); });
    await flush();
    expect(where()).toBe('/album/people');
    // Never skippable: it is still there on the next visit.
    act(() => root!.unmount());
    container!.remove();
    root = null;
    await mount();
    expect(h1()).toBe('Know who’s in your photos, and keep it to yourself');
  });

  it('shows the onboarding at once, not a bare spinner, while the engine loads', async () => {
    fakeHost.set({ status: null });
    await mount();
    expect(tabs().length).toBe(5);
    expect(h1()).toBe('Know who’s in your photos, and keep it to yourself');
    expect(text()).toContain('Only you hold the key');
    expect(text()).toContain('Read on your device, not on ours');
    expect(container!.querySelector('[data-personas-continue]')!.textContent).toBe('Get started');
  });

  it('redirects /album/people/setup to the people grid when Personas is ready', async () => {
    fakeHost.set({ status: READY });
    await mount('/album/people/setup');
    expect(where()).toBe('/album/people');
    expect(h1()).toBe('Personas');
  });

  it('shows the people grid once Personas is ready, persona links to /personas/:id', async () => {
    fakeHost.set({ status: READY });
    await mount();
    expect(tabs().length).toBe(5);
    expect(h1()).toBe('Personas');
    expect(container!.querySelector('[data-personas-onboarding]')).toBeNull();
    expect(container!.querySelector('a[href="/personas/p1"]')!.textContent).toContain('Emma');
  });
});
