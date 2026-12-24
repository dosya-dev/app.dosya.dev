import { foldForMatch } from '@/lib/fold';
import { useState, useEffect, useCallback, useRef } from 'react';
import { localDigits } from '@/lib/format-locale';
import { Link, useNavigate } from 'react-router-dom';
import { api, apiErrorMessage } from '@/api/client';
import { useWorkspace } from '@/stores/workspace';
// card unused for now but may be needed later
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '@/components/ui/dialog';
import {
  Table, TableHeader, TableBody, TableRow, TableHead, TableCell,
} from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Search, X, Share2, Folder, Lock, Users, Eye, Mail, AlertCircle, MoreHorizontal, Flag, Ban } from 'lucide-react';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ReportDialog } from '@/components/moderation/report-dialog';
import { BlockDialog, type BlockRequest } from '@/components/moderation/block-dialog';
import type { ReportTarget } from '@/lib/moderation';
import { CopyCheck } from '@/components/ui/copy-check';
import { humanSize, timeAgo, colorFor, labelFor } from '@/lib/helpers';
import { toast } from '@/lib/toast';
import { t as translate, useT } from '@/lib/i18n';
import { richText } from '@/lib/rich-text';
import { linkNeedsPassword } from '@/lib/share-password-policy';
import type { MessageKey } from '@/i18n/keys';

// ── Types ──────────────────────────────────────────────────

interface ShareLink {
  link_id: string; token: string; url: string;
  expires_at: number | null; view_count: number; download_count: number;
  is_revoked: number; shared_at: number; created_by: string;
  /** NULL for folder shares - use display_name for anything user-facing. */
  file_id: string | null; file_name: string | null;
  folder_name: string | null; is_folder: boolean;
  /** The folder's or file's name, already resolved by the API. Never null. */
  display_name: string;
  size_bytes: number | null;
  extension: string | null; region: string | null; sharer_name: string | null;
  status: string; is_mine: boolean;
  /* Returned by /api/shares since migration 0086 and never rendered here, so a
     password-protected, invite-only or view-only link looked exactly like a
     bearer link anyone could open. */
  is_password_protected: number;
  lock_mode: string;
  access_mode: string;
  recipient_count: number;
  /** The note's title, shown to the recipient on the share page. Absent or null when none was set. */
  title?: string | null;
}

type Filter = 'all' | 'active' | 'expiring' | 'expired' | 'revoked';
type Tab = 'by-me' | 'with-me';

/**
 * A private link somebody sent to YOU, from GET /api/shares/with-me.
 *
 * Deliberately a different shape from ShareLink: a recipient gets no view or
 * download counts, because those are the sender's analytics about everyone
 * they shared with.
 */
interface SharedWithMe {
  link_id: string; url: string; display_name: string;
  is_folder: boolean; is_bundle: boolean;
  size_bytes: number | null; extension: string | null;
  is_password_protected: number; lock_mode: string;
  expires_at: number | null; revoked_at: number | null;
  status: string; shared_at: number; invited_at: number;
  verified_at: number | null; sender_name: string | null;
  /** Who shared it: what Report names and Block sender blocks. Null when the account is gone. */
  sender_id: string | null;
}

const STATUS_COLORS: Record<string, string> = {
  active: 'bg-green-100 text-green-700 dark:bg-green-950 dark:text-green-400',
  expiring: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-400',
  expired: 'bg-secondary text-muted-foreground',
  revoked: 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-400',
};
const DOT_COLORS: Record<string, string> = { active: 'bg-green-500', expiring: 'bg-amber-500', expired: 'bg-muted-foreground', revoked: 'bg-red-500' };

const STATUS_LABEL_KEYS: Record<string, MessageKey> = {
  active: 'common.status.active',
  expiring: 'shared.label.expiring',
  expired: 'common.status.expired',
  revoked: 'common.status.revoked',
};

