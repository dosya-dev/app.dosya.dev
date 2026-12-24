import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { tooMany } from '@/lib/request-limit.test-helper';

const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), info: vi.fn() }));
vi.mock('@/lib/toast', () => ({ toast }));
// The picker loads the folder tree; here it only hands over a folder.
vi.mock('@/components/folder-picker-dialog', () => ({
  FolderPickerDialog: ({ open, confirmDisabled, onSelect }: { open: boolean; confirmDisabled?: boolean; onSelect: (id: string) => void }) =>
    (open ? <button data-testid="pick" disabled={confirmDisabled} onClick={() => onSelect('fld_2')} /> : null),
}));

const { RemoveFromAlbumDialog } = await import('./remove-from-album-dialog');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let asked: string[];
/** Refusals of the coming requests to one address. */
let refusals: Record<string, Error[]>;
const onDone = vi.fn();

beforeEach(async () => {
  vi.useFakeTimers();
  asked = [];
  refusals = {};
  apiMock.mockImplementation(async (path: string, init?: RequestInit) => {
    const request = `${init?.method} ${path}`;
    asked.push(request);
    const refusal = refusals[request]?.shift();
    if (refusal) throw refusal;
    return { ok: true, removed: 1 };
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <RemoveFromAlbumDialog
        open workspaceId="ws_1" albumId="alb_1" homeFolderId="fld_1"
        fileIds={['f1', 'f2']} onOpenChange={() => {}} onDone={onDone}
      />,
    );
  });
});
afterEach(() => {
  act(() => root!.unmount());
  container?.remove();
  document.body.innerHTML = '';
  apiMock.mockReset();
  toast.error.mockReset();
  onDone.mockReset();
  vi.useRealTimers();
});

const click = (selector: string) => act(async () => { document.querySelector<HTMLElement>(selector)!.click(); });
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

const MOVE = (id: string) => `PUT /api/files/${id}/move`;
const TRASH = 'POST /api/files/batch-delete';

describe('RemoveFromAlbumDialog at the limit of requests in a minute', () => {
  it('moves every photo out, and drops the pointers of all of them', async () => {
    await click('[data-action="move-out"]');
    refusals[MOVE('f1')] = [tooMany()];
    await click('[data-testid="pick"]');
    await pass(4_000);
    const drop = 'DELETE /api/albums/alb_1/items';
    refusals[drop] = [tooMany()];
    expect(onDone).not.toHaveBeenCalled();
    await pass(10_000);

    expect(asked).toEqual([MOVE('f1'), MOVE('f2'), MOVE('f1'), drop, drop]);
    const [, init] = apiMock.mock.calls.at(-1) as [string, RequestInit];
    expect(JSON.parse(String(init.body)).file_ids).toEqual(['f1', 'f2']);
    expect(toast.error).not.toHaveBeenCalled();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('cannot be started a second time while it waits', async () => {
    await click('[data-action="move-out"]');
    refusals[MOVE('f2')] = [tooMany()];
    await click('[data-testid="pick"]');
    await pass(1_000);
    await click('[data-testid="pick"]');
    await pass(20_000);

    expect(asked).toEqual([MOVE('f1'), MOVE('f2'), MOVE('f2'), 'DELETE /api/albums/alb_1/items']);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('moves them all to the trash', async () => {
    await click('[data-action="delete"]');
    refusals[TRASH] = [tooMany(), tooMany()];
    await click('[data-action="confirm-delete"]');
    await pass(10_000);

    expect(asked).toEqual([TRASH, TRASH, TRASH]);
    expect(toast.error).not.toHaveBeenCalled();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('still says so when a request fails for another reason', async () => {
    await click('[data-action="delete"]');
    refusals[TRASH] = [tooMany(null)];
    await click('[data-action="confirm-delete"]');
    await pass(0);
    expect(asked).toEqual([TRASH]);
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});
