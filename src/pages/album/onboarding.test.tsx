import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const toString = vi.fn((..._a: unknown[]) => Promise.resolve('<svg data-qr="1" viewBox="0 0 1 1"></svg>'));
vi.mock('qrcode', () => ({ default: { toString: (...a: unknown[]) => toString(...a) } }));
let libraryTotal: number | null = 0;
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  // null: the count never arrives (still loading).
  return { ...actual, api: () => (libraryTotal === null ? new Promise(() => {}) : Promise.resolve({ ok: true, total: libraryTotal })) };
});
let canUpload = true;
vi.mock('@/hooks/use-permissions', () => ({
  usePermissions: () => ({ rootFolderId: null, can: (p: string) => (p === 'upload_files' ? canUpload : true) }),
}));
const uploadMock = vi.fn();
vi.mock('@/lib/upload-drop', () => ({ uploadFromPicker: (...a: unknown[]) => uploadMock(...a) }));

const { AlbumOnboarding, APP_QR_URL } = await import('./onboarding');

// The first render pays for the lucide and QR modules; a busy machine needs more than 5s for it.
vi.setConfig({ testTimeout: 30_000 });

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
beforeEach(() => {
  libraryTotal = 0;
  canUpload = true;
  toString.mockClear();
  uploadMock.mockClear();
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
});

async function mount(onShow: () => void = () => {}) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter><AlbumOnboarding wsId="ws_1" onShow={onShow} /></MemoryRouter>
      </QueryClientProvider>,
    );
  });
  for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

const q = (sel: string) => container!.querySelector<HTMLElement>(sel);
const byTestId = (id: string) => q(`[data-testid="${id}"]`);

describe('AlbumOnboarding hero', () => {
  it('shows the found count in the chip and "Show my photos", which calls onShow', async () => {
    libraryTotal = 1234;
    const onShow = vi.fn();
    await mount(onShow);
    expect(byTestId('album-intro-count')!.textContent).toBe('We found 1,234 photos already in your Files');
    expect(q('h1')!.textContent).toBe('Your photos get a home');
    expect(container!.textContent).toContain('Album shows every photo in this workspace by date, person and place.');
    const show = byTestId('album-intro-show')!;
    expect(show.textContent).toBe('Show my photos');
    await act(async () => { show.click(); });
    expect(onShow).toHaveBeenCalledTimes(1);
  });

  it('says "Photos from your files" and Continue when there are no photos', async () => {
    libraryTotal = 0;
    await mount();
    expect(byTestId('album-intro-count')!.textContent).toBe('Photos from your files');
    expect(byTestId('album-intro-show')!.textContent).toBe('Continue');
  });

  it('says Continue while the count is still loading', async () => {
    libraryTotal = null;
    await mount();
    expect(byTestId('album-intro-count')!.textContent).toBe('Photos from your files');
    expect(byTestId('album-intro-show')!.textContent).toBe('Continue');
  });

  it('offers "Upload photos" with the picker for photos, videos and HEIC, uploading to the top level', async () => {
    await mount();
    expect(byTestId('album-intro-upload')!.textContent).toBe('Upload photos');
    expect(container!.textContent).toContain('Choose photos and videos from this computer, HEIC included.');
    const input = q('input[type="file"]') as HTMLInputElement;
    expect(input.accept).toBe('image/*,video/*,.heic,.heif');
    const file = new File(['x'], 'a.heic', { type: 'image/heic' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(uploadMock).toHaveBeenCalledWith([file], { workspace_id: 'ws_1', folder_id: null });
  });

  it('hides the upload without the upload permission', async () => {
    canUpload = false;
    await mount();
    expect(byTestId('album-intro-upload')).toBeNull();
    expect(q('input[type="file"]')).toBeNull();
  });

  it('has no close button', async () => {
    await mount();
    expect(q('button[aria-label="Dismiss"]')).toBeNull();
  });
});

describe('AlbumOnboarding layout', () => {
  it('fills the pane: a full-height column, the hero taking the free height, the explainers at the bottom', async () => {
    await mount();
    const rootEl = byTestId('album-intro')!;
    expect(rootEl.className).toContain('min-h-full');
    expect(rootEl.className).toContain('flex-col');
    const inner = rootEl.firstElementChild as HTMLElement;
    expect(inner.className).toContain('flex-1');
    expect(inner.className).toContain('flex-col');
    expect(byTestId('album-intro-hero')!.className).toContain('flex-1');
    expect(byTestId('album-intro-hero')!.className).toContain('content-center');
    expect(byTestId('album-intro-explainers')!.className).toContain('shrink-0');
    // The pictures follow the window height; the explainer pictures drop out on short windows.
    expect(byTestId('album-intro-art')!.className).toContain('h-[clamp(220px,38vh,360px)]');
    expect(byTestId('album-intro-move-art')!.className).toContain('h-[clamp(140px,24vh,240px)]');
    expect(byTestId('album-intro-move-art')!.className).toContain('[@media(max-height:679px)]:hidden');
    expect(byTestId('album-intro-phone-art')!.className).toContain('[@media(max-height:679px)]:hidden');
  });

  it('hides the decorative pictures from screen readers', async () => {
    await mount();
    expect(byTestId('album-intro-art')!.getAttribute('aria-hidden')).toBe('true');
    expect(byTestId('album-intro-move-art')!.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('AlbumOnboarding explainers', () => {
  it('renders a QR for the app page, dark on white, with an accessible name, beside the store badges', async () => {
    await mount();
    expect(container!.textContent).toContain('Back up your phone');
    expect(APP_QR_URL).toBe('https://dosya.dev/app/');
    expect(toString).toHaveBeenCalledTimes(1);
    const [url, opts] = toString.mock.calls[0] as [string, { type: string; color: { dark: string; light: string } }];
    expect(url).toBe('https://dosya.dev/app/');
    expect(opts.type).toBe('svg');
    expect(opts.color).toEqual({ dark: '#181818', light: '#ffffff' });
    const qr = byTestId('album-app-qr')!;
    expect(qr.getAttribute('role')).toBe('img');
    expect(qr.getAttribute('aria-label')).toBe('QR code to download the dosya app');
    expect(qr.querySelector('svg[data-qr]')).not.toBeNull();
    expect(container!.textContent).toContain('Scan with your phone camera to get the dosya app');
    expect(container!.querySelectorAll('img[src^="/badges/"]').length).toBe(2);
  });

  it('ends the Google Photos explainer with "Start the move" to the Takeout import', async () => {
    await mount();
    expect(container!.textContent).toContain('Move from Google Photos');
    const link = [...container!.querySelectorAll('a')].find((a) => a.textContent === 'Start the move')!;
    expect(link.getAttribute('href')).toBe('/integrations/google-takeout');
  });
});