/** The status badge text. */
function statusLabel(t: (key: MessageKey) => string, status: string): string {
  const key = STATUS_LABEL_KEYS[status];
  return key ? t(key) : status.charAt(0).toUpperCase() + status.slice(1);
}

function daysLeft(ts: number): string {
  const diff = ts - Math.floor(Date.now() / 1000);
  if (diff <= 0) return translate('common.status.expired');
  const d = Math.ceil(diff / 86400);
  return translate('shared.label.daysD', { days: d });
}

// ── Page ───────────────────────────────────────────────────

export default function SharedPage() {
  const t = useT();
  const wsId = useWorkspace((s: { activeId: string }) => s.activeId);
  const [links, setLinks] = useState<ShareLink[]>([]);
  const [loading, setLoading] = useState(true);
  /** Set when /api/shares fails. A refusal is not "nothing shared yet". */
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [revokeTarget, setRevokeTarget] = useState<ShareLink | null>(null);
  const [tab, setTab] = useState<Tab>('by-me');
  const [withMe, setWithMe] = useState<SharedWithMe[]>([]);
  const [withMeLoading, setWithMeLoading] = useState(true);
  /** Set when /api/shares/with-me fails, so the tab never reads "nothing shared with you" over it. */
  const [withMeError, setWithMeError] = useState<string | null>(null);
  /** False means the account's address is unverified, so the list is empty BY RULE. */
  const [emailVerified, setEmailVerified] = useState(true);
  /** The workspace requires a password on every share link. A link without
      one does not open while this is on, so its row says so. */
  const [forcePassword, setForcePassword] = useState(false);

  const loadId = useRef(0);
  const load = useCallback(async () => {
    if (!wsId) return;
    // Another workspace can be chosen while the pages of this one still come in.
    const id = ++loadId.current;
    setLoadError(null);
    try {
      // The server gives 100 links at a time. The first page shows at once.
      const all: ShareLink[] = [];
      let cursor: string | null | undefined;
      do {
        const data = await api<{ ok: boolean; links: ShareLink[]; force_share_password?: boolean; next_cursor?: string | null }>(
          `/api/shares?workspace_id=${wsId}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
        );
        if (loadId.current !== id) return;
        if (!data.ok) break;
        all.push(...data.links);
        setLinks([...all]);
        setForcePassword(data.force_share_password === true);
        setLoading(false);
        cursor = data.next_cursor;
      } while (cursor);
    } catch (err) {
      // Swallowing this rendered the empty state over a 403, so a role
      // without access_shared read "nothing shared yet" instead of the truth.
      if (loadId.current !== id) return;
      setLoadError(apiErrorMessage(err, t('shared.error.sharedLinksCouldNotBeLoaded')));
    }
    setLoading(false);
  }, [wsId]);

  useEffect(() => { load(); }, [load]);

  // Loaded once on mount rather than on tab switch: the count sits in the tab
  // itself, so it has to be known before anyone clicks it.
  const loadWithMe = useCallback((isCancelled: () => boolean = () => false) => {
    setWithMeLoading(true);
    setWithMeError(null);
    api<{ ok: boolean; links: SharedWithMe[]; email_verified: boolean; error?: string }>('/api/shares/with-me')
      .then((r) => {
        if (isCancelled()) return;
        if (!r.ok) { setWithMeError(r.error || translate('common.error.somethingWentWrongPleaseTryAgain')); return; }
        setWithMe(r.links ?? []);
        setEmailVerified(r.email_verified !== false);
      })
      // A failure is not "nothing shared with you": the tab shows the error
      // with Try again, and the by-me list keeps working.
      .catch((err) => { if (!isCancelled()) setWithMeError(apiErrorMessage(err)); })
      .finally(() => { if (!isCancelled()) setWithMeLoading(false); });
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadWithMe(() => cancelled);
    return () => { cancelled = true; };
  }, [loadWithMe]);

  const handleRevoke = async () => {
    if (!revokeTarget) return;
    try {
      const res = await api<{ ok: boolean }>(`/api/shares/${revokeTarget.link_id}/revoke`, { method: 'POST' });
      if (res.ok) {
        setLinks((prev) => prev.map((l) => l.link_id === revokeTarget.link_id ? { ...l, status: 'revoked', is_revoked: 1 } : l));
        toast.success(t('common.feedback.linkRevoked'), t('common.feedback.theShareLinkNoLongerWorks'));
        setRevokeTarget(null);
      }
    } catch { toast.error(t('common.error.revokeFailed'), t('common.error.theShareLinkCouldNotBeRevoked')); }
  };

  // Filtered + searched
  const filtered = links
    .filter((l) => filter === 'all' || l.status === filter)
    .filter((l) => !search
      || foldForMatch(l.display_name).includes(foldForMatch(search))
      || foldForMatch(l.sharer_name ?? '').includes(foldForMatch(search)));

  // Stats
  const stats = {
    active: links.filter((l) => l.status === 'active').length,
    expiring: links.filter((l) => l.status === 'expiring').length,
    views: links.reduce((s, l) => s + l.view_count, 0),
    total: links.length,
  };
  const expiringSoon = links.filter((l) => l.status === 'expiring');

  const filters: { key: Filter; label: string; warn?: boolean }[] = [
    { key: 'all', label: t('common.label.all') },
    { key: 'active', label: t('shared.label.active.request') },
    { key: 'expiring', label: t('shared-links.label.expiringSoon'), warn: true },
    { key: 'expired', label: t('shared.label.expired') },
    { key: 'revoked', label: t('common.label.revoked') },
  ];

  return (
    <div className="flex h-full overflow-hidden">
      {/* Main content */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-8 pt-7 shrink-0">
          <h1 className="text-xl font-bold tracking-tight mb-4">{t('common.heading.shared')}</h1>
          <Tabs value={tab} onValueChange={(v) => setTab((v ?? 'by-me') as Tab)}>
            <TabsList variant="line" className="w-full justify-start gap-0 border-b p-0 group-data-horizontal/tabs:h-auto">
              <TabsTrigger value="by-me" className="flex-none gap-0 rounded-none px-4 py-2.5 text-sm group-data-horizontal/tabs:after:-bottom-px">
                {t('shared-links.action.byMe')} <Badge variant="default" className="ms-1.5 text-[10px]">{links.filter((l) => l.is_mine).length}</Badge>
              </TabsTrigger>
              <TabsTrigger value="with-me" className="flex-none gap-0 rounded-none px-4 py-2.5 text-sm group-data-horizontal/tabs:after:-bottom-px">
                {t('shared-links.action.withMe')} <Badge variant="secondary" className="ms-1.5 text-[10px]">{withMeLoading || withMeError ? '-' : withMe.length}</Badge>
              </TabsTrigger>
            </TabsList>
          </Tabs>
        </div>

        {tab === 'with-me' ? (
          <WithMePanel rows={withMe} loading={withMeLoading} error={withMeError} onRetry={() => loadWithMe()} emailVerified={emailVerified} />
        ) : (
        <>
        {/* Toolbar */}
        <div className="flex flex-wrap items-center gap-2 px-8 py-3 border-b shrink-0">
          {filters.map((f) => (
            <button
              key={f.key}
              type="button"
              aria-pressed={filter === f.key}
              onClick={() => setFilter(f.key)}
              className={`h-7 shrink-0 whitespace-nowrap px-3 rounded-full text-xs font-medium border transition-colors ${filter === f.key ? 'bg-primary text-primary-foreground border-primary' : f.warn ? 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950 dark:text-amber-400 dark:border-amber-800' : 'bg-card border-border text-muted-foreground hover:bg-muted'}`}
            >
              {f.label}
            </button>
          ))}
          <div className="ms-auto" />
          <div className="relative">
            <Search className="size-3 absolute inset-s-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input aria-label={t('shared.placeholder.filterByNameOrPerson')} value={search} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearch(e.target.value)} placeholder={t('shared.placeholder.filterByNameOrPerson')} className="h-8 text-xs ps-7 w-64" />
          </div>
        </div>

        {/* Table */}
        <div className="flex-1 overflow-y-auto px-8 pb-6">
          {loading ? (
            <div className="space-y-2 mt-4">{[1,2,3,4].map((i) => <Skeleton key={i} className="h-14 w-full" />)}</div>
          ) : loadError ? (
            <ErrorState icon={Share2} title={t('shared.error.couldNotLoadSharedLinks')} description={loadError} onRetry={load} />
          ) : filtered.length === 0 ? (
            links.length === 0 ? (
              <EmptyState
                icon={Share2}
                title={t('shared.tooltip.nothingSharedYet')}
                description={t('shared.description.aShareLinkLetsAnyoneOpenAFileWithoutADosya')}
                primary={{ label: t('common.action.goToFiles'), to: '/files' }}
              />
            ) : (
              <p className="py-12 text-center text-sm text-muted-foreground">{t('shared.description.noSharedLinksFilterallSelectTrueWithThisStatusOther', { filterAll: filter !== 'all' ? 'true' : 'other' })}</p>
            )
          ) : (
            <Table className="mt-1">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  {[t('common.label.fileTitleCase'), t('common.label.region'), t('shared-links.column.views'), t('common.column.expiry'), t('common.column.status'), ''].map((h, i) => (
                    <TableHead key={i} className={`h-auto text-[10px] font-semibold text-muted-foreground uppercase tracking-wider py-2.5 px-2 ${i === 0 ? 'ps-0' : ''}`}>{h}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((l) => (
                  <ShareRow key={l.link_id} link={l} forcePassword={forcePassword} onRevoke={() => setRevokeTarget(l)} />
                ))}
              </TableBody>
            </Table>
          )}
        </div>
        </>
        )}
      </div>

      {/* Right panel */}
      <div className={`w-64 shrink-0 border-s overflow-y-auto hidden ${tab === 'by-me' ? 'lg:block' : ''}`}>
        {/* Overview */}
        <div className="p-5 border-b">
          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-4">{t('shared-links.heading.overview')}</p>
          <div className="grid grid-cols-2 gap-4">
            {[
              { value: stats.active, label: t('shared-links.label.activeLinks') },
              { value: stats.views, label: t('shared-links.label.totalViews') },
              { value: stats.expiring, label: t('shared-links.label.expiringSoon') },
              { value: stats.total, label: t('shared-links.label.totalLinks') },
            ].map((s) => (
              <div key={s.label}>
                <p className="text-2xl font-semibold tracking-tight leading-none">{s.value}</p>
                <p className="text-[11px] text-muted-foreground mt-1">{s.label}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Expiring soon */}
        <div className="p-5">
          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3">{t('shared-links.label.expiringSoon')}</p>
          {expiringSoon.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t('common.label.none')}</p>
          ) : expiringSoon.map((l) => (
            <div key={l.link_id} className="flex items-center gap-2 mb-2.5">
              <div className="w-7 h-7 rounded-md flex items-center justify-center text-[8px] font-bold text-white shrink-0" style={{ background: colorFor(l.display_name) }}>
                {l.is_folder ? <Folder className="size-3.5" /> : labelFor(l.display_name)}
              </div>
              <span className="text-xs font-medium truncate flex-1">{l.display_name}</span>
              <span className="text-[11px] font-semibold text-warning">{l.expires_at ? daysLeft(l.expires_at) : '-'}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Revoke dialog */}
      <Dialog open={!!revokeTarget} onOpenChange={() => setRevokeTarget(null)}>
        <DialogContent className="max-w-sm text-center">
          <DialogHeader><DialogTitle>{t('shared-links.heading.revokeShareLink')}</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">
            {richText(t('shared.error.anyoneWithTheLinkToRevoketargetdisplayNameWillLoseAccessImmediatelyThis'), {
              revokeTargetDisplay_name: <span className="font-semibold text-foreground">{revokeTarget?.display_name}</span>,
            })}
          </p>
          <DialogFooter className="justify-center">
            <Button variant="outline" onClick={() => setRevokeTarget(null)}>{t('common.cancel')}</Button>
            <Button variant="destructive" onClick={handleRevoke}>{t('common.action.revoke')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ── Share Row ──────────────────────────────────────────────

function ShareRow({ link: l, forcePassword, onRevoke }: { link: ShareLink; forcePassword: boolean; onRevoke: () => void }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const navigate = useNavigate();

  const copyUrl = async () => {
    await navigator.clipboard.writeText(l.url);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const expiryText = l.is_revoked ? t('common.label.revoked') : (l.expires_at ? (l.status === 'expired' ? t('common.status.expired') : daysLeft(l.expires_at)) : t('common.label.never'));
  const isLive = l.status === 'active' || l.status === 'expiring';
  const sharedText = t('shared.description.hassizeSharedLsharedAt', {
    hasSize: l.size_bytes != null ? 'true' : 'other',
    lSize_bytes: l.size_bytes != null ? humanSize(l.size_bytes) : '',
    lShared_at: timeAgo(l.shared_at),
  });

  return (
    <TableRow
      className="group cursor-pointer"
      // Convenience for the mouse. The real affordance is the link on the
      // file name below, which is what keyboard and screen-reader users get -
      // a row-level onClick alone would make this page unreachable for them.
      onClick={() => navigate(`/shared/${l.link_id}`)}
    >
      <TableCell className="py-3 ps-0 pe-2">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg flex items-center justify-center text-[8px] font-bold text-white shrink-0" style={{ background: colorFor(l.display_name) }}>
            {l.is_folder ? <Folder className="size-4" /> : labelFor(l.display_name)}
          </div>
          <div className="min-w-0">
            <Link
              to={`/shared/${l.link_id}`}
              onClick={(e) => e.stopPropagation()}
              className="text-sm font-medium truncate max-w-[200px] block hover:underline underline-offset-2"
            >
              {l.display_name}
            </Link>
            {l.title && <p dir="auto" className="text-[11px] truncate max-w-[200px]" title={l.title}>{l.title}</p>}
            {/* size_bytes is NULL for folder shares - the API has no single
                size to report for a subtree - so the whole clause drops out
                rather than rendering a humanSize(null). */}
            <p className="text-[11px] text-muted-foreground">{sharedText}</p>
            {linkNeedsPassword(l, forcePassword) && (
              <p className="text-[11px] font-medium text-warning dark:text-amber-500 flex items-center gap-1">
                <AlertCircle className="size-3 shrink-0" aria-hidden="true" />
                {t('shared.label.needsAPasswordToOpen')}
              </p>
            )}
          </div>
          {/* How protected this link is, at a glance. Ordered strongest-signal
              first so a narrow column keeps the one that matters most. */}
          <div className="flex items-center gap-1.5 text-muted-foreground shrink-0">
            {l.access_mode === 'restricted' && (
              <span className="inline-flex items-center gap-0.5" title={t('shared.tooltip.onlyLrecipientCountInvitedLrecipientCountPluralOnePersonOtherPeopleCanOpen', { lRecipient_count: l.recipient_count })}>
                <Users className="size-3" />
                <span className="text-[10px]">{localDigits(l.recipient_count)}</span>
              </span>
            )}
            {!!l.is_password_protected && <Lock className="size-3" aria-label={t('common.error.passwordRequired')} />}
            {l.lock_mode === 'view_only' && <Eye className="size-3" aria-label={t('shared.accessibility.viewOnlyNoDownloads')} />}
          </div>
        </div>
      </TableCell>
      <TableCell className="py-3 px-2"><Badge variant="secondary" className="text-[10px]">{l.region ?? '-'}</Badge></TableCell>
      <TableCell className="py-3 px-2">
        <p className="text-sm font-medium">{localDigits(l.view_count)}</p>
        <p className="text-[11px] text-muted-foreground">{t('shared.description.ldownloadCountPluralOneDownloadOtherDownloads', { lDownload_count: l.download_count })}</p>
      </TableCell>
      <TableCell className="py-3 px-2">
        <span className={`text-xs font-medium ${l.status === 'expiring' ? 'text-warning' : l.status === 'expired' || l.status === 'revoked' ? 'text-muted-foreground' : ''}`}>
          {expiryText}
        </span>
      </TableCell>
      <TableCell className="py-3 px-2">
        <Badge className={`text-[10px] gap-1 ${STATUS_COLORS[l.status] ?? ''}`}>
          <span className={`w-1.5 h-1.5 rounded-full ${DOT_COLORS[l.status] ?? ''}`} />
          {statusLabel(t, l.status)}
        </Badge>
      </TableCell>
      {/* Row actions sit inside a clickable row, so they have to swallow the
          click. Without this, Revoke would open the analytics page behind the
          confirm dialog and Copy would navigate away from the list. */}
      <TableCell className="py-3 ps-2 pe-0" onClick={(e) => e.stopPropagation()}>
        <div className="flex gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
          {isLive && (
            <>
              <Button variant="outline" size="sm" className="h-7 w-7 p-0" onClick={copyUrl} aria-label={t('shared.action.copyShareLink')}>
                <CopyCheck copied={copied} className="size-3" checkClassName="text-(--brand-text)" />
              </Button>
              <Button variant="outline" size="sm" className="h-7 w-7 p-0 text-destructive border-destructive/30" onClick={onRevoke} aria-label={t('shared.action.revokeShareLink')}>
                <X className="size-3" />
              </Button>
            </>
          )}
        </div>
      </TableCell>
    </TableRow>
  );
}

// ── Shared with me ─────────────────────────────────────────

/**
 * Private links other people sent to this account.
 *
 * A separate table from ShareRow rather than a mode of it: the columns are
 * genuinely different. There is no Views column because a recipient does not
 * get the sender's counters, and no Revoke because it is not their link. What a
 * recipient wants to know is who sent it, whether they have opened it, and how
 * long it lasts.
 */
function WithMePanel({ rows, loading, error, onRetry, emailVerified }: {
  rows: SharedWithMe[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  emailVerified: boolean;
}) {
  const t = useT();
  // Report / Block sender (Guideline 1.2). The server drops a blocked
  // sender's links, so a refetch is all the list needs afterwards.
  const [reportTarget, setReportTarget] = useState<ReportTarget | null>(null);
  const [blockRequest, setBlockRequest] = useState<BlockRequest | null>(null);
  if (loading) {
    return <div className="px-8 pt-4 space-y-2">{[1,2,3].map((i) => <Skeleton key={i} className="h-14 w-full" />)}</div>;
  }
  if (error) {
    return (
      <div className="flex-1 px-8">
        <ErrorState icon={Users} description={error} onRetry={onRetry} />
      </div>
    );
  }
  if (!emailVerified) {
    return (
      <div className="flex-1 px-8">
        <EmptyState
          icon={Mail}
          title={t('shared.tooltip.verifyYourEmailToSeeThese')}
          description={t('shared.description.privateLinksAreMatchedToYourAddressSoWeOnlyList')}
        />
      </div>
    );
  }
  if (rows.length === 0) {
    return (
      <div className="flex-1 px-8">
        <EmptyState
          icon={Users}
          title={t('shared.tooltip.nothingSharedWithYou')}
          description={t('shared.description.whenSomeoneSendsYouAPrivateLinkOneLimitedTo')}
        />
      </div>
    );
  }
  return (
    <div className="flex-1 overflow-y-auto px-8 pb-6">
      <Table className="mt-1">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            {[t('common.label.fileTitleCase'), t('shared.label.from'), t('lan-transfer.label.received'), t('common.column.expiry'), t('common.column.status')].map((h, i) => (
              <TableHead key={i} className={`h-auto text-[10px] font-semibold text-muted-foreground uppercase tracking-wider py-2.5 px-2 ${i === 0 ? 'ps-0' : ''}`}>{h}</TableHead>
            ))}
            <TableHead className="h-auto w-10 py-2.5 px-2"><span className="sr-only">{t('common.label.actions')}</span></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((l) => {
            const live = l.status === 'active' || l.status === 'expiring';
            return (
              <TableRow key={l.link_id} className="hover:bg-muted/50">
                <TableCell className="py-3 ps-0 pe-2">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-lg flex items-center justify-center text-[8px] font-bold text-white shrink-0" style={{ background: colorFor(l.display_name) }}>
                      {l.is_folder ? <Folder className="size-4" /> : labelFor(l.display_name)}
                    </div>
                    <div className="min-w-0">
                      {live ? (
                        <a href={l.url} target="_blank" rel="noreferrer" className="text-sm font-medium truncate max-w-[220px] block hover:underline underline-offset-2">
                          {l.display_name}
                        </a>
                      ) : (
                        <span className="text-sm font-medium truncate max-w-[220px] block text-muted-foreground">{l.display_name}</span>
                      )}
                      <p className="text-[11px] text-muted-foreground flex items-center gap-1.5">
                        {l.size_bytes != null ? humanSize(l.size_bytes) : (l.is_folder ? t('common.label.folder') : '')}
                        {!!l.is_password_protected && <Lock className="size-3" aria-label={t('common.error.passwordRequired')} />}
                        {l.lock_mode === 'view_only' && <Eye className="size-3" aria-label={t('shared.accessibility.viewOnlyNoDownloads')} />}
                      </p>
                    </div>
                  </div>
                </TableCell>
                <TableCell className="py-3 px-2 text-sm">{l.sender_name ?? '-'}</TableCell>
                <TableCell className="py-3 px-2">
                  <p className="text-[13px]">{timeAgo(l.invited_at)}</p>
                  {/* Your own fact, not the sender's analytics. */}
                  <p className="text-[11px] text-muted-foreground">{l.verified_at ? t('common.label.opened') : t('shared.label.notOpenedYet')}</p>
                </TableCell>
                <TableCell className="py-3 px-2">
                  <span className={`text-xs font-medium ${l.status === 'expiring' ? 'text-warning' : !live ? 'text-muted-foreground' : ''}`}>
                    {l.status === 'revoked' ? t('common.label.revoked') : l.expires_at ? (l.status === 'expired' ? t('common.status.expired') : daysLeft(l.expires_at)) : t('common.label.never')}
                  </span>
                </TableCell>
                <TableCell className="py-3 px-2">
                  <Badge className={`text-[10px] gap-1 ${STATUS_COLORS[l.status] ?? ''}`}>
                    <span className={`w-1.5 h-1.5 rounded-full ${DOT_COLORS[l.status] ?? ''}`} />
                    {statusLabel(t, l.status)}
                  </Badge>
                </TableCell>
                <TableCell className="py-3 px-2 text-end">
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      aria-label={t('common.accessibility.actionsForName', { name: l.display_name })}
                      data-testid={`with-me-actions-${l.link_id}`}
                      className="size-7 inline-flex items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-muted"
                    >
                      <MoreHorizontal className="size-4" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="min-w-40">
                      <DropdownMenuItem onClick={() => setReportTarget({ type: 'share', id: l.link_id, name: l.display_name, reportedUserId: l.sender_id })}>
                        <Flag /> {t('moderation.action.report')}
                      </DropdownMenuItem>
                      {l.sender_id && (
                        <DropdownMenuItem variant="destructive" onClick={() => setBlockRequest({ target: { userId: l.sender_id! }, name: l.sender_name })}>
                          <Ban /> {t('moderation.action.blockSender')}
                        </DropdownMenuItem>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      <ReportDialog target={reportTarget} onClose={() => setReportTarget(null)} />
      <BlockDialog request={blockRequest} onClose={() => setBlockRequest(null)} onBlocked={onRetry} />
    </div>
  );
}
