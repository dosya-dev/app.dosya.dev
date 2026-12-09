import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { openVault } from '@/lib/vault-album/vault-env.test-helper';
import { stopVaultAlbum } from '@/lib/vault-album/use-vault-album';
import { VaultGalleryBody } from './vault-gallery-body';
import { $, $$, cleanup, click, render } from './ui.test-helper';

const D1 = Date.UTC(2024, 4, 1, 10) / 1000;
const D2 = Date.UTC(2024, 4, 3, 10) / 1000;
const entries = [
  { fileId: 'a', folderId: '', ref: '', taken_at: D1, w: 1, h: 1, kind: 'image' as const, thumb: null },
  { fileId: 'b', folderId: '', ref: '', taken_at: D2, w: 1, h: 1, kind: 'image' as const, thumb: null },
];

beforeEach(() => {
  stopVaultAlbum();
  openVault();
});
afterEach(cleanup);

describe('VaultGalleryBody', () => {
  it('draws day groups newest first; a tile opens, its select button toggles', async () => {
    const onOpen = vi.fn();
    const onToggle = vi.fn();
    await render(<VaultGalleryBody entries={entries} selected={new Set()} canWrite onOpen={onOpen} onToggle={onToggle} />);
    expect($$('[data-vault-day]').map((d) => d.getAttribute('data-vault-day'))).toEqual(['2024-05-03', '2024-05-01']);
    await click($('[data-vault-tile="a"] button'));
    expect(onOpen).toHaveBeenCalledWith('a');
    await click($('[data-vault-tile="a"] [data-vault-select]'));
    expect(onToggle).toHaveBeenCalledWith('a');
  });

  it('has no select buttons for a member who cannot write', async () => {
    await render(<VaultGalleryBody entries={entries} selected={new Set()} canWrite={false} onOpen={() => {}} onToggle={() => {}} />);
    expect($('[data-vault-select]')).toBeNull();
  });
});
