/**
 * For workspace owners and admins: albums whose creator left the workspace.
 * Nobody can share, rename or delete those, so each gets a Take over button
 * that makes the admin its owner. Hidden when there are none (and for every
 * other role, whose request the server would refuse anyway). Taking over
 * refreshes every ['albums', ws] key, this list included.
 */
import { Loader2, UserRoundX } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useFormerMemberAlbums, useTakeoverAlbum } from '@/hooks/use-albums';
import { useT } from '@/lib/i18n';
import { toast } from '@/lib/toast';

export function FormerMembersSection() {
  const t = useT();
  const albums = useFormerMemberAlbums();
  const takeover = useTakeoverAlbum();
  const [pendingId, setPendingId] = useState<string | null>(null);
  const list = albums.data ?? [];
  if (list.length === 0) return null;

  const onTakeOver = (id: string) => {
    setPendingId(id);
    takeover.mutate({ id }, {
      onError: () => toast.error(t('common.error.somethingWentWrong')),
      onSettled: () => setPendingId(null),
    });
  };

  return (
    <section className="flex flex-col gap-3 rounded-2xl border p-4" data-testid="former-members-section" aria-labelledby="album-former-heading">
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <UserRoundX className="size-4" />
        </span>
        <div>
          <h2 id="album-former-heading" className="text-[15px] font-semibold">{t('album.heading.albumsFromPeopleWhoLeft')}</h2>
          <p className="text-sm text-muted-foreground">{t('album.description.theirOwnersLeftThisWorkspace')}</p>
        </div>
      </div>
      <ul className="flex flex-col divide-y">
        {list.map((a) => (
          <li key={a.id} className="flex items-center justify-between gap-3 py-2.5">
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium" dir="auto">{a.title}</span>
              {a.owner_name && <span className="block truncate text-xs text-muted-foreground" dir="auto">{a.owner_name}</span>}
            </span>
            <Button size="sm" variant="outline" disabled={takeover.isPending} onClick={() => onTakeOver(a.id)} data-takeover={a.id}>
              {pendingId === a.id && <Loader2 className="size-3.5 animate-spin" />}
              {t('album.action.takeOver')}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
