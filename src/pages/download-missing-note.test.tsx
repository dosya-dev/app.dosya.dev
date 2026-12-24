import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { t } from '@/lib/i18n';

// A selection too large for one ZIP, downloaded from the two pages that offer
// it, with the real download code and the real toast. Only the server is
// missing, and the pages list one item each: the selection they hand over is
// made large here.
const apiMock = vi.fn();
vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>();
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});
let asked = 0;
vi.mock('@/lib/archive-download', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/archive-download')>();
  return {
    ...actual,
    startArchiveDownload: (_sel: unknown, opts: Parameters<typeof actual.startArchiveDownload>[1]) =>
      actual.startArchiveDownload({ fileIds: Array.from({ length: asked }, (_, i) => `file_${i}`) }, opts),
  };
});

const { MAX_GET_IDS, MAX_CHUNKS, PART_STAGGER_MS, PART_SETTLE_MS } = await import('@/lib/archive-download');
const { default: FilesPage } = await import('./files');
const { default: FileRequestDetailPage } = await import('./file-request-detail');
const { useWorkspace } = await import('@/stores/workspace');

const FOLDER = {
  id: 'fld_1', name: 'Photos', created_at: 1_700_000_000, updated_at: 1_700_000_000,
  file_count: 2, lock_mode: 'none', is_hidden: 0, hidden_mode: 'none', is_synced: 0,
  total_size_bytes: 10, content_updated_at: 1_700_000_000, region: null,
  uploader_name: null, share_count: 0, comment_count: 0, origin: null,
};
const LISTING = {
  ok: true, folders: [FOLDER], files: [], breadcrumbs: [],
  pagination: { page: 1, per_page: 100, total_files: 0, total_pages: 1 },
};
const REQUEST = {
  id: 'fr_1', workspace_id: 'ws_1', folder_id: null, folder_name: null, token: 't', url: 'https://x/t',
  title: 'Invoices', message: null, is_revoked: 0, is_password_protected: 0, expires_at: 4_000_000_000,
  allowed_extensions: null, max_file_size_bytes: null, max_files: null, upload_count: 1,
  created_at: 1_700_000_000, created_by_name: 'Ada',
};
const UPLOAD = {
  id: 'up_1', file_id: 'file_1', uploader_email: 'a@example.com', uploader_name: 'A',
  created_at: 1_700_000_000, file_name: 'invoice.pdf', size_bytes: 10, mime_type: 'application/pdf',
  extension: '.pdf', updated_at: 1_700_000_000, current_version: 1,
};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  useWorkspace.setState({ activeId: 'ws_1' });
});

let root: Root | null = null;
let container: HTMLDivElement;

afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  vi.useRealTimers();
  apiMock.mockReset();
  localStorage.clear();
  document.body.innerHTML = '';
});

async function render(at: string, ui: ReactNode) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={[at]}>{ui}</MemoryRouter>
      </QueryClientProvider>,
    );
    await Promise.resolve();
    await Promise.resolve();
  });
  vi.useFakeTimers();
}

const button = (text: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!;

const pages = [
  {
    name: 'Files',
    open: async () => {
      localStorage.setItem('dosya_files_view', 'list');
      apiMock.mockImplementation((path: unknown) =>
        Promise.resolve(typeof path === 'string' && path.startsWith('/api/cloud/imports') ? { ok: true, jobs: [] } : LISTING));
      await render('/files', <FilesPage />);
      const row = [...container.querySelectorAll('div')]
        .find((d) => d.className.includes('cursor-pointer') && d.textContent?.includes('Photos'))!;
      await act(async () => { row.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true })); });
    },
    download: () => act(async () => { [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('Download ZIP'))!.click(); }),
  },
  {
    name: 'an upload request',
    open: async () => {
      apiMock.mockResolvedValue({ ok: true, request: REQUEST, uploads: [UPLOAD], recipients: [] });
      await render('/file-requests/fr_1', <Routes><Route path="/file-requests/:id" element={<FileRequestDetailPage />} /></Routes>);
      await act(async () => { container.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click(); });
    },
    download: () => act(async () => { button('Download').click(); }),
  },
];

/** What the notes about a download problem say, oldest first. */
const notes = () => [...document.querySelectorAll('.dosya-toast')]
  .filter((el) => el.querySelector('.dosya-toast__title')!.textContent === t('common.error.downloadProblem'));
const said = () => notes().map((el) => el.querySelector('.dosya-toast__desc')!.textContent!);
/** The server refuses this part: the browser draws the answer in the frame instead of saving it. */
const refuse = (frame: Element) => frame.dispatchEvent(new Event('load'));
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe.each(pages)('a ZIP that did not come, on the page of $name', ({ open, download }) => {
  it('is on screen until the person closes the note', async () => {
    asked = MAX_GET_IDS * 5;
    await open();
    await download();
    await wait(PART_STAGGER_MS * 4);
    const frames = [...document.querySelectorAll('iframe')];
    expect(frames).toHaveLength(5);

    // The server read its folders for a minute and a half first.
    await wait(90_000);
    refuse(frames[1]);
    await wait(PART_SETTLE_MS);
    expect(notes()).toHaveLength(1);

    // Somebody who was looking at the browser's own list of downloads.
    await wait(10 * 60_000);
    expect(notes()).toHaveLength(1);

    notes()[0].querySelector<HTMLButtonElement>('.dosya-toast__close')!.click();
    await wait(1000);
    expect(notes()).toHaveLength(0);
  });

  it('is counted in one note, however many are refused one after another', async () => {
    asked = MAX_GET_IDS * 5;
    await open();
    await download();
    await wait(PART_STAGGER_MS * 4);
    const frames = [...document.querySelectorAll('iframe')];

    for (const part of [0, 1, 3]) {
      refuse(frames[part]);
      await wait(30_000);
    }
    expect(said()).toHaveLength(1);
    expect(said()[0]).toContain('3 of 5');
  });

  it('has a note of its own for every download', async () => {
    asked = MAX_GET_IDS * 5;
    await open();
    await download();
    await download();
    await wait(PART_STAGGER_MS * 4);
    const frames = [...document.querySelectorAll('iframe')];
    expect(frames).toHaveLength(10);

    for (const frame of frames) refuse(frame);
    await wait(PART_SETTLE_MS + 1000);
    expect(notes()).toHaveLength(2);
  });

  // Nothing was started and the person has just clicked: this one can go by itself.
  it('leaves the refusal of a whole selection as short as it was', async () => {
    asked = MAX_GET_IDS * MAX_CHUNKS + 1;
    await open();
    await download();
    expect(notes()).toHaveLength(1);
    expect(document.querySelectorAll('iframe')).toHaveLength(0);
    await wait(5000);
    expect(notes()).toHaveLength(0);
  });
});
