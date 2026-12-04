import { describe, it, expect, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { NewMenu } from './new-menu';

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

async function openMenu(ui: React.ReactElement) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(ui));
  const trigger = host.querySelector('button')!;
  await act(async () => {
    trigger.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    trigger.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    trigger.click();
  });
  return [...document.querySelectorAll('[role="menuitem"]')] as HTMLElement[];
}

describe('NewMenu Microsoft 365 entries', () => {
  it('names each app explicitly, with its icon, and only when offered', async () => {
    const onNewOffice = vi.fn();
    const items = await openMenu(<NewMenu onNewFile={() => {}} onNewOffice={onNewOffice} />);
    const names = items.map((i) => i.getAttribute('aria-label'));
    expect(names).toEqual(expect.arrayContaining([
      'New in Microsoft Word for the web', 'New in Microsoft Excel for the web', 'New in Microsoft PowerPoint for the web',
    ]));
    const word = items.find((i) => i.getAttribute('aria-label') === 'New in Microsoft Word for the web')!;
    expect(word.querySelector('img')?.getAttribute('src')).toBe('/microsoft/word.svg');
    expect(word.textContent).toContain('New in Microsoft Word for the web');
    await act(async () => word.click());
    expect(onNewOffice).toHaveBeenCalledWith('word');
  });

  it('has no Microsoft 365 entries without the feature', async () => {
    const items = await openMenu(<NewMenu onNewFile={() => {}} />);
    expect(items.length).toBeGreaterThan(0);
    expect(items.some((i) => /for the web/.test(i.getAttribute('aria-label') ?? ''))).toBe(false);
  });
});
