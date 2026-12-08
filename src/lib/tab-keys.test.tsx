import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { onTabListKeyDown } from './tab-keys';

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => { if (root) act(() => root!.unmount()); container?.remove(); root = null; container = null; });

function Views({ dir }: { dir?: 'rtl' }) {
  const [v, setV] = useState('agenda');
  return (
    <div dir={dir} role="tablist" aria-label="View">
      {['agenda', 'month', 'source'].map((x) => (
        <button key={x} type="button" role="tab" aria-selected={v === x} tabIndex={v === x ? 0 : -1} onKeyDown={onTabListKeyDown} onClick={() => setV(x)}>{x}</button>
      ))}
    </div>
  );
}

async function mount(dir?: 'rtl') {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root!.render(<Views dir={dir} />); });
  return [...container.querySelectorAll<HTMLElement>('[role=tab]')];
}
const key = (k: string) => act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })); });
const selected = () => container!.querySelector('[aria-selected=true]')!.textContent;

describe('onTabListKeyDown', () => {
  it('is one Tab stop; arrows move and select, wrapping; Home and End jump', async () => {
    const tabs = await mount();
    expect(tabs.map((t) => t.tabIndex)).toEqual([0, -1, -1]);
    tabs[0].focus();
    await key('ArrowRight');
    expect(selected()).toBe('month');
    expect(document.activeElement).toBe(tabs[1]);
    await key('ArrowRight');
    await key('ArrowRight');
    expect(selected()).toBe('agenda');
    await key('ArrowLeft');
    expect(selected()).toBe('source');
    await key('Home');
    expect(selected()).toBe('agenda');
    await key('End');
    expect(selected()).toBe('source');
  });

  it('follows reading direction in a right-to-left list', async () => {
    const tabs = await mount('rtl');
    tabs[0].focus();
    await key('ArrowLeft');
    expect(selected()).toBe('month');
  });
});
