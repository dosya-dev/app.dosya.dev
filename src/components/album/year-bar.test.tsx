import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const { YearBar, monthTicks, tickAt, labelPlan, shortMonth, useVisibleMonth } = await import('./year-bar');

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

describe('labelPlan', () => {
  it('keeps every year, and month names only where there is room', () => {
    const counts: Record<string, number> = {};
    for (let m = 1; m <= 12; m++) counts[`2025-${String(m).padStart(2, '0')}`] = 10;
    counts['2024-12'] = 10;
    const ticks = monthTicks(counts);
    // Tall rail: every month except the two the year labels sit on.
    const tall = labelPlan(ticks, 1300);
    expect(tall.years.map((x) => x.key)).toEqual(['2025-12', '2024-12']);
    expect(tall.months).toHaveLength(11);
    // Short rail: 100 px per month gap is 7.7 px, so only every other month fits.
    const short = labelPlan(ticks, 100);
    expect(short.years.map((x) => x.year)).toEqual(['2025', '2024']);
    const ys = [...short.years, ...short.months].map((x) => x.pos * 100).sort((a, b) => a - b);
    for (let i = 1; i < ys.length; i++) expect(ys[i] - ys[i - 1]).toBeGreaterThanOrEqual(14);
    // Unknown height: years only.
    expect(labelPlan(ticks, 0).months).toEqual([]);
  });

  it('names months the short way in the app language', () => {
    expect(shortMonth('2026-08')).toBe('Aug');
  });
});

describe('YearBar', () => {
  it('draws a tick per month in counts and the years as labels', async () => {
    await render(<YearBar counts={COUNTS} kind="photos" onJump={() => {}} />);
    expect([...rail().querySelectorAll('[data-tick]')].map((x) => x.getAttribute('data-tick'))).toEqual(['2025-07', '2025-06', '2024-12', '2023-01']);
    expect([...rail().querySelectorAll('[data-year]')].map((x) => x.textContent)).toEqual(['2025', '2024', '2023']);
    expect(rail().getAttribute('role')).toBe('slider');
    expect(rail().getAttribute('aria-valuetext')).toBe('July 2025');
  });

  it('says which month is under the pointer, with its count', async () => {
    await render(<YearBar counts={COUNTS} kind="photos" onJump={() => {}} />);
    rail().getBoundingClientRect = () => ({ top: 0, height: 1000, left: 0, right: 60, bottom: 1000, width: 60, x: 0, y: 0, toJSON: () => ({}) });
    await act(async () => { rail().dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientY: 1 })); });
    expect(container!.querySelector('[data-testid="year-bar-label"]')!.textContent).toBe('July 2025 · 10 photos');
  });

  it('ArrowDown moves to the next (older) month and jumps there; End to the last', async () => {
    const onJump = vi.fn();
    await render(<YearBar counts={COUNTS} kind="photos" current="2025-07" onJump={onJump} />);
    await act(async () => { rail().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })); });
    expect(onJump).toHaveBeenLastCalledWith('2025-06', false);
    expect(rail().getAttribute('aria-valuetext')).toBe('June 2025');
    await act(async () => { rail().dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })); });
    expect(onJump).toHaveBeenLastCalledWith('2023-01', false);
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
    expect(container!.querySelector('[data-testid="year-bar-marker-label"]')!.textContent).toBe('Dec 2024');
    expect(container!.querySelector('[data-tick="2024-12"]')!.hasAttribute('data-selected')).toBe(true);
    await act(async () => { observe!([{ target: at('2025-06'), isIntersecting: true }]); });
    expect(marker().getAttribute('data-at')).toBe('2025-06');
  });
});
