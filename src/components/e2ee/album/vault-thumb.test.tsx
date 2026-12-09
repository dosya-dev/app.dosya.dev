import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { vaultAlbumContext } from '@/lib/vault-album/context';
import { openVault } from '@/lib/vault-album/vault-env.test-helper';
import { stopVaultAlbum } from '@/lib/vault-album/use-vault-album';
import { VaultThumb } from './vault-thumb';
import { $, cleanup, render, seedPhotos, until } from './ui.test-helper';

beforeEach(() => {
  stopVaultAlbum();
  URL.createObjectURL = () => 'blob:thumb';
  URL.revokeObjectURL = () => {};
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('VaultThumb', () => {
  it('shows the placeholder for a null thumb', async () => {
    openVault();
    await render(<VaultThumb thumb={null} />);
    expect($('[data-vault-thumb-placeholder]')).not.toBeNull();
  });

  it('shows the decrypted thumbnail from a blob URL', async () => {
    const spaces = openVault();
    const [e] = await seedPhotos(spaces.sp1, [{ takenAt: 1_700_000_000 }]);
    await render(<VaultThumb thumb={e.thumb} />);
    await until(() => $('img') !== null);
    expect($('img')!.getAttribute('src')).toBe('blob:thumb');
  });

  it('asks for a thumbnail only once its tile comes near the viewport', async () => {
    const observed = new Map<Element, (r: { target: Element; isIntersecting: boolean }[]) => void>();
    class FakeObserver {
      constructor(private cb: (r: { target: Element; isIntersecting: boolean }[]) => void) {}
      observe(el: Element) { observed.set(el, this.cb); }
      unobserve(el: Element) { observed.delete(el); }
      disconnect() {}
    }
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    const spaces = openVault();
    const entries = await seedPhotos(spaces.sp1, [{ takenAt: 1 }, { takenAt: 2 }, { takenAt: 3 }]);
    const read = vi.spyOn(vaultAlbumContext()!.store, 'readThumb');
    await render(<div>{entries.map((e) => <VaultThumb key={e.fileId} thumb={e.thumb} />)}</div>);
    expect(read).not.toHaveBeenCalled();
    expect(observed.size).toBe(3);
    const [first] = [...observed.keys()];
    await act(async () => observed.get(first!)!([{ target: first!, isIntersecting: true }]));
    await until(() => $('img') !== null);
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith(entries[0]!.thumb);
  });
});
