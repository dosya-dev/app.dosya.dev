/**
 * Share an album: "Everyone in this workspace" with one role, and/or single
 * members each with their own role. Owner and editor only (the page hides
 * the Share button otherwise). Saving replaces the album's whole member list
 * (PUT /api/albums/:id/members).
 *
 * Names come from the workspace roster (GET /api/team). A role that may not
 * read the roster still gets the everyone switch, and members already on the
 * album are kept as they are. Once the roster has loaded, a stored member who
 * is no longer in the workspace is dropped on save (the server would refuse
 * the whole list for them). At most 100 entries, the server's cap: past it,
 * nobody else can be ticked.
 */
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Loader2, Users } from 'lucide-react';
import { api, ApiError, apiErrorMessage } from '@/api/client';
import { ErrorState } from '@/components/ui/error-state';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { useSetAlbumMembers } from '@/hooks/use-albums';
import type { AlbumMember, AlbumRole } from '@/lib/album-api';
import { useT } from '@/lib/i18n';
import type { MessageKey } from '@/i18n/keys';
import { toast } from '@/lib/toast';
import { useWorkspace } from '@/stores/workspace';

export interface RosterMember {
  user_id: string;
  name: string;
  email: string;
  avatar_url: string | null;
  is_you?: boolean;
}

export const ALBUM_ROLES: { id: AlbumRole; labelKey: MessageKey }[] = [
  { id: 'viewer', labelKey: 'common.label.viewer' },
  { id: 'contributor', labelKey: 'album.label.contributor' },
  { id: 'editor', labelKey: 'common.heading.editor' },
];

/** PUT /api/albums/:id/members takes at most this many entries. */
export const MAX_MEMBERS = 100;

export const rosterQueryKey = (ws: string) => ['albums', ws, '__roster'] as const;

/**
 * The workspace's members. `unavailable` is any failed load (callers fall back
 * to the stored list); `forbidden` narrows it to a 403 (this role may not list
 * them), so a screen can tell that apart from a load that failed and offer
 * Try again (`refetch`) with the reason (`error`).
 */
export function useWorkspaceRoster(enabled: boolean) {
  const ws = useWorkspace((s) => s.activeId);
  const q = useQuery({
    queryKey: rosterQueryKey(ws),
    queryFn: async () => (await api<{ ok: boolean; members: RosterMember[] }>(`/api/team?workspace_id=${encodeURIComponent(ws)}`)).members ?? [],
    enabled: !!ws && enabled,
    retry: false,
    staleTime: 60_000,
  });
  const forbidden = q.error instanceof ApiError && q.error.status === 403;
  return {
    members: q.data ?? [], unavailable: q.isError, forbidden, error: q.isError ? apiErrorMessage(q.error) : null,
    refetch: q.refetch, isLoading: q.isLoading && enabled, loaded: q.isSuccess,
  };
}

export function initialsOf(name: string | null | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

function RoleSelect({ value, onChange, label, disabled }: { value: AlbumRole; onChange: (r: AlbumRole) => void; label: string; disabled?: boolean }) {
  const t = useT();
  return (
    <select
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value as AlbumRole)}
      className="h-8 rounded-md border bg-background px-2 text-sm disabled:opacity-50"
    >
      {ALBUM_ROLES.map((r) => <option key={r.id} value={r.id}>{t(r.labelKey)}</option>)}
    </select>
  );
}

export interface MembersDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  albumId: string;
  /** The album's creator: never listed as a member (the server drops them anyway). */
  ownerId: string;
  members: AlbumMember[];
}

