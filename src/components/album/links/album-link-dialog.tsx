// "Share this album by link": the album's links as cards (copy, QR, counts,
// options, Revoke) and the form that creates or changes one. Remove photo
// metadata starts ticked; Show places stays off and disabled while it is,
// because the server never shows places on a link that strips metadata.
// Revoking goes through POST /api/shares/:id/revoke after "Are you sure?".
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import QRCode from 'qrcode';
import { Link2, Loader2, Lock, Pencil, Plus, QrCode } from 'lucide-react';
import { api } from '@/api/client';
import { FREE_MAX_EXPIRY_DAYS, isExpiryLockedOnFree } from '@/components/share-modal';
import { Button } from '@/components/ui/button';
import { CopyCheck } from '@/components/ui/copy-check';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useCreateAlbumLink, useRevokeAlbumLink, useUpdateAlbumLink } from '@/hooks/use-album-links';
import { albumLinkErrorText, type AlbumLink, type AlbumLinkOptions } from '@/lib/album-api';
import { formatDate } from '@/lib/format-locale';
import { useT } from '@/lib/i18n';
import type { MessageKey } from '@/i18n/keys';
import { readShareDefault, rememberShareDefault } from '@/lib/share-defaults';
import { toast } from '@/lib/toast';
import { LIMITS } from '@/lib/validation-policy.generated';
import { useSession } from '@/stores/session';
import { useWorkspace } from '@/stores/workspace';

/** The server's soft cap on live links per album (ALBUM_LINKS_MAX_PER_ALBUM). */
export const ALBUM_LINKS_MAX = 20;
/** The share page note's ceilings, as the share routes enforce them. */
const TITLE_MAX = 120;
const MESSAGE_MAX = 500;

/** Seconds from now, or 'never'; '' is nothing picked: the link's own end when editing, the start value on a new link. */
const EXPIRY_OPTIONS: { value: string; labelKey: MessageKey }[] = [
  { value: 'never', labelKey: 'common.label.never' },
  { value: '3600', labelKey: 'common.label.oneHour' },
  { value: '86400', labelKey: 'common.label.24Hours' },
  { value: '604800', labelKey: 'common.label.sevenDays' },
  { value: '2592000', labelKey: 'common.label.thirtyDays' },
  { value: '7776000', labelKey: 'common.label.ninetyDays' },
];

const INPUT = 'h-9 w-full min-w-0 rounded-lg border border-input-border bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring disabled:opacity-50 aria-invalid:border-destructive';

interface FormState {
  lock: 'none' | 'view_only';
  passwordOn: boolean;
  password: string;
  expiry: string;
  maxDownloads: string;
  strip: boolean;
  places: boolean;
  comments: boolean;
  hearts: boolean;
  notify: boolean;
  title: string;
  message: string;
}

const NEW_LINK: FormState = {
  lock: 'none', passwordOn: false, password: '', expiry: '', maxDownloads: '',
  strip: true, places: false, comments: true, hearts: true, notify: true, title: '', message: '',
};

function formOf(link: AlbumLink): FormState {
  return {
    lock: link.lock_mode, passwordOn: link.password_protected, password: '', expiry: '',
    maxDownloads: link.max_downloads == null ? '' : String(link.max_downloads),
    strip: link.strip_metadata, places: link.show_places, comments: link.comments_on, hearts: link.reactions_on,
    notify: link.notify_owner, title: link.title ?? '', message: link.message ?? '',
  };
}

const nowSec = () => Math.floor(Date.now() / 1000);
/** The limit in the field: null when it is empty (no limit), NaN when it is not a whole number of at least 1. */
const capOf = (s: string): number | null => {
  if (!s.trim()) return null;
  const n = Number(s);
  return Number.isInteger(n) && n >= 1 ? n : NaN;
};

/**
 * Switched on with nothing typed. Such a link must be refused, not made
 * without a password; one that has a password already keeps it.
 */
