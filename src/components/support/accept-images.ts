import { t } from '@/lib/i18n';
import { toast } from '@/lib/toast';

const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

/**
 * The attached images plus the new ones the server will take, with a message for each one left out.
 * Picked and pasted images both pass here: one the server refuses fails the whole message.
 */
export function addImages(current: File[], more: File[], max: number): File[] {
  const next = [...current];
  for (const f of more) {
    if (next.length >= max) { toast.error(t('common.error.tooManyImages'), t('common.error.atMostMaxImagesImagesPerMessage', { MAX_IMAGES: max })); break; }
    if (!ALLOWED.includes(f.type)) { toast.error(t('common.error.notAnImage'), t('common.error.onlyPngJpegWebpAndGifAreAllowed')); continue; }
    if (f.size > MAX_BYTES) { toast.error(t('common.error.imageTooLarge'), t('common.error.eachImageMustBeUnder5Mb')); continue; }
    next.push(f);
  }
  return next;
}
