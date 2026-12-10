// What the album page hands each layout body (Gallery, Trip, Story, Board).
// The page owns selection, the viewer and the right-click menu; a body only
// draws the album's photos its own way and reports, through onFilesChange,
// the files it shows in the order it shows them, so the viewer's previous
// and next and the menu follow what is on screen.
import type { LibraryResult } from '@/hooks/use-library';
import type { TimelineProps } from '@/components/album/timeline';
import type { LibraryItem } from '@/lib/library-request';

export interface AlbumBodyProps {
  albumId: string;
  /** The album's Library feed (useAlbumItems), as the page loads it. */
  items: LibraryResult;
  selected: Set<string>;
  selectable: boolean;
  favourites: Set<string>;
  activeId: string | null;
  onOpen(f: LibraryItem): void;
  onToggleSelect(id: string): void;
  onSelectMany(ids: string[]): void;
  onFavourite(id: string): void;
  onContextMenu: NonNullable<TimelineProps['onContextMenu']>;
  /** The files on screen, in screen order. A body that shows the feed as it comes need not call it. */
  onFilesChange?(files: LibraryItem[]): void;
  /** Opens Add photos from the empty album. Omitted for people who may not add. */
  onAddPhotos?(): void;
}
