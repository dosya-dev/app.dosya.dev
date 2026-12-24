import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

const LONG = 'n'.repeat(255);
vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  api: async () => ({ ok: true, jobs: [] }),
}));
vi.mock('@/stores/workspace', () => ({ useWorkspace: (sel: (s: { activeId: string }) => unknown) => sel({ activeId: 'ws_1' }) }));
// The real dialog loads the folder tree; this one hands back a folder.
vi.mock('@/components/folder-picker-dialog', () => ({
  FolderPickerDialog: ({ onSelect }: { onSelect: (id: string | null, name: string) => void }) =>
    <button type="button" onClick={() => onSelect('d1', LONG)}>Pick it</button>,
}));

const { default: RemoteDownloadPage } = await import('./remote-download');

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

// jsdom has no layout, so this asserts the classes. A button never shrinks and
// never wraps, so the name has to be cut inside it.
describe('remote download into a folder with a name of 255 characters', () => {
  it('cuts the name in the folder button', async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => { root!.render(<MemoryRouter><RemoteDownloadPage /></MemoryRouter>); });
    const click = async (text: string) => act(async () => {
      [...container!.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!.click();
    });
    await click('Home');
    await click('Pick it');

    const button = [...container.querySelectorAll('button')].find((b) => b.textContent?.includes(LONG))!;
    expect(button.className).toContain('max-w-full');
    expect([...button.querySelectorAll('span')].find((s) => s.textContent === LONG)?.className).toContain('truncate');
  });
});
