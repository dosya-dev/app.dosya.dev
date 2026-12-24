import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Dialog, DialogContent, DialogTitle } from './dialog';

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

function classesOf(className?: string): string[] {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(<Dialog open><DialogContent className={className}><DialogTitle>Move</DialogTitle></DialogContent></Dialog>);
  });
  return document.querySelector('[data-slot="dialog-content"]')!.className.split(/\s+/);
}

// jsdom has no layout, so these assert the classes. A grid without a column of
// its own makes one as wide as the widest line in it that cannot wrap, so one
// file or folder name of 255 characters pushed everything past the box.
describe('DialogContent around a very long name', () => {
  it('has one column that is never wider than the box, and breaks a word that is', () => {
    expect(classesOf()).toEqual(expect.arrayContaining(['grid', 'grid-cols-1', 'break-words']));
  });

  it('leaves a dialog that lays out its own content alone', () => {
    const classes = classesOf('flex max-h-[85vh] flex-col');
    expect(classes).toEqual(expect.arrayContaining(['flex', 'flex-col']));
    expect(classes).not.toContain('grid');
  });
});
