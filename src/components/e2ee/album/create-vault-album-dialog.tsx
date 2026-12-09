/**
 * New album inside a Vault Space: a title and Gallery or Story (the two kinds
 * Vault albums have in v1). Albums are Space-wide, and the dialog says so.
 */
import { useState, type KeyboardEvent } from 'react';
import { Check, Loader2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { LAYOUT_ICON, LAYOUT_NAME_KEY } from '@/components/album/layout-cards';
import { useT } from '@/lib/i18n';
import { toast } from '@/lib/toast';
import { TITLE_MAX, type VaultAlbum, type VaultAlbumLayout } from '@/lib/vault-album/format.generated';
import { useVaultAlbumMutations } from '@/lib/vault-album/use-vault-album';
import type { MessageKey } from '@/i18n/keys';
import { albumWriteErrorKey } from './errors';

const KINDS: VaultAlbumLayout[] = ['gallery', 'story'];
const LINE_KEY: Record<VaultAlbumLayout, MessageKey> = {
  gallery: 'album.description.kindGalleryLine',
  story: 'album.description.kindStoryLine',
};

/** Gallery / Story as a radio pair; arrows move the choice. */
export function VaultLayoutPicker({ value, onChange }: { value: VaultAlbumLayout; onChange: (l: VaultAlbumLayout) => void }) {
  const t = useT();
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    onChange(value === 'gallery' ? 'story' : 'gallery');
  };
  return (
    <div role="radiogroup" aria-label={t('album.label.albumKind')} className="grid grid-cols-2 gap-3">
      {KINDS.map((l) => {
        const on = l === value;
        const Icon = LAYOUT_ICON[l];
        return (
          <button
            key={l}
            type="button"
            role="radio"
            aria-checked={on}
            data-layout={l}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(l)}
            onKeyDown={onKeyDown}
            className={`relative flex flex-col gap-1 rounded-xl bg-muted/60 p-3 text-start outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring ${on ? 'ring-2 ring-foreground' : 'ring-1 ring-border'}`}
          >
            {on && (
              <span className="absolute end-2 top-2 grid size-5 place-items-center rounded-full bg-foreground text-background">
                <Check className="size-3" strokeWidth={3} />
              </span>
            )}
            <span className="flex items-center gap-1.5 text-sm font-semibold"><Icon className="size-4" aria-hidden="true" />{t(LAYOUT_NAME_KEY[l])}</span>
            <span className="text-xs leading-snug text-muted-foreground">{t(LINE_KEY[l])}</span>
          </button>
        );
      })}
    </div>
  );
}

export function CreateVaultAlbumDialog({
  open, onOpenChange, onCreated,
}: { open: boolean; onOpenChange: (open: boolean) => void; onCreated?: (album: VaultAlbum) => void }) {
  const t = useT();
  const { createAlbum } = useVaultAlbumMutations();
  const [title, setTitle] = useState('');
  const [layout, setLayout] = useState<VaultAlbumLayout>('gallery');
  const trimmed = title.trim();

  const close = (next: boolean) => {
    if (!next) {
      setTitle('');
      setLayout('gallery');
    }
    onOpenChange(next);
  };

  const submit = () => {
    if (!trimmed || createAlbum.isPending) return;
    createAlbum.mutate(
      { title: trimmed, layout },
      {
        onSuccess: (album) => {
          close(false);
          onCreated?.(album);
        },
        onError: (e) => toast.error(t(albumWriteErrorKey(e))),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t('vault.album.newAlbum')}</DialogTitle>
          <DialogDescription data-vault-everyone-sees>{t('vault.album.everyoneSees')}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="vault-album-title">{t('vault.album.titleLabel')}</Label>
            <Input
              id="vault-album-title"
              autoFocus
              dir="auto"
              value={title}
              maxLength={TITLE_MAX}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) submit(); }}
            />
          </div>
          <VaultLayoutPicker value={layout} onChange={setLayout} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => close(false)}>{t('common.cancel')}</Button>
          <Button onClick={submit} disabled={!trimmed || createAlbum.isPending} data-vault-create>
            {createAlbum.isPending && <Loader2 className="size-3.5 animate-spin" />} {t('common.action.create')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
