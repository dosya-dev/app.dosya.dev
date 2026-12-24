import { useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { apiErrorMessage } from '@/api/client';
import { disconnectAccount, type CloudAccount } from '@/api/cloud-import';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useT } from '@/lib/i18n';
import { richText } from '@/lib/rich-text';
import { toast } from '@/lib/toast';
import { useCloudImports } from '@/stores/cloud-imports';

/**
 * "Disconnect" of a cloud account, always behind the house confirm: it stops
 * the imports that run with the account and removes the list of past ones, and
 * neither can be taken back. Open while `account` is set.
 */
export function DisconnectAccountDialog({ account, onClose, onDisconnected }: {
  account: Pick<CloudAccount, 'id' | 'account_email'> | null;
  onClose: () => void;
  onDisconnected: () => void;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);

  const disconnect = async () => {
    if (!account || busy) return;
    setBusy(true);
    try {
      await disconnectAccount(account.id);
      toast.success(t('common.feedback.accountDisconnected'), t('common.feedback.theAccountHasBeenRemoved'));
      onClose();
      onDisconnected();
      // Its imports are gone as well, and nothing polls when none is running.
      void useCloudImports.getState().refresh();
    } catch (err) {
      toast.error(t('common.error.disconnectFailed'), apiErrorMessage(err, t('common.error.theAccountCouldNotBeDisconnected')));
    }
    setBusy(false);
  };

  return (
    <Dialog open={!!account} onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      {/* Focus starts on Cancel: the destructive choice is never the default. */}
      <DialogContent className="sm:max-w-sm" showCloseButton={!busy} initialFocus={cancelRef} data-testid="disconnect-account-dialog">
        <DialogHeader>
          <DialogTitle>{t('common.heading.areYouSure')}</DialogTitle>
          <DialogDescription className="break-words">
            {account && richText(t('common.description.youAreDisconnectingAccount'), {
              account: <span className="font-semibold text-foreground"><bdi>{account.account_email}</bdi></span>,
            })}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button ref={cancelRef} variant="outline" onClick={onClose} disabled={busy}>{t('common.cancel')}</Button>
          <Button variant="destructive" onClick={() => void disconnect()} disabled={busy}>
            {busy && <Loader2 className="size-4 animate-spin me-1.5" />}
            {t('common.action.disconnect')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
