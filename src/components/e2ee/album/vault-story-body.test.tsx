import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { openVault } from '@/lib/vault-album/vault-env.test-helper';
import { stopVaultAlbum } from '@/lib/vault-album/use-vault-album';
import { newAlbum } from '@/lib/vault-album/format.generated';
import { VaultStoryBody } from './vault-story-body';
import { $, $$, cleanup, click, key, render, typeInto } from './ui.test-helper';

const D1 = Date.UTC(2024, 4, 1, 10) / 1000;
const D2 = Date.UTC(2024, 4, 3, 10) / 1000;
const entries = [
  { fileId: 'b', folderId: '', ref: '', taken_at: D2, w: 1, h: 1, kind: 'image' as const, thumb: null },
  { fileId: 'a', folderId: '', ref: '', taken_at: D1, w: 1, h: 1, kind: 'image' as const, thumb: null },
  { fileId: 'c', folderId: '', ref: '', taken_at: D1 + 60, w: 1, h: 1, kind: 'image' as const, thumb: null },
];
const album = { ...newAlbum({ id: 'al_1', title: 'Lisbon', layout: 'story', items: ['a', 'b', 'c'], me: 'u1', now: 1 }), captions: { '2024-05-01': 'Arrival' } };

beforeEach(() => {
  stopVaultAlbum();
  openVault();
});
afterEach(cleanup);

async function draw(canWrite = true) {
  const onCaption = vi.fn();
  await render(<VaultStoryBody album={album} entries={entries} selected={new Set()} canWrite={canWrite} onOpen={() => {}} onToggle={() => {}} onCaption={onCaption} />);
  return onCaption;
}

describe('VaultStoryBody', () => {
  it('draws one section per UTC day, oldest first, with its caption', async () => {
    await draw();
    expect($$('[data-story-day]').map((s) => s.getAttribute('data-story-day'))).toEqual(['2024-05-01', '2024-05-03']);
    expect($('[data-story-day="2024-05-01"]')!.textContent).toContain('Arrival');
    expect($('[data-story-hero]')!.textContent).toContain('Lisbon');
  });

  it('Enter saves the caption', async () => {
    const onCaption = await draw();
    await click($('[data-story-day="2024-05-03"] [data-story-caption-button]'));
    const input = $('[data-story-caption-input]')!;
    await typeInto(input, '  Tram 28 ');
    await key(input, 'Enter');
    expect(onCaption).toHaveBeenCalledWith('2024-05-03', 'Tram 28');
    expect($('[data-story-caption-input]')).toBeNull();
  });

  it('Esc cancels, and an IME Enter does not save', async () => {
    const onCaption = await draw();
    await click($('[data-story-day="2024-05-03"] [data-story-caption-button]'));
    const input = $('[data-story-caption-input]')!;
    await typeInto(input, 'Draft');
    await key(input, 'Enter', { isComposing: true } as KeyboardEventInit);
    expect($('[data-story-caption-input]')).not.toBeNull();
    await key(input, 'Escape');
    expect(onCaption).not.toHaveBeenCalled();
    expect($('[data-story-caption-input]')).toBeNull();
  });

  it('refuses a 281st character', async () => {
    const onCaption = await draw();
    await click($('[data-story-day="2024-05-03"] [data-story-caption-button]'));
    const input = $('[data-story-caption-input]') as HTMLTextAreaElement;
    await typeInto(input, 'x'.repeat(280));
    expect(input.value).toHaveLength(280);
    await typeInto(input, 'x'.repeat(281));
    expect(input.value).toHaveLength(280);
    await key(input, 'Enter');
    expect(onCaption).toHaveBeenCalledWith('2024-05-03', 'x'.repeat(280));
  });

  it('read-only: the caption is text, with no editor', async () => {
    await draw(false);
    expect($('[data-story-caption-button]')).toBeNull();
    expect(document.body.textContent).toContain('Arrival');
  });
});