export function MembersDialog({ open, onOpenChange, albumId, ownerId, members }: MembersDialogProps) {
  const t = useT();
  const ws = useWorkspace((s) => s.activeId);
  const roster = useWorkspaceRoster(open);
  const save = useSetAlbumMembers();

  const [everyone, setEveryone] = useState(false);
  const [everyoneRole, setEveryoneRole] = useState<AlbumRole>('viewer');
  const [picked, setPicked] = useState<Map<string, AlbumRole>>(() => new Map());

  // Start from the stored list each time the dialog opens.
  useEffect(() => {
    if (!open) return;
    const wsEntry = members.find((m) => m.principal_type === 'workspace');
    setEveryone(!!wsEntry);
    setEveryoneRole(wsEntry?.role ?? 'viewer');
    setPicked(new Map(members.filter((m) => m.principal_type === 'user').map((m) => [m.principal_id, m.role])));
  }, [open, members]);

  const toggleUser = (id: string) => setPicked((prev) => {
    const next = new Map(prev);
    if (next.has(id)) next.delete(id); else next.set(id, 'viewer');
    return next;
  });
  const setUserRole = (id: string, role: AlbumRole) => setPicked((prev) => new Map(prev).set(id, role));

  const inRoster = roster.loaded ? new Set(roster.members.map((m) => m.user_id)) : null;
  const pickedUsers = [...picked].filter(([id]) => id !== ownerId && (!inRoster || inRoster.has(id)));
  const entries = pickedUsers.length + (everyone ? 1 : 0);
  const full = entries >= MAX_MEMBERS;

  const onSave = () => {
    const list: Array<Pick<AlbumMember, 'principal_type' | 'principal_id' | 'role'>> = [];
    if (everyone) list.push({ principal_type: 'workspace', principal_id: ws, role: everyoneRole });
    for (const [id, role] of pickedUsers) list.push({ principal_type: 'user', principal_id: id, role });
    list.splice(MAX_MEMBERS);
    save.mutate({ id: albumId, members: list }, {
      onSuccess: () => onOpenChange(false),
      onError: () => toast.error(t('common.error.somethingWentWrong')),
    });
  };

  const people = roster.members.filter((m) => m.user_id !== ownerId);

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!save.isPending) onOpenChange(o); }}>
      <DialogContent className="sm:max-w-md" data-testid="album-members-dialog">
        <DialogHeader>
          <DialogTitle>{t('common.heading.share')}</DialogTitle>
        </DialogHeader>

        <div className="flex items-center justify-between gap-3 rounded-xl border p-3">
          <span className="flex items-center gap-3">
            <span className="flex size-9 items-center justify-center rounded-full bg-green-500/10 text-green-700 dark:text-green-400">
              <Users className="size-4" />
            </span>
            <span id="album-everyone-label" className="text-sm font-medium">{t('album.label.everyoneInThisWorkspace')}</span>
          </span>
          <span className="flex items-center gap-2">
            {everyone && (
              <RoleSelect value={everyoneRole} onChange={setEveryoneRole} label={t('album.label.roleForName', { name: t('album.label.everyoneInThisWorkspace') })} />
            )}
            <button
              type="button"
              role="switch"
              aria-checked={everyone}
              aria-labelledby="album-everyone-label"
              data-testid="album-everyone-switch"
              onClick={() => setEveryone((v) => !v)}
              className={`relative h-6 w-[42px] shrink-0 rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green-500 ${everyone ? 'bg-primary' : 'bg-muted-foreground/30'}`}
            >
              <span className={`absolute top-[3px] size-[18px] rounded-full bg-white shadow transition-[inset-inline-start] ${everyone ? 'start-[21px]' : 'start-[3px]'}`} />
            </button>
          </span>
        </div>

        {roster.forbidden ? (
          <p className="text-sm text-muted-foreground">{t('album.description.memberListUnavailable')}</p>
        ) : roster.unavailable ? (
          <ErrorState compact icon={Users} cards="rows" description={roster.error} onRetry={() => { void roster.refetch(); }} />
        ) : roster.isLoading ? (
          <div className="flex justify-center py-6"><Loader2 className="size-5 animate-spin text-muted-foreground" /></div>
        ) : people.length > 0 && (
          <div className="flex flex-col gap-1">
            <p className="text-xs font-medium text-muted-foreground">{t('common.label.members')}</p>
            <ul className="-mx-1 flex max-h-72 flex-col overflow-y-auto">
              {people.map((m) => {
                const role = picked.get(m.user_id);
                const id = `album-member-${m.user_id}`;
                return (
                  <li key={m.user_id} className="flex items-center gap-3 rounded-lg px-1 py-1.5">
                    <input
                      id={id}
                      type="checkbox"
                      checked={role !== undefined}
                      disabled={role === undefined && full}
                      onChange={() => toggleUser(m.user_id)}
                      className="size-4 accent-[var(--primary)]"
                      data-user={m.user_id}
                    />
                    <label htmlFor={id} className="flex min-w-0 flex-1 items-center gap-2.5">
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold">{initialsOf(m.name)}</span>
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium" dir="auto">{m.name}</span>
                        <span className="block truncate text-xs text-muted-foreground" dir="auto">{m.email}</span>
                      </span>
                    </label>
                    {role !== undefined && (
                      <RoleSelect value={role} onChange={(r) => setUserRole(m.user_id, r)} label={t('album.label.roleForName', { name: m.name })} />
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={save.isPending}>{t('common.action.cancel')}</Button>
          <Button type="button" onClick={onSave} disabled={save.isPending} data-testid="album-members-save">
            {save.isPending && <Loader2 className="size-4 animate-spin" />}
            {t('common.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