const lacksPassword = (link: AlbumLink | null, f: FormState): boolean =>
  f.passwordOn && !f.password.trim() && !link?.password_protected;

/** The workspace's rules for the life of a link, in days; null where it has none. */
interface ExpiryRules { defaultDays: number | null; maxDays: number | null }

/**
 * What a new link starts on, which is what the server will give it: the
 * shortest of the workspace's default, its longest expiry and the 7 days of the
 * Free plan, or never without any of them. '' while the rules are not known:
 * the form then claims nothing and names no end.
 */
function startExpiry(rules: ExpiryRules | undefined, isFree: boolean): string {
  if (!rules) return '';
  const limits = [rules.defaultDays, rules.maxDays, isFree ? FREE_MAX_EXPIRY_DAYS : null].filter((days): days is number => !!days);
  if (limits.length === 0) return 'never';
  // A day short of the server's own limit, which it counts by its own clock.
  return String(Math.min(...limits, LIMITS.SHARE_MAX_EXPIRY_DAYS - 1) * 86400);
}

function rememberedRules(ws: string): ExpiryRules | undefined {
  const known = readShareDefault(ws);
  return known && known.maxDays !== undefined ? { defaultDays: known.days, maxDays: known.maxDays } : undefined;
}

/** The workspace's rules, undefined while they are not known. */
function useExpiryRules(wanted: boolean): ExpiryRules | undefined {
  const ws = useWorkspace((s) => s.activeId);
  const [rules, setRules] = useState(() => rememberedRules(ws));
  useEffect(() => {
    if (!wanted || !ws) return;
    const remembered = rememberedRules(ws);
    setRules(remembered);
    if (remembered) return;
    let alive = true;
    api<{ ok: boolean; settings: { default_share_expiry_days?: number | null; share_max_expiry_days?: number | null } | null }>(`/api/workspaces/${ws}/settings`)
      .then((r) => {
        const read = { defaultDays: r.settings?.default_share_expiry_days ?? null, maxDays: r.settings?.share_max_expiry_days ?? null };
        rememberShareDefault(ws, read.defaultDays, read.maxDays);
        if (alive) setRules(read);
      })
      .catch(() => { /* Stays unknown: the request then names no end, and the server applies the default. */ });
    return () => { alive = false; };
  }, [wanted, ws]);
  return wanted ? rules : undefined;
}

/**
 * The create body: every switch, plus what was filled in. "Never" is sent as
 * null: a request without an expiry gets the workspace's default.
 * LinkOptionsForm has refused what cannot be used.
 */
function createBody(f: FormState): AlbumLinkOptions {
  const out: AlbumLinkOptions = {
    lock_mode: f.lock, strip_metadata: f.strip, show_places: !f.strip && f.places,
    comments_on: f.comments, reactions_on: f.hearts, notify_owner: f.notify,
  };
  if (f.passwordOn && f.password.trim()) out.password = f.password;
  if (f.expiry === 'never') out.expires_at = null;
  else if (f.expiry !== '') out.expires_at = nowSec() + Number(f.expiry);
  const cap = capOf(f.maxDownloads);
  if (cap !== null && f.lock === 'none') out.max_downloads = cap;
  if (f.title.trim()) out.title = f.title.trim();
  if (f.message.trim()) out.message = f.message.trim();
  return out;
}

