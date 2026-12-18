import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Ban, Loader2 } from 'lucide-react';
import { apiErrorMessage } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { useT } from '@/lib/i18n';
import { queryClient } from '@/lib/query-client';
import { richText } from '@/lib/rich-text';
import { toast } from '@/lib/toast';
import { BLOCKS_KEY, blockedDisplayName, listBlocks, unblockPerson, type BlockedPerson } from '@/lib/moderation';
import { SectionSkeleton } from './shared';

/**
 * Profile > Blocked people: everyone this account blocked, each with Unblock
 * behind the "Are you sure?" confirm. People are blocked from a comment, a
 * link shared with you or a workspace invitation; this is the one place to
 * take it back.
 *
 * The query names the app's client itself, so the section also renders where
 * no QueryClientProvider wraps it (the profile tests mount the page bare).
 */
export default function BlockedPeoplePage() {
  const t = useT();
  const q = useQuery({ queryKey: BLOCKS_KEY, queryFn: listBlocks }, queryClient);
  const [pending, setPending] = useState<BlockedPerson | null>(null);
  const [busy, setBusy] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);

  const unblock = async () => {
    const person = pending;
    if (!person || busy) return;
    setBusy(true);
    try {
      await unblockPerson(person.id);
      setPending(null);
      toast.success(t('moderation.status.unblocked'));
      await queryClient.invalidateQueries({ queryKey: BLOCKS_KEY });
    } catch (err) {
      toast.error(t('common.error.somethingWentWrong'), apiErrorMessage(err));
    }
    setBusy(false);
  };

  if (q.isPending) return <SectionSkeleton />;
  if (q.isError && !q.data) {
    return <ErrorState inline icon={Ban} description={apiErrorMessage(q.error)} onRetry={() => { void q.refetch(); }} />;
  }

  const people = q.data ?? [];
  return (
    <section id="section-blocked" aria-labelledby="blocked-people-heading">
      <h2 id="blocked-people-heading" className="text-base font-semibold mb-1">{t('moderation.heading.blockedPeople')}</h2>
      {/* With nobody blocked, the explainer moves into the empty state. */}
      {people.length > 0 && (
        <p className="text-xs text-muted-foreground mb-3">{t('moderation.description.blockedPeopleExplainer')}</p>
      )}
      <Card className={people.length > 0 ? '' : 'mt-3'}>
        <CardContent>
          {people.length === 0 ? (
            <EmptyState
              size="inline"
              icon={Ban}
              className="my-2"
              data-testid="blocked-empty"
              title={t('moderation.empty.nobodyIsBlocked')}
              description={t('moderation.description.blockedPeopleExplainer')}
            />
          ) : (
            <ul>
              {people.map((p) => {
                const name = blockedDisplayName(p);
                return (
                  <li key={p.id} data-testid={`blocked-${p.id}`} className="flex items-center gap-3 py-3 border-b last:border-b-0">
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-medium truncate"><bdi>{name}</bdi></p>
                      {p.email && p.email !== name && (
                        <p className="text-[11px] text-muted-foreground truncate"><bdi>{p.email}</bdi></p>
                      )}
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      className="text-xs"
                      aria-label={t('moderation.action.unblockName', { name })}
                      data-testid={`unblock-${p.id}`}
                      disabled={busy}
                      onClick={() => setPending(p)}
                    >
                      {t('moderation.action.unblock')}
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      <Dialog open={!!pending} onOpenChange={(open) => { if (!open && !busy) setPending(null); }}>
        <DialogContent className="sm:max-w-sm" showCloseButton={!busy} initialFocus={cancelRef} data-testid="unblock-dialog">
          <DialogHeader>
            <DialogTitle>{t('common.heading.areYouSure')}</DialogTitle>
            <DialogDescription className="break-words">
              {pending && richText(t('moderation.description.youAreUnblockingName'), {
                name: <span className="font-semibold text-foreground"><bdi>{blockedDisplayName(pending)}</bdi></span>,
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button ref={cancelRef} variant="outline" onClick={() => setPending(null)} disabled={busy}>{t('common.cancel')}</Button>
            <Button data-testid="unblock-confirm" onClick={() => void unblock()} disabled={busy}>
              {busy && <Loader2 className="size-4 animate-spin me-1.5" />}
              {t('moderation.action.unblock')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
