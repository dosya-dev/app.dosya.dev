/** A small pill with the album kind's icon and name. An unknown kind reads as Gallery. */
import { ALBUM_LAYOUTS, type AlbumLayout } from '@/lib/album-layout';
import { useT } from '@/lib/i18n';
import { LAYOUT_ICON, LAYOUT_NAME_KEY } from './layout-cards';

export function LayoutBadge({ layout, className, overlay }: { layout: AlbumLayout; className?: string; overlay?: boolean }) {
  const t = useT();
  const l: AlbumLayout = (ALBUM_LAYOUTS as readonly string[]).includes(layout) ? layout : 'gallery';
  const Icon = LAYOUT_ICON[l];
  return (
    <span data-layout-badge={l} className={`inline-flex items-center gap-1 rounded-full ${overlay ? 'bg-black/60 text-white backdrop-blur-sm' : 'bg-muted text-muted-foreground'} px-2 py-0.5 text-xs font-medium ${className ?? ''}`}>
      <Icon className="size-3" aria-hidden="true" />
      {t(LAYOUT_NAME_KEY[l])}
    </span>
  );
}
