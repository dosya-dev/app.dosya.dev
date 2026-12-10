import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const { YearBar, monthTicks, tickAt, railPlan, busyMonths, useVisibleMonth } = await import('./year-bar');
const { renderInLocale } = await import('../../../tests/helpers/i18n-sweep');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null; container = null;
  vi.unstubAllGlobals();
});

async function render(node: React.ReactNode) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root!.render(node); });
}

const COUNTS = { '2025-07': 10, '2025-06': 1, '2024-12': 40, '2023-01': 5 };
const rail = () => container!.querySelector<HTMLElement>('[data-testid="year-bar"]')!;

describe('monthTicks', () => {
  it('orders months newest first, spaced by count, with a floor for tiny months', () => {
    const ticks = monthTicks(COUNTS);
    expect(ticks.map((x) => x.key)).toEqual(['2025-07', '2025-06', '2024-12', '2023-01']);
    expect(ticks[0].start).toBe(0);
    const share = (i: number) => (ticks[i + 1]?.start ?? 1) - ticks[i].start;
    expect(share(2)).toBeGreaterThan(share(0));
    expect(share(1)).toBeGreaterThanOrEqual(0.01);
    expect(tickAt(ticks, 0)).toBe(0);
    expect(tickAt(ticks, 0.999)).toBe(3);
  });
});

describe('railPlan', () => {
  it('labels each year at its first band and skips one that would sit on the year above', () => {
    // 2025 holds nearly everything; 2024 and 2023 are one tiny month each, so their bands are a few px apart.
    const counts = { '2025-06': 1000, '2025-05': 1000, '2024-03': 1, '2023-02': 1 };
    const ticks = monthTicks(counts);
    const tall = railPlan(ticks, 4000);
    expect(tall.years.map((x) => x.year)).toEqual(['2025', '2024', '2023']);
    expect(tall.years[0].top).toBe(0);
    expect(tall.years[1].tick.key).toBe('2024-03');
    const short = railPlan(ticks, 400);
    // 2024 starts ~390 px down, 2023 about 5 px below it (clamped to the bottom): only one of them fits.
    expect(short.years.map((x) => x.year)).toEqual(['2025', '2024']);
    const tops = short.years.map((x) => x.top * 400);
    for (let i = 1; i < tops.length; i++) expect(tops[i] - tops[i - 1]).toBeGreaterThanOrEqual(16);
    // A label never hangs past the bottom of the rail.
    for (const x of short.years) expect(x.top * 400).toBeLessThanOrEqual(400 - 12);
    // Unknown height: every year.
    expect(railPlan(ticks, 0).years.map((x) => x.year)).toEqual(['2025', '2024', '2023']);
  });

  it('marks a gap only where the years jump, with no room kept for the missing ones', () => {
    const counts = { '2026-04': 30, '2025-01': 30, '2018-07': 30, '2012-03': 30 };
    const ticks = monthTicks(counts);
    const plan = railPlan(ticks, 800);
    expect(plan.gaps.map((g) => `${g.newer}-${g.older}`)).toEqual(['2025-2018', '2018-2012']);
    expect(plan.gaps[0].at).toBeCloseTo(ticks.find((x) => x.year === '2018')!.start);
    // Four equal months, four equal bands: the missing years take no space.
    expect(ticks[2].start).toBeCloseTo(0.5);
  });

  it('drops a gap mark that would run into the label above', () => {
    const counts = { '2026-04': 1, '2018-07': 1000 };
    const plan = railPlan(monthTicks(counts), 400);
    // 2026 is a sliver at the top: 2018 starts ~5 px down, no room for "···" under the 2026 label.
    expect(plan.gaps).toEqual([]);
    expect(railPlan(monthTicks({ '2026-04': 1000, '2018-07': 1000 }), 400).gaps).toHaveLength(1);
  });
});

describe('busyMonths', () => {
  it('is the months above the median', () => {
    expect([...busyMonths(monthTicks({ '2025-01': 1, '2025-02': 5, '2025-03': 9, '2025-04': 20 }))].sort()).toEqual(['2025-03', '2025-04']);
    expect(busyMonths(monthTicks({ '2025-01': 3, '2025-02': 3 })).size).toBe(0);
  });
});

