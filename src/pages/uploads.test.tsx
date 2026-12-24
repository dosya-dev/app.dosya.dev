import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import type { UploadItem } from '@/lib/upload-types';

const retry = vi.fn();
let retryable = true;
vi.mock('@/lib/upload-runner', () => ({
  retry: (...a: unknown[]) => retry(...a),
  retryAllFailed: () => {},
  setWorkspaceCap: () => {},
  canRetry: () => retryable,
}));
vi.mock('@/api/client', async (importOriginal) => ({
  // shouldRetryQuery does `error instanceof ApiError` on every retry, and a retry
  // can outlive the test that started it - a mock without it throws and fails the run.
  ApiError: (await importOriginal<typeof import('@/api/client')>()).ApiError,
  api: async () => ({ ok: true }),
  API_BASE: '',
}));

// UploadsPage reads the caller's permission map to decide whether to offer the
// dropzone at all. Resolved and permissive unless a test says otherwise.
let perms: { can: (p: string) => boolean; isResolved: boolean } = { can: () => true, isResolved: true };
vi.mock('@/hooks/use-permissions', () => ({
  usePermissions: () => perms,
}));

const uploadFromPicker = vi.fn();
vi.mock('@/lib/upload-drop', () => ({
  uploadFromDrop: () => {},
  uploadFromPicker: (...a: unknown[]) => uploadFromPicker(...a),
}));

const { default: UploadsPage, QueueRow, QueueStats } = await import('./uploads');
const { useWorkspace } = await import('@/stores/workspace');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
  retry.mockReset();
  uploadFromPicker.mockReset();
  retryable = true;
  perms = { can: () => true, isResolved: true };
});

function item(over: Partial<UploadItem>): UploadItem {
  return {
    id: 'u1', session_id: null, fileName: 'report.pdf', fileSize: 100, mimeType: 'application/pdf',
    workspace_id: 'ws', folder_id: null, status: 'queued', progress: 0, bytesUploaded: 0,
    part_size: null, total_parts: null, uploaded_parts: [], ...over,
  };
}

function render(it: UploadItem) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => { root!.render(<MemoryRouter><QueueRow item={it} /></MemoryRouter>); });
}

// F3 (field report): a failed row on the Uploads page used to show only a red
// "Error" with nowhere to go. It now names the reason and offers Retry.
describe('Uploads page QueueRow', () => {
  it('renders the reason and a Retry button for an error row, which retries that upload', () => {
    render(item({ status: 'error', error: 'File type .exe is not allowed in this workspace' }));
    expect(container!.textContent).toContain('File type .exe is not allowed in this workspace');
    const btn = [...container!.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Retry');
    expect(btn).toBeTruthy();
    act(() => { btn!.click(); });
    expect(retry).toHaveBeenCalledWith('u1');
  });

  // Fix round 1, MINOR (a): after a reload the bytes are gone, so Retry can
  // only ever no-op. It says so rather than pretending.
  it('disables Retry for an error row whose file this tab no longer holds', () => {
    retryable = false;
    render(item({ status: 'error', error: 'Upload failed' }));
    const btn = [...container!.querySelectorAll('button')].find((b) => b.textContent?.includes('Retry')) as HTMLButtonElement;
    expect(btn).toBeTruthy();
    expect(btn.disabled).toBe(true);
    expect(btn.title).toContain('Add the file again');
    act(() => { btn.click(); });
    expect(retry).not.toHaveBeenCalled();
    // The reason survives so the row still explains itself.
    expect(container!.textContent).toContain('Upload failed');
  });

  it('shows no Retry button for a completed row', () => {
    render(item({ status: 'complete', progress: 100 }));
    expect([...container!.querySelectorAll('button')].some((b) => b.textContent?.trim() === 'Retry')).toBe(false);
  });
});

// Cloud import showed transfer speed; the Upload page only showed percentages.
describe('Uploads page speed', () => {
  function renderStats(queue: UploadItem[]) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => { root!.render(<QueueStats queue={queue} />); });
  }

  it('shows the speed on an uploading row', () => {
    render(item({ status: 'uploading', progress: 40, bytesUploaded: 40, speedBps: 2 * 1024 * 1024 }));
    expect(container!.textContent).toContain('2.0 MB/s');
    expect(container!.textContent).toContain('40%');
  });

  it('shows no speed on a queued row', () => {
    render(item({ status: 'queued', speedBps: 0 }));
    expect(container!.textContent).not.toContain('/s');
  });

  it('sums bytes and speed across active uploads and estimates time left', () => {
    const MB = 1024 * 1024;
    renderStats([
      item({ id: 'a', status: 'uploading', fileSize: 100 * MB, bytesUploaded: 40 * MB, speedBps: 3 * MB }),
      item({ id: 'b', status: 'queued', fileSize: 100 * MB }),
      item({ id: 'c', status: 'complete', fileSize: 500 * MB, bytesUploaded: 500 * MB }),
    ]);
    const line = container!.querySelector('[data-testid="upload-queue-stats"]')!.textContent!;
    expect(line).toContain('40.0 MB of 200.0 MB');
    expect(line).toContain('3.0 MB/s');
    // 160 MB left at 3 MB/s = 54s
    expect(line).toContain('about 54s left');
  });

  it('leaves out speed and time left before a speed is known', () => {
    renderStats([item({ status: 'uploading', fileSize: 100, bytesUploaded: 10 })]);
    const line = container!.querySelector('[data-testid="upload-queue-stats"]')!.textContent!;
    expect(line).not.toContain('/s');
    expect(line).not.toContain('left');
  });

  it('renders nothing once nothing is active', () => {
    renderStats([item({ status: 'complete', progress: 100 })]);
    expect(container!.querySelector('[data-testid="upload-queue-stats"]')).toBeNull();
  });
});

