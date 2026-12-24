import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { FolderLockedPanel } from './folder-locked-panel';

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

// jsdom has no layout, so this asserts the classes. The panel centres its
// lines, and a centred line is as wide as its longest word.
describe('FolderLockedPanel with a folder name of 255 characters', () => {
  it('keeps the heading within the page and breaks the name', () => {
    const name = 'n'.repeat(255);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => { root!.render(<FolderLockedPanel folderId="d1" folderName={name} onUnlocked={() => {}} onBack={() => {}} />); });
    const heading = [...container.querySelectorAll('p')].find((p) => p.textContent?.includes(name))!;
    expect(heading.className).toContain('max-w-full');
    expect(heading.className).toContain('break-words');
  });
});
