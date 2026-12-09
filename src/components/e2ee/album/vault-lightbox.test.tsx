import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { openVault } from '@/lib/vault-album/vault-env.test-helper';
import { stopVaultAlbum } from '@/lib/vault-album/use-vault-album';
import { VaultLightbox } from './vault-lightbox';
import { useState } from 'react';
import { $, $$, cleanup, click, key, render } from './ui.test-helper';

const items = ['a', 'b', 'c'].map((id, i) => ({ fileId: id, folderId: '', ref: '', taken_at: 1_700_000_000 + i, w: 1, h: 1, kind: 'image' as const, thumb: null }));

beforeEach(() => {
  stopVaultAlbum();
  URL.createObjectURL = () => 'blob:o';
  URL.revokeObjectURL = () => {};
});
afterEach(cleanup);

async function open(dir: 'ltr' | 'rtl') {
  openVault();
  const onIndex = vi.fn();
  const onClose = vi.fn();
  await render(<VaultLightbox items={items} index={1} onIndex={onIndex} onClose={onClose} />, (n) => <div dir={dir}>{n}</div>);
  return { onIndex, onClose, box: $('[data-vault-lightbox]')! };
}

describe('VaultLightbox', () => {
  it('ArrowRight goes to the next photo in LTR', async () => {
    const { onIndex, box } = await open('ltr');
    await key(box, 'ArrowRight');
    expect(onIndex).toHaveBeenLastCalledWith(2);
    await key(box, 'ArrowLeft');
    expect(onIndex).toHaveBeenLastCalledWith(0);
  });

  it('ArrowRight goes to the previous photo with dir="rtl"', async () => {
    const { onIndex, box } = await open('rtl');
    await key(box, 'ArrowRight');
    expect(onIndex).toHaveBeenLastCalledWith(0);
    await key(box, 'ArrowLeft');
    expect(onIndex).toHaveBeenLastCalledWith(2);
  });

  it('Escape closes', async () => {
    const { onClose, box } = await open('ltr');
    await key(box, 'Escape');
    expect(onClose).toHaveBeenCalled();
  });

  it('Tab stays inside the viewer, and focus returns to the opener on close', async () => {
    openVault();
    function Harness() {
      const [shown, setShown] = useState(false);
      return (
        <>
          <button type="button" data-opener onClick={() => setShown(true)}>open</button>
          {shown && <VaultLightbox items={items} index={1} onIndex={() => {}} onClose={() => setShown(false)} />}
        </>
      );
    }
    await render(<Harness />);
    const opener = $('[data-opener]') as HTMLElement;
    opener.focus();
    await click(opener);
    const box = $('[data-vault-lightbox]')!;
    expect(document.activeElement).toBe(box);
    const buttons = $$('[data-vault-lightbox] button') as HTMLElement[];
    expect(buttons.length).toBe(3);
    await key(box, 'Tab');
    expect(document.activeElement).toBe(buttons[0]);
    buttons[2]!.focus();
    await key(buttons[2]!, 'Tab');
    expect(document.activeElement).toBe(buttons[0]);
    await key(buttons[0]!, 'Tab', { shiftKey: true });
    expect(document.activeElement).toBe(buttons[2]);
    await key(buttons[2]!, 'Escape');
    expect($('[data-vault-lightbox]')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});
