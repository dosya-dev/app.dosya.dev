import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiMock = vi.fn((..._args: unknown[]) => Promise.resolve({ ok: true, files: [] }));
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});
vi.mock('@/lib/music-api', () => ({ recordPlay: () => Promise.resolve() }));

const { PlayerBar } = await import('./player-bar');
const { useMusicPlayer } = await import('@/stores/music-player');
const { useWorkspace } = await import('@/stores/workspace');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  // The tag read is a ranged fetch; nothing to read here.
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(null, { status: 404 }))));
  useWorkspace.setState({ activeId: 'ws_1' });
  useMusicPlayer.getState().clear();
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function mount() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  act(() => {
    root!.render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/music/listen']}>
          <PlayerBar />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
}

const queueOne = () => act(() => {
  useMusicPlayer.getState().playQueue([
    { fileId: 'f1', name: 'one.mp3', title: 'One', artist: 'Band', durationMs: 200_000, listId: null },
    { fileId: 'f2', name: 'two.mp3', title: 'Two', artist: null, durationMs: null, listId: null },
  ], 0);
});

describe('PlayerBar', () => {
  it('player bar hides when queue empty', () => {
    mount();
    expect(container!.querySelector('[data-player-bar]')).toBeNull();
    queueOne();
    const bar = container!.querySelector('[data-player-bar]');
    expect(bar).not.toBeNull();
    expect(bar!.textContent).toContain('One');
    expect(bar!.textContent).toContain('Band');
    expect(bar!.textContent).toContain('This browser');
    expect(container!.querySelector('a[href="/music/now-playing"]')).not.toBeNull();
    act(() => useMusicPlayer.getState().clear());
    expect(container!.querySelector('[data-player-bar]')).toBeNull();
  });

  it('every icon-only button has an aria-label', () => {
    mount();
    queueOne();
    const buttons = [...container!.querySelectorAll('button')];
    expect(buttons.length).toBeGreaterThanOrEqual(9);
    for (const b of buttons) {
      const named = b.getAttribute('aria-label') || b.textContent?.trim();
      expect(named, b.outerHTML).toBeTruthy();
    }
    for (const input of container!.querySelectorAll('input')) expect(input.getAttribute('aria-label')).toBeTruthy();
  });

  it('play button and controls drive the store', () => {
    mount();
    queueOne();
    const pause = container!.querySelector<HTMLButtonElement>('button[aria-label="Pause"]')!;
    act(() => pause.click());
    expect(useMusicPlayer.getState().playing).toBe(false);
    act(() => container!.querySelector<HTMLButtonElement>('button[aria-label="Next track"]')!.click());
    expect(useMusicPlayer.getState().index).toBe(1);
    act(() => container!.querySelector<HTMLButtonElement>('button[aria-label="Shuffle"]')!.click());
    expect(useMusicPlayer.getState().shuffle).toBe(true);
    expect(container!.querySelector('button[aria-label="Shuffle"]')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('space toggles but not in an input', () => {
    mount();
    queueOne();
    expect(useMusicPlayer.getState().playing).toBe(true);
    act(() => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })); });
    expect(useMusicPlayer.getState().playing).toBe(false);

    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
    act(() => { input.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })); });
    expect(useMusicPlayer.getState().playing).toBe(false);

    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    document.body.appendChild(editable);
    act(() => { editable.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })); });
    expect(useMusicPlayer.getState().playing).toBe(false);
    input.remove(); editable.remove();

    act(() => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })); });
    expect(useMusicPlayer.getState().playing).toBe(true);
  });

  it('leaves Space and arrows alone while the file viewer or a dialog has the keyboard', () => {
    mount();
    queueOne();
    for (const layer of ['viewer', 'dialog'] as const) {
      const el = document.createElement('div');
      if (layer === 'viewer') el.setAttribute('data-viewer-root', '');
      else el.setAttribute('data-slot', 'dialog-content');
      document.body.appendChild(el);
      for (const key of [' ', 'ArrowLeft', 'ArrowRight']) {
        const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
        let reached = false;
        const listener = () => { reached = true; };
        document.addEventListener('keydown', listener);
        act(() => { document.body.dispatchEvent(e); });
        document.removeEventListener('keydown', listener);
        expect(e.defaultPrevented, `${layer} ${key}`).toBe(false);
        expect(reached, `${layer} ${key} propagates`).toBe(true);
      }
      expect(useMusicPlayer.getState().playing).toBe(true);
      el.remove();
    }
    // With nothing on top, the bar takes Space again.
    const e = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
    act(() => { document.body.dispatchEvent(e); });
    expect(e.defaultPrevented).toBe(true);
    expect(useMusicPlayer.getState().playing).toBe(false);
  });
});
