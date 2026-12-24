import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { FileInfoDialog } from './file-info-dialog';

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

const name = 'n'.repeat(255);
const location = `Home / ${name} / ${name}`;
function open() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const item = {
    id: 'd1', name, created_at: 1_700_000_000, file_count: 1, lock_mode: 'none', is_hidden: 0,
    total_size_bytes: 10, content_updated_at: 1_700_000_000, region: null,
  };
  act(() => { root!.render(<FileInfoDialog target={{ type: 'folder', item }} location={location} onClose={() => {}} />); });
  return document.querySelector<HTMLElement>('[data-slot="dialog-content"]')!;
}

// The dialog shows the whole name and the whole path, so with long names it can
// be taller than the window. jsdom has no layout, so the first case asserts the
// classes.
describe('FileInfoDialog of a folder deep below long names', () => {
  it('shows them in full and scrolls inside the window', () => {
    const dialog = open();
    expect(dialog.textContent).toContain(location);
    expect(dialog.className).toContain('max-h-[90vh]');
    expect(dialog.className).toContain('overflow-y-auto');
  });

  it('opens at its top: the focus is on the dialog, not on the ID button at its end', async () => {
    const dialog = open();
    // The focus moves on the next frame.
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(dialog);
  });
});
