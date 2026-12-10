import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { openVault } from '@/lib/vault-album/vault-env.test-helper';
import { stopVaultAlbum } from '@/lib/vault-album/use-vault-album';
import { vaultAlbumContext } from '@/lib/vault-album/context';
import { VaultAlbums } from './vault-albums';
import { $, $$, cleanup, click, render, seedPhotos, until } from './ui.test-helper';

beforeEach(() => {
  stopVaultAlbum();
  URL.createObjectURL = () => 'blob:a';
  URL.revokeObjectURL = () => {};
});
afterEach(cleanup);

describe('VaultAlbums', () => {
  it('shows the empty state with the privacy note and New album', async () => {
    openVault();
    await render(<VaultAlbums onOpen={() => {}} />);
    await until(() => document.body.textContent!.includes('No albums yet'));
    expect($('[data-vault-privacy-note]')!.textContent).toContain('encrypted like your files');
    expect($('[data-testid="vault-new-album-empty"]')).not.toBeNull();
    expect($('[data-vault-read-only]')).toBeNull();
  });

  it('lists album cards with title, count and kind, and opens one', async () => {
    const spaces = openVault();
    const photos = await seedPhotos(spaces.sp1, [{ takenAt: 1_700_000_000 }, { takenAt: 1_700_000_100 }]);
    const album = await vaultAlbumContext()!.store.createAlbum({ title: 'Lisbon', layout: 'story', items: [...photos.map((p) => p.fileId), 'gone'] });
    const onOpen = vi.fn();
    await render(<VaultAlbums onOpen={onOpen} />);
    await until(() => $$('[data-vault-album]').length === 1);
    const card = $('[data-vault-album]')!;
    expect(card.textContent).toContain('Lisbon');
    await until(() => card.textContent!.includes('2 photos'));
    expect(card.querySelector('[data-layout-badge="story"]')).not.toBeNull();
    await click(card);
    expect(onOpen).toHaveBeenCalledWith(album.id);
  });

  it('read-only: no New album, and the note shows', async () => {
    const spaces = openVault();
    spaces.sp1.writable = false;
    await render(<VaultAlbums onOpen={() => {}} />);
    await until(() => document.body.textContent!.includes('No albums yet'));
    expect($('[data-testid="vault-new-album-empty"]')).toBeNull();
    expect($('[data-vault-read-only]')!.textContent).toContain("can't change them on this device");
  });
});
