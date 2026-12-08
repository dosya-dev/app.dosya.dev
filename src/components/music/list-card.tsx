// A playlist (or album) tile: cover, title, "N songs · time" and the Only you / Shared chip.
import { Link } from 'react-router-dom';
import { ListCover } from '@/components/music/list-cover';
import { ListChips } from '@/components/music/chips';
import { listDuration } from '@/components/music/duration';
import { ALBUM_TYPES } from '@/components/music/album-types';
import { useT } from '@/lib/i18n';
import type { MusicList } from '@/lib/music-api';

export function ListCard({ list }: { list: MusicList }) {
  const t = useT();
  const type = ALBUM_TYPES.find((x) => x.id === list.album_type);
  const typeLabel = type ? t(type.labelKey) : null;
  return (
    <Link
      to={`/music/lists/${encodeURIComponent(list.id)}`}
      data-list-card={list.id}
      className="group flex flex-col gap-2.5 rounded-2xl focus-visible:outline-3 focus-visible:outline-offset-4 focus-visible:outline-green-500"
    >
      <div className="transition-[filter] group-hover:brightness-105">
        <ListCover fileIds={list.cover_file_ids} coverFileId={list.cover_file_id} size="card" kind={list.kind} />
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        <span className="truncate text-[15px] font-semibold" dir="auto">{list.title}</span>
        {list.kind === 'album' && list.artist && <span className="truncate text-xs text-muted-foreground" dir="auto">{list.artist}</span>}
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground tabular-nums">
          {list.kind === 'album' ? (
            <span>{[typeLabel, list.release_date?.slice(0, 4), t('music.label.countSongs', { count: list.song_count })].filter(Boolean).join(' · ')}</span>
          ) : (
            <span>{t('music.label.songsAndDuration', { songs: t('music.label.countSongs', { count: list.song_count }), duration: listDuration(list.duration_ms, t) })}</span>
          )}
          <ListChips list={list} />
        </span>
      </div>
    </Link>
  );
}
