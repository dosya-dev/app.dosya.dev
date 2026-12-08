import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { LayoutCards, LAYOUT_ICON } from './layout-cards';
import { LayoutBadge } from './layout-badge';
import type { AlbumLayout } from '@/lib/album-layout';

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

function Harness({ initial = 'gallery' as AlbumLayout }) {
  const [v, setV] = useState<AlbumLayout>(initial);
  return <LayoutCards value={v} onChange={setV} />;
}
async function mount(node: React.ReactNode) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root!.render(node); });
}
const radios = () => [...container!.querySelectorAll<HTMLElement>('[role="radio"]')];

describe('LayoutCards', () => {
  it('is a radiogroup of four radios with the value checked and its longer line below', async () => {
    await mount(<Harness initial="story" />);
    expect(container!.querySelector('[role="radiogroup"]')).not.toBeNull();
    expect(radios().map((r) => r.getAttribute('data-layout'))).toEqual(['gallery', 'trip', 'story', 'board']);
    expect(radios().map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'false', 'true', 'false']);
    expect(container!.textContent).toContain('Big photos and captions, day by day.');
    expect(container!.textContent).toContain('Made for one event or one year.');
  });

  it('clicking a card picks it', async () => {
    await mount(<Harness />);
    await act(async () => { radios()[1].click(); });
    expect(radios()[1].getAttribute('aria-checked')).toBe('true');
    expect(radios()[0].getAttribute('aria-checked')).toBe('false');
    expect(container!.textContent).toContain('Opens with a map of where you went');
  });

  it('arrow keys move the choice between the radios, wrapping, with a roving tabindex', async () => {
    await mount(<Harness />);
    expect(radios().map((r) => r.tabIndex)).toEqual([0, -1, -1, -1]);
    const key = (el: HTMLElement, k: string) => act(async () => { el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })); });
    await key(radios()[0], 'ArrowRight');
    expect(radios()[1].getAttribute('aria-checked')).toBe('true');
    await key(radios()[1], 'ArrowLeft');
    await key(radios()[0], 'ArrowLeft');
    expect(radios()[3].getAttribute('aria-checked')).toBe('true');
    await key(radios()[3], 'ArrowDown');
    expect(radios()[0].getAttribute('aria-checked')).toBe('true');
  });

  it('has an icon per layout and a badge that reads the name, Gallery when unknown', async () => {
    expect(Object.keys(LAYOUT_ICON).sort()).toEqual(['board', 'gallery', 'story', 'trip']);
    await mount(<><LayoutBadge layout="trip" /><LayoutBadge layout={'bogus' as AlbumLayout} /></>);
    expect(container!.textContent).toBe('TripGallery');
  });
});
