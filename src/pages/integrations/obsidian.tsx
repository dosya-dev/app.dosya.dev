import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ExternalLink, KeyRound, Loader2, MoreVertical, Plus, Trash2 } from 'lucide-react';
import { IntegrationLayout } from '@/components/integrations/integration-layout';
import { Button, buttonVariants } from '@/components/ui/button';
import { CopyCheck } from '@/components/ui/copy-check';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { api, ApiError } from '@/api/client';
import { humanizeApiError } from '@/api/error-copy';
import { SCOPE_LABELS, WHOLE_ACCOUNT, type ApiKey, type WorkspaceRef } from '@/lib/api-keys';
import { timeAgo } from '@/lib/helpers';
import {
  getIntegration, LIGHTROOM_KEY_PREFIX, OBSIDIAN_KEY_NAME, OBSIDIAN_PLUGIN_LISTED, OBSIDIAN_PLUGIN_URL,
} from '@/lib/integrations';
import { toast } from '@/lib/toast';
import { t, useT } from '@/lib/i18n';
import { richText } from '@/lib/rich-text';
import { cn } from '@/lib/utils';
import { useSession } from '@/stores/session';

const meta = getIntegration('obsidian')!;

/*
 * Keys-first page for the dosya plugin for Obsidian (apps/obsidian), laid out
 * like the n8n page: which keys the plugin can sign in with, whether each one
 * will work, and how to set up a device.
 *
 * The plugin signs in with a pasted API key, so a key named Obsidian is the
 * connection. Each way a key fails the plugin is shown as a status, worst
 * first: expiry; a folder anchor, or a protocol list without the REST API,
 * both of which REST refuses outright (apps/api/src/middleware.ts, mirrored by
 * the plugin's src/plugin/key-check.ts); a pin to a workspace the account is
 * no longer in, which leaves the plugin no workspace to choose; the key's own
 * networks or hours, outside which the API refuses every request; and a scope
 * below full, which sync needs to read and write the vault. A key created here
 * always has the shape that works: full scope, no folder anchor, no protocol
 * list, no networks or hours, optionally pinned to one workspace.
 *
 * OBSIDIAN_PLUGIN_LISTED: until the plugin is in Obsidian's Community plugins,
 * the install step says so instead of telling anyone to search for it, and the
 * new-key dialog and the empty state say where the key goes once the plugin is
 * installed. People who installed it by hand reach this page from the plugin's
 * own Create key link, so none of this asks them to wait.
 */

/** Read straight from error-copy (this page's test mocks the client down to api + ApiError). */
function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    try {
      const parsed = JSON.parse(err.body) as { error?: string; message?: string };
      if (parsed.message) return parsed.message;
      if (parsed.error) return humanizeApiError(parsed.error);
    } catch { /* non-JSON body */ }
    if (err.body && !err.body.trimStart().startsWith('<')) return err.body;
    return t('common.error.requestFailedErrstatusPleaseTryAgain', { errStatus: err.status });
  }
  return fallback;
}

