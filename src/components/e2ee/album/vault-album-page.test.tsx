import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';

const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock('@/lib/toast', () => ({ toast: toastMock }));

import { openVault } from '@/lib/vault-album/vault-env.test-helper';
import { stopVaultAlbum } from '@/lib/vault-album/use-vault-album';
import { vaultAlbumContext } from '@/lib/vault-album/context';
import { AlbumLimitError, type PhotoIndexEntry, type VaultAlbum } from '@/lib/vault-album/format.generated';
import type { FakeSpace } from '@/lib/vault-album/fake-ops.test-helper';
import { VaultAlbumPage } from './vault-album-page';
import { $, $$, byText, cleanup, click, flush, key, render, seedPhotos, typeInto, until } from './ui.test-helper';

const T0 = Date.UTC(2024, 4, 1, 10) / 1000;
let spaces: Record<string, FakeSpace>;
let photos: PhotoIndexEntry[];
let album: VaultAlbum;

beforeEach(async () => {
  stopVaultAlbum();
  toastMock.success.mockReset();
  toastMock.error.mockReset();
  URL.createObjectURL = () => 'blob:x';
  URL.revokeObjectURL = () => {};
  spaces = openVault();
  photos = await seedPhotos(spaces.sp1, [{ takenAt: T0 }, { takenAt: T0 + 86_400 }, { takenAt: T0 + 2 * 86_400 }]);
  album = await vaultAlbumContext()!.store.createAlbum({ title: 'Lisbon', layout: 'gallery', items: [photos[0].fileId, photos[1].fileId, 'deleted-file'] });
});
afterEach(cleanup);

async function open(onBack = vi.fn()) {
  await render(<VaultAlbumPage albumId={album.id} onBack={onBack} />);
  await until(() => $$('[data-vault-tile]').length > 0);
  return onBack;
}

const mutate = () => vi.spyOn(vaultAlbumContext()!.store, 'mutateAlbum');

describe('VaultAlbumPage', () => {
  it('skips an item that has no index entry, and leaves the album file alone', async () => {
    const m = mutate();
    await open();
    expect($$('[data-vault-tile]').map((t) => t.getAttribute('data-vault-tile')).sort()).toEqual([photos[0].fileId, photos[1].fileId].sort());
    expect(m).not.toHaveBeenCalled();
    expect((await vaultAlbumContext()!.store.getAlbum(album.id))!.items).toContain('deleted-file');
  });

  it('renames in place', async () => {
    const m = mutate();
    await open();
    await click($('[data-vault-title]'));
    const input = $('[data-vault-title-input]')!;
    await typeInto(input, 'Porto');
    await key(input, 'Enter');
    await flush();
    expect(m).toHaveBeenCalledWith(album.id, { type: 'rename', title: 'Porto' });
    await until(() => $('[data-vault-title]')?.textContent === 'Porto');
  });

  it('switches the layout', async () => {
    const m = mutate();
    await open();
    await click($('[data-vault-layout="story"]'));
    expect(m).toHaveBeenCalledWith(album.id, { type: 'layout', layout: 'story' });
    await until(() => $('[data-testid="vault-story-body"]') !== null);
  });

  it('adds photos from the index', async () => {
    const m = mutate();
    await open();
    await click($('[data-vault-add-photos]'));
    const tiles = $$('[data-vault-add-grid] [data-vault-tile]');
    expect(tiles.map((t) => t.getAttribute('data-vault-tile'))).toEqual([photos[2].fileId]);
    await click(tiles[0].querySelector('[data-vault-select]'));
    await click($('[data-vault-add-confirm]'));
    expect(m).toHaveBeenCalledWith(album.id, { type: 'add', fileIds: [photos[2].fileId] });
    expect(toastMock.success).toHaveBeenCalledWith('We added 1 photo.');
  });

  it('removes the selection and makes a cover', async () => {
    const m = mutate();
    await open();
    await click($(`[data-vault-tile="${photos[0].fileId}"] [data-vault-select]`));
    expect($('[data-vault-selection-bar]')!.textContent).toContain('1 selected');
    await click($('[data-vault-make-cover]'));
    expect(m).toHaveBeenCalledWith(album.id, { type: 'cover', fileId: photos[0].fileId });
    await click($(`[data-vault-tile="${photos[1].fileId}"] [data-vault-select]`));
    await click($('[data-vault-remove]'));
    expect(m).toHaveBeenCalledWith(album.id, { type: 'remove', fileIds: [photos[1].fileId] });
    expect(toastMock.success).toHaveBeenCalledWith('We removed 1 photo from the album.');
  });

  it('captions a Story day', async () => {
    await vaultAlbumContext()!.store.mutateAlbum(album.id, { type: 'layout', layout: 'story' });
    const m = mutate();
    await open();
    await click($('[data-story-caption-button]'));
    const input = $('[data-story-caption-input]')!;
    await typeInto(input, 'Arrival');
    await key(input, 'Enter');
    expect(m).toHaveBeenCalledWith(album.id, { type: 'caption', day: '2024-05-01', text: 'Arrival' });
  });

  it('deletes only after "Are you sure?"', async () => {
    const del = vi.spyOn(vaultAlbumContext()!.store, 'deleteAlbum');
    const onBack = await open();
    await click($('[data-vault-album-menu]'));
    await click($('[data-vault-delete-album]'));
    expect(document.body.textContent).toContain('Are you sure?');
    expect(document.body.textContent).toContain('The photos stay in the Space.');
    expect(del).not.toHaveBeenCalled();
    await click($('[data-vault-confirm-delete]'));
    expect(del).toHaveBeenCalledWith(album.id);
    expect(onBack).toHaveBeenCalled();
  });

  it('the ⋯ menu: focus on its item, Escape closes it back to the button, a click outside closes it', async () => {
    await open();
    const button = $('[data-vault-album-menu]') as HTMLElement;
    expect(button.getAttribute('aria-label')).toBe('More options');
    await click(button);
    expect(document.activeElement).toBe($('[data-vault-delete-album]'));
    await key($('[data-vault-delete-album]')!, 'Escape');
    expect($('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(button);
    await click(button);
    expect($('[role="menu"]')).not.toBeNull();
    await act(async () => {
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect($('[role="menu"]')).toBeNull();
  });

  it('read-only: no edit control at all, and the note shows', async () => {
    spaces.sp1.writable = false;
    await open();
    for (const sel of ['[data-vault-title]', '[data-vault-layout]', '[data-vault-add-photos]', '[data-vault-album-menu]', '[data-vault-select]', '[data-vault-selection-bar]']) {
      expect($(sel), sel).toBeNull();
    }
    expect($('[data-vault-read-only]')).not.toBeNull();
    expect(byText('Lisbon', 'h2')).not.toBeNull();
  });

  it('a full album shows tooLarge, any other write failure shows saveError', async () => {
    const m = mutate();
    await open();
    m.mockRejectedValueOnce(new AlbumLimitError('full'));
    await click($('[data-vault-layout="story"]'));
    expect(toastMock.error).toHaveBeenLastCalledWith('This album is full. An album holds up to 20,000 photos.');
    m.mockRejectedValueOnce(new Error('network'));
    await click($('[data-vault-layout="story"]'));
    expect(toastMock.error).toHaveBeenLastCalledWith("We couldn't save that change. Try again.");
  });
});
