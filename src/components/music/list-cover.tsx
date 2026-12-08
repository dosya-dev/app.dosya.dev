/**
 * The cover of a playlist or album: one picture for an album, a 2x2 mosaic of
 * the first four songs' covers for a playlist that has four or more, the first
 * cover filling the frame below four, and a music note when there are none.
 * Each cover is a thumbnail request that the server may refuse (`noraw=1`, see
 * Pic), in which case the tile shows the note.
 */
import { useState } from 'react';
import { Music } from 'lucide-react';
import { FilePreviewImage } from '@/components/file-preview-image';
import { fileThumbUrl, type ThumbSize } from '@/lib/file-url';
import type { MusicKind } from '@/lib/music-api';

/** Where the cover sits: a table row, a grid card, or the page header. */
export type ListCoverSize = 'row' | 'card' | 'hero';

const FRAME: Record<ListCoverSize, string> = {
  row: 'size-10 rounded-md',
  card: 'aspect-square w-full rounded-2xl',
  hero: 'size-40 rounded-2xl sm:size-56',
};
const THUMB: Record<ListCoverSize, ThumbSize> = { row: 128, card: 256, hero: 512 };

function Note({ size }: { size: ListCoverSize }) {
  return (
    <div className="flex size-full items-center justify-center bg-muted" data-cover="empty">
      <Music className={size === 'row' ? 'size-4 text-muted-foreground' : 'size-1/3 text-muted-foreground'} aria-hidden="true" />
    </div>
  );
}

/**
 * A song's artwork. Not FilePreviewImage: for a file with no stored thumbnail
 * the server redirects /thumb to the original, and FilePreviewImage then falls
 * back to /raw itself, so every tile would download a whole song. `noraw=1`
 * makes the server refuse (415) instead; one error and the tile shows the note.
 * A thumbnail a client stored later is still served.
 */
function Pic({ fileId, size, thumb }: { fileId: string; size: ListCoverSize; thumb: ThumbSize }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <Note size={size} />;
  return (
    <img
      src={fileThumbUrl({ fileId, query: 'noraw=1', size: thumb })}
      alt=""
      loading="lazy"
      className="size-full object-cover"
      onError={() => setFailed(true)}
    />
  );
}

/**
 * An image the member chose as the cover. It is known to be a picture (the
 * album dialog only offers images), so it takes FilePreviewImage's normal path
 * and always shows, unlike a song's artwork, which may not exist.
 */
function ChosenPic({ fileId, size }: { fileId: string; size: ListCoverSize }) {
  return (
    <FilePreviewImage
      fileId={fileId}
      fileName="cover.jpg"
      size={THUMB[size]}
      className="size-full object-cover"
      fallback={<Note size={size} />}
    />
  );
}

export function ListCover({ fileIds, size, kind, coverFileId }: { fileIds: string[]; size: ListCoverSize; kind: MusicKind; coverFileId?: string | null }) {
  if (coverFileId) {
    return (
      <div className={`${FRAME[size]} shrink-0 overflow-hidden bg-muted`} data-list-cover="chosen">
        <ChosenPic fileId={coverFileId} size={size} />
      </div>
    );
  }
  const mosaic = kind === 'playlist' && fileIds.length >= 4;
  return (
    <div className={`${FRAME[size]} shrink-0 overflow-hidden bg-muted`} data-list-cover={mosaic ? 'mosaic' : fileIds.length > 0 ? 'single' : 'empty'}>
      {fileIds.length === 0 ? (
        <Note size={size} />
      ) : mosaic ? (
        <div className="grid size-full grid-cols-2 grid-rows-2">
          {fileIds.slice(0, 4).map((id, i) => (
            <div key={`${id}:${i}`} className="size-full overflow-hidden"><Pic fileId={id} size={size} thumb={size === 'hero' ? 256 : 128} /></div>
          ))}
        </div>
      ) : (
        <Pic fileId={fileIds[0]} size={size} thumb={THUMB[size]} />
      )}
    </div>
  );
}
