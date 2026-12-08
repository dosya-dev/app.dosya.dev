import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const toString = vi.fn((..._a: unknown[]) => Promise.resolve('<svg data-qr="1" viewBox="0 0 1 1"></svg>'));
vi.mock('qrcode', () => ({ default: { toString: (...a: unknown[]) => toString(...a) } }));
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: () => Promise.resolve({ ok: true, total: 0 }) };
});
vi.mock('@/hooks/use-permissions', () => ({ usePermissions: () => ({ rootFolderId: null }) }));

const { AlbumOnboarding, APP_QR_URL } = await import('./onboarding');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
});

describe('AlbumOnboarding phone card', () => {
  it('renders a QR for the app page, dark on white, with an accessible name, beside the store badges', async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(
        <QueryClientProvider client={new QueryClient()}>
          <MemoryRouter><AlbumOnboarding wsId="ws_1" onShow={() => {}} onDismiss={() => {}} /></MemoryRouter>
        </QueryClientProvider>,
      );
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(APP_QR_URL).toBe('https://dosya.dev/app/');
    expect(toString).toHaveBeenCalledTimes(1);
    const [url, opts] = toString.mock.calls[0] as [string, { type: string; color: { dark: string; light: string } }];
    expect(url).toBe('https://dosya.dev/app/');
    expect(opts.type).toBe('svg');
    expect(opts.color).toEqual({ dark: '#181818', light: '#ffffff' });
    const qr = container.querySelector('[data-testid="album-app-qr"]')!;
    expect(qr.getAttribute('aria-label')).toBe('QR code to download the dosya app');
    expect(qr.querySelector('svg[data-qr]')).not.toBeNull();
    expect(container.textContent).toContain('Scan with your phone camera to get the dosya app');
    expect(container.textContent).toContain('iPhone and Android');
    expect(container.querySelectorAll('img[src^="/badges/"]').length).toBe(2);
  });
});