/** The PATCH body: only what changed against the link. */
function patchBody(link: AlbumLink, f: FormState): Partial<AlbumLinkOptions> {
  const out: Partial<AlbumLinkOptions> = {};
  if (f.lock !== link.lock_mode) out.lock_mode = f.lock;
  // Spaces alone are never sent: the server reads a blank password as "take it off".
  if (f.passwordOn && f.password.trim()) out.password = f.password;
  else if (!f.passwordOn && link.password_protected) out.password = null;
  if (f.expiry === 'never') { if (link.expires_at !== null) out.expires_at = null; }
  else if (f.expiry !== '') out.expires_at = nowSec() + Number(f.expiry);
  const cap = capOf(f.maxDownloads);
  if (f.lock === 'none' && cap !== link.max_downloads) out.max_downloads = cap;
  if (f.strip !== link.strip_metadata) out.strip_metadata = f.strip;
  const places = !f.strip && f.places;
  if (places !== link.show_places) out.show_places = places;
  if (f.comments !== link.comments_on) out.comments_on = f.comments;
  if (f.hearts !== link.reactions_on) out.reactions_on = f.hearts;
  if (f.notify !== link.notify_owner) out.notify_owner = f.notify;
  const title = f.title.trim() || null;
  if (title !== (link.title ?? null)) out.title = title;
  const message = f.message.trim() || null;
  if (message !== (link.message ?? null)) out.message = message;
  return out;
}

type Mode = { kind: 'list' } | { kind: 'create' } | { kind: 'edit'; link: AlbumLink };

