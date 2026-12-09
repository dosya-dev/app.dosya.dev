import { describe, it, expect } from 'vitest';
import { albumVaultEnabledFor } from './use-album-vault-enabled';

const ws = (album_enabled: 0 | 1, album_vault_enabled: 0 | 1) => [{ id: 'gw1', album_enabled, album_vault_enabled }];

describe('albumVaultEnabledFor', () => {
  it('is off for an unscoped Space', () => {
    expect(albumVaultEnabledFor({ globalWorkspaceId: null }, ws(1, 1))).toBe(false);
    expect(albumVaultEnabledFor(null, ws(1, 1))).toBe(false);
  });

  it('is off with album_enabled 0, or album_vault_enabled 0', () => {
    expect(albumVaultEnabledFor({ globalWorkspaceId: 'gw1' }, ws(0, 1))).toBe(false);
    expect(albumVaultEnabledFor({ globalWorkspaceId: 'gw1' }, ws(1, 0))).toBe(false);
  });

  it('is on with both 1 on the Space scope workspace', () => {
    expect(albumVaultEnabledFor({ globalWorkspaceId: 'gw1' }, ws(1, 1))).toBe(true);
  });

  it('is off when the scope workspace is not in the caller list, or the list is not loaded', () => {
    expect(albumVaultEnabledFor({ globalWorkspaceId: 'gw2' }, ws(1, 1))).toBe(false);
    expect(albumVaultEnabledFor({ globalWorkspaceId: 'gw1' }, null)).toBe(false);
  });
});
