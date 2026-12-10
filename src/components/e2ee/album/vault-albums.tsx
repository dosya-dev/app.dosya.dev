/**
 * The albums of a Vault Space (B3): cards with cover, title, photo count and
 * kind, a New album button for members who can write, and the privacy note.
 */
import { useMemo, useState } from 'react';
import { Lock, Plus, SquareLibrary } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { LayoutBadge } from '@/components/album/layout-badge';
import { useT } from '@/lib/i18n';
import { plural } from '@/lib/library-request';
import type { VaultAlbum } from '@/lib/vault-album/format.generated';
import { useVaultAlbums, useVaultCanWrite, useVaultIndex } from '@/lib/vault-album/use-vault-album';
import { CreateVaultAlbumDialog } from './create-vault-album-dialog';
import { VaultThumb } from './vault-thumb';

export function ReadOnlyNote() {
  const t = useT();
  return (
    <p data-vault-read-only className="flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
      <Lock className="size-3.5 shrink-0" aria-hidden="true" /> {t('vault.album.readOnly')}
    </p>
  );
}

export function VaultAlbums({ onOpen }: { onOpen: (albumId: string) => void }) {
  const t = useT();
  const albums = useVaultAlbums();
  const index = useVaultIndex();
  const canWrite = useVaultCanWrite();
  const [creating, setCreating] = useState(false);
  const thumbOf = useMemo(() => new Map((index.data ?? []).map((e) => [e.fileId, e.thumb])), [index.data]);

  /** Cover, else the first photo still in the Space. */
  const coverThumb = (a: VaultAlbum): string | null => {
    const id = (a.cover && thumbOf.has(a.cover) ? a.cover : a.items.find((i) => thumbOf.has(i))) ?? null;
    return id ? thumbOf.get(id) ?? null : null;
  };
  const shownCount = (a: VaultAlbum) => (index.data ? a.items.filter((i) => thumbOf.has(i)).length : a.items.length);

  const newButton = canWrite && (
    <Button size="sm" className="gap-1.5" onClick={() => setCreating(true)} data-vault-new-album>
      <Plus className="size-3.5" /> {t('vault.album.newAlbum')}
    </Button>
  );

  let body: React.ReactNode;
  if (albums.isError) {
    body = (
      <ErrorState icon={SquareLibrary} cards="photos" title={t('vault.album.loadErrorTitle')} description={null} onRetry={() => void albums.refetch()} />
    );
  } else if (albums.isLoading) {
    body = (
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4" aria-busy="true">
        {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="aspect-square rounded-xl" />)}
      </div>
    );
  } else if ((albums.data ?? []).length === 0) {
    body = (
      <EmptyState
        icon={SquareLibrary}
        cards="photos"
        title={t('vault.album.noAlbums')}
        description={t('vault.album.noAlbumsHint')}
        primary={canWrite ? { label: t('vault.album.newAlbum'), onClick: () => setCreating(true), icon: Plus, testId: 'vault-new-album-empty' } : undefined}
      />
    );
  } else {
    body = (
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
        {albums.data!.map((a) => (
          <button
            key={a.id}
            type="button"
            data-vault-album={a.id}
            onClick={() => onOpen(a.id)}
            className="group flex flex-col gap-2 rounded-xl text-start outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <div className="relative aspect-square overflow-hidden rounded-xl bg-muted">
              <VaultThumb thumb={coverThumb(a)} />
              <LayoutBadge layout={a.layout} overlay className="absolute start-2 top-2" />
            </div>
            <div className="flex flex-col px-0.5">
              <span dir="auto" className="truncate text-sm font-medium">{a.title}</span>
              <span className="text-xs text-muted-foreground">{plural('photos', shownCount(a))}</span>
            </div>
          </button>
        ))}
      </div>
    );
  }

  const hasAlbums = (albums.data ?? []).length > 0;
  return (
    <div className="flex flex-col gap-4">
      {!canWrite && <ReadOnlyNote />}
      {hasAlbums && <div className="flex justify-end">{newButton}</div>}
      {body}
      <p className="text-xs text-muted-foreground" data-vault-privacy-note>{t('vault.album.privacyNote')}</p>
      {canWrite && (
        <CreateVaultAlbumDialog open={creating} onOpenChange={setCreating} onCreated={(a) => onOpen(a.id)} />
      )}
    </div>
  );
}
