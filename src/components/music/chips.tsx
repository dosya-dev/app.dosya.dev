// Music's small status chips: "Only you", "Shared · N" (with the owner's initials on a list someone shared with you) and the access chip.
import { Lock } from 'lucide-react';
import { initialsOf } from '@/components/album/members-dialog';
import { formatNumber } from '@/lib/format-locale';
import { useT } from '@/lib/i18n';
import type { MusicAccess, MusicList } from '@/lib/music-api';

/** Private: the member's own list with nobody else on it. */
export const isOnlyMine = (l: MusicList) => l.access === 'owner' && !l.is_shared;

export function ListChips({ list }: { list: MusicList }) {
  const t = useT();
  if (isOnlyMine(list)) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs font-semibold text-foreground/80" data-tag="private">
        <Lock className="size-3" aria-hidden="true" /> {t('music.label.onlyYou')}
      </span>
    );
  }
  if (!list.is_shared && list.access === 'owner') return null;
  return (
    <span className="inline-flex items-center gap-1.5" data-tag="shared">
      {list.access !== 'owner' && list.owner_name && (
        <span className="flex size-5 items-center justify-center rounded-full bg-blue-500/15 text-[10px] font-semibold text-blue-700 dark:text-blue-300" title={list.owner_name}>
          {initialsOf(list.owner_name)}
        </span>
      )}
      <span className="rounded-full bg-blue-500/10 px-2 py-0.5 text-xs font-semibold text-blue-800 dark:text-blue-200">
        {t('music.label.shared')}{list.member_count > 0 ? ` · ${formatNumber(list.member_count)}` : ''}
      </span>
    </span>
  );
}

/** What the member may do here, in words. Owners get no chip: the page itself says it. */
export function AccessChip({ access }: { access: MusicAccess }) {
  const t = useT();
  if (access === 'owner') return null;
  const label = access === 'editor' ? t('music.label.youCanEdit') : access === 'contributor' ? t('music.label.youCanAddSongs') : t('music.label.youCanListen');
  return <span className="rounded-full bg-green-500/10 px-2.5 py-0.5 text-xs font-semibold text-green-800 dark:text-green-200" data-access={access}>{label}</span>;
}
