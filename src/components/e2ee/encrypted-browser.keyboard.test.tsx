import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useE2ee, type EncryptedEntry } from '@/stores/e2ee';
import { useWorkspace } from '@/stores/workspace';
import { EncryptedBrowser } from './encrypted-browser';

// Audit B2 (2026-12-04): vault folders opened on a click only, and the
// download button appeared on hover only.

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
});

const ENTRIES: EncryptedEntry[] = [
  { id: 'd1', name: 'Taxes', kind: 'folder' },
  { id: 'd2', name: 'Medical', kind: 'folder' },
  { id: 'f1', name: 'passport.pdf', kind: 'file' },
];

async function render(entries = ENTRIES) {
  const refreshFolder = vi.fn(async () => {
    useE2ee.setState({ entries: [{ id: 'f9', name: 'return-2025.pdf', kind: 'file' }] });
  });
  const downloadEntry = vi.fn();
  useWorkspace.setState({ activeId: 'gw1' });
  useE2ee.setState({
    workspaces: [{ id: 'w1', name: 'Personal', selfFounded: true, globalWorkspaceId: 'gw1', shared: false }],
    activeWorkspaceId: 'w1',
    entries,
    busy: false,
    error: null,
    refreshMyWorkspaces: vi.fn(async () => {}),
    refreshFolder,
    refreshMembers: vi.fn(async () => {}),
    downloadEntry,
  } as never);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root!.render(<EncryptedBrowser />); });
  return { refreshFolder, downloadEntry };
}

const card = (name: string) => container!.querySelector<HTMLElement>(`[data-roving-index][aria-label="${name}"]`)
  ?? container!.querySelector<HTMLElement>(`[data-roving-index][aria-label="Download ${name}"]`)!;
async function press(key: string) {
  await act(async () => {
    (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  });
}

describe('vault cards by keyboard', () => {
  it('gives the cards one Tab stop, named controls and arrow keys', async () => {
    await render();
    const stops = [...container!.querySelectorAll<HTMLElement>('[data-roving-index]')];
    expect(stops.map((s) => s.getAttribute('aria-label'))).toEqual(['Taxes', 'Medical', 'Download passport.pdf']);
    expect(stops.every((s) => s.tagName === 'BUTTON')).toBe(true);
    expect(stops.filter((s) => s.tabIndex === 0)).toHaveLength(1);
    card('Taxes').focus();
    await press('ArrowRight');
    expect(document.activeElement).toBe(card('Medical'));
    await press('End');
    expect(document.activeElement).toBe(card('passport.pdf'));
    expect(card('passport.pdf').tabIndex).toBe(0);
    await press('Home');
    expect(document.activeElement).toBe(card('Taxes'));
  });

  it('opens a folder from its card and focuses the first card inside', async () => {
    const { refreshFolder } = await render();
    card('Medical').focus();
    await act(async () => { card('Medical').click(); });
    expect(refreshFolder).toHaveBeenCalledWith('d2');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Download return-2025.pdf');
  });

  it('reveals the download button on focus and downloads from it', async () => {
    const { downloadEntry } = await render();
    const dl = card('passport.pdf');
    expect(dl.className).toContain('focus-visible:opacity-100');
    await act(async () => { dl.click(); });
    expect(downloadEntry).toHaveBeenCalledWith('f1', 'passport.pdf', '');
  });

  it('downloads a file from the folder it is really in', async () => {
    const { downloadEntry } = await render([{ ...ENTRIES[2], folderId: 'root' }]);
    await act(async () => { card('passport.pdf').click(); });
    expect(downloadEntry).toHaveBeenCalledWith('f1', 'passport.pdf', 'root');
  });
});
