import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ListCover } from './list-cover';

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
let root: Root | null = null;
let el: HTMLDivElement | null = null;
afterEach(() => { if (root) act(() => root!.unmount()); el?.remove(); root = null; el = null; });

async function mount(node: React.ReactNode) {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => { root!.render(node); });
}
const imgs = () => [...el!.querySelectorAll('img')];

describe('ListCover', () => {
  it('asks /thumb with noraw=1 for audio ids, so the server never redirects to the song', async () => {
    await mount(<ListCover fileIds={['a', 'b', 'c', 'd']} size="card" kind="playlist" />);
    expect(imgs()).toHaveLength(4);
    for (const i of imgs()) {
      expect(i.getAttribute('src')).toContain('/thumb?');
      expect(i.getAttribute('src')).toContain('noraw=1');
    }
  });

  it('shows the note after one failed load, with no /raw fallback', async () => {
    await mount(<ListCover fileIds={['a']} size="row" kind="album" />);
    await act(async () => { imgs()[0].dispatchEvent(new Event('error')); });
    expect(imgs()).toHaveLength(0);
    expect(el!.querySelector('[data-cover="empty"]')).not.toBeNull();
  });

  it('shows the note with no ids', async () => {
    await mount(<ListCover fileIds={[]} size="card" kind="playlist" />);
    expect(el!.querySelector('[data-list-cover="empty"]')).not.toBeNull();
  });

  it('shows a chosen image cover through the normal thumbnail path, without noraw', async () => {
    await mount(<ListCover fileIds={['song1']} coverFileId="img1" size="hero" kind="album" />);
    expect(el!.querySelector('[data-list-cover="chosen"]')).not.toBeNull();
    const src = imgs()[0].getAttribute('src') ?? '';
    expect(src).toContain('/img1/');
    expect(src).not.toContain('noraw');
  });

  it('keeps audio ids on the noraw path when there is no chosen cover', async () => {
    await mount(<ListCover fileIds={['song1']} coverFileId={null} size="card" kind="album" />);
    expect(imgs()[0].getAttribute('src')).toContain('noraw=1');
  });
});
