import type { MusicAlbumType } from '@/lib/music-api';
import type { MessageKey } from '@/i18n/keys';

/** The album types the API accepts, in the order the dialog lists them. */
export const ALBUM_TYPES: ReadonlyArray<{ id: MusicAlbumType; labelKey: MessageKey }> = [
  { id: 'album', labelKey: 'music.label.typeAlbum' },
  { id: 'ep', labelKey: 'music.label.typeEp' },
  { id: 'single', labelKey: 'music.label.typeSingle' },
  { id: 'live', labelKey: 'music.label.typeLive' },
  { id: 'mixtape', labelKey: 'music.label.typeMixtape' },
  { id: 'compilation', labelKey: 'music.label.typeCompilation' },
];
