/**
 * The timeline scrubber on the inline-end side of the Photos and Archive
 * feeds, in the manner of Google Photos: one tick per month of the whole
 * feed (the first page's `counts`, YYYY-MM keys, so months not loaded yet are
 * on it too), spaced by how many photos each month holds (with a floor so a
 * month of one photo stays reachable), the years as labels where they start,
 * and a marker on the month at the top of the view.
 *
 * Pointing at the rail says which month is there ("July 2025 · 10 photos");
 * a click jumps to it and a drag scrubs through the feed. useJumpToMonth
 * loads pages until the month is present, then scrolls to its section. The
 * rail is a slider for the keyboard: arrows month by month, Home and End.
 * Below md it is not drawn at all.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { formatDateWith } from '@/lib/format-locale';
import { useDir, useT } from '@/lib/i18n';
import { plural, type LibraryFeedKind } from '@/lib/library-request';

/** Years in `counts`, newest first, each with its total. */
export function yearsOf(counts: Record<string, number>): { year: string; count: number }[] {
  const byYear = new Map<string, number>();
  for (const [key, n] of Object.entries(counts)) {
    const year = key.slice(0, 4);
    if (!/^\d{4}$/.test(year)) continue;
    byYear.set(year, (byYear.get(year) ?? 0) + n);
  }
  return [...byYear.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([year, count]) => ({ year, count }));
}

export interface MonthTick {
  /** YYYY-MM */
  key: string;
  year: string;
  count: number;
  /** Where the month's band starts and its middle, 0 (top) to 1 (bottom). */
  start: number;
  pos: number;
}

/** The smallest share of the rail one month gets, so a tiny month is still a target. */
const MIN_SHARE = 0.012;

/** The months in `counts`, newest first, each with its band on the rail. Pure, so it is unit tested. */
export function monthTicks(counts: Record<string, number>, minShare = MIN_SHARE): MonthTick[] {
  const months = Object.entries(counts)
    .filter(([key, n]) => /^\d{4}-\d{2}$/.test(key) && n > 0)
    .sort((a, b) => b[0].localeCompare(a[0]));
  const total = months.reduce((s, [, n]) => s + n, 0);
  if (total === 0) return [];
  const raw = months.map(([, n]) => Math.max(n / total, minShare));
  const sum = raw.reduce((s, x) => s + x, 0);
  let at = 0;
  return months.map(([key, count], i) => {
    const share = raw[i] / sum;
    const tick = { key, year: key.slice(0, 4), count, start: at, pos: at + share / 2 };
    at += share;
    return tick;
  });
}

/** The month whose band holds `fraction` (0..1) of the rail. */
export function tickAt(ticks: MonthTick[], fraction: number): number {
  if (ticks.length === 0) return -1;
  for (let i = ticks.length - 1; i >= 0; i--) if (fraction >= ticks[i].start) return i;
  return 0;
}