/** The machine reason a refusal carries (`{ ok: false, error, code }`, apps/api/src/lib/refusal.ts), if any. */
function errorCode(err: unknown): string | undefined {
  if (!(err instanceof ApiError)) return undefined;
  try {
    const { code } = JSON.parse(err.body) as { code?: unknown };
    return typeof code === 'string' ? code : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The keys this page manages: the ones named for Obsidian. Two other
 * integrations make keys whose names can hold the word: the Lightroom Classic
 * plug-in names each key "Lightroom Classic: <device>", and a WordPress site's
 * key (scope wp_site) is named after the site.
 */
export function isObsidianKey(k: Pick<ApiKey, 'name' | 'scope'>): boolean {
  if (k.scope === 'wp_site' || k.name.startsWith(LIGHTROOM_KEY_PREFIX)) return false;
  return /\bobsidian\b/i.test(k.name);
}

/**
 * Whether the key may use the REST API, the one protocol the plugin speaks.
 * Mirrors credentialAllowsSurface() in apps/api/src/lib/access/credential.ts:
 * no list means every protocol, and an empty list means none.
 */
function allowsApi(surfaces: string | null): boolean {
  if (surfaces == null) return true;
  return surfaces.split(',').map((s) => s.trim()).includes('api');
}

type Tone = 'green' | 'amber' | 'grey';
const DOT: Record<Tone, string> = { green: 'bg-green-500', amber: 'bg-amber-500', grey: 'bg-muted-foreground' };

/**
 * Whether the plugin can use this key, worst problem first. `workspaces` is
 * the account's workspace list (the page's own, else the session's), or null
 * while neither is there: a pin is only judged against a list that is really
 * there.
 */
function keyStatus(k: ApiKey, now: number, workspaces: WorkspaceRef[] | null): { text: string; tone: Tone } {
  if (k.expires_at != null && k.expires_at <= now) return { text: t('integrations-obsidian.label.expiredCreateANewKey'), tone: 'amber' };
  // The anchor check is the API's isAnchored(): any folder id at all, even an empty one.
  if (k.root_folder_id != null) return { text: t('integrations-obsidian.error.limitedToOneFolderThePluginCannotUseIt'), tone: 'amber' };
  if (!allowsApi(k.surfaces)) return { text: t('integrations-obsidian.error.noApiAccessThePluginCannotUseIt'), tone: 'amber' };
  // GET /api/workspaces answers a pinned key with its own workspace only, so a
  // pin to one the account has left (or that was deleted) lists nothing at all.
  if (k.workspace_id && workspaces !== null && !workspaces.some((w) => w.id === k.workspace_id)) {
    return { text: t('integrations-obsidian.label.workspaceNoLongerAvailableCreateANewKey'), tone: 'amber' };
  }
  // The key's own access conditions: middleware refuses every request from
  // outside its networks or its hours (apps/api/src/lib/access/conditions.ts),
  // so another device, or the same one later, may be refused. Any stored value
  // is a restriction: the API saves a blank one as null.
  if (k.allowed_ips != null) return { text: t('integrations-obsidian.label.limitedToSomeNetworksOtherDevicesMayBeRefused'), tone: 'amber' };
  if (k.active_hours != null) return { text: t('integrations-obsidian.label.limitedToSetHoursSyncStopsOutsideThem'), tone: 'amber' };
  if (k.scope === 'read') return { text: t('integrations-obsidian.label.readOnlyUploadsWillFail'), tone: 'amber' };
  if (k.scope !== 'full') {
    const kScope = Object.hasOwn(SCOPE_LABELS, k.scope) ? SCOPE_LABELS[k.scope] : k.scope;
    return { text: t('integrations-obsidian.label.kscopeThePluginNeedsFullAccess', { kScope }), tone: 'amber' };
  }
  if (k.last_used_at == null) return { text: t('integrations-obsidian.label.readyNotUsedYet'), tone: 'grey' };
  return { text: t('common.label.connected'), tone: 'green' };
}

/**
 * How far the account is with the plugin: no key it can use, a key it can use
 * that no device has used yet, or a key a device already syncs with. The setup
 * card takes its title and its Connect step from this.
 */
type Progress = 'none' | 'key' | 'connected';

function progressOf(keys: ApiKey[], now: number, workspaces: WorkspaceRef[] | null): Progress {
  const usable = keys.filter((k) => keyStatus(k, now, workspaces).tone !== 'amber');
  if (usable.some((k) => k.last_used_at != null)) return 'connected';
  return usable.length > 0 ? 'key' : 'none';
}

function reachOf(k: ApiKey, workspaces: WorkspaceRef[]): string {
  if (!k.workspace_id) return t('integrations-obsidian.label.everyWorkspace');
  return workspaces.find((w) => w.id === k.workspace_id)?.name ?? t('integrations-obsidian.label.oneWorkspace');
}

function KeyRow({
  k, workspaces, now, onRevoke,
}: { k: ApiKey; workspaces: WorkspaceRef[] | null; now: number; onRevoke: (k: ApiKey) => void }) {
  const t = useT();
  const status = keyStatus(k, now, workspaces);
  // Every key this page makes has the same name, so the date tells the rows apart.
  const created = timeAgo(k.created_at);
  return (
    <tr className="border-t align-top" data-testid="obsidian-key-row">
      <td className="px-4 py-3">
        <div className="font-medium"><bdi>{k.name}</bdi></div>
        <div className="text-xs text-muted-foreground">{t('common.label.createdDate', { date: created })}</div>
      </td>
      <td className="px-4 py-3">{k.last_used_at ? timeAgo(k.last_used_at) : <span className="text-muted-foreground">{t('common.label.never')}</span>}</td>
      <td className="px-4 py-3"><bdi>{reachOf(k, workspaces ?? [])}</bdi></td>
      <td className="px-4 py-3">
        <span className="inline-flex items-start gap-1.5">
          <span className={cn('mt-1.5 size-1.5 shrink-0 rounded-full', DOT[status.tone])} />
          <span>{status.text}</span>
        </span>
      </td>
      <td className="px-4 py-3">
        <div className="flex items-center justify-end">
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={t('integrations-obsidian.accessibility.actionsForNameCreatedDate', { name: k.name, date: created })}
              className={cn(buttonVariants({ variant: 'ghost', size: 'icon-sm' }))}
            >
              <MoreVertical className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => onRevoke(k)}>
                <Trash2 className="size-4" /> {t('common.action.revoke')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </td>
    </tr>
  );
}

function SkeletonRows() {
  return (
    <>
      {[0, 1].map((i) => (
        <tr key={i} className="border-t" data-testid="obsidian-key-skeleton">
          <td className="px-4 py-3"><Skeleton className="h-4 w-24" /><Skeleton className="mt-1.5 h-3 w-20" /></td>
          <td className="px-4 py-3"><Skeleton className="h-4 w-16" /></td>
          <td className="px-4 py-3"><Skeleton className="h-4 w-24" /></td>
          <td className="px-4 py-3"><Skeleton className="h-4 w-28" /></td>
          <td className="px-4 py-3"><Skeleton className="ms-auto h-7 w-7" /></td>
        </tr>
      ))}
    </>
  );
}

/**
 * KeysCard mounts a fresh dialog (a new `key`) each time it opens, so every
 * open starts at "every workspace" with no key on screen: a key is shown once.
 * `workspacesMissing` is set when no workspace list could load, so the picker
 * offers every workspace alone and a line under it says why.
 */
function CreateKeyDialog({
  open, workspaces, workspacesMissing, onClose, onCreated,
}: {
  open: boolean; workspaces: WorkspaceRef[]; workspacesMissing: boolean; onClose: () => void; onCreated: () => void;
}) {
  const t = useT();
  const [reach, setReach] = useState(WHOLE_ACCOUNT);
  const [creating, setCreating] = useState(false);
  const [plainKey, setPlainKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const inFlight = useRef(false);

  const create = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setCreating(true);
    try {
      // Always the shape the plugin needs: full scope, no folder anchor, no protocol list, no networks or hours.
      const body: Record<string, unknown> = { name: OBSIDIAN_KEY_NAME, scope: 'full' };
      if (reach !== WHOLE_ACCOUNT) body.workspace_id = reach;
      const res = await api<{ key: { plain_key: string } }>('/api/me/api-keys', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setPlainKey(res.key.plain_key);
      onCreated();
    } catch (e) {
      // The API's own sentence for this one offers a Read only key, which this
      // page never makes and which could not sync (apps/api/src/pages/api/me/api-keys/index.ts).
      const reason = errorCode(e) === 'api_key_scope_exceeds_role'
        ? t('integrations-obsidian.error.yourRoleInThatWorkspaceCannotUploadFilesSoThePlugin')
        : errorMessage(e, t('common.error.pleaseTryAgain'));
      toast.error(t('integrations-obsidian.error.couldNotCreateTheKey'), reason);
    } finally {
      inFlight.current = false;
      setCreating(false);
    }
  };

  const copy = async () => {
    if (!plainKey) return;
    try {
      await navigator.clipboard.writeText(plainKey);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error(t('common.error.copyFailed'));
    }
  };

  const items = [
    { value: WHOLE_ACCOUNT, label: t('integrations-obsidian.label.everyWorkspace') },
    ...workspaces.map((w) => ({ value: w.id, label: w.name })),
  ];

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !creating) onClose(); }}>
      <DialogContent className="sm:max-w-lg">
        {plainKey === null ? (
          <>
            <DialogHeader>
              <DialogTitle>{t('integrations-obsidian.heading.createAKeyForObsidian')}</DialogTitle>
              <DialogDescription>
                {t('integrations-obsidian.description.aFullAccessKeyNamedObsidianWhichIsWhatTheDosyaPlugin')}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-1.5">
              <label className="text-xs font-medium" htmlFor="obsidian-reach">{t('integrations-obsidian.label.thePluginCanReach')}</label>
              <Select value={reach} onValueChange={(v) => setReach(v as string)} items={items}>
                <SelectTrigger
                  id="obsidian-reach"
                  className="w-full"
                  aria-describedby={workspacesMissing ? 'obsidian-reach-note' : undefined}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {items.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                </SelectContent>
              </Select>
              {workspacesMissing && (
                <p id="obsidian-reach-note" className="text-xs text-muted-foreground">
                  {t('integrations-obsidian.description.yourWorkspacesDidNotLoadSoThisKeyWillReachEvery')}
                </p>
              )}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={onClose} disabled={creating}>{t('common.cancel')}</Button>
              <Button onClick={create} disabled={creating}>
                {creating && <Loader2 className="size-4 animate-spin" />}
                {t('integrations-obsidian.action.createKey')}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{t('integrations-obsidian.heading.yourObsidianKeyIsReady')}</DialogTitle>
              <DialogDescription>{t('common.description.thisIsTheOnlyTimeTheKeyIsShownCopyIt')}</DialogDescription>
            </DialogHeader>
            <div className="flex items-center gap-2">
              <code dir="ltr" data-testid="obsidian-plain-key" className="flex-1 break-all rounded-md bg-muted px-3 py-2 font-mono text-xs">{plainKey}</code>
              <Button variant="outline" size="sm" onClick={copy} aria-label={t('common.action.copyKey')}>
                <CopyCheck copied={copied} className="size-3.5" /> {t('common.copy')}
              </Button>
            </div>
            <div className="space-y-1.5 rounded-lg bg-muted px-3 py-2.5 text-xs leading-relaxed">
              <p>
                {OBSIDIAN_PLUGIN_LISTED
                  ? t('integrations-obsidian.description.inObsidianOpenSettingsThenDosyaAndPasteThisKeyUnderApi')
                  : t('integrations-obsidian.description.onceYouHaveThePluginOpenSettingsInObsidianThenDosya')}
              </p>
              {/* The plugin keeps the key in a password field, so it cannot be copied back out of Obsidian. */}
              <p>{t('integrations-obsidian.description.keepItSomewhereSafeForExampleInAPasswordManagerYou')}</p>
            </div>
            <DialogFooter><Button onClick={onClose}>{t('common.done')}</Button></DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function KeysCard({ onProgress }: { onProgress: (progress: Progress) => void }) {
  const t = useT();
  const [keys, setKeys] = useState<ApiKey[] | null>(null);
  // The page's own workspace list, null until it loads, and whether loading it failed.
  const [ownWorkspaces, setOwnWorkspaces] = useState<WorkspaceRef[] | null>(null);
  const [ownWorkspacesFailed, setOwnWorkspacesFailed] = useState(false);
  // The list the session loaded at boot stands in until the page's own arrives,
  // and for good when it cannot. null while neither is there: see keyStatus.
  const sessionWorkspaces = useSession((s) => s.workspaces);
  const workspaces: WorkspaceRef[] | null = ownWorkspaces ?? sessionWorkspaces;
  const workspacesMissing = workspaces === null && ownWorkspacesFailed;
  const [error, setError] = useState<string | null>(null);
  // Bumped after a create or a revoke to load the list again.
  const [version, setVersion] = useState(0);
  const [creating, setCreating] = useState(false);
  const [dialogRun, setDialogRun] = useState(0);
  // The key being revoked stays set after the dialog closes, so the dialog
  // still names it while it animates out; `confirming` is what opens it.
  const [target, setTarget] = useState<ApiKey | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const inFlight = useRef(false);
  const [now] = useState(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    let alive = true;
    api<{ keys: ApiKey[] }>('/api/me/api-keys').then(
      (res) => {
        if (!alive) return;
        setKeys(res.keys.filter(isObsidianKey));
        setError(null);
      },
      (e: unknown) => {
        if (!alive) return;
        setError(errorMessage(e, t('integrations-obsidian.error.couldNotLoadYourApiKeysPleaseTryAgain')));
      },
    );
    return () => { alive = false; };
  }, [version, t]);

  useEffect(() => {
    let alive = true;
    // The workspace names label the Reach column and the picker, and tell a
    // pin to a workspace the account has left. An answer without a list counts
    // as a failure, like the session store's.
    api<{ workspaces?: WorkspaceRef[] }>('/api/workspaces').then(
      (r) => {
        if (!alive) return;
        if (Array.isArray(r?.workspaces)) setOwnWorkspaces(r.workspaces);
        else setOwnWorkspacesFailed(true);
      },
      () => { if (alive) setOwnWorkspacesFailed(true); },
    );
    return () => { alive = false; };
  }, []);

  // A failed load counts as no usable key, like an empty list.
  const progress: Progress = keys !== null && error === null ? progressOf(keys, now, workspaces) : 'none';
  useEffect(() => { onProgress(progress); }, [progress, onProgress]);

  const openCreate = () => {
    setDialogRun((n) => n + 1);
    setCreating(true);
  };

  const askRevoke = useCallback((k: ApiKey) => {
    setTarget(k);
    setConfirming(true);
  }, []);

  const confirmRevoke = useCallback(async () => {
    if (!confirming || !target || inFlight.current) return;
    const key = target;
    inFlight.current = true;
    setRevoking(true);
    try {
      // The API also revokes every share link the key made, and says how many
      // (apps/api/src/pages/api/me/api-keys/[id].ts).
      const res = await api<{ links_revoked?: unknown }>(`/api/me/api-keys/${encodeURIComponent(key.id)}`, { method: 'DELETE' });
      const links = typeof res?.links_revoked === 'number' ? res.links_revoked : 0;
      setKeys((cur) => (cur ? cur.filter((k) => k.id !== key.id) : cur));
      toast.success(
        t('common.feedback.keyRevoked'),
        links > 0
          ? t('integrations-obsidian.feedback.devicesThatUsedItCanNoLongerSyncCountPluralOneLink', { count: links })
          : t('integrations-obsidian.feedback.devicesThatUsedItCanNoLongerSync'),
      );
      setConfirming(false);
      setVersion((v) => v + 1);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        // "API key not found": another tab or device revoked it first, which
        // is what was asked for here.
        setKeys((cur) => (cur ? cur.filter((k) => k.id !== key.id) : cur));
        toast.success(t('common.feedback.keyRevoked'), t('integrations-obsidian.feedback.devicesThatUsedItCanNoLongerSync'));
        setConfirming(false);
      } else {
        toast.error(t('common.error.revokeFailed'), errorMessage(e, t('common.error.pleaseTryAgain')));
      }
      // Either way the list loads again, so it shows the key's real state.
      setVersion((v) => v + 1);
    } finally {
      inFlight.current = false;
      setRevoking(false);
    }
  }, [confirming, target, t]);

  const loading = keys === null && error === null;
  const empty = keys !== null && keys.length === 0;

  return (
    <section className="mb-6 rounded-xl border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
        <h2 className="text-sm font-semibold">{t('integrations-obsidian.heading.yourObsidianKeys')}</h2>
        {!empty && (
          <Button size="sm" variant="outline" className="gap-1.5" onClick={openCreate}>
            <Plus className="size-4" /> {t('integrations-obsidian.action.newKey')}
          </Button>
        )}
      </div>

      {error && <p dir="auto" role="alert" className="border-t px-4 py-3 text-sm text-destructive">{error}</p>}

      {empty && (
        <div className="space-y-3 border-t px-4 py-6 text-center">
          <p className="text-sm font-medium">{t('integrations-obsidian.description.noObsidianKeyYet')}</p>
          <div className="flex justify-center">
            <Button className="h-9 gap-2 px-4" onClick={openCreate}>
              <KeyRound className="size-4" /> {t('integrations-obsidian.action.createAKeyForObsidian')}
            </Button>
          </div>
          <p className="text-sm text-muted-foreground">
            {OBSIDIAN_PLUGIN_LISTED
              ? t('integrations-obsidian.description.pasteItIntoTheDosyaPluginSettingsInObsidianYourDosyaPassword')
              : t('integrations-obsidian.description.onceYouHaveThePluginYouPasteItIntoTheDosyaPlugin')}
          </p>
        </div>
      )}

      {!error && !empty && (
        <div className="overflow-x-auto">
          <table className="w-full text-start text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr className="border-t">
                <th className="px-4 py-2 font-medium">{t('common.label.key')}</th>
                <th className="px-4 py-2 font-medium">{t('common.label.lastUsed')}</th>
                <th className="px-4 py-2 font-medium">{t('common.label.reach')}</th>
                <th className="px-4 py-2 font-medium">{t('common.column.status')}</th>
                <th className="px-4 py-2 text-end font-medium"><span className="sr-only">{t('common.label.actions')}</span></th>
              </tr>
            </thead>
            <tbody>
              {loading && <SkeletonRows />}
              {keys?.map((k) => (
                <KeyRow key={k.id} k={k} workspaces={workspaces} now={now} onRevoke={askRevoke} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {!error && !empty && (
        <p className="border-t px-4 py-3 text-xs text-muted-foreground">
          {richText(t('integrations-obsidian.description.keysNamedObsidianAreListedHereEveryKeyWithItsFull'), {
            link1: (
              <Link to="/profile/api" className="underline underline-offset-2 hover:text-foreground">{t('common.action.profileApiKeys')}</Link>
            ),
          })}
        </p>
      )}

      <CreateKeyDialog
        key={dialogRun}
        open={creating}
        workspaces={workspaces ?? []}
        workspacesMissing={workspacesMissing}
        onClose={() => setCreating(false)}
        onCreated={() => setVersion((v) => v + 1)}
      />

      <Dialog open={confirming} onOpenChange={(o) => { if (!o && !revoking) setConfirming(false); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('common.heading.areYouSure')}</DialogTitle>
            <DialogDescription>
              {target && richText(
                t('integrations-obsidian.description.youAreRevokingNameCreatedDateThePluginStopsSyncingOnEvery', { date: timeAgo(target.created_at) }),
                { name: <strong className="font-semibold text-foreground"><bdi>{target.name}</bdi></strong> },
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirming(false)} disabled={revoking}>{t('common.cancel')}</Button>
            <Button variant="destructive" onClick={confirmRevoke} disabled={revoking}>
              {revoking && <Loader2 className="size-4 animate-spin" />}
              {t('common.action.revoke')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function RailStep({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <div>
      <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold">
        <span className="flex size-5 items-center justify-center rounded-full bg-muted text-[11px]">{n}</span>
        {title}
      </h3>
      <p className="text-sm text-muted-foreground">{children}</p>
    </div>
  );
}

function SetupCard({ progress }: { progress: Progress }) {
  const t = useT();
  return (
    <section className="mb-6 rounded-xl border bg-card p-4">
      <h2 className="mb-4 text-sm font-semibold">
        {progress === 'connected' ? t('integrations-obsidian.tooltip.setUpAnotherDevice') : t('integrations-obsidian.tooltip.setUpObsidian')}
      </h2>
      <div className="grid gap-5 sm:grid-cols-2">
        <RailStep n={1} title={t('common.tooltip.install')}>
          {OBSIDIAN_PLUGIN_LISTED
            ? richText(t('integrations-obsidian.description.inObsidianOpenSettingsThenCommunityPluginsTurnOnCommunityPlugins'), {
              link1: (
                <a href={OBSIDIAN_PLUGIN_URL} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-foreground">
                  {t('integrations-obsidian.action.onObsidianMd')}
                </a>
              ),
            })
            : t('integrations-obsidian.description.thePluginIsNotInObsidianSCommunityPluginsYetOnceIt')}
        </RailStep>
        <RailStep n={2} title={t('common.tooltip.connect')}>
          {/* Step 4 reuses the key on other devices, so once a usable key exists this step pastes it rather than making another. */}
          {progress === 'none'
            ? t('integrations-obsidian.description.createAKeyAboveInObsidianOpenSettingsThenDosyaAndPaste')
            : t('integrations-obsidian.description.inObsidianOpenSettingsThenDosyaAndPasteYourObsidianKey')}
        </RailStep>
        <RailStep n={3} title={t('integrations-obsidian.tooltip.choose')}>
          {t('integrations-obsidian.description.chooseAWorkspaceAndAFolderOnDosyaForThisVault')}
        </RailStep>
        <RailStep n={4} title={t('integrations-obsidian.tooltip.sync')}>
          {t('integrations-obsidian.description.runSyncNowAfterThatThePluginSyncsAutomaticallyOnYourOther')}
        </RailStep>
      </div>
    </section>
  );
}

export default function ObsidianSetup() {
  const t = useT();
  const [progress, setProgress] = useState<Progress>('none');
  return (
    <IntegrationLayout icon={meta.icon} iconSrc={meta.iconSrc} title={meta.title} description={meta.description}>
      <KeysCard onProgress={setProgress} />
      <SetupCard progress={progress} />
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span>{t('integrations-obsidian.description.ifTwoDevicesChangeTheSameNoteWeKeepBothVersions')}</span>
        <a
          href={meta.docsUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 underline underline-offset-2 hover:text-foreground"
        >
          {t('integrations-obsidian.action.obsidianIntegrationPage')} <ExternalLink className="size-3" />
        </a>
        <Link to="/billing" className="underline underline-offset-2 hover:text-foreground">
          {t('common.action.whatEachPlanIncludes')}
        </Link>
      </p>
    </IntegrationLayout>
  );
}
