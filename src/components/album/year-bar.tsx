/**
 * The timeline scrubber on the inline-end side of the Photos and Archive
 * feeds, in the manner of Google Photos: one tick per month of the whole
 * feed (the first page's `counts`, YYYY-MM keys, so months not loaded yet are
 * on it too), spaced by how many photos each month holds (with a floor so a
 * month of one photo stays reachable). The look is quiet: a thin track, a
 * faint tick per month (longer for busy months), the years as small labels
 * where they start, a "···" where years are missing, and a small green marker
 * on the month at the top of the view.
 *
 * Pointing at, dragging or keyboard-focusing the rail shows a readout of the
 * month there ("July 2025 · 10 photos");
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

/** The smallest vertical distance, in px, between the tops of two year labels on the rail. */
export const YEAR_GAP_PX = 16;
/** A year label's height in px (12px text, leading-none). */
const YEAR_LABEL_PX = 12;

export interface RailYear {
  year: string;
  /** The year's first (newest) month, where its label sits. */
  tick: MonthTick;
  /** The label's top, 0 (top) to 1 (bottom) of the rail. */
  top: number;
}

export interface RailGap {
  /** The newer and the older year either side of the missing years ("2018", "2012"). */
  newer: string;
  older: string;
  /** Where the older year begins, 0..1: the "···" sits just above it. */
  at: number;
}

/**
 * What the rail writes beside its track on a rail `height` px tall: each
 * year's label at the top of its first band, skipped when it would sit within
 * YEAR_GAP_PX of the year label above, and a "···" where the years jump
 * (2018 then 2012), skipped when it would run into the label above. Months
 * get no labels. With the height unknown every year is kept and every gap
 * drawn. Pure, so it is unit tested.
 */
export function railPlan(ticks: MonthTick[], height: number, gap = YEAR_GAP_PX): { years: RailYear[]; gaps: RailGap[] } {
  const years: RailYear[] = [];
  const gaps: RailGap[] = [];
  const known = height > 0;
  const firsts = ticks.filter((x, i) => i === 0 || ticks[i - 1].year !== x.year);
  let lastTopPx = -Infinity;
  let prevYear: string | null = null;
  for (const x of firsts) {
    const startPx = x.start * height;
    if (prevYear && Number(prevYear) - Number(x.year) > 1) {
      // The "···" is about 8px tall and ends 2px above the older year's label.
      if (!known || startPx - 10 >= lastTopPx + YEAR_LABEL_PX + 2) gaps.push({ newer: prevYear, older: x.year, at: x.start });
    }
    prevYear = x.year;
    const topPx = known ? Math.min(startPx, height - YEAR_LABEL_PX) : 0;
    if (known && topPx - lastTopPx < gap) continue;
    years.push({ year: x.year, tick: x, top: known ? topPx / height : x.start });
    if (known) lastTopPx = topPx;
  }
  return { years, gaps };
}

