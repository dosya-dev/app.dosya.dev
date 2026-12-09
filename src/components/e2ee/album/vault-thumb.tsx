/**
 * One Vault photo tile: the decrypted thumbnail as a `blob:` URL, or a quiet
 * placeholder while it loads and for a photo with no thumbnail (`thumb: null`:
 * a file this browser could not decode).
 *
 * A tile asks for its thumbnail only once it comes near the viewport, so a
 * Space with thousands of photos loads the shards for what is on screen, not
 * all of them on open.
 */
import { useCallback, useEffect, useState } from 'react';
import { ImageIcon } from 'lucide-react';
import { useVaultThumbUrl } from '@/lib/vault-album/use-vault-album';

/** How far outside the viewport a tile starts loading. */
const NEAR_MARGIN = '600px';

type Seen = (near: boolean) => void;
let observer: IntersectionObserver | null = null;
let observerOf: typeof IntersectionObserver | null = null;
const watched = new Map<Element, Seen>();

/** One observer for every tile on the page. */
function watch(el: Element, fn: Seen): () => void {
  if (!observer || observerOf !== IntersectionObserver) {
    observerOf = IntersectionObserver;
    observer = new IntersectionObserver(
      (records) => {
        for (const r of records) watched.get(r.target)?.(r.isIntersecting);
      },
      { rootMargin: NEAR_MARGIN },
    );
  }
  watched.set(el, fn);
  observer.observe(el);
  return () => {
    watched.delete(el);
    observer?.unobserve(el);
  };
}

/**
 * True once the element has been near the viewport (and from then on, so a
 * thumbnail scrolled past stays). Without IntersectionObserver, at once.
 */
export function useSeenOnce<T extends Element>(): [(el: T | null) => void, boolean] {
  const supported = typeof IntersectionObserver !== 'undefined';
  const [el, setEl] = useState<T | null>(null);
  const [seen, setSeen] = useState(!supported);
  useEffect(() => {
    if (!el || seen) return;
    return watch(el, (near) => {
      if (near) setSeen(true);
    });
  }, [el, seen]);
  const ref = useCallback((node: T | null) => setEl(node), []);
  return [ref, seen];
}

export function VaultThumb({ thumb, className }: { thumb: string | null; className?: string }) {
  const [ref, seen] = useSeenOnce<HTMLDivElement>();
  const url = useVaultThumbUrl(seen ? thumb : null);
  if (!url) {
    return (
      <div ref={ref} data-vault-thumb-placeholder className={`flex size-full items-center justify-center bg-muted ${className ?? ''}`}>
        <ImageIcon className="size-6 text-muted-foreground/40" aria-hidden="true" />
      </div>
    );
  }
  return <img src={url} alt="" draggable={false} className={`size-full object-cover ${className ?? ''}`} />;
}

/**
 * A square photo tile that opens the photo. With `onToggle` it also carries a
 * select button (top start corner); once anything is selected, a click on the
 * tile toggles instead of opening.
 */
export function VaultPhotoTile({
  entry, label, onOpen, selected = false, anySelected = false, onToggle, selectLabel,
}: {
  entry: { fileId: string; thumb: string | null };
  label: string;
  onOpen: () => void;
  selected?: boolean;
  anySelected?: boolean;
  onToggle?: () => void;
  selectLabel?: string;
}) {
  return (
    <div data-vault-tile={entry.fileId} data-selected={selected || undefined} className={`group relative aspect-square overflow-hidden rounded-md bg-muted ${selected ? 'ring-2 ring-primary ring-offset-1 ring-offset-background' : ''}`}>
      <button
        type="button"
        aria-label={label}
        onClick={() => (anySelected && onToggle ? onToggle() : onOpen())}
        className="block size-full outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <VaultThumb thumb={entry.thumb} />
      </button>
      {onToggle && (
        <button
          type="button"
          role="checkbox"
          aria-checked={selected}
          aria-label={selectLabel ?? label}
          data-vault-select
          onClick={onToggle}
          className={`absolute start-1.5 top-1.5 size-5 rounded-full border-2 border-white bg-black/30 shadow transition-opacity ${selected ? 'bg-primary opacity-100' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'} ${anySelected ? 'opacity-100' : ''}`}
        />
      )}
    </div>
  );
}
