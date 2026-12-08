/**
 * The client's copy of the API's idle clock, for the workspace "Auto-logout
 * after inactivity" warning (components/idle-warning.tsx).
 *
 * The API counts every authenticated request as activity except one carrying
 * X-Dosya-Background: 1 (apps/api/src/lib/access/session-timeout.ts). It writes
 * at most one record a minute and signs out only past timeout + 2 minutes of
 * grace, so the time of our own last foreground request is a safe lower bound
 * for what the server holds: the real deadline is never earlier than
 * lastActivity + timeout + 1 minute.
 *
 * Every tab of this browser shares one session cookie, so the time is shared
 * through localStorage: a request in one tab keeps the others from warning.
 * Requests that bypass api() (raw uploads, downloads) are not seen, which can
 * only make the warning early, never late.
 */

const STORAGE_KEY = 'dosya_last_activity_ms';
/** localStorage is written at most this often; memory always has the exact time. */
const WRITE_INTERVAL_MS = 5_000;

let last = 0;
let lastWritten = 0;
const listeners = new Set<() => void>();

function readStored(): number {
  try {
    const n = Number(localStorage.getItem(STORAGE_KEY));
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

function emit(): void {
  for (const fn of listeners) fn();
}

/** api() calls this for every request it sends without the background header. */
export function noteActivity(nowMs: number = Date.now()): void {
  if (nowMs <= last) return;
  last = nowMs;
  if (nowMs - lastWritten >= WRITE_INTERVAL_MS) {
    lastWritten = nowMs;
    try { localStorage.setItem(STORAGE_KEY, String(nowMs)); } catch { /* private mode: this tab still knows */ }
  }
  emit();
}

/** The newest foreground request this browser made, in epoch ms (0 when none yet). */
export function lastActivity(): number {
  return Math.max(last, readStored());
}

/** Called whenever the activity time may have moved, in this tab or another. */
export function subscribeActivity(fn: () => void): () => void {
  listeners.add(fn);
  const onStorage = (e: StorageEvent) => { if (e.key === STORAGE_KEY) fn(); };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(fn);
    window.removeEventListener('storage', onStorage);
  };
}

/** Whether a request's headers mark it as a background poll the API does not count. */
export function isBackgroundRequest(headers: HeadersInit | undefined): boolean {
  if (!headers) return false;
  const value = headers instanceof Headers
    ? headers.get('X-Dosya-Background')
    : Array.isArray(headers)
      ? headers.find(([k]) => k.toLowerCase() === 'x-dosya-background')?.[1]
      : Object.entries(headers).find(([k]) => k.toLowerCase() === 'x-dosya-background')?.[1];
  return value?.trim() === '1';
}

/** TEST ONLY. */
export function __resetIdleActivity(): void {
  last = 0;
  lastWritten = 0;
  listeners.clear();
  try { localStorage.removeItem(STORAGE_KEY); } catch { /* */ }
}
