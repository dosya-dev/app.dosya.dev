import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ViewerImageStage, fitScale, needsOriginal, wheelZoom, MAX_UPSCALE, MIN_ZOOM, MAX_ZOOM } from './viewer-image-stage';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

describe('fitScale', () => {
  it('shrinks a large image to the box', () => {
    expect(fitScale(4000, 3000, 1000, 1000)).toBe(0.25);
  });
  it('enlarges a small photo to fill the box (the old viewer never did)', () => {
    expect(fitScale(800, 600, 1600, 1600)).toBe(2);
  });
  it('stops enlarging at MAX_UPSCALE so an icon does not turn to blocks', () => {
    expect(fitScale(32, 32, 2000, 2000)).toBe(MAX_UPSCALE);
  });
  it('is 1 while sizes are unknown', () => {
    expect(fitScale(0, 0, 1000, 1000)).toBe(1);
    expect(fitScale(100, 100, 0, 0)).toBe(1);
  });
});

describe('needsOriginal', () => {
  it('only when the preview was capped and the screen draws more pixels than it has', () => {
    expect(needsOriginal(1600, 1000, 1)).toBe(false);
    expect(needsOriginal(1600, 1000, 2)).toBe(true);   // retina fit
    expect(needsOriginal(1600, 3200, 1)).toBe(true);   // zoomed in
    expect(needsOriginal(900, 3000, 2)).toBe(false);   // preview IS the original
  });
});

describe('wheelZoom', () => {
  it('wheel up zooms in, down zooms out, by the same ratio at any zoom', () => {
    expect(wheelZoom(100, -100)).toBeGreaterThan(100);
    expect(wheelZoom(100, 100)).toBeLessThan(100);
    expect(wheelZoom(200, -100) / 200).toBeCloseTo(wheelZoom(100, -100) / 100, 1);
  });
  it('a pinch (small ctrl deltas) moves faster than the same delta from a wheel', () => {
    expect(wheelZoom(100, -10, { pinch: true })).toBeGreaterThan(wheelZoom(100, -10));
  });
  it('counts a line-mode notch as 16px and stays inside the button range', () => {
    expect(wheelZoom(100, -3, { lineMode: true })).toBe(wheelZoom(100, -48));
    expect(wheelZoom(MAX_ZOOM, -1000)).toBe(MAX_ZOOM);
    expect(wheelZoom(MIN_ZOOM, 1000)).toBe(MIN_ZOOM);
  });
});

describe('ViewerImageStage', () => {
  let root: Root | null = null;
  let host: HTMLDivElement | null = null;
  const realDescriptors = {
    w: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth'),
    h: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight'),
    cw: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth'),
    ch: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight'),
  };

  afterEach(() => {
    if (root) act(() => root!.unmount());
    host?.remove();
    root = null;
    if (realDescriptors.w) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', realDescriptors.w);
    if (realDescriptors.h) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', realDescriptors.h);
    if (realDescriptors.cw) Object.defineProperty(HTMLElement.prototype, 'clientWidth', realDescriptors.cw);
    if (realDescriptors.ch) Object.defineProperty(HTMLElement.prototype, 'clientHeight', realDescriptors.ch);
    vi.unstubAllGlobals();
  });

  function mount(zoom: number, onZoomChange?: (z: number) => void, query?: string) {
    // A 1000x800 stage: 952x752 inside the 24px inset.
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 1000 });
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 800 });
    // Classic 15px scrollbars inside that box. Fit must not follow them, or a
    // zoom just past 100% loops: scrollbars on, fit shrinks, scrollbars off...
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 985 });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 785 });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    const render = (z: number) => act(() => {
      root!.render(createElement(ViewerImageStage, { fileId: 'f1', fileName: 'photo.jpg', query, zoom: z, onZoomChange }));
    });
    render(zoom);
    return render;
  }

  function loadPreview(w: number, h: number) {
    const img = host!.querySelector('img')!;
    Object.defineProperty(img, 'naturalWidth', { configurable: true, value: w });
    Object.defineProperty(img, 'naturalHeight', { configurable: true, value: h });
    act(() => { img.dispatchEvent(new Event('load')); });
    return img;
  }

  it('sizes the image by layout: fit enlarges it, zoom grows its scroll area', () => {
    const render = mount(100);
    loadPreview(400, 300);
    const box = host!.querySelector<HTMLElement>('[data-testid="viewer-image-box"]')!;
    expect(box.style.width).toBe('952px');   // 400 x 2.38: enlarged to the stage width
    expect(box.style.height).toBe('714px');
    expect(box.querySelector('img')!.className).toContain('w-full h-full');
    render(200);
    expect(box.style.width).toBe('1904px');  // real size, so the scroller reaches every edge
    render(101);
    expect(box.style.width).toBe('962px');   // just past fit: one stable size, scrollbars or not
  });

  it('swaps in the original once zoom needs more pixels than the 1600px preview has', () => {
    const made: { src: string; onload: (() => void) | null; naturalWidth: number; naturalHeight: number }[] = [];
    vi.stubGlobal('Image', class {
      src = ''; onload: (() => void) | null = null; naturalWidth = 0; naturalHeight = 0;
      constructor() { made.push(this); }
    });
    const render = mount(100);
    loadPreview(1600, 1200);
    expect(made).toHaveLength(0);           // 952px wide on a 1x screen: the preview is enough

    render(300);
    expect(made).toHaveLength(1);
    expect(made[0].src).toMatch(/\/api\/files\/f1\/raw$/);
    act(() => { made[0].naturalWidth = 4000; made[0].naturalHeight = 3000; made[0].onload!(); });
    const shown = host!.querySelector<HTMLImageElement>('img[data-original]')!;
    expect(shown.getAttribute('src')).toMatch(/\/api\/files\/f1\/raw$/);
    const box = host!.querySelector<HTMLElement>('[data-testid="viewer-image-box"]')!;
    expect(box.style.width).toBe('2856px');  // same on-screen size as before the swap
  });

  // A locked file is served only to an address that carries its unlock token.
  it('asks for the preview and for the original with the query it is given', () => {
    const made: { src: string }[] = [];
    vi.stubGlobal('Image', class { src = ''; constructor() { made.push(this); } });
    const render = mount(100, undefined, 'ut=tok');
    expect(loadPreview(1600, 1200).getAttribute('src')).toMatch(/\/api\/files\/f1\/thumb\?(.*&)?ut=tok(&|$)/);
    render(300);
    expect(made.map((i) => i.src)).toEqual([expect.stringMatching(/\/api\/files\/f1\/raw\?ut=tok$/)]);
  });

  it('the wheel over the image zooms (and keeps the page still); with no handler it just scrolls', () => {
    const onZoom = vi.fn();
    mount(100, onZoom);
    loadPreview(400, 300);
    const scroller = host!.querySelector('[data-testid="viewer-image-scroll"]')!;
    const up = new WheelEvent('wheel', { deltaY: -100, clientX: 500, clientY: 400, bubbles: true, cancelable: true });
    act(() => { scroller.dispatchEvent(up); });
    expect(up.defaultPrevented).toBe(true);
    expect(onZoom).toHaveBeenCalledWith(wheelZoom(100, -100));
    act(() => root!.unmount());
    host!.remove();
    root = null;

    mount(100);
    const plain = new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true });
    act(() => { host!.querySelector('[data-testid="viewer-image-scroll"]')!.dispatchEvent(plain); });
    expect(plain.defaultPrevented).toBe(false);
  });
});
