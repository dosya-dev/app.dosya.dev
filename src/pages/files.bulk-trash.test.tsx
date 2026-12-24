import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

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

const { default: FilesPage } = await import('./files');
const { useWorkspace } = await import('@/stores/workspace');

/** What the server will move. It skips the rest of a request without calling it an error. */
let movable: Set<string>;
/** What it finds in the trash already, and says so. */
let trashed: Set<string>;
let sent: string[];

const file = (id: string) => ({
  id, name: `${id}.txt`, size_bytes: 12, mime_type: 'text/plain', extension: '.txt',
  region: 'eu', created_at: 1_700_000_000, updated_at: 1_700_000_000, current_version: 1,
  lock_mode: 'none', is_hidden: 0, hidden_mode: 'none', uploaded_by: 'u1', uploader_name: 'Ada',
  share_count: 0, comment_count: 0, is_synced: 0, origin: 'web', deleted_at: null,
});
const FILES = ['first', 'second', 'third'].map(file);
/** The rows of the listing. */
let listed: (ReturnType<typeof file> & { live_video_id?: string; live_photo_id?: string })[];

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  useWorkspace.setState({ activeId: 'ws_1' });
});
beforeEach(() => {
  listed = FILES;
  movable = new Set(FILES.map((f) => f.id));
  trashed = new Set();
  sent = [];
  apiMock.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path.startsWith('/api/cloud/imports')) return { ok: true, jobs: [] };
    if (path === '/api/files/batch-delete') {
      const asked = (JSON.parse(String(init?.body)) as { file_ids: string[] }).file_ids;
      sent.push(...asked);
      const ids = asked.filter((id) => movable.has(id));
      const before = asked.filter((id) => trashed.has(id)).length;
      for (const id of ids) movable.delete(id);
      return { ok: true, deleted: ids.length, deleted_ids: ids, folders_deleted: 0, ...(before > 0 ? { already_trashed: before } : {}) };
    }
    return {
      ok: true, folders: [], files: listed, breadcrumbs: [],
      pagination: { page: 1, per_page: 100, total_files: listed.length, total_pages: 1 },
    };
  });
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
  apiMock.mockReset();
  toasts.length = 0;
  localStorage.clear();
  document.body.innerHTML = '';
});

const settle = async () => {
  for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};

/** Selects these files, all three unless told otherwise, then Delete in the bulk bar and, `times` clicks, in the dialog. */
async function deleteAllThree(times = 1, picked: readonly { name: string }[] = FILES) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/files']}><FilesPage /></MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await settle();
  for (const { name } of picked) {
    const row = [...container.querySelectorAll('div')].find((d) => d.className.includes('cursor-pointer') && d.textContent?.includes(name));
    expect(row, `row ${name}`).toBeTruthy();
    await act(async () => { row!.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true })); });
  }
  const button = (scope: ParentNode) => [...scope.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Delete');
  expect(button(container), 'Delete in the bulk bar').toBeTruthy();
  await act(async () => { button(container!)!.click(); });
  const dialog = document.querySelector('[role="dialog"]');
  expect(dialog, 'the confirm dialog').toBeTruthy();
  const confirm = button(dialog!)!;
  for (let i = 0; i < times; i++) act(() => { confirm.click(); });
  await settle();
}

describe('FilesPage bulk move to trash', () => {
  it('says all three went when they did', async () => {
    await deleteAllThree();
    expect(toasts).toEqual([{ kind: 'success', title: 'Deleted', body: '3 items deleted.' }]);
  });

  it('a double click on Delete is one run and one message', async () => {
    // The dialog stays on the page while it fades out; jsdom has no animations.
    const proto = Element.prototype as unknown as { getAnimations?: () => unknown[] };
    proto.getAnimations = () => [{ finished: new Promise(() => {}) }];
    try {
      await deleteAllThree(2);
    } finally {
      delete proto.getAnimations;
    }
    expect(toasts).toEqual([{ kind: 'success', title: 'Deleted', body: '3 items deleted.' }]);
  });

  it('counts the files the server left where they are', async () => {
    movable = new Set(['second']);
    await deleteAllThree();
    expect(toasts).toEqual([{ kind: 'error', title: 'Some items could not be deleted', body: '1 deleted, 2 failed.' }]);
  });

  it('a file somebody else moved to the trash first is no failure', async () => {
    movable = new Set(['first', 'third']);
    trashed = new Set(['second']);
    await deleteAllThree();
    expect(toasts).toEqual([{ kind: 'success', title: 'Deleted', body: '3 items deleted.' }]);
  });

  it('never says "deleted" when the server moved nothing', async () => {
    movable = new Set();
    await deleteAllThree();
    expect(toasts).toEqual([{ kind: 'error', title: 'Some items could not be deleted', body: '0 deleted, 3 failed.' }]);
  });
});

