// Link activity: one album link's comments, oldest first within the loaded
// window (chat order, the newest at the bottom, scrolled into view on open;
// "Load older" at the top pages further back), with who wrote them (Album
// owner for a member's reply, dosya user for a signed-in visitor, Blocked
// for a visitor someone blocked). What the caller may do comes only from the
// link's server `can` block: `moderate` shows reply, delete (after "Are you
// sure?") and block / unblock. Unblock is hidden for a visitor blocked only
// through the album owner's account block (nothing here can lift it). A
// visitor's email shows when the server sent it (owners and editors only).
// Comment text is plain text: React renders it as text, never as HTML and
// never linkified.
import { useEffect, useRef, useState } from 'react';
import { Loader2, MessageSquare } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { apiErrorMessage } from '@/api/client';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { LinkCounts, LinkStatus } from '@/components/album/links/album-link-dialog';
import { useDeleteLinkComment, useLinkComments, useReplyLinkComment, useSetVisitorBlocked } from '@/hooks/use-album-links';
import type { AlbumLink, LinkComment } from '@/lib/album-api';
import { formatDate } from '@/lib/format-locale';
import { useT } from '@/lib/i18n';
import { toast } from '@/lib/toast';

/** The server's comment ceiling (validate.ts BODY_MAX). */
const REPLY_MAX = 1000;