// A workspace's files all live in its one location, chosen at creation. The
// Uploads page used to offer a per-upload region picker; there is nothing left
// for it to choose, and nothing for it to send.
describe('Uploads page - no per-upload location choice', () => {
  async function renderPage() {
    useWorkspace.setState({ activeId: 'ws' });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(<MemoryRouter><UploadsPage /></MemoryRouter>);
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  }

  it('offers no region picker', async () => {
    await renderPage();
    expect(container!.textContent).not.toContain('Select region');
    expect(container!.textContent).not.toContain('Search city, country or code');
    expect(container!.textContent).not.toContain('You pick the region');
  });

  it('hands the runner an upload input with no region key', async () => {
    await renderPage();
    const input = container!.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['x'], 'a.txt');
    const files = { 0: file, length: 1, item: () => file } as unknown as FileList;
    Object.defineProperty(input, 'files', { value: files, configurable: true });
    act(() => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(uploadFromPicker).toHaveBeenCalledTimes(1);
    expect(uploadFromPicker.mock.calls[0][1]).not.toHaveProperty('region');
  });
});

// A role without upload_files could reach this page (the route gate fails open
// while the map loads) and was handed a dropzone whose every drop 403'd.
describe('Uploads page without upload_files', () => {
  function renderPage() {
    useWorkspace.setState({ activeId: 'ws' });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => { root!.render(<MemoryRouter><UploadsPage /></MemoryRouter>); });
  }

  it('replaces the dropzone with a notice once the map resolves without upload_files', () => {
    perms = { can: (p) => p !== 'upload_files', isResolved: true };
    renderPage();
    expect(container!.textContent).toContain("Your role can't upload files");
    expect(container!.textContent).not.toContain('Drop files or folders here to upload');
  });

  // jsdom has no layout, so this asserts the class that breaks the name.
  it('breaks a folder name of 255 characters in the line that says where files go', () => {
    const name = 'n'.repeat(255);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => { root!.render(<MemoryRouter initialEntries={[`/uploads?folder=d1&folder_name=${name}`]}><UploadsPage /></MemoryRouter>); });
    const line = [...container.querySelectorAll('p')].find((p) => p.textContent?.includes(name))!;
    expect(line.className).toContain('break-words');
  });

  it('keeps the dropzone while the map is still loading (fails open, like the hook)', () => {
    perms = { can: () => true, isResolved: false };
    renderPage();
    expect(container!.textContent).toContain('Drop files or folders here to upload');
  });
});

// "pick a folder" clicked the hidden folder input, whose click bubbled to the
// dropzone and fired the plain file picker too - so users got a files-only
// picker and their folder arrived flat.
describe('Uploads page pickers and queue tree', () => {
  async function renderPage() {
    useWorkspace.setState({ activeId: 'ws' });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(<MemoryRouter><UploadsPage /></MemoryRouter>);
    });
  }

  function button(label: string): HTMLButtonElement {
    const found = [...container!.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
    if (!found) throw new Error(`no "${label}" button`);
    return found as HTMLButtonElement;
  }

  function clickedInputs(run: () => void): string[] {
    const clicked: string[] = [];
    const original = HTMLInputElement.prototype.click;
    const spy = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) {
      clicked.push(this.dataset.testid ?? '?');
      original.call(this);
    });
    try { act(run); } finally { spy.mockRestore(); }
    return clicked;
  }

  it('Select folder opens only the folder picker', async () => {
    await renderPage();
    expect(clickedInputs(() => button('Select folder').click())).toEqual(['upload-folder-input']);
    const folderInput = container!.querySelector('[data-testid="upload-folder-input"]')!;
    expect(folderInput.hasAttribute('webkitdirectory')).toBe(true);
  });

  it('Select files opens only the file picker', async () => {
    await renderPage();
    expect(clickedInputs(() => button('Select files').click())).toEqual(['upload-files-input']);
  });

  it('shows queued files from a folder upload under their folders', async () => {
    const { useUploads } = await import('@/stores/uploads');
    useUploads.setState({
      items: [
        item({ id: 'a', fileName: 'top.txt', workspace_id: 'ws', relativePath: 'Photos' }),
        item({ id: 'b', fileName: 'nested.txt', workspace_id: 'ws', relativePath: 'Photos/2024' }),
        item({ id: 'c', fileName: 'loose.txt', workspace_id: 'ws' }),
      ],
    });
    await renderPage();
    // A list with levels; a folder row's toggle carries aria-expanded.
    const items = [...container!.querySelectorAll('[role="list"] > [role="listitem"]')];
    const toggleOf = (r: Element) => r.querySelector('button[aria-expanded]') as HTMLButtonElement | null;
    const rows = items.map((r) => toggleOf(r)?.querySelector('.font-semibold')?.textContent ?? r.textContent);
    expect(rows[0]).toBe('Photos');
    expect(rows[1]).toBe('2024');
    expect(items.slice(0, 2).map((r) => r.getAttribute('aria-level'))).toEqual(['1', '2']);
    expect(rows.slice(2).map((r) => r?.includes('nested.txt') || r?.includes('top.txt') || r?.includes('loose.txt'))).toEqual([true, true, true]);
    expect(container!.querySelector('[role="tree"], [role="treeitem"]')).toBeNull();

    // Collapsing Photos hides everything inside it.
    const photos = toggleOf(items[0])!;
    expect(photos.getAttribute('aria-expanded')).toBe('true');
    act(() => photos.click());
    expect(photos.getAttribute('aria-expanded')).toBe('false');
    expect(container!.textContent).not.toContain('nested.txt');
    expect(container!.textContent).toContain('loose.txt');
    useUploads.setState({ items: [] });
  });
});
