import { useState, useEffect, useRef } from 'react';
import { api, apiErrorMessage } from '@/api/client';
import { useSession } from '@/stores/session';
import { useWorkspace } from '@/stores/workspace';
import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/ui/error-state';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '@/components/ui/dialog';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Eye, EyeOff, UserMinus, Shield, Loader2, Check, type LucideIcon } from 'lucide-react';
import { toast } from '@/lib/toast';
import { t as tNow, useT, useLocale } from '@/lib/i18n';

interface HideModalProps {
  open: boolean;
  target: { id: string; name: string; type: 'file' | 'folder' } | null;
  onClose: () => void;
  onDone: () => void;
}

// 'only_users' is never offered: only the album code sets it, on a photo
// album's or music album's home folder (the album owner and its members
// see it). The dialog says so and lets a hide_files holder pick another mode.
type HiddenMode = 'none' | 'everyone' | 'users' | 'roles' | 'only_users';

interface Member { user_id: string; name: string; email: string; role_id: string; is_you: boolean }
interface Role { id: string; name: string }

/** Long enough for a slow link, short enough that nobody waits on a dead one. */
const LOAD_TIMEOUT_MS = 15_000;

/**
 * Changes on their way, by address. What is saved is read after them: read
 * before, it is the old state, and Apply would put that back.
 */
const running = new Map<string, Promise<unknown>>();

/**
 * One read for the open dialog, with a deadline. The returned cleanup ends it,
 * so an answer that comes after the dialog closed or moved to another item is
 * dropped.
 */
function load<T extends { ok: boolean }>(path: string, onData: (data: T) => void, onError: (why: string) => void): () => void {
  let live = true;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), LOAD_TIMEOUT_MS);
  const unreachable = () => tNow('common.error.canTReachTheServerCheckYourConnectionAnd');
  const read = () => api<T>(path, { signal: ctrl.signal });
  const change = running.get(path);
  (change
    ? Promise.race([change, new Promise((_, stop) => ctrl.signal.addEventListener('abort', stop))]).then(read)
    : read())
    .then((data) => {
      if (!live) return;
      if (data?.ok) onData(data); else onError(unreachable());
    })
    .catch((err: unknown) => { if (live) onError(apiErrorMessage(err, unreachable())); })
    .finally(() => clearTimeout(timer));
  return () => { live = false; clearTimeout(timer); ctrl.abort(); };
}