/** Months above the median count are busy and get the longer tick. */
export function busyMonths(ticks: MonthTick[]): Set<string> {
  if (ticks.length === 0) return new Set();
  const sorted = ticks.map((x) => x.count).sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return new Set(ticks.filter((x) => x.count > median).map((x) => x.key));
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

/** Where the track sits, px from the rail's inline-end edge (its centre line is at TRACK_END + 1). */
const TRACK_END = 12;
const TRACK_MID = TRACK_END + 1;
/** Where the hover readout's inline-end edge sits, px from the rail's inline-end edge. */
const READOUT_END = 30;

export function YearBar({ counts, kind, current, onJump }: YearBarProps) {
  const t = useT();
  const ticks = useMemo(() => monthTicks(counts), [counts]);
  const busy = useMemo(() => busyMonths(ticks), [ticks]);
  const railRef = useRef<HTMLDivElement | null>(null);
  const [hover, setHover] = useState<{ index: number; y: number } | null>(null);
  // The readout shows for keyboard focus, not for the focus a click gives.
  const [keyboardFocus, setKeyboardFocus] = useState(false);
  const pointerFocus = useRef(false);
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
  const plan = useMemo(() => railPlan(ticks, box?.height ?? 0), [ticks, box?.height]);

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
    pointerFocus.current = true;
    setKeyboardFocus(false);
    const at = indexAt(e.clientY);
    if (!at) return;
    dragging.current = true;
    lastJumped.current = null;
    setHover(at);
    e.currentTarget.setPointerCapture?.(e.pointerId);
    jumpTo(at.index);
  };
  const endDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    dragging.current = false;
    // A touch or pen lifts away with no pointerleave to follow: drop the readout with it.
    if (e.pointerType !== 'mouse') setHover(null);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    let next = -1;
    if (e.key === 'ArrowDown' || e.key === 'PageDown') next = Math.min(valueIndex + 1, ticks.length - 1);
    else if (e.key === 'ArrowUp' || e.key === 'PageUp') next = Math.max(valueIndex - 1, 0);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = ticks.length - 1;
    else return;
    e.preventDefault();
    setKeyboardFocus(true);
    setHover(null);
    if (next !== valueIndex) jumpTo(next);
  };

  const value = ticks[valueIndex];
  const markerIndex = currentIndex >= 0 ? currentIndex : valueIndex;
  const marker = ticks[markerIndex];
  const selectedKey = (chosenIndex >= 0 ? ticks[chosenIndex] : marker).key;
  const currentYear = selectedKey.slice(0, 4);
  // The readout: the month under the pointer, else (keyboard focus) the slider's month.
  const readout = hover ? { tick: ticks[hover.index], top: `${hover.y}px` } : keyboardFocus ? { tick: value, top: `${value.pos * 100}%` } : null;

  return (
    // Holds the rail's width in the feed's grid, so no tile or control sits under it; the rail itself is pinned to the pane.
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
        className="group/rail fixed z-20 w-16 cursor-pointer touch-none select-none rounded-md outline-none focus-visible:ring-2 focus-visible:ring-green-700 dark:focus-visible:ring-green-500"
        style={box ? { top: box.top, height: box.height, left: box.left, right: box.right } : undefined}
        onPointerMove={onPointerMove}
        onPointerLeave={() => { if (!dragging.current) setHover(null); }}
        onPointerDown={onPointerDown}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onKeyDown={onKeyDown}
        onFocus={() => { if (!pointerFocus.current) setKeyboardFocus(true); pointerFocus.current = false; }}
        onBlur={() => { setKeyboardFocus(false); pointerFocus.current = false; }}
      >
        {/* A soft wash of the page colour toward the inline end, so the rail reads over photos. */}
        <div
          aria-hidden
          data-testid="year-bar-fade"
          className="pointer-events-none absolute -inset-y-2 inset-x-0 bg-linear-to-l from-background/90 via-background/60 to-transparent rtl:bg-linear-to-r"
        />

        {/* The track, at the inline end. */}
        <div aria-hidden data-testid="year-bar-track" className="absolute inset-y-0 w-0.5 rounded-full bg-muted-foreground/25" style={{ insetInlineEnd: TRACK_END }} />

        {ticks.map((x) => {
          const long = busy.has(x.key);
          const width = long ? 12 : 7;
          return (
            <span
              key={x.key}
              aria-hidden
              data-tick={x.key}
              data-busy={long ? '' : undefined}
              data-selected={x.key === selectedKey ? '' : undefined}
              className="absolute h-px -translate-y-1/2 bg-muted-foreground/45"
              style={{ top: `${x.pos * 100}%`, insetInlineEnd: TRACK_MID - width / 2, width }}
            />
          );
        })}

        {plan.gaps.map((g) => (
          <span
            key={`${g.newer}-${g.older}`}
            aria-hidden
            data-gap={`${g.newer}-${g.older}`}
            className="absolute end-5 -translate-y-full pb-0.5 text-[10px] leading-none tracking-widest text-muted-foreground/70"
            style={{ top: `${g.at * 100}%` }}
          >
            ···
          </span>
        ))}

        {plan.years.map((x) => (
          <span
            key={x.year}
            aria-hidden
            data-year={x.year}
            className={`absolute end-5 text-[12px] leading-none font-semibold tabular-nums ${x.year === currentYear ? 'text-green-700 dark:text-green-400' : 'text-muted-foreground'}`}
            style={{ top: `${x.top * 100}%` }}
          >
            {x.year}
          </span>
        ))}

        <span
          aria-hidden
          data-testid="year-bar-marker"
          data-at={marker.key}
          className="absolute h-[22px] w-2 -translate-y-1/2 rounded-full bg-green-600 ring-2 ring-background shadow-sm transition-[top] duration-150 motion-reduce:transition-none dark:bg-green-500"
          style={{ top: `clamp(11px, ${marker.pos * 100}%, calc(100% - 11px))`, insetInlineEnd: TRACK_MID - 4 }}
        />

        {readout && (
          <>
            <span
              aria-hidden
              data-testid="year-bar-readout-line"
              className="pointer-events-none absolute h-px -translate-y-1/2 bg-neutral-900/70 dark:bg-neutral-300/60"
              style={{ top: readout.top, insetInlineEnd: TRACK_MID, width: READOUT_END - TRACK_MID }}
            />
            <span
              data-testid="year-bar-label"
              aria-hidden
              className="pointer-events-none absolute z-10 -translate-y-1/2 whitespace-nowrap rounded-md bg-neutral-900 px-2 py-1 text-xs font-medium text-white shadow-md dark:bg-neutral-800 dark:ring-1 dark:ring-white/10"
              style={{ top: readout.top, insetInlineEnd: READOUT_END }}
            >
              {monthLabel(readout.tick.key)} · <span className="tabular-nums">{plural(kind, readout.tick.count)}</span>
            </span>
          </>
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
