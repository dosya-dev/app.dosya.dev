/**
 * Decrypted Vault thumbnails as `blob:` URLs, in memory only (B3).
 *
 * An LRU of at most 400 URLs. A URL a tile still shows is pinned and never
 * evicted under it; once nothing shows it, it may be evicted and revoked.
 * Every URL is revoked when the open Space changes and when the Vault locks
 * (and when the Vault browser unmounts, through `clearThumbUrls`).
 */
import { onVaultSpaceClosed } from './context';

export const THUMB_URL_CAP = 400;

interface Slot {
  url: Promise<string | null>;
  resolved: string | null;
  pins: number;
  revoked: boolean;
}

const slots = new Map<string, Slot>();

function mimeOf(name: string): string {
  return name.toLowerCase().endsWith('.jpg') ? 'image/jpeg' : 'image/webp';
}

function revoke(slot: Slot) {
  slot.revoked = true;
  if (slot.resolved) URL.revokeObjectURL(slot.resolved);
  slot.resolved = null;
}

function evict() {
  if (slots.size <= THUMB_URL_CAP) return;
  for (const [key, slot] of slots) {
    if (slots.size <= THUMB_URL_CAP) break;
    if (slot.pins > 0) continue;
    slots.delete(key);
    revoke(slot);
  }
}

/**
 * Pin the thumbnail `name` of Space `spaceId` and get its URL (null when the
 * file is gone or unreadable). Call the returned `release` when the tile goes.
 */
export function acquireThumbUrl(
  spaceId: string,
  name: string,
  load: () => Promise<Uint8Array | null>,
): { url: Promise<string | null>; release: () => void } {
  const key = `${spaceId}\u0000${name}`;
  let slot = slots.get(key);
  if (slot) {
    // Most recently used goes to the end.
    slots.delete(key);
    slots.set(key, slot);
  } else {
    const s: Slot = { url: Promise.resolve(null), resolved: null, pins: 0, revoked: false };
    s.url = load().then(
      (bytes) => {
        if (!bytes || s.revoked) return null;
        s.resolved = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mimeOf(name) }));
        return s.resolved;
      },
      () => {
        // A failed read is not remembered: the next tile tries again.
        if (slots.get(key) === s) slots.delete(key);
        return null;
      },
    );
    slot = s;
    slots.set(key, slot);
  }
  const held = slot;
  held.pins += 1;
  evict();
  let released = false;
  return {
    url: held.url,
    release: () => {
      if (released) return;
      released = true;
      held.pins = Math.max(0, held.pins - 1);
      evict();
    },
  };
}

/** Revoke every URL. */
export function clearThumbUrls(): void {
  for (const slot of slots.values()) revoke(slot);
  slots.clear();
}

/** How many URLs are held (tests). */
export function thumbUrlCount(): number {
  return slots.size;
}

onVaultSpaceClosed(clearThumbUrls);