/** "July 2025" in the app's language. */
export function monthLabel(key: string): string {
  const [y, m] = key.split('-').map(Number);
  return formatDateWith(Date.UTC(y, m - 1, 1) / 1000, { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** "Aug" ("Ağu", "Aug.") in the app's language. */
export function shortMonth(key: string): string {
  const [y, m] = key.split('-').map(Number);
  return formatDateWith(Date.UTC(y, m - 1, 1) / 1000, { month: 'short', timeZone: 'UTC' });
}

/** "Aug 2026" in the app's language: the marker's label. */
export function shortMonthYear(key: string): string {
  const [y, m] = key.split('-').map(Number);
  return formatDateWith(Date.UTC(y, m - 1, 1) / 1000, { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** The smallest vertical distance, in px, between two labels on the rail. */
export const LABEL_GAP_PX = 14;

/**
 * Which labels the rail draws on a rail `height` px tall. Each year is
 * labelled at its newest month (the one the feed reaches first), unless it
 * would sit on the year above; months get their short name where there is
 * room (LABEL_GAP_PX from every label kept), and none while the height is
 * unknown. Pure, so it is unit tested.
 */
export function labelPlan(ticks: MonthTick[], height: number, gap = LABEL_GAP_PX): { years: MonthTick[]; months: MonthTick[] } {
  const years: MonthTick[] = [];
  const minYearGap = height > 0 ? gap / height : 0.045;
  for (const x of ticks) {
    const last = years[years.length - 1];
    if (last?.year === x.year || ticks.some((o) => o.year === x.year && o.key > x.key)) continue;
    if (last && x.pos - last.pos < minYearGap) continue;
    years.push(x);
  }
  if (height <= 0) return { years, months: [] };
  const taken = years.map((x) => x.pos * height);
  const months: MonthTick[] = [];
  for (const x of ticks) {
    const y = x.pos * height;
    if (taken.some((o) => Math.abs(o - y) < gap)) continue;
    months.push(x);
    taken.push(y);
  }
  return { years, months };
}

/** The nearest ancestor that scrolls (the Album layout's content pane), else null for the window. */
function scrollParentOf(el: HTMLElement | null): HTMLElement | null {
  for (let at = el?.parentElement ?? null; at; at = at.parentElement) {
    const oy = getComputedStyle(at).overflowY;
    if (oy === 'auto' || oy === 'scroll') return at;
  }
  return null;
}

type RailBox = { top: number; height: number; left?: number; right?: number };

/**
 * Where the rail is pinned: the inline-end edge of the scrolling content
 * pane, from just under the Album tabs (or the pane's top once they have
 * scrolled away) to the bottom of the pane. Follows scroll and resize.
 */
function useRailBox(anchor: RefObject<HTMLElement | null>, rtl: boolean): RailBox | null {
  const [box, setBox] = useState<RailBox | null>(null);
  useEffect(() => {
    const el = anchor.current;
    if (!el) return;
    const pane = scrollParentOf(el);
    const measure = () => {
      // rtl-ok: physical geometry, viewport pixels for a fixed rail; the rtl branch below picks the side
      const r = pane ? pane.getBoundingClientRect() : { top: 0, bottom: window.innerHeight, left: 0, right: window.innerWidth };
      const tabs = pane?.querySelector('nav[data-album-tabs]')?.getBoundingClientRect();
      const top = Math.max(r.top, tabs ? tabs.bottom : r.top) + 8;
      const height = Math.max(0, r.bottom - top - 8);
      const contentLeft = pane ? r.left + pane.clientLeft : 0;
      const contentRight = pane ? contentLeft + pane.clientWidth : window.innerWidth;
      // rtl-ok: physical geometry, fixed-position offsets in viewport pixels; the rtl branch mirrors them
      const next: RailBox = rtl ? { top, height, left: contentLeft } : { top, height, right: window.innerWidth - contentRight };
      setBox((prev) => (prev && prev.top === next.top && prev.height === next.height && prev.left === next.left && prev.right === next.right ? prev : next));
    };
    measure();
    const target: HTMLElement | Window = pane ?? window;
    target.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure);
    const ro = typeof ResizeObserver !== 'undefined' && pane ? new ResizeObserver(measure) : null;
    ro?.observe(pane!);
    return () => { target.removeEventListener('scroll', measure); window.removeEventListener('resize', measure); ro?.disconnect(); };
  }, [anchor, rtl]);
  return box;
}

export interface YearBarProps {
  counts: Record<string, number>;
  /** What the feed shows, for the count in the label ("10 photos", "3 videos"). */
  kind: LibraryFeedKind;
  /** The month at the top of the view (useVisibleMonth), if known. */
  current?: string | null;
  /** Jump to a month; `instant` while dragging. */
  onJump: (monthKey: string, instant?: boolean) => void;
}

export function YearBar({ counts, kind, current, onJump }: YearBarProps) {
  const t = useT();
  const ticks = useMemo(() => monthTicks(counts), [counts]);
  const max = useMemo(() => ticks.reduce((m, x) => Math.max(m, x.count), 0), [ticks]);
  const railRef = useRef<HTMLDivElement | null>(null);
  const [hover, setHover] = useState<{ index: number; y: number } | null>(null);
  // The month the slider is on: the last one jumped to, else the one in view.
  const [chosen, setChosen] = useState<string | null>(null);
  const dragging = useRef(false);
  const lastJumped = useRef<string | null>(null);

  const currentIndex = current ? ticks.findIndex((x) => x.key === current) : -1;
  const chosenIndex = chosen ? ticks.findIndex((x) => x.key === chosen) : -1;
  const valueIndex = chosenIndex >= 0 ? chosenIndex : Math.max(currentIndex, 0);
  // Scrolling on its own hands the slider back to the view.
  useEffect(() => { if (!dragging.current) setChosen(null); }, [current]);

  const rtl = useDir() === 'rtl';
  const columnRef = useRef<HTMLDivElement | null>(null);
  const box = useRailBox(columnRef, rtl);
  const plan = useMemo(() => labelPlan(ticks, box?.height ?? 0), [ticks, box?.height]);

  const jumpTo = useCallback((index: number, instant = false) => {
    const tick = ticks[index];
    if (!tick) return;
    setChosen(tick.key);
    if (lastJumped.current === tick.key && instant) return;
    lastJumped.current = tick.key;
    onJump(tick.key, instant);
  }, [ticks, onJump]);

  const indexAt = (clientY: number): { index: number; y: number } | null => {
    const el = railRef.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (r.height <= 0) return null;
    const y = Math.min(Math.max(clientY - r.top, 0), r.height);
    return { index: tickAt(ticks, y / r.height), y };
  };

  if (ticks.length < 2) return null;

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const at = indexAt(e.clientY);
    setHover(at);
    if (dragging.current && at) jumpTo(at.index, true);
  };
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const at = indexAt(e.clientY);
    if (!at) return;
    dragging.current = true;
    lastJumped.current = null;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    jumpTo(at.index);
  };
  const endDrag = () => { dragging.current = false; };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    let next = -1;
    if (e.key === 'ArrowDown' || e.key === 'PageDown') next = Math.min(valueIndex + 1, ticks.length - 1);
    else if (e.key === 'ArrowUp' || e.key === 'PageUp') next = Math.max(valueIndex - 1, 0);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = ticks.length - 1;
    else return;
    e.preventDefault();
    if (next !== valueIndex) jumpTo(next);
  };

  const value = ticks[valueIndex];
  const markerIndex = currentIndex >= 0 ? currentIndex : valueIndex;
  const marker = ticks[markerIndex];
  const selectedKey = (chosenIndex >= 0 ? ticks[chosenIndex] : marker).key;
  const currentYear = selectedKey.slice(0, 4);
  const hovered = hover ? ticks[hover.index] : null;

  return (
    // Holds the rail's width in the feed's grid, so no tile sits under it; the rail itself is pinned to the pane.
    <div ref={columnRef} className="hidden md:block w-12 shrink-0" data-testid="year-bar-column">
      <div
        ref={railRef}
        role="slider"
        tabIndex={0}
        aria-label={t('common.label.jumpToYear')}
        aria-orientation="vertical"
        aria-valuemin={0}
        aria-valuemax={ticks.length - 1}
        aria-valuenow={valueIndex}
        aria-valuetext={monthLabel(value.key)}
        data-testid="year-bar"
        className="fixed z-20 w-16 cursor-pointer touch-none select-none rounded-md outline-none focus-visible:ring-2 focus-visible:ring-green-700 dark:focus-visible:ring-green-500"
        style={box ? { top: box.top, height: box.height, left: box.left, right: box.right } : undefined}
        onPointerMove={onPointerMove}
        onPointerLeave={() => { if (!dragging.current) setHover(null); }}
        onPointerDown={onPointerDown}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onKeyDown={onKeyDown}
      >
        {/* The track, at the inline end. */}
        <div aria-hidden className="absolute inset-y-0 end-4 w-0.5 rounded-full bg-foreground/30" />

        {ticks.map((x) => {
          const weight = max > 0 ? Math.sqrt(x.count / max) : 0;
          const size = 6 + Math.round(weight * 6);
          const selected = x.key === selectedKey;
          return (
            <span
              key={x.key}
              aria-hidden
              data-tick={x.key}
              data-selected={selected ? '' : undefined}
              // rtl-ok: mirrored, the dot's centre shift has its rtl: twin on the same element
              className={`absolute rounded-full bg-foreground -translate-y-1/2 translate-x-1/2 rtl:-translate-x-1/2 ${selected ? 'opacity-100 ring-2 ring-green-700 dark:ring-green-500 ring-offset-1 ring-offset-background' : 'opacity-70'}`}
              style={{ top: `${x.pos * 100}%`, insetInlineEnd: 17, width: size, height: size }}
            />
          );
        })}

        {plan.years.map((x) => (
          <span
            key={x.year}
            aria-hidden
            data-year={x.year}
            className={`absolute end-7 -translate-y-1/2 text-[13px] leading-none font-semibold tabular-nums ${x.year === currentYear ? 'text-green-700 dark:text-green-400' : 'text-foreground'}`}
            style={{ top: `${x.pos * 100}%` }}
          >
            {x.year}
          </span>
        ))}

        {plan.months.filter((x) => !box || Math.abs(x.pos - marker.pos) * box.height >= LABEL_GAP_PX).map((x) => (
          <span
            key={x.key}
            aria-hidden
            data-month-label={x.key}
            className="absolute end-7 -translate-y-1/2 text-[11px] leading-none text-muted-foreground whitespace-nowrap"
            style={{ top: `${x.pos * 100}%` }}
          >
            {shortMonth(x.key)}
          </span>
        ))}

        <span
          aria-hidden
          data-testid="year-bar-marker"
          data-at={marker.key}
          className="absolute end-1 h-1 w-7 -translate-y-1/2 rounded-full bg-green-500 transition-[top] duration-150 motion-reduce:transition-none"
          style={{ top: `${marker.pos * 100}%` }}
        />
        {/* The marker's month, always shown, over the label column (the hover label takes over while pointing). */}
        {!hovered && (
          <span
            aria-hidden
            data-testid="year-bar-marker-label"
            className="pointer-events-none absolute end-7 z-10 -translate-y-1/2 whitespace-nowrap rounded-full bg-green-600 px-2 py-0.5 text-[11px] font-semibold leading-tight text-white shadow-sm transition-[top] duration-150 motion-reduce:transition-none"
            style={{ top: `${marker.pos * 100}%` }}
          >
            {shortMonthYear(marker.key)}
          </span>
        )}

        {hovered && hover && (
          <span
            data-testid="year-bar-label"
            aria-hidden
            className="pointer-events-none absolute end-full me-2 -translate-y-1/2 whitespace-nowrap rounded-md border bg-popover px-2 py-1 text-xs font-medium text-popover-foreground shadow-md"
            style={{ top: hover.y }}
          >
            {monthLabel(hovered.key)} · <span className="tabular-nums">{plural(kind, hovered.count)}</span>
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * Jump to a month (YYYY-MM) or a year (YYYY): scroll to its section; while it
 * is not loaded, keep fetching pages until it is or the feed ends.
 */
export function useJumpToMonth(opts: { monthKeys: string[]; hasMore: boolean; isLoadingMore: boolean; loadMore: () => void }) {
  const [pending, setPending] = useState<{ key: string; instant: boolean } | null>(null);
  const { monthKeys, hasMore, isLoadingMore, loadMore } = opts;
  useEffect(() => {
    if (!pending) return;
    const want = pending.key;
    const key = monthKeys.find((k) => (want.length === 4 ? k.startsWith(want) : k === want))
      // A month past the end of the loaded pages that turns out empty: the next older one present.
      ?? (!hasMore && want.length > 4 ? monthKeys.find((k) => k < want) : undefined);
    if (key) {
      document.querySelector<HTMLElement>(`[data-month="${key}"]`)?.scrollIntoView?.({ behavior: pending.instant ? 'auto' : 'smooth', block: 'start' });
      setPending(null);
    } else if (hasMore) {
      if (!isLoadingMore) loadMore();
    } else {
      setPending(null);
    }
  }, [pending, monthKeys, hasMore, isLoadingMore, loadMore]);
  return useCallback((key: string, instant = false) => setPending({ key, instant }), []);
}

/** The month section nearest the top of the view, by IntersectionObserver on `[data-month]` sections. */
export function useVisibleMonth(monthKeys: string[]): string | null {
  const [current, setCurrent] = useState<string | null>(null);
  const joined = monthKeys.join('|');
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined' || monthKeys.length === 0) return;
    const visible = new Set<string>();
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const key = (e.target as HTMLElement).dataset.month;
        if (!key) continue;
        if (e.isIntersecting) visible.add(key); else visible.delete(key);
      }
      // Newest first, as the feed is: the first visible key is the top one.
      const top = monthKeys.find((k) => visible.has(k));
      if (top) setCurrent(top);
    }, { rootMargin: '0px 0px -60% 0px' });
    for (const key of monthKeys) {
      const el = document.querySelector(`section[data-month="${key}"]`);
      if (el) io.observe(el);
    }
    return () => io.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [joined]);
  return current;
}
