/**
 * One Vault album (B3): title (renamed in place), Gallery/Story switch, a
 * menu with Delete, Add photos, and a selection bar with Remove and Make
 * cover. Members who cannot write see the album and a read-only note, and no
 * edit control at all.
 *
 * Items are drawn by joining `album.items` with the photo index; an id with
 * no index entry (a photo deleted from the Space) is skipped on screen and
 * left in the album file as it is.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { AlertCircle, ArrowLeft, Images, MoreHorizontal, Plus, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { LayoutBadge } from '@/components/album/layout-badge';
import { LAYOUT_ICON, LAYOUT_NAME_KEY } from '@/components/album/layout-cards';
import { useT } from '@/lib/i18n';
import { toast } from '@/lib/toast';
import { TITLE_MAX, type AlbumOp, type PhotoIndexEntry, type VaultAlbumLayout } from '@/lib/vault-album/format.generated';
import { useVaultAlbum, useVaultAlbumMutations, useVaultCanWrite, useVaultIndex } from '@/lib/vault-album/use-vault-album';
import { albumWriteErrorKey } from './errors';
import { ReadOnlyNote } from './vault-albums';
import { AddVaultPhotosDialog } from './add-vault-photos-dialog';
import { VaultGalleryBody, galleryOrder } from './vault-gallery-body';
import { VaultStoryBody, storyOrder } from './vault-story-body';
import { VaultLightbox } from './vault-lightbox';

function TitleEditor({ title, canEdit, onSave }: { title: string; canEdit: boolean; onSave: (t: string) => void }) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(title);
  const settled = useRef(true);
  const finish = (save: boolean) => {
    if (settled.current) return;
    settled.current = true;
    setEditing(false);
    const next = draft.trim();
    if (save && next && next !== title) onSave(next);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
      e.preventDefault();
      finish(true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      finish(false);
    }
  };
  if (editing) {
    return (
      <input
        data-vault-title-input
        aria-label={t('vault.album.titleLabel')}
        autoFocus
        dir="auto"
        value={draft}
        maxLength={TITLE_MAX}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={onKey}
        onBlur={() => finish(true)}
        className="min-w-0 flex-1 rounded-md border border-input bg-background px-2 py-1 text-lg font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
    );
  }
  if (!canEdit) return <h2 dir="auto" className="min-w-0 truncate text-lg font-semibold">{title}</h2>;
  return (
    <button
      type="button"
      data-vault-title
      title={t('common.action.rename')}
      onClick={() => { settled.current = false; setDraft(title); setEditing(true); }}
      className="min-w-0 truncate rounded-md px-1 text-start text-lg font-semibold hover:bg-muted/60"
      dir="auto"
    >
      {title}
    </button>
  );
}

export function VaultAlbumPage({ albumId, onBack }: { albumId: string; onBack: () => void }) {
  const t = useT();
  const albumQ = useVaultAlbum(albumId);
  const index = useVaultIndex();
  const canWrite = useVaultCanWrite();
  const { mutateAlbum, deleteAlbum } = useVaultAlbumMutations();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  // The ⋯ menu: focus moves to its first item on open; Escape closes it and
  // hands focus back to the button; a click anywhere outside closes it.
  useEffect(() => {
    if (!menuOpen) return;
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (menuRef.current?.contains(target) || menuButtonRef.current?.contains(target)) return;
      setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [menuOpen]);
  const onMenuKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setMenuOpen(false);
      menuButtonRef.current?.focus();
    }
  };
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [open, setOpen] = useState<number | null>(null);

  const album = albumQ.data ?? null;
  const byId = useMemo(() => new Map((index.data ?? []).map((e) => [e.fileId, e])), [index.data]);
  const entries = useMemo(() => {
    if (!album) return [] as PhotoIndexEntry[];
    const out: PhotoIndexEntry[] = [];
    for (const id of album.items) {
      const e = byId.get(id);
      if (e) out.push(e);
    }
    return out;
  }, [album, byId]);
  const ordered = useMemo(() => (album?.layout === 'story' ? storyOrder(entries) : galleryOrder(entries)), [album?.layout, entries]);
  const itemSet = useMemo(() => new Set(album?.items ?? []), [album]);

  const run = (op: AlbumOp, done?: () => void) => {
    mutateAlbum.mutate(
      { id: albumId, op },
      { onSuccess: () => done?.(), onError: (e) => toast.error(t(albumWriteErrorKey(e))) },
    );
  };
  const toggle = (id: string) => setSelected((p) => {
    const next = new Set(p);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  if (albumQ.isLoading || index.isLoading) {
    return (
      <div className="flex flex-col gap-4" aria-busy="true">
        <Skeleton className="h-8 w-48" />
        <div className="grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-1">
          {Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="aspect-square rounded-md" />)}
        </div>
      </div>
    );
  }
  if (albumQ.isError || index.isError || !album) {
    return (
      <div className="flex flex-col items-center py-16 text-center">
        <AlertCircle className="mb-3 size-10 text-destructive/40" />
        <p className="mb-3 text-sm text-muted-foreground">{t('vault.album.loadError')}</p>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={onBack}>{t('common.back')}</Button>
          <Button variant="outline" size="sm" onClick={() => { void albumQ.refetch(); void index.refetch(); }}>{t('common.action.tryAgain')}</Button>
        </div>
      </div>
    );
  }

  const layouts: VaultAlbumLayout[] = ['gallery', 'story'];
  const selCount = selected.size;
  const body = entries.length === 0 ? (
    <EmptyState
      icon={Images}
      title={t('vault.album.emptyAlbum')}
      actions={canWrite ? <Button size="sm" className="gap-1.5" onClick={() => setAdding(true)}><Plus className="size-3.5" /> {t('vault.album.addPhotos')}</Button> : undefined}
    />
  ) : album.layout === 'story' ? (
    <VaultStoryBody
      album={album}
      entries={entries}
      selected={selected}
      canWrite={canWrite}
      onOpen={(id) => setOpen(ordered.findIndex((e) => e.fileId === id))}
      onToggle={toggle}
      onCaption={(day, text) => run({ type: 'caption', day, text })}
    />
  ) : (
    <VaultGalleryBody entries={entries} selected={selected} canWrite={canWrite} onOpen={(id) => setOpen(ordered.findIndex((e) => e.fileId === id))} onToggle={toggle} />
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" size="sm" className="gap-1" onClick={onBack} aria-label={t('common.back')}>
          <ArrowLeft className="size-4 rtl:-scale-x-100" />
        </Button>
        <TitleEditor title={album.title} canEdit={canWrite} onSave={(title) => run({ type: 'rename', title })} />
        <div className="ms-auto flex items-center gap-1.5">
          {canWrite ? (
            <div role="radiogroup" aria-label={t('vault.album.changeLayout')} className="flex rounded-lg border p-0.5">
              {layouts.map((l) => {
                const Icon = LAYOUT_ICON[l];
                const on = album.layout === l;
                return (
                  <button
                    key={l}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    data-vault-layout={l}
                    onClick={() => { if (!on) run({ type: 'layout', layout: l }); }}
                    className={`flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium ${on ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground'}`}
                  >
                    <Icon className="size-3.5" aria-hidden="true" /> {t(LAYOUT_NAME_KEY[l])}
                  </button>
                );
              })}
            </div>
          ) : (
            <LayoutBadge layout={album.layout} />
          )}
          {canWrite && (
            <Button size="sm" className="gap-1.5" onClick={() => setAdding(true)} data-vault-add-photos>
              <Plus className="size-3.5" /> {t('vault.album.addPhotos')}
            </Button>
          )}
          {canWrite && (
            <div className="relative">
              <Button ref={menuButtonRef} variant="outline" size="sm" aria-label={t('vault.album.more')} aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen((o) => !o)} data-vault-album-menu>
                <MoreHorizontal className="size-4" />
              </Button>
              {menuOpen && (
                <div ref={menuRef} role="menu" tabIndex={-1} onKeyDown={onMenuKeyDown} className="absolute end-0 top-full z-20 mt-1 min-w-44 rounded-lg border bg-popover p-1 shadow-md">
                  <button
                    type="button"
                    role="menuitem"
                    data-vault-delete-album
                    onClick={() => { setMenuOpen(false); setConfirmDelete(true); }}
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start text-sm text-destructive hover:bg-muted"
                  >
                    <Trash2 className="size-4" /> {t('vault.album.deleteAlbum')}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {!canWrite && <ReadOnlyNote />}

      {canWrite && selCount > 0 && (
        <div data-vault-selection-bar className="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-lg border bg-background/95 px-3 py-2 shadow-sm backdrop-blur">
          <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())} aria-label={t('common.action.clear')}><X className="size-4" /></Button>
          <span className="text-sm font-medium">{t('vault.album.selected', { count: selCount })}</span>
          <div className="ms-auto flex gap-1.5">
            {selCount === 1 && (
              <Button variant="outline" size="sm" data-vault-make-cover onClick={() => run({ type: 'cover', fileId: [...selected][0] }, () => setSelected(new Set()))}>
                {t('vault.album.makeCover')}
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              data-vault-remove
              onClick={() => {
                const ids = [...selected];
                run({ type: 'remove', fileIds: ids }, () => {
                  setSelected(new Set());
                  toast.success(t('vault.album.removedToast', { count: ids.length }));
                });
              }}
            >
              {t('vault.album.removeFromAlbum')}
            </Button>
          </div>
        </div>
      )}

      {body}

      {canWrite && (
        <AddVaultPhotosDialog
          open={adding}
          onOpenChange={setAdding}
          existing={itemSet}
          busy={mutateAlbum.isPending}
          onAdd={(ids) => run({ type: 'add', fileIds: ids }, () => {
            setAdding(false);
            toast.success(t('vault.album.addedToast', { count: ids.length }));
          })}
        />
      )}

      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{t('common.heading.areYouSure')}</DialogTitle>
            <DialogDescription>{t('vault.album.deleteBody')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDelete(false)}>{t('common.cancel')}</Button>
            <Button
              variant="destructive"
              data-vault-confirm-delete
              disabled={deleteAlbum.isPending}
              onClick={() => deleteAlbum.mutate(albumId, {
                onSuccess: () => { setConfirmDelete(false); onBack(); },
                onError: (e) => toast.error(t(albumWriteErrorKey(e))),
              })}
            >
              {t('vault.album.deleteAlbum')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {open !== null && open >= 0 && ordered[open] && (
        <VaultLightbox items={ordered} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />
      )}
    </div>
  );
}