export function AlbumLinkDialog({ open, onOpenChange, albumId, albumTitle, links, canCreate }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  albumId: string;
  albumTitle: string;
  links: AlbumLink[];
  /** Owner or editor with create_share_links: may make a new link. Everything else a card offers comes from `link.can`. */
  canCreate: boolean;
}) {
  const t = useT();
  const create = useCreateAlbumLink(albumId);
  const update = useUpdateAlbumLink(albumId);
  const revoke = useRevokeAlbumLink(albumId);
  const active = links.filter((l) => !l.revoked);
  const atLimit = active.length >= ALBUM_LINKS_MAX;
  const [mode, setMode] = useState<Mode>({ kind: 'list' });
  const [error, setError] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<AlbumLink | null>(null);

  // Each opening starts on the form when there is no link to show yet.
  useEffect(() => {
    if (!open) return;
    setError(null);
    setMode(links.some((l) => !l.revoked) || !canCreate ? { kind: 'list' } : { kind: 'create' });
    // Only on open: a link created here must not flip the view back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const failed = (err: unknown) => setError(albumLinkErrorText(t, err));

  const onCreate = (f: FormState) => {
    setError(null);
    create.mutate(createBody(f), { onSuccess: () => setMode({ kind: 'list' }), onError: failed });
  };
  const onSave = (link: AlbumLink, f: FormState) => {
    setError(null);
    const patch = patchBody(link, f);
    if (Object.keys(patch).length === 0) { setMode({ kind: 'list' }); return; }
    update.mutate({ linkId: link.id, patch }, { onSuccess: () => setMode({ kind: 'list' }), onError: failed });
  };
  const onRevoke = () => {
    if (!revoking) return;
    revoke.mutate(revoking.id, {
      onSuccess: () => { toast.success(t('common.feedback.linkRevoked')); setRevoking(null); },
      onError: (err) => toast.error(albumLinkErrorText(t, err)),
    });
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg" data-testid="album-link-dialog">
          <DialogHeader>
            <DialogTitle>{t('album.links.title')}</DialogTitle>
            <DialogDescription dir="auto">{albumTitle}</DialogDescription>
          </DialogHeader>

          {mode.kind === 'list' ? (
            <div className="flex flex-col gap-3">
              {links.map((l) => (
                <LinkCard key={l.id} link={l} onEdit={() => { setError(null); setMode({ kind: 'edit', link: l }); }} onRevoke={() => setRevoking(l)} />
              ))}
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
              {!canCreate ? null : atLimit ? (
                <p className="text-sm text-muted-foreground" data-testid="album-link-limit">{t('album.links.limit')}</p>
              ) : (
                <Button variant="outline" className="self-start" onClick={() => { setError(null); setMode({ kind: 'create' }); }} data-action="new-link">
                  <Plus className="size-4" /> {t('album.links.create')}
                </Button>
              )}
            </div>
          ) : (
            <LinkOptionsForm
              key={mode.kind === 'edit' ? mode.link.id : 'new'}
              initial={mode.kind === 'edit' ? formOf(mode.link) : NEW_LINK}
              editing={mode.kind === 'edit' ? mode.link : null}
              albumTitle={albumTitle}
              pending={create.isPending || update.isPending}
              error={error}
              clearError={() => setError(null)}
              submitLabel={mode.kind === 'edit' ? t('common.save') : t('album.links.create')}
              onCancel={active.length > 0 || mode.kind === 'edit' ? () => { setError(null); setMode({ kind: 'list' }); } : () => onOpenChange(false)}
              onSubmit={(f) => (mode.kind === 'edit' ? onSave(mode.link, f) : onCreate(f))}
            />
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={revoking !== null} onOpenChange={(o) => { if (!o && !revoke.isPending) setRevoking(null); }}>
        <DialogContent className="sm:max-w-md" data-testid="album-link-revoke-dialog">
          <DialogHeader>
            <DialogTitle>{t('common.heading.areYouSure')}</DialogTitle>
            <DialogDescription>{t('album.links.revokeConfirm')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRevoking(null)} disabled={revoke.isPending}>{t('common.action.cancel')}</Button>
            <Button variant="destructive" onClick={onRevoke} disabled={revoke.isPending} data-action="confirm-revoke">
              {revoke.isPending && <Loader2 className="size-4 animate-spin" />}
              {t('album.links.revoke')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** "12 views · 3 comments · 5 hearts". */
export function LinkCounts({ link }: { link: AlbumLink }) {
  const t = useT();
  return (
    <p className="text-xs text-muted-foreground tabular-nums" data-testid="album-link-counts">
      {t('album.links.counts', { views: link.counts.views, comments: link.counts.comments, hearts: link.counts.hearts })}
    </p>
  );
}

/** When the link really ends. It can be sooner than what was picked: the workspace and the plan have limits of their own. */
function LinkEnd({ link }: { link: AlbumLink }) {
  const t = useT();
  return (
    <p className="text-xs text-muted-foreground tabular-nums" data-testid="album-link-end">
      {t('album.links.expires')}{' '}
      <span className="text-foreground">{endText(t, link)}</span>
    </p>
  );
}

const endText = (t: ReturnType<typeof useT>, link: AlbumLink): string =>
  link.expires_at === null ? t('common.label.never') : formatDate(new Date(link.expires_at * 1000), 'datetime');

/** Live or Revoked; a paused or expired link is neither and shows no tag. */
export function LinkStatus({ link }: { link: AlbumLink }) {
  const t = useT();
  if (link.revoked) return <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground" data-status="revoked">{t('album.links.revoked')}</span>;
  if (link.live) return <span className="rounded-full bg-green-500/15 px-2 py-0.5 text-[11px] font-semibold text-green-700 dark:text-green-300" data-status="live">{t('album.links.live')}</span>;
  return null;
}

function LinkCard({ link, onEdit, onRevoke }: { link: AlbumLink; onEdit: () => void; onRevoke: () => void }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const [showQr, setShowQr] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    if (!link.url) return;
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(true);
      toast.success(t('album.links.copied'));
    } catch {
      toast.error(t('common.error.somethingWentWrong'));
    }
  };

  return (
    <div className="flex flex-col gap-2.5 rounded-xl border p-3" data-testid={`album-link-${link.id}`}>
      <div className="flex items-center gap-2">
        <Link2 className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-sm font-medium" dir="auto">{link.title || t('album.links.title')}</span>
        {/* The mark the Shared page puts on such a link. */}
        {link.password_protected && <Lock role="img" className="size-3.5 shrink-0 text-muted-foreground" aria-label={t('common.error.passwordRequired')} />}
        <LinkStatus link={link} />
      </div>
      {link.can.see_token && link.url && (
        <input readOnly value={link.url} dir="ltr" aria-label={t('album.links.copy')} className={`${INPUT} font-mono text-xs`} onFocus={(e) => e.currentTarget.select()} data-testid="album-link-url" />
      )}
      {!link.revoked && <LinkEnd link={link} />}
      <LinkCounts link={link} />
      {!link.revoked && (
        <div className="flex flex-wrap items-center gap-2">
          {link.can.see_token && link.url && (
            <>
              <Button size="sm" variant="outline" onClick={() => void copy()} data-action="copy-link">
                <CopyCheck copied={copied} className="size-3.5" /> {t('album.links.copy')}
              </Button>
              <Button size="sm" variant="outline" onClick={() => setShowQr((v) => !v)} aria-expanded={showQr} data-action="show-qr">
                <QrCode className="size-3.5" /> {t('album.links.qr')}
              </Button>
            </>
          )}
          {link.can.edit && (
            <Button size="sm" variant="ghost" onClick={onEdit} data-action="edit-link">
              <Pencil className="size-3.5" /> {t('common.edit')}
            </Button>
          )}
          {link.can.revoke && (
            <Button size="sm" variant="ghost" className="ms-auto text-destructive" onClick={onRevoke} data-action="revoke-link">
              {t('album.links.revoke')}
            </Button>
          )}
        </div>
      )}
      {showQr && link.can.see_token && link.url && <LinkQr url={link.url} />}
    </div>
  );
}

function LinkQr({ url }: { url: string }) {
  const t = useT();
  const [svg, setSvg] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    // Dark on white with a quiet zone, so phones read it in dark mode too.
    QRCode.toString(url, { type: 'svg', margin: 2, errorCorrectionLevel: 'M', color: { dark: '#181818', light: '#ffffff' } })
      .then((s) => { if (alive) setSvg(s); })
      .catch(() => { if (alive) setSvg(null); });
    return () => { alive = false; };
  }, [url]);
  return (
    <div className="aspect-square w-full max-w-[200px] self-center rounded-2xl border bg-white p-3" data-testid="album-link-qr">
      {svg && <img alt={t('album.links.qr')} className="h-full w-full" src={`data:image/svg+xml;utf8,${encodeURIComponent(svg)}`} />}
    </div>
  );
}

function Switch({ checked, onChange, label, hint, disabled, testId }: {
  checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; disabled?: boolean; testId: string;
}) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-3">
      <span className="flex min-w-0 flex-col gap-0.5">
        <span id={`${id}-l`} className={`text-sm font-medium ${disabled ? 'text-muted-foreground' : ''}`}>{label}</span>
        {hint && <span id={`${id}-h`} className="text-xs text-muted-foreground">{hint}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={`${id}-l`}
        aria-describedby={hint ? `${id}-h` : undefined}
        disabled={disabled}
        data-testid={testId}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 h-6 w-[42px] shrink-0 rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green-500 disabled:cursor-not-allowed disabled:opacity-50 ${checked ? 'bg-primary' : 'bg-muted-foreground/30'}`}
      >
        <span className={`absolute top-[3px] size-[18px] rounded-full bg-white shadow transition-[inset-inline-start] ${checked ? 'start-[21px]' : 'start-[3px]'}`} />
      </button>
    </div>
  );
}

function Field({ label, htmlFor, children }: { label: string; htmlFor: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-xs font-medium text-muted-foreground">{label}</label>
      {children}
    </div>
  );
}

/** Why a field was refused, right under it. The field names it with aria-describedby. */
function FieldError({ id, children }: { id: string; children: ReactNode }) {
  return <p id={id} role="alert" className="text-xs text-destructive">{children}</p>;
}

function LinkOptionsForm({ initial, editing, albumTitle, pending, error, clearError, submitLabel, onCancel, onSubmit }: {
  initial: FormState;
  editing: AlbumLink | null;
  albumTitle: string;
  pending: boolean;
  /** What the server said about the last try. */
  error: string | null;
  clearError: () => void;
  submitLabel: string;
  onCancel: () => void;
  onSubmit: (f: FormState) => void;
}) {
  const t = useT();
  const fid = useId();
  const [f, setF] = useState<FormState>(initial);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((prev) => ({ ...prev, [k]: v }));
  const isFree = useSession((s) => s.user?.plan?.id === 'free');
  const me = useSession((s) => s.user?.id);
  // The server goes by the plan of whoever made the link, so ours says nothing about somebody else's.
  const capped = isFree && (editing === null || editing.created_by === me);
  const rules = useExpiryRules(editing === null);
  // Worked out while rendering, so rules that arrive late never change a choice.
  const start = editing ? '' : startExpiry(rules, isFree);
  // What the last Create or Save refused; each goes away when its field changes.
  const [passwordRefused, setPasswordRefused] = useState(false);
  const [capRefused, setCapRefused] = useState(false);
  const passwordRef = useRef<HTMLInputElement>(null);
  const capRef = useRef<HTMLInputElement>(null);

  // A setting we cannot use is refused at its field. Left out of the request
  // it would make a link that is more open than the one that was asked for.
  const submit = () => {
    if (pending) return;
    clearError();
    const noPassword = lacksPassword(editing, f);
    // A number field hands over "" for text it cannot read, which would pass for "no limit".
    const badCap = f.lock === 'none' && (Number.isNaN(capOf(f.maxDownloads)) || capRef.current?.validity.badInput === true);
    setPasswordRefused(noPassword);
    setCapRefused(badCap);
    if (noPassword) passwordRef.current?.focus();
    else if (badCap) capRef.current?.focus();
    else onSubmit({ ...f, expiry: f.expiry || start });
  };

  // What picking nothing means: the link keeps its end, or a new one gets the workspace's default.
  const blankLabel = editing ? endText(t, editing) : start === '' ? t('settings.label.defaultShareLinkExpiry') : null;
  const ownDefault = start !== '' && !EXPIRY_OPTIONS.some((o) => o.value === start);

  return (
    <form
      className="flex flex-col gap-4"
      data-testid="album-link-form"
      // Our own errors, in the app's language, instead of the browser's bubble.
      noValidate
      onSubmit={(e) => { e.preventDefault(); submit(); }}
    >
      <div className="grid grid-cols-2 gap-2">
        {(['none', 'view_only'] as const).map((v) => (
          <label key={v} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm ${f.lock === v ? 'border-primary bg-primary/5 font-medium' : ''}`}>
            <input type="radio" name={`${fid}-lock`} checked={f.lock === v} onChange={() => { set('lock', v); setCapRefused(false); }} className="accent-[var(--primary)]" data-testid={`lock-${v}`} />
            {v === 'none' ? t('album.links.downloads') : t('album.links.viewOnly')}
          </label>
        ))}
      </div>

      <div className="flex flex-col gap-2">
        <Switch checked={f.passwordOn} onChange={(v) => { set('passwordOn', v); setPasswordRefused(false); }} label={t('album.links.password')} testId="password-switch" />
        {f.passwordOn && (
          <input
            ref={passwordRef}
            type="password"
            dir="ltr"
            autoComplete="new-password"
            aria-label={t('album.links.password')}
            aria-invalid={passwordRefused || undefined}
            aria-describedby={passwordRefused ? `${fid}-password-error` : undefined}
            value={f.password}
            onChange={(e) => { set('password', e.target.value); setPasswordRefused(false); }}
            className={INPUT}
            data-testid="password-input"
          />
        )}
        {passwordRefused && <FieldError id={`${fid}-password-error`}>{t('common.error.passwordRequired')}</FieldError>}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Field label={t('album.links.expires')} htmlFor={`${fid}-exp`}>
          <select id={`${fid}-exp`} value={f.expiry || start} onChange={(e) => set('expiry', e.target.value)} aria-describedby={capped ? `${fid}-exp-hint` : undefined} className={`${INPUT} bg-background`} data-testid="expiry-select">
            {blankLabel !== null && <option value="">{blankLabel}</option>}
            {ownDefault && <option value={start}>{t('profile.label.days', { count: Number(start) / 86400 })}</option>}
            {EXPIRY_OPTIONS.map((o) => <option key={o.value} value={o.value} disabled={capped && isExpiryLockedOnFree(o.value)}>{t(o.labelKey)}</option>)}
          </select>
          {capped && (
            <p id={`${fid}-exp-hint`} className="flex items-center gap-1 text-[11px] text-muted-foreground">
              <Lock className="size-3 shrink-0" aria-hidden="true" />
              {t('sharing.label.freePlanLinksLastUpTo7Days')}
            </p>
          )}
        </Field>
        {f.lock === 'none' && (
          <Field label={t('album.links.maxDownloads')} htmlFor={`${fid}-cap`}>
            <input
              ref={capRef}
              id={`${fid}-cap`}
              type="number"
              inputMode="numeric"
              min={1}
              dir="ltr"
              placeholder={t('common.placeholder.unlimited')}
              aria-invalid={capRefused || undefined}
              aria-describedby={capRefused ? `${fid}-cap-error` : undefined}
              value={f.maxDownloads}
              onChange={(e) => set('maxDownloads', e.target.value)}
              // Not in onChange: text that is not a number reads as "", so taking it out changes no value.
              onInput={() => setCapRefused(false)}
              className={INPUT}
              data-testid="max-downloads"
            />
            {capRefused && <FieldError id={`${fid}-cap-error`}>{t('files.error.downloadLimitMustBeAWholeNumberOfAtLeast1')}</FieldError>}
          </Field>
        )}
      </div>

      <div className="flex flex-col gap-3 rounded-xl border p-3">
        <Switch
          checked={f.strip}
          onChange={(v) => setF((prev) => ({ ...prev, strip: v, places: v ? false : prev.places }))}
          label={t('album.links.stripMetadata')}
          hint={t('album.links.stripHint')}
          testId="strip-switch"
        />
        <Switch
          checked={!f.strip && f.places}
          onChange={(v) => set('places', v)}
          label={t('album.links.showPlaces')}
          hint={t('album.links.showPlacesHint')}
          disabled={f.strip}
          testId="places-switch"
        />
      </div>

      <div className="flex flex-col gap-3">
        <Switch checked={f.comments} onChange={(v) => set('comments', v)} label={t('album.links.comments')} testId="comments-switch" />
        <Switch checked={f.hearts} onChange={(v) => set('hearts', v)} label={t('album.links.hearts')} testId="hearts-switch" />
        <Switch checked={f.notify} onChange={(v) => set('notify', v)} label={t('album.links.notifyMe')} testId="notify-switch" />
      </div>

      <Field label={t('album.links.linkTitle')} htmlFor={`${fid}-title`}>
        <input id={`${fid}-title`} dir="auto" maxLength={TITLE_MAX} placeholder={albumTitle} value={f.title} onChange={(e) => set('title', e.target.value)} className={INPUT} data-testid="link-title" />
      </Field>
      <Field label={t('album.links.message')} htmlFor={`${fid}-msg`}>
        <textarea
          id={`${fid}-msg`}
          dir="auto"
          rows={3}
          maxLength={MESSAGE_MAX}
          value={f.message}
          onChange={(e) => set('message', e.target.value)}
          className="w-full rounded-lg border border-input-border bg-transparent px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring"
          data-testid="link-message"
        />
      </Field>

      {error && <p role="alert" className="text-sm text-destructive" data-testid="album-link-error">{error}</p>}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={pending}>{t('common.action.cancel')}</Button>
        <Button type="submit" disabled={pending} data-action="submit-link">
          {pending && <Loader2 className="size-4 animate-spin" />}
          {submitLabel}
        </Button>
      </DialogFooter>
    </form>
  );
}