export function HideModal({ open, target, onClose, onDone }: HideModalProps) {
  const t = useT();
  const { locale } = useLocale();
  const wsId = useWorkspace((s: { activeId: string }) => s.activeId);
  // What the server has saved, or null while it is not known: loading, or the
  // read failed (`stateError` says why). Nothing can be applied until it is,
  // because Apply overwrites it.
  const [saved, setSaved] = useState<{ mode: HiddenMode; targets: string[] } | null>(null);
  const [stateError, setStateError] = useState('');
  const [mode, setMode] = useState<HiddenMode>('none');
  const [selectedTargets, setSelectedTargets] = useState<Set<string>>(new Set());
  // The lists only put names in the pickers. Either can be refused on its own
  // (a role may hide files and not see the Team page); null is "not loaded".
  const [members, setMembers] = useState<Member[] | null>(null);
  const [membersError, setMembersError] = useState('');
  const [roles, setRoles] = useState<Role[] | null>(null);
  const [rolesError, setRolesError] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  // Bumped by Try again, to read once more.
  const [stateAttempt, setStateAttempt] = useState(0);
  const [listsAttempt, setListsAttempt] = useState(0);

  // Each opening starts with nothing known, in the same render, so the item
  // shown before can neither be seen nor applied while this one loads.
  const endpoint = target ? `/api/${target.type === 'file' ? 'files' : 'folders'}/${target.id}/hide` : null;
  const openFor = open ? endpoint : null;
  const [shownFor, setShownFor] = useState<string | null>(null);
  if (shownFor !== openFor) {
    setShownFor(openFor);
    if (openFor) {
      setLoading(false);
      setSaved(null);
      setStateError('');
      setError('');
      setMembers(null);
      setMembersError('');
      setRoles(null);
      setRolesError('');
    }
  }
  // The opening on screen, an object of its own each time. An answer to Apply
  // can come after the dialog was closed, and open for another item by then.
  const opening = useRef<object | null>(null);
  useEffect(() => {
    opening.current = openFor ? {} : null;
    return () => { opening.current = null; };
  }, [openFor]);

  useEffect(() => {
    if (!openFor) return;
    return load<{ ok: boolean; hidden_mode?: string; rules?: { target_id: string }[] }>(openFor, (data) => {
      const state = { mode: (data.hidden_mode ?? 'none') as HiddenMode, targets: (data.rules ?? []).map((r) => r.target_id) };
      setSaved(state);
      setMode(state.mode);
      setSelectedTargets(new Set(state.targets));
    }, setStateError);
  }, [openFor, stateAttempt]);

  useEffect(() => {
    if (!openFor) return;
    return load<{ ok: boolean; members?: Member[] }>(`/api/team?workspace_id=${wsId}`, (data) => setMembers(data.members ?? []), setMembersError);
  }, [openFor, wsId, listsAttempt]);

  useEffect(() => {
    if (!openFor) return;
    return load<{ ok: boolean; roles?: Role[] }>(`/api/roles?workspace_id=${wsId}`, (data) => setRoles(data.roles ?? []), setRolesError);
  }, [openFor, wsId, listsAttempt]);

  const retryLists = () => { setMembersError(''); setRolesError(''); setListsAttempt((n) => n + 1); };
  const retryState = () => { setStateError(''); setStateAttempt((n) => n + 1); retryLists(); };

  // Picking the saved mode again brings its people or roles back, so a list
  // whose names never loaded is not lost by a look at another option.
  const pickMode = (next: HiddenMode) => {
    setMode(next);
    setSelectedTargets(new Set(next === saved?.mode ? saved.targets : []));
  };

  const toggleTarget = (id: string) => {
    setSelectedTargets((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const handleSubmit = async () => {
    if (!endpoint || !target || !saved) return;
    setError('');
    const body: Record<string, unknown> = { hidden_mode: mode };
    if (mode === 'users' || mode === 'roles') {
      if (selectedTargets.size === 0) {
        setError(t('files.error.selectAtLeastOneModeusersSelectTrueUserOtherRole', { modeUsers: mode === 'users' ? 'true' : 'false' }));
        return;
      }
      body.targets = Array.from(selectedTargets);
    }
    const mine = opening.current;
    const isHere = () => opening.current === mine;
    const fail = (why: string) => {
      if (isHere()) setError(why);
      else toast.error(t('file-security.error.failedToUpdateVisibility'), target.name);
    };
    setLoading(true);
    const change = api<{ ok: boolean; error?: string }>(endpoint, {
      method: 'POST',
      body: JSON.stringify(body),
    }).finally(() => running.delete(endpoint));
    running.set(endpoint, change.catch(() => {}));
    try {
      const res = await change;
      if (res.ok) {
        toast.success(mode === 'none' ? t('files.feedback.fileUnhidden') : t('files.feedback.fileHidden'), mode === 'none' ? t('files.feedback.thisFileIsNowVisibleToEveryone') : t('files.feedback.thisFileIsNowHidden'));
        onDone();
        if (isHere()) onClose();
      } else {
        fail(res.error ?? t('common.error.failed'));
      }
    } catch (err) {
      fail(apiErrorMessage(err, t('file-security.error.failedToUpdateVisibility')));
    }
    if (isHere()) setLoading(false);
  };

  // You can't hide your own files from yourself or your own role - still shown, but disabled.
  // The session knows your role too, for when the member list is refused.
  const sessionRoleId = useSession((s) => s.workspaces?.find((w) => w.id === wsId)?.role_id);
  const myRoleId = members?.find((m) => m.is_you)?.role_id ?? sessionRoleId;

  const MODES: { value: HiddenMode; label: string; desc: string; icon: React.ReactNode }[] = [
    { value: 'none', label: t('files.label.visible'), desc: t('files.description.everyoneCanSeeThis'), icon: <Eye className="size-4 text-muted-foreground" /> },
    { value: 'everyone', label: t('file-security.label.hiddenFromEverybody'), desc: t('files.description.onlyYouCanSeeThis'), icon: <EyeOff className="size-4 text-red-500" /> },
    { value: 'users', label: t('file-security.label.hiddenFromSpecificUsers'), desc: t('files.error.selectWhichUsersCanTSeeThis'), icon: <UserMinus className="size-4 text-blue-500" /> },
    { value: 'roles', label: t('file-security.label.hiddenFromSpecificRoles'), desc: t('files.error.selectWhichRolesCanTSeeThis'), icon: <Shield className="size-4 text-violet-500" /> },
  ];

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{t('files.heading.hideTargettype', { targetType: target ? (target.type === 'file' ? t('common.label.fileTitleCase') : t('common.label.folder')).toLocaleLowerCase(locale) : '' })}</DialogTitle>
        </DialogHeader>

        {stateError ? (
          <ErrorState compact icon={EyeOff} description={stateError} onRetry={retryState} />
        ) : !saved ? (
          <div className="flex justify-center py-6"><Loader2 className="size-5 animate-spin text-muted-foreground" /></div>
        ) : (
          <div className="space-y-2">
            {saved.mode === 'only_users' && (
              <p dir="auto" className="text-xs text-muted-foreground bg-muted/50 border rounded-md px-3 py-2">
                {t('file-security.description.thisFolderBelongsToAnAlbumOnlyTheAlbumSOwner')}
              </p>
            )}
            <RadioGroup value={mode} onValueChange={(v) => pickMode(v as HiddenMode)}>
              {MODES.map((m) => (
                <label
                  key={m.value}
                  className={`flex items-start gap-3 px-3 py-2.5 rounded-lg border cursor-pointer transition-colors ${mode === m.value ? 'border-foreground bg-muted/50' : 'hover:bg-muted/30'}`}
                >
                  <RadioGroupItem value={m.value} className="mt-0.5" />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 text-sm font-medium">{m.icon} {m.label}</div>
                    <p className="text-xs text-muted-foreground mt-0.5">{m.desc}</p>
                  </div>
                </label>
              ))}
            </RadioGroup>

            {/* User picker */}
            {mode === 'users' && (!members ? (
              <PickerNotLoaded why={membersError} icon={UserMinus} onRetry={retryLists} />
            ) : (
              <div className="border rounded-lg max-h-40 overflow-y-auto">
                {members.length === 0 ? (
                  <p className="text-xs text-muted-foreground text-center py-3">{t('file-security.empty.noMembersFound')}</p>
                ) : members.map((m) => (
                  <button
                    key={m.user_id}
                    disabled={m.is_you}
                    className={`w-full flex items-center gap-2 px-3 py-2 text-xs border-b last:border-b-0 text-start ${m.is_you ? 'opacity-50 cursor-not-allowed' : 'hover:bg-muted/50'} ${selectedTargets.has(m.user_id) ? 'bg-blue-50 dark:bg-blue-950/30' : ''}`}
                    onClick={() => { if (!m.is_you) toggleTarget(m.user_id); }}
                  >
                    {selectedTargets.has(m.user_id) && <Check className="size-3 text-blue-600 dark:text-blue-400 shrink-0" />}
                    <span className="flex-1 truncate">{m.name}{m.is_you && ` ${t('files.action.you')}`}</span>
                    <span className="text-muted-foreground truncate">{m.email}</span>
                  </button>
                ))}
              </div>
            ))}

            {/* Role picker */}
            {mode === 'roles' && (!roles ? (
              <PickerNotLoaded why={rolesError} icon={Shield} onRetry={retryLists} />
            ) : (
              <div className="border rounded-lg max-h-40 overflow-y-auto">
                {roles.length === 0 ? (
                  <p className="text-xs text-muted-foreground text-center py-3">{t('file-security.empty.noRolesFound')}</p>
                ) : roles.map((r) => {
                  const isMine = r.id === myRoleId;
                  return (
                  <button
                    key={r.id}
                    disabled={isMine}
                    className={`w-full flex items-center gap-2 px-3 py-2 text-xs border-b last:border-b-0 text-start ${isMine ? 'opacity-50 cursor-not-allowed' : 'hover:bg-muted/50'} ${selectedTargets.has(r.id) ? 'bg-violet-50 dark:bg-violet-950/30' : ''}`}
                    onClick={() => { if (!isMine) toggleTarget(r.id); }}
                  >
                    {selectedTargets.has(r.id) && <Check className="size-3 text-violet-600 dark:text-violet-400 shrink-0" />}
                    <span className="flex-1 truncate">{r.name}{isMine && ` ${t('files.action.yourRole')}`}</span>
                  </button>
                  );
                })}
              </div>
            ))}

            {(mode === 'users' || mode === 'roles') && selectedTargets.size > 0 && (
              <p className="text-xs text-muted-foreground">{t('common.label.totalselectedSelected', { totalSelected: selectedTargets.size })}</p>
            )}

            {error && (
              <p dir="auto" className="text-xs text-destructive bg-destructive/10 border border-destructive/20 rounded-md px-3 py-2">{error}</p>
            )}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t('common.cancel')}</Button>
          <Button onClick={handleSubmit} disabled={loading || !saved || mode === 'only_users'}>
            {loading && <Loader2 className="size-4 animate-spin me-1.5" />}
            {t('common.apply')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** In place of a picker whose names are not here: still on their way, or why they are not. */
function PickerNotLoaded({ why, icon, onRetry }: { why: string; icon: LucideIcon; onRetry: () => void }) {
  if (why) return <ErrorState inline icon={icon} description={why} onRetry={onRetry} />;
  return <div className="flex justify-center border rounded-lg py-3"><Loader2 className="size-4 animate-spin text-muted-foreground" /></div>;
}
