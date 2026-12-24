import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('@/api/cloud-import', async (orig) => ({
  ...(await orig<typeof import('@/api/cloud-import')>()),
  listFailedItems: vi.fn(async (_id: string, page: number) => ({
    items: [{ name: `file-on-page-${page}.txt`, size_bytes: 10, folder: 'Docs', error: 'OneDrive download failed (520)' }],
    page, pages: 288, total: 14361, page_size: 50,
  })),
}));
import { listFailedItems } from '@/api/cloud-import';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { CloudJob } from '@/api/cloud-import';
import { FinishedImportsCard, failureReason, needsAttention } from './finished-imports-card';
import { useCloudImports } from '@/stores/cloud-imports';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const NOW = 1_800_000_000;

function job(over: Partial<CloudJob> = {}): CloudJob {
  return {
    id: 'cij_1', provider: 'onedrive', account_email: 'me@example.test', workspace_id: 'ws_1',
    status: 'complete', total_files: 117892, total_bytes: 1, total_folders: 0,
    completed_files: 103531, completed_bytes: 1, failed_files: 13, skipped_files: 0, existing_files: 14348,
    error_message: null, created_at: NOW - 86_400, updated_at: NOW - 3600,
    ...over,
  };
}

describe('needsAttention', () => {
  it('keeps finished jobs that left files behind, and stopped jobs', () => {
    expect(needsAttention(job(), NOW)).toBe(true);
    expect(needsAttention(job({ status: 'failed', failed_files: 0 }), NOW)).toBe(true);
  });

  it('drops clean, cancelled, running and month-old jobs', () => {
    expect(needsAttention(job({ failed_files: 0 }), NOW)).toBe(false);
    expect(needsAttention(job({ status: 'cancelled' }), NOW)).toBe(false);
    expect(needsAttention(job({ status: 'running' }), NOW)).toBe(false);
    expect(needsAttention(job({ updated_at: NOW - 31 * 86_400 }), NOW)).toBe(false);
  });
});

describe('failureReason', () => {
  it.each([
    ['OneDrive returned no download URL (404)', 'No longer in OneDrive'],
    ['OneDrive download failed (520)', "OneDrive didn't send the file"],
    ['OneDrive list failed (503)', "OneDrive didn't send the file"],
    ['File not found (404)', 'No longer in OneDrive'],
    ['The operation was aborted', "OneDrive didn't send the file"],
    ['uploadPart: The specified multipart upload does not exist. (10024)', 'The upload was interrupted'],
    ['cloud import: file_x was refused by a unique index', 'A different file with this name is already there'],
    ['A different file with this name is already in this folder', 'A different file with this name is already there'],
    ['', 'No reason was recorded'],
  ])('%s -> %s', (raw, shown) => {
    expect(failureReason(raw, 'onedrive')).toBe(shown);
  });

  it('shows an unknown error as it came', () => {
    expect(failureReason('Storage limit reached', 'onedrive')).toBe('Storage limit reached');
  });
});

describe('FinishedImportsCard', () => {
  let root: Root | null = null;
  let host: HTMLDivElement | null = null;
  afterEach(() => {
    act(() => root?.unmount());
    host?.remove();
    useCloudImports.setState({ jobs: [] });
  });

  function render(jobs: CloudJob[], provider = 'onedrive') {
    useCloudImports.setState({ jobs });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(<FinishedImportsCard provider={provider} />));
    return host;
  }

  it('summarises the job and counts files already in dosya apart from failures', () => {
    const now = Math.floor(Date.now() / 1000);
    const el = render([job({ updated_at: now - 60 })]);
    expect(el.textContent).toContain('103,531 of 117,892 files imported');
    expect(el.textContent).toContain('13 not imported');
    expect(el.textContent).toContain('14,348 already in dosya');
    expect(el.textContent).toContain('Retry failed files');
  });

  it("offers Resume on a stopped job, and nothing for another provider's job", () => {
    const now = Math.floor(Date.now() / 1000);
    const el = render([
      job({ id: 'a', status: 'failed', failed_files: 0, error_message: 'OneDrive access expired. Please reconnect.', updated_at: now }),
      job({ id: 'b', provider: 'dropbox', updated_at: now }),
    ]);
    expect(el.textContent).toContain('Resume import');
    expect(el.textContent).toContain('OneDrive access expired');
    expect(el.textContent).not.toContain('See which files');
    expect(el.querySelectorAll('[data-testid="finished-imports-card"] button')).toHaveLength(1);
  });

  it('renders nothing when no job needs attention', () => {
    const el = render([job({ failed_files: 0 })]);
    expect(el.innerHTML).toBe('');
  });

  it('opens the failed files on page 1 and moves between pages', async () => {
    const now = Math.floor(Date.now() / 1000);
    render([job({ updated_at: now })]);
    const see = [...document.querySelectorAll('button')].find((b) => b.textContent === 'See which files')!;
    await act(async () => { see.click(); });
    expect(listFailedItems).toHaveBeenLastCalledWith('cij_1', 1);
    expect(document.body.textContent).toContain('file-on-page-1.txt');
    expect(document.body.textContent).toContain('Page 1 of 288');

    const next = document.querySelector<HTMLButtonElement>('[data-testid="failed-files-pagination"] button[aria-label="Next page"]')!;
    const prev = document.querySelector<HTMLButtonElement>('[data-testid="failed-files-pagination"] button[aria-label="Previous page"]')!;
    expect(prev.disabled).toBe(true);
    await act(async () => { next.click(); });
    expect(listFailedItems).toHaveBeenLastCalledWith('cij_1', 2);
    expect(document.body.textContent).toContain('file-on-page-2.txt');
    expect(document.body.textContent).toContain('Page 2 of 288');
    expect(document.body.textContent).not.toContain('file-on-page-1.txt');
  });
});
