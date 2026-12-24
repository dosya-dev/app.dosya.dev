import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});
const toasts: { kind: string; title: string; body?: string }[] = [];
vi.mock('@/lib/toast', () => ({
  toast: {
    info: (title: string, body?: string) => toasts.push({ kind: 'info', title, body }),
    error: (title: string, body?: string) => toasts.push({ kind: 'error', title, body }),
    success: (title: string, body?: string) => toasts.push({ kind: 'success', title, body }),
  },
}));
vi.mock('@/components/folder-picker-dialog', () => ({ FolderPickerDialog: () => null }));

const { RemoveFromAlbumDialog } = await import('./remove-from-album-dialog');
const { ApiError } = await import('@/api/client');

/** What the server will move; it skips the rest without calling it an error. */
let movable: Set<string>;
/** What it finds in the trash already, and says so. */
let trashed: Set<string>;
let sent: string[][];
let fails: unknown;
const onDone = vi.fn();
const onOpenChange = vi.fn();
let root: Root;
let container: HTMLDivElement;

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => {
  movable = new Set(['still', 'video', 'plain']);
  trashed = new Set();
  sent = [];
  fails = undefined;
  toasts.length = 0;
  onDone.mockReset();
  onOpenChange.mockReset();
  apiMock.mockImplementation(async (path: string, init?: RequestInit) => {
    expect(path).toBe('/api/files/batch-delete');
    const { file_ids: ids } = JSON.parse(String(init?.body)) as { file_ids: string[] };
    sent.push(ids);
    if (fails) throw fails;
    const moved = ids.filter((id) => movable.has(id));
    const before = ids.filter((id) => trashed.has(id)).length;
    return { ok: true, deleted: moved.length, deleted_ids: moved, folders_deleted: 0, ...(before > 0 ? { already_trashed: before } : {}) };
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  apiMock.mockReset();
});

/** Opens the dialog for a Live Photo and a plain photo, then Delete and its confirmation. */
async function deleteBoth() {
  act(() => {
    root.render(
      <RemoveFromAlbumDialog
        open workspaceId="ws_1" albumId="alb_1" homeFolderId="fo_1" fileIds={['still', 'plain']}
        files={[{ id: 'still', live_video_id: 'video' }, { id: 'plain' }]}
        onOpenChange={onOpenChange} onDone={onDone}
      />,
    );
  });
  for (const action of ['delete', 'confirm-delete']) {
    const button = document.querySelector<HTMLElement>(`[data-action="${action}"]`);
    expect(button, action).toBeTruthy();
    await act(async () => { button!.click(); });
  }
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

describe('RemoveFromAlbumDialog delete', () => {
  it('closes without a message when everything went to the trash', async () => {
    await deleteBoth();
    expect(sent).toEqual([['still', 'plain', 'video']]);
    expect(toasts).toEqual([]);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('says so when some of the photos stayed', async () => {
    movable = new Set(['still', 'video']);
    await deleteBoth();
    expect(toasts).toEqual([{ kind: 'error', title: 'Some items could not be deleted', body: '1 deleted, 1 failed.' }]);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('says nothing about a video that stayed or a photo that was in the trash before', async () => {
    movable = new Set(['still']);
    trashed = new Set(['video', 'plain']);
    await deleteBoth();
    expect(toasts).toEqual([]);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('says so when none of them went', async () => {
    movable = new Set();
    await deleteBoth();
    expect(toasts).toEqual([{ kind: 'error', title: 'Delete failed', body: 'The selected files could not be moved to trash.' }]);
  });

  it('gives the reason of a refused request', async () => {
    fails = new ApiError(403, JSON.stringify({ ok: false, error: 'This file is locked and cannot be deleted' }));
    await deleteBoth();
    expect(toasts).toEqual([{ kind: 'error', title: 'Delete failed', body: 'This file is locked and cannot be deleted' }]);
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});