describe('FilesPage bulk move to trash with Live Photos', () => {
  const still = { ...file('still'), name: 'still.heic', live_video_id: 'video' };
  const video = { ...file('video'), name: 'video.mov', live_photo_id: 'still' };

  it('is one item for the person who picked one photo, with its video', async () => {
    listed = [still, video];
    movable = new Set(['still', 'video']);
    await deleteAllThree(1, [still]);
    expect(sent).toEqual(['still', 'video']);
    expect(toasts).toEqual([{ kind: 'success', title: 'Deleted', body: '1 item deleted.' }]);
  });

  it('says deleted when the video was in the trash before, whether the server says so or not', async () => {
    listed = [still];
    for (const known of [true, false]) {
      movable = new Set(['still']);
      trashed = new Set(known ? ['video'] : []);
      toasts.length = 0;
      await deleteAllThree(1, [still]);
      expect(toasts).toEqual([{ kind: 'success', title: 'Deleted', body: '1 item deleted.' }]);
      act(() => root!.unmount());
      container!.remove();
      root = null;
    }
  });

  it('still says so when the photo stayed and only its video went', async () => {
    listed = [still, video];
    movable = new Set(['video']);
    await deleteAllThree(1, [still]);
    expect(toasts).toEqual([{ kind: 'error', title: 'Some items could not be deleted', body: '0 deleted, 1 failed.' }]);
  });

  it('counts and sends both once when both rows were picked', async () => {
    // Only the list shows the video as a row of its own.
    localStorage.setItem('dosya_files_view', 'list');
    listed = [still, video];
    movable = new Set(['still', 'video']);
    await deleteAllThree(1, [still, video]);
    expect([...sent].sort()).toEqual(['still', 'video']);
    expect(toasts).toEqual([{ kind: 'success', title: 'Deleted', body: '2 items deleted.' }]);
  });

  it('sends nothing twice when photos and videos were all picked and take more than one request', async () => {
    localStorage.setItem('dosya_files_view', 'list');
    const stills = Array.from({ length: 11 }, (_, i) => ({ ...file(`s${i}`), name: `s${i}.heic`, live_video_id: `s${i}v` }));
    const videos = stills.map((s) => ({ ...file(s.live_video_id), name: `${s.id}.mov`, live_photo_id: s.id }));
    listed = [...stills, ...videos];
    movable = new Set(listed.map((f) => f.id));
    await deleteAllThree(1, listed);
    expect([...sent].sort()).toEqual(listed.map((f) => f.id).sort());
    expect(toasts).toEqual([{ kind: 'success', title: 'Deleted', body: '22 items deleted.' }]);
  });

  it('keeps every photo in one request with its video, and a refused request is about its photos', async () => {
    const stills = Array.from({ length: 25 }, (_, i) => ({ ...file(`s${i}`), name: `s${i}.heic`, live_video_id: `s${i}v` }));
    listed = stills;
    const requests: string[][] = [];
    const answer = apiMock.getMockImplementation()!;
    apiMock.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path !== '/api/files/batch-delete') return answer(path, init);
      const asked = (JSON.parse(String(init?.body)) as { file_ids: string[] }).file_ids;
      requests.push(asked);
      if (requests.length > 1) throw new TypeError('Failed to fetch');
      return { ok: true, deleted: asked.length, deleted_ids: asked, folders_deleted: 0 };
    });
    await deleteAllThree(1, stills);
    expect(requests.map((r) => r.length)).toEqual([40, 10]);
    for (const r of requests) expect(r.filter((id) => id.endsWith('v')).sort()).toEqual(r.filter((id) => !id.endsWith('v')).map((id) => `${id}v`).sort());
    expect(toasts).toEqual([{ kind: 'error', title: 'Some items could not be deleted', body: '20 deleted, 5 failed.' }]);
  });
});
