/**
 * Album's part of the viewer's Details tab: the photo's own caption, where it
 * was taken, what the camera recorded, the
 * albums this photo sits in, and Add to album / Archive. Mounted only where
 * Album is open (see useAlbumEnabled), so Files and the other hosts of the
 * viewer are untouched.
 */
import { useState } from 'react';
import { Link, useInRouterContext } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, ArchiveRestore, Camera, Images, MapPin, Ruler } from 'lucide-react';
import { api } from '@/api/client';
import { AddToAlbumDialog } from '@/components/album/add-to-album-dialog';
import { fileAlbums } from '@/lib/album-api';
import { albumsQueryKey, useArchivePhotos, useUnarchivePhotos } from '@/hooks/use-albums';
import { useAlbumEnabled } from '@/hooks/use-album-enabled';
import { cameraModel, coordinatesLine, dimensionsLine, exposureLine, type CameraInfo } from '@/lib/camera-format';
import { useT } from '@/lib/i18n';
import { toast } from '@/lib/toast';
import type { FileItem } from '@/lib/file-types';

export interface FileViewerAlbumProps {
  file: FileItem;
  workspaceId: string;
  /** Of a file with a lock of its own: without it the server withholds the camera and the place. */
  unlockToken?: string | null;
  /** What the Archive button does: Unarchive only where the viewer opened from the Archive page. */
  archiveMode: 'archive' | 'unarchive' | 'none';
  /** After the photo was archived or unarchived: the host refreshes and the viewer closes. */
  onArchiveChanged: () => void;
}

