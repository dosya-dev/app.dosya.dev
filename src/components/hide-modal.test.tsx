import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
const api = vi.hoisted(() => vi.fn());
vi.mock('@/api/client', () => ({ api }));
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import { HideModal } from './hide-modal';

/**
 * An album's home folder is hidden in the album-only mode 'only_users', which
 * the hide doors never accept. The dialog explains it and keeps Apply off
 * until another mode is picked, so it never posts that mode back (a 400).
 */
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // Base UI's Radio re-dispatches a click as a PointerEvent; jsdom has none.
  const w = window as unknown as { PointerEvent?: typeof MouseEvent; MouseEvent: typeof MouseEvent };
  if (!w.PointerEvent) w.PointerEvent = w.MouseEvent;
});

const NOTICE = 'This folder belongs to an album.';

describe('HideModal', () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;
  afterEach(() => {
    if (root) act(() => root!.unmount());
    container?.remove();
    root = null;
    container = null;
    api.mockReset();
  });

  async function open(hiddenMode: string) {
    api.mockImplementation(async (ep: string, init?: { method?: string }) => {
      if (init?.method === 'POST') return { ok: true };
      if (ep.endsWith('/hide')) return { ok: true, hidden_mode: hiddenMode, rules: [] };
      return { ok: true, members: [], roles: [] };
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(<HideModal open target={{ id: 'fo_1', name: 'Holiday', type: 'folder' }} onClose={() => {}} onDone={() => {}} />);
    });
    await act(async () => {});
  }
  const dialog = () => document.body.querySelector('[data-slot="dialog-content"]')!;
  const apply = () => Array.from(dialog().querySelectorAll('button')).find((b) => b.textContent?.includes('Apply'))!;

  it('explains an album folder and does not post its mode back', async () => {
    await open('only_users');
    expect(dialog().textContent).toContain(NOTICE);
    expect(apply().disabled).toBe(true);
    // Picking another mode turns Apply on.
    // The second option, "Hidden from everybody".
    const everyone = dialog().querySelectorAll<HTMLElement>('[role="radio"]')[1];
    expect(everyone).toBeTruthy();
    await act(async () => { everyone.click(); });
    expect(apply().disabled).toBe(false);
    await act(async () => { apply().click(); });
    const post = api.mock.calls.find(([, init]) => init?.method === 'POST');
    expect(JSON.parse(post![1].body)).toEqual({ hidden_mode: 'everyone' });
  });

  it('shows no notice for an ordinary folder', async () => {
    await open('none');
    expect(dialog().textContent).not.toContain(NOTICE);
    expect(apply().disabled).toBe(false);
  });
});
