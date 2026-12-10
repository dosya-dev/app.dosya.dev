import { ImagePlus, Images } from 'lucide-react';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { useT } from '@/lib/i18n';

/** An album with no photos yet. Add photos only for people who may add them. */
export function AlbumEmptyBody(props: { onAddPhotos?: () => void }) {
  const t = useT();
  return (
    <EmptyState
      icon={Images}
      cards="photos"
      title={t('album.empty.thisAlbumIsEmpty')}
      description={props.onAddPhotos ? t('album.empty.addPhotosAndVideosFromYourLibrary') : t('album.empty.photosAddedToThisAlbumShowUpHere')}
      primary={props.onAddPhotos ? { label: t('album.action.addPhotos'), onClick: props.onAddPhotos, icon: ImagePlus } : undefined}
    />
  );
}

/** The album's photos failed to load: the server's reason and Try again. */
export function AlbumBodyError(props: { description?: string | null; onRetry: () => void }) {
  return <ErrorState icon={Images} cards="photos" description={props.description} onRetry={props.onRetry} />;
}
