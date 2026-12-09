import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { openVault } from '@/lib/vault-album/vault-env.test-helper';
import { stopVaultAlbum } from '@/lib/vault-album/use-vault-album';
import { vaultAlbumContext } from '@/lib/vault-album/context';
import { CreateVaultAlbumDialog } from './create-vault-album-dialog';
import { $, cleanup, click, flush, render, typeInto } from './ui.test-helper';

beforeEach(() => {
  stopVaultAlbum();
  openVault();
});
afterEach(cleanup);

describe('CreateVaultAlbumDialog', () => {
  it('sends { title, layout } and says everyone in the Space sees the album', async () => {
    const create = vi.spyOn(vaultAlbumContext()!.store, 'createAlbum');
    const onCreated = vi.fn();
    await render(<CreateVaultAlbumDialog open onOpenChange={() => {}} onCreated={onCreated} />);
    expect($('[data-vault-everyone-sees]')!.textContent).toBe('Everyone in this Space sees this album.');
    expect(document.body.textContent).toContain('Gallery');
    expect(document.body.textContent).toContain('Story');
    await typeInto($('#vault-album-title')!, '  Lisbon 2024 ');
    await click($('[role="radio"][data-layout="story"]'));
    await click($('[data-vault-create]'));
    await flush();
    expect(create).toHaveBeenCalledWith({ title: 'Lisbon 2024', layout: 'story' });
    expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ title: 'Lisbon 2024', layout: 'story' }));
  });

  it('cannot create with an empty title', async () => {
    await render(<CreateVaultAlbumDialog open onOpenChange={() => {}} />);
    expect(($('[data-vault-create]') as HTMLButtonElement).disabled).toBe(true);
  });
});
