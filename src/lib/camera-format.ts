/**
 * How the viewer words camera information. The unit symbols (ƒ/, mm, s, ISO,
 * MP) are the same in every language, so these are not catalog strings.
 */
export interface CameraInfo {
  width: number | null;
  height: number | null;
  make: string | null;
  model: string | null;
  lens: string | null;
  focal_length_mm: number | null;
  f_number: number | null;
  /** "1/1200" for exposures under a second, "2" or "0.5" otherwise; no unit. */
  exposure_time: string | null;
  iso: number | null;
  /** What the photographer wrote into the file (IPTC caption, XMP or EXIF description); null when none. */
  caption?: string | null;
}

/** One decimal, a trailing ".0" dropped: 6.86 -> "6.9", 26 -> "26", 1.78 -> "1.8", 2 -> "2". */
export function oneDecimal(n: number): string {
  return (Math.round(n * 10) / 10).toString();
}

/** "iPhone 15 Pro"; the make is prefixed only when the model does not already start with it. */
export function cameraModel(c: CameraInfo): string | null {
  const make = c.make?.trim() || null;
  const model = c.model?.trim() || null;
  if (!model) return make;
  if (!make || model.toLowerCase().startsWith(make.toLowerCase())) return model;
  return `${make} ${model}`;
}

/** "ƒ/1.8 · 1/1200 s · ISO 64 · 6.9 mm", leaving out whatever the file does not carry. */
export function exposureLine(c: CameraInfo): string | null {
  const parts: string[] = [];
  if (c.f_number) parts.push(`ƒ/${oneDecimal(c.f_number)}`);
  if (c.exposure_time) parts.push(`${c.exposure_time} s`);
  if (c.iso) parts.push(`ISO ${c.iso}`);
  if (c.focal_length_mm) parts.push(`${oneDecimal(c.focal_length_mm)} mm`);
  return parts.length ? parts.join(' · ') : null;
}

/** "4032 × 3024 · 12.2 MP" (megapixels to one decimal). */
export function dimensionsLine(c: CameraInfo): string | null {
  if (!c.width || !c.height) return null;
  const mp = oneDecimal((c.width * c.height) / 1_000_000);
  return `${c.width} × ${c.height} · ${mp} MP`;
}

/**
 * "41.90280° N, 12.49640° E": five decimals (about a metre, as precise as a
 * phone's fix), hemisphere letters instead of signs so it reads the same in
 * every language. Null for a missing or out-of-range pair.
 */
export function coordinatesLine(lat: number | null | undefined, lon: number | null | undefined): string | null {
  if (typeof lat !== 'number' || typeof lon !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const fmt = (v: number, pos: string, neg: string) => `${Math.abs(v).toFixed(5)}° ${v < 0 ? neg : pos}`;
  return `${fmt(lat, 'N', 'S')}, ${fmt(lon, 'E', 'W')}`;
}