export function FileViewerAlbum({ file, workspaceId, unlockToken, archiveMode, onArchiveChanged }: FileViewerAlbumProps) {
  const t = useT();
  const enabled = useAlbumEnabled();
  const routed = useInRouterContext();
  const [dialogOpen, setDialogOpen] = useState(false);
  const qc = useQueryClient();
  const archive = useArchivePhotos();
  const unarchive = useUnarchivePhotos();

  // One metadata GET answers the camera block, the caption and the GPS fix.
  const camera = useQuery({
    queryKey: ['file-camera', workspaceId, file.id, unlockToken ?? null],
    queryFn: async () => {
      const f = (await api<{ ok: boolean; file: { camera?: CameraInfo | null; latitude?: number | null; longitude?: number | null } }>(`/api/files/${file.id}${unlockToken ? `?ut=${encodeURIComponent(unlockToken)}` : ''}`)).file;
      return { info: f?.camera ?? null, coords: coordinatesLine(f?.latitude, f?.longitude) };
    },
    enabled,
    staleTime: 60_000,
  });
  const fileAlbumsKey = [...albumsQueryKey(workspaceId), 'file', file.id];
  const albums = useQuery({
    queryKey: fileAlbumsKey,
    queryFn: () => fileAlbums(workspaceId, file.id),
    enabled,
  });

  if (!enabled) return null;

  const info = camera.data?.info ?? null;
  const caption = info?.caption?.trim() || null;
  const coords = camera.data?.coords ?? null;
  const model = info && cameraModel(info);
  const lens = info?.lens?.trim() || null;
  const exposure = info && exposureLine(info);
  const dims = info && dimensionsLine(info);
  const inAlbums = albums.data ?? [];
  const unarchiving = archiveMode === 'unarchive';
  const busy = archive.isPending || unarchive.isPending;

  const onArchive = () => {
    const m = unarchiving ? unarchive : archive;
    m.mutate({ fileIds: [file.id] }, {
      onSuccess: () => {
        toast.success(t(unarchiving ? 'album.status.unarchived' : 'album.status.archived'));
        onArchiveChanged();
      },
      onError: () => toast.error(t('common.error.somethingWentWrong')),
    });
  };

  return (
    <div className="mt-5 space-y-4" data-album-details>
      {caption && (
        <div className="border rounded-xl p-3.5 space-y-2" data-photo-caption>
          <p className="text-[10px] font-semibold uppercase tracking-[0.07em] text-muted-foreground">{t('album.heading.caption')}</p>
          <p dir="auto" className="text-xs leading-relaxed whitespace-pre-line break-words">{caption}</p>
        </div>
      )}

      {coords && (
        <div className="border rounded-xl p-3.5 space-y-2" data-photo-location>
          <p className="text-[10px] font-semibold uppercase tracking-[0.07em] text-muted-foreground">{t('album.heading.location')}</p>
          <div className="flex items-start gap-2 text-xs">
            <MapPin className="size-3.5 mt-0.5 shrink-0 text-muted-foreground" aria-hidden />
            <span className="font-mono select-all" data-photo-coordinates><bdi>{coords}</bdi></span>
          </div>
        </div>
      )}

      {(model || lens || exposure || dims) && (
        <div className="border rounded-xl p-3.5 space-y-2.5" data-camera>
          <p className="text-[10px] font-semibold uppercase tracking-[0.07em] text-muted-foreground">{t('album.heading.camera')}</p>
          {(model || lens || exposure) && (
            <div className="flex items-start gap-2 text-xs">
              <Camera className="size-3.5 mt-0.5 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0">
                {model && <span className="block font-medium" data-camera-model>{model}</span>}
                {lens && <span className="block text-muted-foreground" data-camera-lens>{lens}</span>}
                {exposure && <span className="block text-muted-foreground font-mono" data-camera-exposure><bdi>{exposure}</bdi></span>}
              </span>
            </div>
          )}
          {dims && (
            <div className="flex items-start gap-2 text-xs">
              <Ruler className="size-3.5 mt-0.5 shrink-0 text-muted-foreground" aria-hidden />
              <span className="text-muted-foreground font-mono" data-camera-dimensions><bdi>{dims}</bdi></span>
            </div>
          )}
        </div>
      )}

      {inAlbums.length > 0 && (
        <div data-in-albums>
          <p className="text-[10px] font-semibold uppercase tracking-[0.07em] text-muted-foreground">{t('album.heading.inAlbums')}</p>
          <div className="flex flex-wrap gap-1.5 mt-2">
            {inAlbums.map((a) => {
              const cls = 'inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full border text-xs hover:bg-muted transition-colors max-w-full';
              const body = (<><Images className="size-3 shrink-0 text-muted-foreground" aria-hidden /><span className="truncate">{a.title}</span></>);
              return routed
                ? <Link key={a.id} to={`/album/${a.id}`} className={cls} data-album-chip>{body}</Link>
                : <a key={a.id} href={`/album/${a.id}`} className={cls} data-album-chip>{body}</a>;
            })}
          </div>
        </div>
      )}

      <div className="flex gap-2">
        <button
          type="button"
          data-action="add-to-album"
          className="flex-1 h-8 rounded-lg border text-[13px] font-medium inline-flex items-center justify-center gap-1.5 hover:bg-muted transition-colors whitespace-nowrap"
          onClick={() => setDialogOpen(true)}
        >
          <Images className="size-3.5" aria-hidden /> {t('album.action.addToAlbum')}
        </button>
        {archiveMode !== 'none' && <button
          type="button"
          data-action={unarchiving ? 'unarchive' : 'archive'}
          disabled={busy}
          className="flex-1 h-8 rounded-lg border text-[13px] font-medium inline-flex items-center justify-center gap-1.5 hover:bg-muted transition-colors whitespace-nowrap disabled:opacity-50"
          onClick={onArchive}
        >
          {unarchiving ? <ArchiveRestore className="size-3.5" aria-hidden /> : <Archive className="size-3.5" aria-hidden />}
          {t(unarchiving ? 'album.action.unarchive' : 'album.action.archive')}
        </button>}
      </div>
      <AddToAlbumDialog open={dialogOpen} fileIds={[file.id]} onOpenChange={setDialogOpen} onDone={() => { void qc.invalidateQueries({ queryKey: fileAlbumsKey }); }} />
    </div>
  );
}
