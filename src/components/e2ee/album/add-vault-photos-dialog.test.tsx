import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { openVault } from '@/lib/vault-album/vault-env.test-helper';
import { stopVaultAlbum } from '@/lib/vault-album/use-vault-album';
import { AddVaultPhotosDialog } from './add-vault-photos-dialog';
import { $, $$, cleanup, click, render, seedPhotos, until } from './ui.test-helper';

beforeEach(() => {
  stopVaultAlbum();
  URL.createObjectURL = () => 'blob:x';
  URL.revokeObjectURL = () => {};
});
afterEach(cleanup);

describe('AddVaultPhotosDialog', () => {
  it('offers only photos not in the album, newest first, and adds the picked ones', async () => {
    const spaces = openVault();
    const p = await seedPhotos(spaces.sp1, [{ takenAt: 100 }, { takenAt: 300 }, { takenAt: 200 }]);
    const onAdd = vi.fn();
    await render(<AddVaultPhotosDialog open onOpenChange={() => {}} existing={new Set([p[0].fileId])} onAdd={onAdd} />);
    await until(() => $$('[data-vault-add-grid] [data-vault-tile]').length === 2);
    expect($$('[data-vault-add-grid] [data-vault-tile]').map((t) => t.getAttribute('data-vault-tile'))).toEqual([p[1].fileId, p[2].fileId]);
    expect(($('[data-vault-add-confirm]') as HTMLButtonElement).disabled).toBe(true);
    await click($(`[data-vault-tile="${p[2].fileId}"] button`));
    await click($(`[data-vault-tile="${p[1].fileId}"] [data-vault-select]`));
    expect(document.body.textContent).toContain('2 selected');
    await click($('[data-vault-add-confirm]'));
    expect(onAdd).toHaveBeenCalledWith([p[1].fileId, p[2].fileId]);
  });
});