const RECT = { top: 0, height: 1000, left: 0, right: 60, bottom: 1000, width: 60, x: 0, y: 0, toJSON: () => ({}) };
const readout = () => container!.querySelector('[data-testid="year-bar-label"]');
const pointer = (type: string, init: MouseEventInit & { pointerType?: string } = {}) => {
  const e = new MouseEvent(type, { bubbles: true, ...init });
  Object.defineProperty(e, 'pointerType', { value: init.pointerType ?? 'mouse' });
  return e;
};

describe('YearBar', () => {
  it('draws a tick per month, year labels only, and no month labels or dots', async () => {
    await render(<YearBar counts={COUNTS} kind="photos" onJump={() => {}} />);
    const ticks = [...rail().querySelectorAll<HTMLElement>('[data-tick]')];
    expect(ticks.map((x) => x.getAttribute('data-tick'))).toEqual(['2025-07', '2025-06', '2024-12', '2023-01']);
    // Ticks are 1px lines, longer for the busy months (above the median: 2025-07 and 2024-12).
    for (const x of ticks) {
      expect(x.className).toContain('h-px');
      expect(x.className).not.toContain('rounded-full');
    }
    expect(ticks.filter((x) => x.hasAttribute('data-busy')).map((x) => x.dataset.tick)).toEqual(['2025-07', '2024-12']);
    expect(ticks[0].style.width).toBe('12px');
    expect(ticks[1].style.width).toBe('7px');
    expect([...rail().querySelectorAll('[data-year]')].map((x) => x.textContent)).toEqual(['2025', '2024', '2023']);
    expect(rail().querySelector('[data-month-label]')).toBeNull();
    expect(rail().textContent).not.toMatch(/Jul|Jun|Dec|Jan/);
    expect(rail().getAttribute('role')).toBe('slider');
    expect(rail().getAttribute('aria-valuetext')).toBe('July 2025');
    expect(readout()).toBeNull();
  });

  it('draws "···" between years that are not next to each other', async () => {
    await render(<YearBar counts={{ '2026-04': 30, '2025-01': 30, '2018-07': 30, '2012-03': 30 }} kind="photos" onJump={() => {}} />);
    expect([...rail().querySelectorAll('[data-gap]')].map((x) => [x.getAttribute('data-gap'), x.textContent])).toEqual([['2025-2018', '···'], ['2018-2012', '···']]);
  });

  it('shows the readout only while pointing or dragging', async () => {
    await render(<YearBar counts={COUNTS} kind="photos" onJump={() => {}} />);
    rail().getBoundingClientRect = () => RECT;
    await act(async () => { rail().dispatchEvent(pointer('pointermove', { clientY: 1 })); });
    expect(readout()!.textContent).toBe('July 2025 · 10 photos');
    expect(container!.querySelector('[data-testid="year-bar-readout-line"]')).not.toBeNull();
    await act(async () => { rail().dispatchEvent(pointer('pointerout', { clientY: 1 })); });
    expect(readout()).toBeNull();
    expect(container!.querySelector('[data-testid="year-bar-readout-line"]')).toBeNull();
  });

  it('a touch drag scrubs with the readout and lets go of it on lift', async () => {
    const onJump = vi.fn();
    await render(<YearBar counts={COUNTS} kind="photos" onJump={onJump} />);
    rail().getBoundingClientRect = () => RECT;
    await act(async () => { rail().dispatchEvent(pointer('pointerdown', { clientY: 1, button: 0, pointerType: 'touch' })); });
    expect(onJump).toHaveBeenLastCalledWith('2025-07', false);
    expect(readout()!.textContent).toBe('July 2025 · 10 photos');
    await act(async () => { rail().dispatchEvent(pointer('pointermove', { clientY: 999, pointerType: 'touch' })); });
    expect(onJump).toHaveBeenLastCalledWith('2023-01', true);
    expect(readout()!.textContent).toBe('January 2023 · 5 photos');
    await act(async () => { rail().dispatchEvent(pointer('pointerup', { clientY: 999, pointerType: 'touch' })); });
    expect(readout()).toBeNull();
  });

  it('keyboard focus shows the readout; a click does not leave it behind', async () => {
    await render(<YearBar counts={COUNTS} kind="photos" current="2024-12" onJump={() => {}} />);
    await act(async () => { rail().focus(); });
    expect(readout()!.textContent).toBe('December 2024 · 40 photos');
    await act(async () => { rail().blur(); });
    expect(readout()).toBeNull();
    rail().getBoundingClientRect = () => RECT;
    await act(async () => {
      rail().dispatchEvent(pointer('pointerdown', { clientY: 1, button: 0 }));
      rail().focus();
      rail().dispatchEvent(pointer('pointerup', { clientY: 1 }));
      // React builds onPointerLeave from pointerout.
      rail().dispatchEvent(pointer('pointerout', { clientY: 1 }));
    });
    expect(readout()).toBeNull();
  });

  it('ArrowDown moves to the next (older) month and jumps there; End to the last', async () => {
    const onJump = vi.fn();
    await render(<YearBar counts={COUNTS} kind="photos" current="2025-07" onJump={onJump} />);
    await act(async () => { rail().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })); });
    expect(onJump).toHaveBeenLastCalledWith('2025-06', false);
    expect(rail().getAttribute('aria-valuetext')).toBe('June 2025');
    await act(async () => { rail().dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })); });
    expect(onJump).toHaveBeenLastCalledWith('2023-01', false);
    expect(readout()!.textContent).toBe('January 2023 · 5 photos');
    await act(async () => { rail().dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true })); });
    expect(onJump).toHaveBeenLastCalledWith('2025-07', false);
    expect(rail().getAttribute('aria-valuenow')).toBe('0');
    expect(rail().getAttribute('aria-valuemax')).toBe('3');
  });

  it('moves its marker to the month in view and lights that year', async () => {
    let observe: ((entries: Partial<IntersectionObserverEntry>[]) => void) | null = null;
    const targets: Element[] = [];
    vi.stubGlobal('IntersectionObserver', class {
      constructor(cb: (entries: Partial<IntersectionObserverEntry>[]) => void) { observe = cb; }
      observe(el: Element) { targets.push(el); }
      disconnect() {}
      unobserve() {}
    });
    const keys = Object.keys(COUNTS);
    function Harness() {
      const current = useVisibleMonth(keys);
      return (
        <>
          {keys.map((k) => <section key={k} data-month={k} />)}
          <YearBar counts={COUNTS} kind="photos" current={current} onJump={() => {}} />
        </>
      );
    }
    await render(<Harness />);
    expect(targets).toHaveLength(4);
    const at = (key: string) => targets.find((el) => (el as HTMLElement).dataset.month === key)!;
    await act(async () => { observe!([{ target: at('2024-12'), isIntersecting: true }]); });
    const marker = () => container!.querySelector('[data-testid="year-bar-marker"]')!;
    expect(marker().getAttribute('data-at')).toBe('2024-12');
    expect(container!.querySelector('[data-year="2024"]')!.className).toContain('text-green');
    expect(container!.querySelector('[data-year="2025"]')!.className).not.toContain('text-green');
    expect(marker().className).toContain('bg-green');
    expect(marker().className).toContain('ring-background');
    expect(container!.querySelector('[data-testid="year-bar-marker-label"]')).toBeNull();
    expect(container!.querySelector('[data-tick="2024-12"]')!.hasAttribute('data-selected')).toBe(true);
    await act(async () => { observe!([{ target: at('2025-06'), isIntersecting: true }]); });
    expect(marker().getAttribute('data-at')).toBe('2025-06');
  });

  it('mirrors to the inline end in right-to-left', async () => {
    const r = await renderInLocale(<YearBar counts={COUNTS} kind="photos" current="2024-12" onJump={() => {}} />, 'ar');
    try {
      const el = document.querySelector<HTMLElement>('[data-testid="year-bar"]')!;
      // Pinned to the pane's left edge, not its right.
      expect(el.style.left).not.toBe('');
      expect(el.style.right).toBe('');
      const track = el.querySelector<HTMLElement>('[data-testid="year-bar-track"]')!;
      expect(track.style.insetInlineEnd).toBe('12px');
      expect(el.querySelector('[data-testid="year-bar-fade"]')!.className).toContain('rtl:bg-linear-to-r');
      expect(document.documentElement.dir).toBe('rtl');
    } finally {
      r.unmount();
    }
  });
});
