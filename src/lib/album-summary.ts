// Album date and place summaries shared by the Albums page, the Trips page and
// an album's own header (kept out of the page modules so pages never import
// each other).
import { UNNAMED_PLACE_KEY } from '@/lib/album-api';
import { formatDateWith } from '@/lib/format-locale';

/** "Aug 2026", or "Jun 2025 – Aug 2026" when the photos span months. */
export function dateRange(from: number | null, to: number | null): string {
  if (from === null || to === null) return '';
  const opts: Intl.DateTimeFormatOptions = { month: 'short', year: 'numeric' };
  const a = formatDateWith(from, opts);
  const b = formatDateWith(to, opts);
  return a === b ? a : `${a} – ${b}`;
}

/**
 * The header of a Trip album: the whole album's span (every photo, located or not, drawn like the Albums cards'
 * range) and how many named places it covers. The unnamed place is not counted; no dated photo gives no range.
 */
export function tripSummary(
  sections: readonly { key: string; items: readonly { taken_at: number }[] }[],
  noLocation: readonly { taken_at: number }[],
): { range: string; places: number } {
  let from: number | null = null;
  let to: number | null = null;
  for (const f of [...sections.flatMap((s) => s.items), ...noLocation]) {
    if (!Number.isFinite(f.taken_at)) continue;
    if (from === null || f.taken_at < from) from = f.taken_at;
    if (to === null || f.taken_at > to) to = f.taken_at;
  }
  return { range: dateRange(from, to), places: sections.filter((s) => s.key !== UNNAMED_PLACE_KEY).length };
}
