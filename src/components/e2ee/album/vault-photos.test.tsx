import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { encodeCitiesBin } from '@/lib/places-core.generated';
import { __resetPlaceIndex } from '@/lib/vault-album/places';
import { openVault } from '@/lib/vault-album/vault-env.test-helper';
import { __setBackfillProgress, stopVaultAlbum } from '@/lib/vault-album/use-vault-album';
import { VaultPhotos, groupByMonth } from './vault-photos';
import { $, $$, cleanup, click, render, seedPhotos, until } from './ui.test-helper';

const DAY = 86_400;
const JAN_2024 = Date.UTC(2024, 0, 10) / 1000;
const MAR_2024 = Date.UTC(2024, 2, 5) / 1000;
const JUL_2023 = Date.UTC(2023, 6, 1) / 1000;

beforeEach(() => {
  stopVaultAlbum();
  __resetPlaceIndex();
  let n = 0;
  URL.createObjectURL = () => `blob:p${++n}`;
  URL.revokeObjectURL = () => {};
  vi.stubGlobal('fetch', vi.fn(async () => new Response(encodeCitiesBin({
    count: 1, names: ['Kadıköy'], coords: new Int32Array([409900, 290300]), countryCodes: 'TR', popTiers: '5', bigCities: [], countries: { TR: 'Turkey' },
  }) as BodyInit)));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('VaultPhotos', () => {
  it('groups by month, newest first, and a null thumb shows the placeholder', async () => {
    const spaces = openVault();
    await seedPhotos(spaces.sp1, [{ takenAt: JUL_2023 }, { takenAt: MAR_2024, thumb: false }, { takenAt: JAN_2024 }]);
    await render(<VaultPhotos />);
    await until(() => $$('[data-vault-month]').length === 3);
    expect($$('[data-vault-month]').map((s) => s.getAttribute('data-vault-month'))).toEqual(['2024-03', '2024-01', '2023-07']);
    expect($('[data-vault-month="2024-03"]')!.querySelector('[data-vault-thumb-placeholder]')).not.toBeNull();
    await until(() => $('[data-vault-month="2024-01"] img') !== null);
  });

  it('groupByMonth keeps UTC months, newest first', () => {
    const e = (id: string, t: number) => ({ fileId: id, folderId: '', ref: '', taken_at: t, w: 0, h: 0, kind: 'image' as const, thumb: null });
    expect(groupByMonth([e('a', JAN_2024), e('b', JAN_2024 + DAY), e('c', MAR_2024)]).map((g) => [g.key, g.entries.map((x) => x.fileId)])).toEqual([
      ['2024-03', ['c']],
      ['2024-01', ['b', 'a']],
    ]);
  });

  it('shows the empty state for a Space with no photos', async () => {
    openVault();
    await render(<VaultPhotos />);
    await until(() => document.body.textContent!.includes('No photos in this Space yet'));
  });

  it('the trip strip filters the grid and "All photos" comes back', async () => {
    const spaces = openVault();
    await seedPhotos(spaces.sp1, [
      { takenAt: JAN_2024, lat: 40.99, lng: 29.03 },
      { takenAt: JAN_2024 + DAY, lat: 40.99, lng: 29.03 },
      { takenAt: JUL_2023 },
    ]);
    await render(<VaultPhotos />);
    await until(() => $$('[data-vault-trip]').length === 1);
    const card = $('[data-vault-trip]')!;
    expect(card.textContent).toContain('Kadıköy');
    expect(card.getAttribute('aria-label')).toBe('Photos from Kadıköy');
    expect($$('[data-vault-tile]')).toHaveLength(3);
    await click(card);
    expect($$('[data-vault-tile]')).toHaveLength(2);
    await click($('[data-vault-all-photos]'));
    expect($$('[data-vault-tile]')).toHaveLength(3);
  });

  it('a trip with no named place reads "Unnamed place"', async () => {
    const spaces = openVault();
    await seedPhotos(spaces.sp1, [{ takenAt: JAN_2024, lat: -60, lng: -120 }]);
    await render(<VaultPhotos />);
    await until(() => $('[data-vault-trip]') !== null);
    expect($('[data-vault-trip]')!.textContent).toContain('Unnamed place');
  });

  it('shows "Preparing photos" while the backfill runs', async () => {
    openVault();
    __setBackfillProgress({ spaceId: 'sp1', running: true, done: 12, total: 90 });
    await render(<VaultPhotos />);
    expect($('[data-vault-preparing]')!.textContent).toContain('Preparing photos 12/90');
  });

  it('a tile opens the original in the viewer', async () => {
    const spaces = openVault();
    await seedPhotos(spaces.sp1, [{ takenAt: JAN_2024 }]);
    await render(<VaultPhotos />);
    await until(() => $('[data-vault-tile] button') !== null);
    await click($('[data-vault-tile] button'));
    await until(() => $('[data-vault-original]') !== null);
    expect(spaces.sp1.calls.some((c) => c.op === 'download' && c.folderId === '')).toBe(true);
  });
});
