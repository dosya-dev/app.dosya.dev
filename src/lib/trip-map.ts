// Geometry for the trip maps (Album > Places): the box a trip's stops fit in.
import type { TripStop } from '@/lib/album-api';

/** A single stop, or stops in a line, still shows this much around them (degrees, about 22 km). */
export const MIN_SPAN_DEG = 0.2;

export type Bounds = [[west: number, south: number], [east: number, north: number]];

/** The stops' box, each side at least MIN_SPAN_DEG wide; null for none. */
export function stopsBounds(stops: Pick<TripStop, 'latitude' | 'longitude'>[]): Bounds | null {
  if (stops.length === 0) return null;
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const p of stops) {
    w = Math.min(w, p.longitude); e = Math.max(e, p.longitude);
    s = Math.min(s, p.latitude); n = Math.max(n, p.latitude);
  }
  if (e - w < MIN_SPAN_DEG) { const c = (w + e) / 2; w = c - MIN_SPAN_DEG / 2; e = c + MIN_SPAN_DEG / 2; }
  if (n - s < MIN_SPAN_DEG) { const c = (s + n) / 2; s = c - MIN_SPAN_DEG / 2; n = c + MIN_SPAN_DEG / 2; }
  return [[w, s], [e, n]];
}
