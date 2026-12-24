import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const LONG = 'n'.repeat(255);
vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  api: async () => ({ ok: true, folders: [{ id: 'd1', name: LONG, parent_id: null, file_count: 1, has_children: 0 }] }),
}));

const { FolderPickerDialog } = await import('./folder-picker-dialog');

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

// jsdom has no layout, so this asserts the classes that cut a name.
describe('FolderPickerDialog with a folder name of 255 characters', () => {
  it('cuts the name in the tree and in the "new folder in" button', async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(<FolderPickerDialog open onClose={() => {}} workspaceId="ws_1" selectedId="d1" selectedName={LONG} onSelect={() => {}} />);
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });

    const named = [...document.querySelectorAll('span')].filter((s) => s.childElementCount === 0 && s.textContent?.includes(LONG));
    // The row in the tree, and the label of the button under it.
    expect(named).toHaveLength(2);
    for (const el of named) expect(el.className).toContain('truncate');
    const button = named.map((el) => el.closest('button')!).find((b) => b.className.includes('border-dashed'))!;
    expect(button.querySelector('svg')!.getAttribute('class')).toContain('shrink-0');
  });
});
