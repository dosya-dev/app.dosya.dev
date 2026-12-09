import { AlbumLimitError } from '@/lib/vault-album/format.generated';
import type { MessageKey } from '@/i18n/keys';

/** The sentence for a failed album write: a full album says so, anything else is a plain retry. */
export function albumWriteErrorKey(e: unknown): MessageKey {
  return e instanceof AlbumLimitError || (e instanceof Error && e.name === 'AlbumLimitError') ? 'vault.album.tooLarge' : 'vault.album.saveError';
}
