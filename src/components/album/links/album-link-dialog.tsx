// "Share this album by link": the album's links as cards (copy, QR, counts,
// options, Revoke) and the form that creates or changes one. Remove photo
// metadata starts ticked; Show places stays off and disabled while it is,
// because the server never shows places on a link that strips metadata.
// Revoking goes through POST /api/shares/:id/revoke after "Are you sure?".
import { useEffect, useId, useState, type ReactNode } from 'react';
import QRCode from 'qrcode';
import { Link2, Loader2, Pencil, Plus, QrCode } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CopyCheck } from '@/components/ui/copy-check';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useCreateAlbumLink, useRevokeAlbumLink, useUpdateAlbumLink } from '@/hooks/use-album-links';
import { albumLinkErrorText, type AlbumLink, type AlbumLinkOptions } from '@/lib/album-api';
import { formatDate } from '@/lib/format-locale';
import { useT } from '@/lib/i18n';
import type { MessageKey } from '@/i18n/keys';
import { toast } from '@/lib/toast';

/** The server's soft cap on live links per album (ALBUM_LINKS_MAX_PER_ALBUM). */
export const ALBUM_LINKS_MAX = 20;
/** The share page note's ceilings, as the share routes enforce them. */
const TITLE_MAX = 120;
const MESSAGE_MAX = 500;

/** Seconds from now, or 'never'; '' (editing only) keeps the link's current expiry. */
const EXPIRY_OPTIONS: { value: string; labelKey: MessageKey }[] = [
  { value: 'never', labelKey: 'common.label.never' },
  { value: '3600', labelKey: 'common.label.oneHour' },
  { value: '86400', labelKey: 'common.label.24Hours' },
  { value: '604800', labelKey: 'common.label.sevenDays' },
  { value: '2592000', labelKey: 'common.label.thirtyDays' },
  { value: '7776000', labelKey: 'common.label.ninetyDays' },
];

const INPUT = 'h-9 w-full min-w-0 rounded-lg border border-input-border bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring disabled:opacity-50';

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
  lock: 'none', passwordOn: false, password: '', expiry: 'never', maxDownloads: '',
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
const capOf = (s: string): number | null => {
  const n = Number.parseInt(s.trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** The create body: every switch, plus what was filled in. "Never" leaves expiry to the workspace's default. */
function createBody(f: FormState): AlbumLinkOptions {
  const out: AlbumLinkOptions = {
    lock_mode: f.lock, strip_metadata: f.strip, show_places: !f.strip && f.places,
    comments_on: f.comments, reactions_on: f.hearts, notify_owner: f.notify,
  };
  if (f.passwordOn && f.password) out.password = f.password;
  if (f.expiry !== 'never' && f.expiry !== '') out.expires_at = nowSec() + Number(f.expiry);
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
  if (f.passwordOn && f.password) out.password = f.password;
  else if (!f.passwordOn && link.password_protected) out.password = null;
  if (f.expiry === 'never') { if (link.expires_at !== null) out.expires_at = null; }
  else if (f.expiry !== '') out.expires_at = nowSec() + Number(f.expiry);
  const cap = capOf(f.maxDownloads);
  if (cap !== link.max_downloads) out.max_downloads = cap;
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
        <LinkStatus link={link} />
      </div>
      {link.can.see_token && link.url && (
        <input readOnly value={link.url} dir="ltr" aria-label={t('album.links.copy')} className={`${INPUT} font-mono text-xs`} onFocus={(e) => e.currentTarget.select()} data-testid="album-link-url" />
      )}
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

function LinkOptionsForm({ initial, editing, albumTitle, pending, error, submitLabel, onCancel, onSubmit }: {
  initial: FormState;
  editing: AlbumLink | null;
  albumTitle: string;
  pending: boolean;
  error: string | null;
  submitLabel: string;
  onCancel: () => void;
  onSubmit: (f: FormState) => void;
}) {
  const t = useT();
  const fid = useId();
  const [f, setF] = useState<FormState>(initial);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((prev) => ({ ...prev, [k]: v }));

  const keepLabel = editing
    ? (editing.expires_at === null ? t('common.label.never') : formatDate(new Date(editing.expires_at * 1000), 'datetime'))
    : null;

  return (
    <form
      className="flex flex-col gap-4"
      data-testid="album-link-form"
      onSubmit={(e) => { e.preventDefault(); if (!pending) onSubmit(f); }}
    >
      <div className="grid grid-cols-2 gap-2">
        {(['none', 'view_only'] as const).map((v) => (
          <label key={v} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm ${f.lock === v ? 'border-primary bg-primary/5 font-medium' : ''}`}>
            <input type="radio" name={`${fid}-lock`} checked={f.lock === v} onChange={() => set('lock', v)} className="accent-[var(--primary)]" data-testid={`lock-${v}`} />
            {v === 'none' ? t('album.links.downloads') : t('album.links.viewOnly')}
          </label>
        ))}
      </div>

      <div className="flex flex-col gap-2">
        <Switch checked={f.passwordOn} onChange={(v) => set('passwordOn', v)} label={t('album.links.password')} testId="password-switch" />
        {f.passwordOn && (
          <input
            type="password"
            dir="ltr"
            autoComplete="new-password"
            aria-label={t('album.links.password')}
            value={f.password}
            onChange={(e) => set('password', e.target.value)}
            className={INPUT}
            data-testid="password-input"
          />
        )}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Field label={t('album.links.expires')} htmlFor={`${fid}-exp`}>
          <select id={`${fid}-exp`} value={f.expiry} onChange={(e) => set('expiry', e.target.value)} className={`${INPUT} bg-background`} data-testid="expiry-select">
            {keepLabel !== null && <option value="">{keepLabel}</option>}
            {EXPIRY_OPTIONS.map((o) => <option key={o.value} value={o.value}>{t(o.labelKey)}</option>)}
          </select>
        </Field>
        {f.lock === 'none' && (
          <Field label={t('album.links.maxDownloads')} htmlFor={`${fid}-cap`}>
            <input
              id={`${fid}-cap`}
              type="number"
              inputMode="numeric"
              min={1}
              dir="ltr"
              placeholder={t('common.placeholder.unlimited')}
              value={f.maxDownloads}
              onChange={(e) => set('maxDownloads', e.target.value)}
              className={INPUT}
              data-testid="max-downloads"
            />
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
