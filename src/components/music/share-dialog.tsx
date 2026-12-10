/**
 * Share a playlist or album (owner only; the page decides who sees the
 * button). "Everyone in this workspace" with one role and/or single people
 * each with their own role: Can listen, Can add songs, Can edit, or Remove.
 *
 * Nothing is saved until Done, and Done sends the whole list in one PUT: the
 * server replaces the member list, so the dialog always sends everyone who
 * should keep access. Names come from the workspace roster (the same hook the
 * album dialog uses); a role that may not read it keeps the stored people as
 * they are. The owner is never listed. At most 100 entries, the server's cap.
 * There is no public listening link in this version.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Search, Users } from 'lucide-react';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/ui/error-state';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { initialsOf, MAX_MEMBERS, useWorkspaceRoster } from '@/components/album/members-dialog';
import { useMusicMembers, useSetMusicMembers } from '@/hooks/use-music';
import { apiErrorMessage } from '@/api/client';
import { useT } from '@/lib/i18n';
import type { MessageKey } from '@/i18n/keys';
import type { MusicList, MusicMember, MusicRole } from '@/lib/music-api';
import { toast } from '@/lib/toast';
import { useWorkspace } from '@/stores/workspace';

export const SHARE_ROLES: { id: MusicRole; labelKey: MessageKey }[] = [
  { id: 'viewer', labelKey: 'music.label.canListen' },
  { id: 'contributor', labelKey: 'music.label.canAddSongs' },
  { id: 'editor', labelKey: 'music.label.canEdit' },
];

function RoleSelect({ value, onChange, label, removable, testId }: {
  value: MusicRole; onChange: (r: MusicRole | 'remove') => void; label: string; removable?: boolean; testId?: string;
}) {
  const t = useT();
  return (
    <select
      aria-label={label}
      data-testid={testId}
      value={value}
      onChange={(e) => onChange(e.target.value as MusicRole | 'remove')}
      className="h-8 rounded-md border bg-background px-2 text-sm"
    >
      {SHARE_ROLES.map((r) => <option key={r.id} value={r.id}>{t(r.labelKey)}</option>)}
      {removable && <option value="remove">{t('common.remove')}</option>}
    </select>
  );
}

export interface ShareDialogProps {
  list: MusicList;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function ShareDialog({ list, open, onOpenChange }: ShareDialogProps) {
  const t = useT();
  const ws = useWorkspace((s) => s.activeId);
  const roster = useWorkspaceRoster(open);
  const stored = useMusicMembers(list.id, open);
  const save = useSetMusicMembers();

  const [everyone, setEveryone] = useState(false);
  const [everyoneRole, setEveryoneRole] = useState<MusicRole>('viewer');
  const [picked, setPicked] = useState<Map<string, MusicRole>>(() => new Map());
  const [query, setQuery] = useState('');

  // Start from the stored list once per opening; later refetches never overwrite what the owner is editing.
  const seeded = useRef(false);
  useEffect(() => { if (!open) { seeded.current = false; setQuery(''); } }, [open]);
  useEffect(() => {
    if (!open || seeded.current || !stored.data) return;
    seeded.current = true;
    const members: MusicMember[] = stored.data;
    const wsEntry = members.find((m) => m.principal_type === 'workspace');
    setEveryone(!!wsEntry);
    setEveryoneRole(wsEntry?.role ?? 'viewer');
    setPicked(new Map(members.filter((m) => m.principal_type === 'user' && m.principal_id !== list.created_by).map((m) => [m.principal_id, m.role])));
  }, [open, stored.data, list.created_by]);

  const names = useMemo(() => new Map(roster.members.map((m) => [m.user_id, m])), [roster.members]);
  // Once the roster has loaded, someone no longer in the workspace is dropped on save (the server would refuse the whole list).
  const people = [...picked].filter(([id]) => !roster.loaded || names.has(id));
  const full = people.length + (everyone ? 1 : 0) >= MAX_MEMBERS;

  const needle = query.trim().toLowerCase();
  const matches = needle
    ? roster.members.filter((m) => m.user_id !== list.created_by && !picked.has(m.user_id)
        && (m.name.toLowerCase().includes(needle) || m.email.toLowerCase().includes(needle))).slice(0, 6)
    : [];

  const setRole = (id: string, r: MusicRole | 'remove') => setPicked((prev) => {
    const next = new Map(prev);
    if (r === 'remove') next.delete(id); else next.set(id, r);
    return next;
  });
  const invite = (id: string) => { setPicked((prev) => new Map(prev).set(id, 'viewer')); setQuery(''); };

  const onDone = () => {
    const members: Array<Pick<MusicMember, 'principal_type' | 'principal_id' | 'role'>> = [];
    if (everyone) members.push({ principal_type: 'workspace', principal_id: ws, role: everyoneRole });
    for (const [id, role] of people) members.push({ principal_type: 'user', principal_id: id, role });
    members.splice(MAX_MEMBERS);
    save.mutate({ id: list.id, members }, {
      onSuccess: () => onOpenChange(false),
      onError: () => toast.error(t('common.error.somethingWentWrong')),
    });
  };

  const ready = !!stored.data;

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!save.isPending) onOpenChange(o); }}>
      <DialogContent className="sm:max-w-md" data-testid="share-dialog">
        <DialogHeader>
          <DialogTitle>{t('music.heading.shareTitle', { title: list.title })}</DialogTitle>
        </DialogHeader>

        {!roster.unavailable && (
          <div className="relative flex flex-col gap-1">
            <Search className="pointer-events-none absolute start-2.5 top-2 size-4 text-muted-foreground" aria-hidden="true" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('music.placeholder.addPeople')}
              aria-label={t('music.placeholder.addPeople')}
              disabled={full}
              className="ps-8"
              data-testid="share-invite-input"
            />
            {needle && (
              // The roster is still on its way: not "No one found" yet.
              roster.isLoading ? (
                <div className="flex justify-center py-2" aria-busy="true" data-testid="share-search-loading"><Loader2 className="size-4 animate-spin text-muted-foreground" /></div>
              ) : matches.length === 0 ? (
                <EmptyState size="inline" icon={Users} title={t('music.empty.noPeopleFound')} description={t('search.label.tryADifferentSearchTerm')} />
              ) : (
                <ul className="flex flex-col rounded-lg border p-1">
                  {matches.map((m) => (
                    <li key={m.user_id}>
                      <button
                        type="button"
                        data-invite={m.user_id}
                        aria-label={t('music.accessibility.addPersonName', { name: m.name })}
                        onClick={() => invite(m.user_id)}
                        className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-start hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                      >
                        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold">{initialsOf(m.name)}</span>
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium" dir="auto">{m.name}</span>
                          <span className="block truncate text-xs text-muted-foreground" dir="auto">{m.email}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )
            )}
          </div>
        )}

        {full && <p className="text-sm text-muted-foreground" data-testid="share-full">{t('music.description.sharingFull')}</p>}

        {ready ? (
          <>
            {(people.length > 0 || roster.unavailable) && (
              <div className="flex flex-col gap-1">
                <p className="text-xs font-medium text-muted-foreground">{t('music.label.peopleWithAccess')}</p>
                <ul className="-mx-1 flex max-h-60 flex-col overflow-y-auto">
                  {people.map(([id, role]) => {
                    const who = names.get(id);
                    const name = who?.name ?? id;
                    return (
                      <li key={id} data-person={id} className="flex items-center gap-3 rounded-lg px-1 py-1.5">
                        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold">{initialsOf(who?.name)}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium" dir="auto">{name}</span>
                          {who && <span className="block truncate text-xs text-muted-foreground" dir="auto">{who.email}</span>}
                        </span>
                        <RoleSelect value={role} onChange={(r) => setRole(id, r)} label={t('album.label.roleForName', { name })} removable />
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
            {roster.forbidden && <p className="text-sm text-muted-foreground">{t('album.description.memberListUnavailable')}</p>}
            {roster.unavailable && !roster.forbidden && <ErrorState inline icon={Users} description={roster.error} onRetry={() => void roster.refetch()} />}
          </>
        ) : stored.isError ? (
          // Who has access never arrived: say so (Done stays off) rather than spin for ever.
          <ErrorState compact icon={Users} description={apiErrorMessage(stored.error)} onRetry={() => void stored.refetch()} />
        ) : (
          <div className="flex justify-center py-6"><Loader2 className="size-5 animate-spin text-muted-foreground" /></div>
        )}

        <div className="flex items-center justify-between gap-3 rounded-xl border p-3">
          <span className="flex items-center gap-3">
            <span className="flex size-9 items-center justify-center rounded-full bg-primary/10 text-primary">
              <Users className="size-4" />
            </span>
            <span id="share-everyone-label" className="text-sm font-medium">{t('album.label.everyoneInThisWorkspace')}</span>
          </span>
          <span className="flex items-center gap-2">
            {everyone && (
              <RoleSelect
                value={everyoneRole}
                onChange={(r) => { if (r !== 'remove') setEveryoneRole(r); }}
                label={t('album.label.roleForName', { name: t('album.label.everyoneInThisWorkspace') })}
                testId="share-everyone-role"
              />
            )}
            <button
              type="button"
              role="switch"
              aria-checked={everyone}
              aria-labelledby="share-everyone-label"
              data-testid="share-everyone-switch"
              disabled={!ready}
              onClick={() => setEveryone((v) => !v)}
              className={`relative h-6 w-[42px] shrink-0 rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50 ${everyone ? 'bg-primary' : 'bg-muted-foreground/30'}`}
            >
              <span className={`absolute top-[3px] size-[18px] rounded-full bg-background shadow transition-[inset-inline-start] ${everyone ? 'start-[21px]' : 'start-[3px]'}`} />
            </button>
          </span>
        </div>

        <p className="text-xs text-muted-foreground">{t('music.description.songsStayInFiles')}</p>

        <DialogFooter>
          <Button type="button" onClick={onDone} disabled={save.isPending || !ready} data-testid="share-done">
            {save.isPending && <Loader2 className="size-4 animate-spin" />}
            {t('common.done')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