export function LinkActivityPanel({ open, onOpenChange, albumId, links, initialLinkId }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  albumId: string;
  links: AlbumLink[];
  initialLinkId?: string | null;
}) {
  const t = useT();
  const pick = () => (initialLinkId && links.some((l) => l.id === initialLinkId) ? initialLinkId : (links.find((l) => l.live) ?? links[0])?.id ?? null);
  const [linkId, setLinkId] = useState<string | null>(pick);
  // A link chosen elsewhere (the notification's ?activity=) wins on open; a vanished link falls back.
  useEffect(() => {
    if (open) setLinkId(pick());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialLinkId]);
  const link = links.find((l) => l.id === linkId) ?? null;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full gap-0 sm:max-w-md" data-testid="link-activity-panel">
        <SheetHeader>
          <SheetTitle>{t('album.links.activity')}</SheetTitle>
          {link && <SheetDescription render={<div />}><LinkCounts link={link} /></SheetDescription>}
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pb-6">
          {links.length > 1 && (
            <select
              aria-label={t('album.links.activity')}
              value={linkId ?? ''}
              onChange={(e) => setLinkId(e.target.value)}
              className="h-9 rounded-lg border bg-background px-2.5 text-sm"
              data-testid="activity-link-select"
            >
              {links.map((l) => (
                <option key={l.id} value={l.id}>
                  {`${l.title || t('album.links.title')} · ${formatDate(new Date(l.created_at * 1000), 'medium')}${l.revoked ? ` · ${t('album.links.revoked')}` : ''}`}
                </option>
              ))}
            </select>
          )}
          {link && (
            <>
              <div className="flex items-center gap-2"><LinkStatus link={link} /></div>
              {link.can.moderate && <p className="text-xs text-muted-foreground">{t('album.links.blockHint')}</p>}
              <LinkThread key={link.id} albumId={albumId} link={link} />
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function LinkThread({ albumId, link }: { albumId: string; link: AlbumLink }) {
  const t = useT();
  const comments = useLinkComments(albumId, link.id);
  const del = useDeleteLinkComment(albumId);
  const [deleting, setDeleting] = useState<LinkComment | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const loaded = comments.isSuccess;
  // Chat order: open on the newest comment, at the bottom.
  useEffect(() => {
    if (loaded) endRef.current?.scrollIntoView?.({ block: 'end' });
  }, [loaded]);
  // The server folds the link's state in: a revoked link is never moderatable.
  const writable = link.can.moderate;

  if (comments.isLoading) return <div className="flex justify-center py-8"><Loader2 className="size-5 animate-spin text-muted-foreground" /></div>;
  if (comments.isError && !comments.data) {
    return (
      <ErrorState
        compact
        icon={MessageSquare}
        title={t('common.error.couldnTLoadComments')}
        description={apiErrorMessage(comments.error)}
        onRetry={() => { void comments.refetch(); }}
      />
    );
  }
  const list = comments.comments;

  const onDelete = () => {
    if (!deleting) return;
    del.mutate({ linkId: link.id, commentId: deleting.id }, {
      onSuccess: () => setDeleting(null),
      onError: () => toast.error(t('common.error.somethingWentWrong')),
    });
  };

  return (
    <>
      {list.length === 0 ? (
        <div data-testid="no-comments">
          <EmptyState size="compact" icon={MessageSquare} cards="rows" title={t('album.links.noComments')} description={t('album.links.noCommentsHint')} />
        </div>
      ) : (
        <>
          {comments.hasNextPage && (
            <Button
              size="sm"
              variant="ghost"
              className="self-center"
              onClick={() => void comments.fetchNextPage()}
              disabled={comments.isFetchingNextPage}
              data-action="load-older"
            >
              {comments.isFetchingNextPage && <Loader2 className="size-3.5 animate-spin" />}
              {t('album.links.loadOlder')}
            </Button>
          )}
          <ul className="flex flex-col gap-2" data-testid="link-comments">
            {list.map((c) => (
              <CommentItem key={c.id} albumId={albumId} linkId={link.id} comment={c} writable={writable} onDelete={() => setDeleting(c)} />
            ))}
          </ul>
        </>
      )}
      <div ref={endRef} aria-hidden="true" />

      <Dialog open={deleting !== null} onOpenChange={(o) => { if (!o && !del.isPending) setDeleting(null); }}>
        <DialogContent className="sm:max-w-md" data-testid="delete-comment-dialog">
          <DialogHeader>
            <DialogTitle>{t('common.heading.areYouSure')}</DialogTitle>
            <DialogDescription>{t('album.links.deleteConfirm')}</DialogDescription>
          </DialogHeader>
          <p className="line-clamp-3 whitespace-pre-wrap break-words rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground" dir="auto" data-testid="delete-comment-quote">{deleting?.body}</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleting(null)} disabled={del.isPending}>{t('common.action.cancel')}</Button>
            <Button variant="destructive" onClick={onDelete} disabled={del.isPending} data-action="confirm-delete-comment">
              {del.isPending && <Loader2 className="size-4 animate-spin" />}
              {t('album.links.delete')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function Mark({ children, tone }: { children: string; tone: 'owner' | 'user' | 'blocked' }) {
  const cls = tone === 'owner' ? 'bg-primary/10 text-primary'
    : tone === 'blocked' ? 'bg-destructive/10 text-destructive'
    : 'bg-muted text-muted-foreground';
  return <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${cls}`} data-mark={tone}>{children}</span>;
}

function CommentItem({ albumId, linkId, comment: c, writable, onDelete }: {
  albumId: string; linkId: string; comment: LinkComment; writable: boolean; onDelete: () => void;
}) {
  const t = useT();
  const block = useSetVisitorBlocked(albumId);
  const reply = useReplyLinkComment(albumId);
  const [replying, setReplying] = useState(false);
  const [draft, setDraft] = useState('');
  const a = c.author;
  const email = a.kind === 'visitor' ? a.email : null;
  // Blocked only by the album owner's account block: Unblock here would change nothing.
  const accountBlocked = a.kind === 'visitor' && a.blocked && a.blocked_via === 'account';

  const onBlock = () => {
    if (a.kind !== 'visitor') return;
    block.mutate({ linkId, visitorId: a.visitor_id, blocked: !a.blocked }, { onError: () => toast.error(t('common.error.somethingWentWrong')) });
  };
  const onReply = () => {
    const body = draft.trim();
    if (!body) return;
    reply.mutate({ linkId, fileId: c.file_id, body }, {
      onSuccess: () => { setDraft(''); setReplying(false); },
      onError: () => toast.error(t('common.error.somethingWentWrong')),
    });
  };

  return (
    <li className={`flex flex-col gap-1.5 rounded-xl border p-3 ${a.kind === 'visitor' && a.blocked ? 'opacity-70' : ''}`} data-testid={`comment-${c.id}`}>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-sm font-semibold" dir="auto" data-testid="comment-author">{a.name}</span>
        {a.kind === 'member' && <Mark tone="owner">{t('album.links.ownerMark')}</Mark>}
        {a.kind === 'visitor' && a.dosya_user && <Mark tone="user">{t('album.links.dosyaUser')}</Mark>}
        {a.kind === 'visitor' && a.blocked && <Mark tone="blocked">{t('album.links.blocked')}</Mark>}
        <span className="ms-auto text-[11px] text-muted-foreground tabular-nums">{formatDate(new Date(c.created_at * 1000), 'datetime')}</span>
      </div>
      {email && <span className="text-xs text-muted-foreground" dir="ltr" data-testid="comment-email">{email}</span>}
      <p className="whitespace-pre-wrap break-words text-sm" dir="auto" data-testid="comment-body">{c.body}</p>
      {writable && (
        <div className="flex flex-wrap items-center gap-1">
          <Button size="xs" variant="ghost" onClick={() => setReplying((v) => !v)} aria-expanded={replying} data-action="reply">{t('album.links.reply')}</Button>
          <Button size="xs" variant="ghost" className="text-destructive" onClick={onDelete} data-action="delete-comment">{t('album.links.delete')}</Button>
          {a.kind === 'visitor' && !accountBlocked && (
            <Button size="xs" variant="ghost" onClick={onBlock} disabled={block.isPending} title={t('album.links.blockHint')} data-action={a.blocked ? 'unblock' : 'block'}>
              {a.blocked ? t('album.links.unblock') : t('album.links.block')}
            </Button>
          )}
        </div>
      )}
      {writable && replying && (
        <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); onReply(); }}>
          <textarea
            autoFocus
            dir="auto"
            rows={2}
            maxLength={REPLY_MAX}
            aria-label={t('album.links.replyPlaceholder')}
            placeholder={t('album.links.replyPlaceholder')}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="w-full rounded-lg border border-input-border bg-transparent px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring"
            data-testid="reply-input"
          />
          <div className="flex justify-end gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => setReplying(false)} disabled={reply.isPending}>{t('common.action.cancel')}</Button>
            <Button type="submit" size="sm" disabled={reply.isPending || !draft.trim()} data-action="send-reply">
              {reply.isPending && <Loader2 className="size-3.5 animate-spin" />}
              {t('album.links.reply')}
            </Button>
          </div>
        </form>
      )}
    </li>
  );
}
