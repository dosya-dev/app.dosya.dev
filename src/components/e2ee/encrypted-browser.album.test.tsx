import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { useWorkspace } from '@/stores/workspace';
import { useE2ee } from '@/stores/e2ee';
import { openVault } from '@/lib/vault-album/vault-env.test-helper';
import { stopVaultAlbum } from '@/lib/vault-album/use-vault-album';
import { EncryptedBrowser } from './encrypted-browser';
import { $, $$, cleanup, click, key, render, until } from './album/ui.test-helper';

beforeEach(() => {
  stopVaultAlbum();
  URL.createObjectURL = () => 'blob:x';
  URL.revokeObjectURL = () => {};
  useWorkspace.setState({ activeId: 'gw1' });
});
afterEach(() => {
  cleanup();
  useE2ee.setState({ status: 'locked', activeWorkspaceId: null });
});

const sidebarSpace = (name: string) => $$('button[title]').find((b) => b.getAttribute('title') === name && !b.hasAttribute('data-vault-view')) ?? null;

describe('EncryptedBrowser with Album in Vault', () => {
  it('shows no Photos/Albums rows or tabs with the flag off', async () => {
    openVault({ flag: false });
    await render(<EncryptedBrowser />);
    expect($('[data-vault-view-rows]')).toBeNull();
    expect($('[data-vault-view-tabs]')).toBeNull();
    expect($('[data-vault-album-view]')).toBeNull();
  });

  it('with the flag on: rows under the active Space and a tab row below md', async () => {
    openVault();
    await render(<EncryptedBrowser />);
    expect($$('[data-vault-view-rows] [data-vault-view]').map((b) => b.textContent)).toEqual(['Files', 'Photos', 'Albums']);
    expect($$('[data-vault-tab]').map((b) => b.textContent?.trim())).toEqual(['Files', 'Photos', 'Albums']);
    expect($('[data-vault-view="files"]')!.getAttribute('aria-current')).toBe('page');
  });

  it('opens Photos and Albums, and switching Space returns to Files', async () => {
    openVault();
    await render(<EncryptedBrowser />);
    await click($('[data-vault-tab="photos"]'));
    expect($('[data-vault-album-view="photos"]')).not.toBeNull();
    await click($('[data-vault-view="albums"]'));
    await until(() => $('[data-vault-album-view="albums"]') !== null);
    expect($('[data-vault-tab="albums"]')!.getAttribute('aria-selected')).toBe('true');

    await click(sidebarSpace('Two'));
    await until(() => useE2ee.getState().activeWorkspaceId === 'sp2');
    expect($('[data-vault-album-view]')).toBeNull();
    expect($('[data-vault-tab="files"]')!.getAttribute('aria-selected')).toBe('true');
  });

  it('starts the backfill from Photos or Albums, never on Space open in Files, and once per Space open', async () => {
    const spaces = openVault();
    spaces.sp1.addFile('', 'beach.jpg');
    const walks = () => spaces.sp1.calls.filter((c) => c.op === 'list' && c.folderId === 'root').length;
    await render(<EncryptedBrowser />);
    expect(walks()).toBe(0);
    await click($('[data-vault-tab="photos"]'));
    await until(() => walks() === 1);
    await click($('[data-vault-tab="files"]'));
    await click($('[data-vault-tab="albums"]'));
    await click($('[data-vault-tab="photos"]'));
    expect(walks()).toBe(1);
  });

  it('the small-screen tabs: one Tab stop, arrows/Home/End move selection and focus, and they control the view panel', async () => {
    openVault();
    await render(<EncryptedBrowser />);
    const tab = (v: string) => $(`[data-vault-tab="${v}"]`) as HTMLElement;
    expect(['files', 'photos', 'albums'].map((v) => tab(v).tabIndex)).toEqual([0, -1, -1]);
    expect(tab('files').getAttribute('aria-controls')).toBe('vault-view-panel');
    const panel = () => document.getElementById('vault-view-panel')!;
    expect(panel().getAttribute('role')).toBe('tabpanel');
    expect(panel().getAttribute('aria-labelledby')).toBe('vault-tab-files');
    tab('files').focus();
    await key(tab('files'), 'ArrowRight');
    expect(tab('photos').getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tab('photos'));
    expect(panel().getAttribute('aria-labelledby')).toBe('vault-tab-photos');
    await key(tab('photos'), 'End');
    expect(document.activeElement).toBe(tab('albums'));
    await key(tab('albums'), 'ArrowRight');
    expect(document.activeElement).toBe(tab('files'));
    await key(tab('files'), 'ArrowLeft');
    expect(document.activeElement).toBe(tab('albums'));
    await key(tab('albums'), 'Home');
    expect(tab('files').getAttribute('aria-selected')).toBe('true');
  });
});
