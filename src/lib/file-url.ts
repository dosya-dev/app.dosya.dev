import { API_BASE } from '@/api/client';

/**
 * What a file id looks like. Ids that come from the page URL (a query param,
 * a route segment) are attacker-chosen: an id like `../../auth/logout#` turns
 * `/api/files/<id>/thumb` into a credentialed GET of another API path the
 * moment an <img> renders. Pages that take an id from the URL check it here.
 */
const FILE_ID_SHAPE = /^[A-Za-z0-9_-]{1,64}$/;

export function isFileIdShape(id: string | null | undefined): id is string {
  return typeof id === 'string' && FILE_ID_SHAPE.test(id);
}

/**
 * The id as one path segment. A real id is used as it is; anything else
 * becomes a placeholder the API answers with 404. Encoding alone is not
 * enough: `..` (or `%2e%2e`) still climbs a segment once the browser
 * normalises the URL.
 */
function fileSegment(fileId: string): string {
  return isFileIdShape(fileId) ? fileId : '_invalid_';
}

export interface FileRef {
  fileId: string;
  /** Omit or pass 0 for the current version. */
  version?: number;
  /** Extra query params, e.g. `ut=<unlock token>` or a cache-buster. */
  query?: string;
}

/**
 * The single place a /raw URL is built. Every preview surface goes through here
 * so that API_BASE can't be forgotten - a relative URL works in dev (Vite proxies
 * /api) but breaks in production, where the SPA and the API are on different hosts.
 *
 * The answer is kept for an hour, so an address that names no version shows the
 * old contents after a save. `newest`, the number of the file's current version,
 * makes the address new when the contents are.
 */
export function fileRawUrl({ fileId, version, query, newest }: FileRef & { newest?: number | null }): string {
  const params = new URLSearchParams();
  if (version && version > 0) params.set('version', String(version));
  if (query) {
    for (const [k, v] of new URLSearchParams(query)) params.set(k, v);
  }
  if (newest) params.set('_t', String(newest));
  const qs = params.toString();
  return `${API_BASE}/api/files/${fileSegment(fileId)}/raw${qs ? `?${qs}` : ''}`;
}

/** Longest-edge sizes the API will serve. Anything else is rejected with a 400. */
export type ThumbSize = 128 | 256 | 512 | 1600;

/** URL of a server-generated WebP thumbnail. The browser never decodes anything. */
export function fileThumbUrl({ fileId, version, query, size }: FileRef & { size: ThumbSize }): string {
  const params = new URLSearchParams();
  if (version && version > 0) params.set('version', String(version));
  if (query) {
    for (const [k, v] of new URLSearchParams(query)) params.set(k, v);
  }
  params.set('w', String(size));
  return `${API_BASE}/api/files/${fileSegment(fileId)}/thumb?${params}`;
}

/** The attachment download URL (`Content-Disposition: attachment`). */
export function fileDownloadUrl({ fileId, version, query }: FileRef): string {
  const params = new URLSearchParams();
  if (version && version > 0) params.set('version', String(version));
  if (query) {
    for (const [k, v] of new URLSearchParams(query)) params.set(k, v);
  }
  const qs = params.toString();
  return `${API_BASE}/api/files/${fileSegment(fileId)}/download${qs ? `?${qs}` : ''}`;
}
