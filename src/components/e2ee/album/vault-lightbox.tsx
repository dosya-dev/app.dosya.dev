/**
 * A simple viewer for Vault photos: the original is downloaded and decrypted
 * on open, shown from a `blob:` URL that is revoked as soon as another photo
 * shows or the viewer closes. Until then (and for a format this browser
 * cannot draw) the thumbnail stands in. Arrow keys follow reading direction.
 */
import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useE2ee } from '@/stores/e2ee';
import { useDir, useT } from '@/lib/i18n';
import type { PhotoIndexEntry } from '@/lib/vault-album/format.generated';
import { formatDateWith } from '@/lib/format-locale';
import { VaultThumb } from './vault-thumb';

export function VaultLightbox({
  items, index, onIndex, onClose,
}: { items: PhotoIndexEntry[]; index: number; onIndex: (i: number) => void; onClose: () => void }) {
  const t = useT();
  const appDir = useDir();
  const rootRef = useRef<HTMLDivElement>(null);
  const entry = items[index];
  const [url, setUrl] = useState<string | null>(null);
  const [broken, setBroken] = useState(false);

  useEffect(() => {
    setUrl(null);
    setBroken(false);
    if (!entry) return;
    let alive = true;
    let made: string | null = null;
    useE2ee.getState().engine.downloadFile(entry.folderId, entry.fileId).then(
      (bytes) => {
        if (!alive) return;
        made = URL.createObjectURL(new Blob([bytes as BlobPart]));
        setUrl(made);
      },
      () => {
        if (alive) setBroken(true);
      },
    );
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [entry]);

  // Focus moves in on open and goes back to what had it (the tile) on close.
  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    rootRef.current?.focus();
    return () => {
      if (before && before.isConnected) before.focus();
    };
  }, []);

  const go = (step: number) => {
    const next = index + step;
    if (next >= 0 && next < items.length) onIndex(next);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const rtl = (rootRef.current?.closest('[dir]')?.getAttribute('dir') ?? appDir) === 'rtl';
    if (e.key === 'Tab') {
      // A modal: Tab and Shift+Tab cycle through the viewer's own buttons.
      const focusable = [...(rootRef.current?.querySelectorAll<HTMLElement>('button:not([disabled])') ?? [])];
      if (focusable.length === 0) { e.preventDefault(); return; }
      const at = focusable.indexOf(document.activeElement as HTMLElement);
      const next = e.shiftKey ? (at <= 0 ? focusable.length - 1 : at - 1) : (at < 0 || at === focusable.length - 1 ? 0 : at + 1);
      e.preventDefault();
      focusable[next]!.focus();
    } else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); go(rtl ? -1 : 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); go(rtl ? 1 : -1); }
  };

  if (!entry) return null;
  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- a modal lightbox: arrow keys page photos, Escape closes
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label={formatDateWith(entry.taken_at, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      data-vault-lightbox
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 outline-none"
    >
      <div className="relative flex size-full max-h-[90vh] max-w-[90vw] items-center justify-center">
        {url && !broken ? (
          <img src={url} alt="" onError={() => setBroken(true)} className="max-h-full max-w-full object-contain" data-vault-original />
        ) : (
          <div className="size-64 overflow-hidden rounded-lg"><VaultThumb thumb={entry.thumb} /></div>
        )}
      </div>
      <button type="button" onClick={onClose} aria-label={t('common.close')} className="absolute end-4 top-4 rounded-full bg-white/10 p-2 text-white hover:bg-white/20">
        <X className="size-5" />
      </button>
      {index > 0 && (
        <button type="button" onClick={() => go(-1)} aria-label={t('common.action.previous')} className="absolute start-4 top-1/2 -translate-y-1/2 rounded-full bg-white/10 p-2 text-white hover:bg-white/20">
          <ChevronLeft className="size-6 rtl:-scale-x-100" />
        </button>
      )}
      {index < items.length - 1 && (
        <button type="button" onClick={() => go(1)} aria-label={t('common.next')} className="absolute end-4 top-1/2 -translate-y-1/2 rounded-full bg-white/10 p-2 text-white hover:bg-white/20">
          <ChevronRight className="size-6 rtl:-scale-x-100" />
        </button>
      )}
    </div>
  );
}
