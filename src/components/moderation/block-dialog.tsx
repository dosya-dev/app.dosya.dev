import { useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { apiErrorMessage } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useT } from '@/lib/i18n';
import { queryClient } from '@/lib/query-client';
import { richText } from '@/lib/rich-text';
import { toast } from '@/lib/toast';
import { BLOCKS_KEY, blockPerson, type BlockTarget } from '@/lib/moderation';

export interface BlockRequest {
  target: BlockTarget;
  /** Who is being blocked, as the screen showed them; null when it did not know. */
  name: string | null;
}

/**
 * "Block this person", always behind the house confirm: "Are you sure?" and a
 * statement of what blocking does. Open while `request` is set. `onBlocked`
 * refetches whatever list the person showed up in; the server already drops
 * their comments, shares and invites from it.
 */
export function BlockDialog({ request, onClose, onBlocked }: {
  request: BlockRequest | null;
  onClose: () => void;
  onBlocked?: () => void;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);

  const confirm = async () => {
    if (!request || busy) return;
    setBusy(true);
    try {
      await blockPerson(request.target);
      toast.success(t('moderation.status.blocked'));
      void queryClient.invalidateQueries({ queryKey: BLOCKS_KEY });
      onClose();
      onBlocked?.();
    } catch (err) {
      toast.error(t('common.error.somethingWentWrong'), apiErrorMessage(err));
    }
    setBusy(false);
  };

  return (
    <Dialog open={!!request} onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      {/* Focus starts on Cancel: the destructive choice is never the default. */}
      <DialogContent className="sm:max-w-sm" showCloseButton={!busy} initialFocus={cancelRef} data-testid="block-dialog">
        <DialogHeader>
          <DialogTitle>{t('common.heading.areYouSure')}</DialogTitle>
          <DialogDescription className="break-words">
            {request?.name
              ? richText(t('moderation.description.youAreBlockingName'), {
                  name: <span className="font-semibold text-foreground"><bdi>{request.name}</bdi></span>,
                })
              : t('moderation.description.youAreBlockingThisPerson')}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button ref={cancelRef} variant="outline" onClick={onClose} disabled={busy}>{t('common.cancel')}</Button>
          <Button variant="destructive" data-testid="block-confirm" onClick={() => void confirm()} disabled={busy}>
            {busy && <Loader2 className="size-4 animate-spin me-1.5" />}
            {t('moderation.action.block')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
