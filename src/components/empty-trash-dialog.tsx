/**
 * The gate in front of "Empty trash".
 *
 * Emptying the trash purges every item in it for good, across every page of
 * the view, so it asks for more than a click: the workspace name has to be
 * typed, as on the delete-workspace dialog. The count shown is the exact set
 * the confirm button deletes (see lib/empty-trash.ts); while it is being
 * counted, and when there is nothing this member may delete, the button stays
 * off.
 */
import { useEffect, useState } from 'react';
import { Check, Loader2, Trash2 } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { richText } from '@/lib/rich-text';
import { confirmNameMatches, type TrashContents } from '@/lib/empty-trash';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '@/components/ui/dialog';

export type EmptyTrashState =
  | { phase: 'counting' }
  | { phase: 'error'; message: string }
  | { phase: 'ready'; contents: TrashContents };

interface EmptyTrashDialogProps {
  /** null = closed. */
  state: EmptyTrashState | null;
  workspaceName: string;
  onClose: () => void;
  onRetry: () => void;
  onConfirm: (contents: TrashContents) => void;
}

export function EmptyTrashDialog({ state, workspaceName, onClose, onRetry, onConfirm }: EmptyTrashDialogProps) {
  const t = useT();
  const [typed, setTyped] = useState('');
  const open = state !== null;

  // Every open starts with an empty box: reopening must never land one click
  // from deletion with the name already typed.
  useEffect(() => { if (open) setTyped(''); }, [open]);

  const contents = state?.phase === 'ready' ? state.contents : null;
  const count = contents ? contents.fileIds.length + contents.folderIds.length : 0;
  const matches = confirmNameMatches(typed, workspaceName);
  const canConfirm = !!contents && count > 0 && matches;
  const confirm = () => { if (contents && canConfirm) onConfirm(contents); };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{t('common.heading.areYouSure')}</DialogTitle>
        </DialogHeader>

        {state?.phase === 'counting' && (
          <p className="flex items-center gap-2 py-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> {t('settings.description.countingWhatWouldBeDeleted')}
          </p>
        )}

        {state?.phase === 'error' && (
          <p dir="auto" className="text-sm text-destructive">{state.message}</p>
        )}

        {contents && (
          <div className="space-y-3 text-sm text-muted-foreground">
            {/* Zero is possible: the trash can be emptied elsewhere between
                the click and the count. The sentence then says so, and the
                button stays off. */}
            <p className={count > 0 ? 'text-destructive' : undefined}>
              {count > 0
                ? t('files.description.nItemsWillBeRemovedFromStorageThisCannotBeUndone', { n: count })
                : t('files.tooltip.trashIsEmpty')}
            </p>
            {count > 0 && (
              <>
                <label htmlFor="empty-trash-confirm" className="block">
                  {richText(
                    t('files.description.typeNameToConfirm', { name: '{name}' }),
                    { name: <span className="font-semibold text-foreground break-all"><bdi>{workspaceName}</bdi></span> },
                  )}
                </label>
                <Input
                  id="empty-trash-confirm"
                  value={typed}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setTyped(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') confirm(); }}
                  placeholder={t('settings.placeholder.workspaceName')}
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  dir="auto"
                  className="h-9"
                  autoFocus
                />
                {matches && (
                  <p className="flex items-center gap-1.5 text-xs">
                    <Check className="size-3 text-(--brand-text)" /> {t('settings.label.nameMatches')}
                  </p>
                )}
              </>
            )}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t('common.cancel')}</Button>
          {state?.phase === 'error' ? (
            <Button onClick={onRetry}>{t('common.action.tryAgain')}</Button>
          ) : (
            <Button variant="destructive" onClick={confirm} disabled={!canConfirm}>
              <Trash2 className="size-4 me-1.5" /> {t('files.action.emptyTrash')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
