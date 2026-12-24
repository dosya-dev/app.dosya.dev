import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { buildPlan, countItems } from '@/lib/takeout/plan';
import { ImportRecord, resumeKey } from '@/lib/takeout/record';
import type { Failure } from '@/lib/takeout/runner';
import type { ZipEntry, ZipErrorCode } from '@/lib/takeout/zip';
import { useTakeoutImport } from '@/stores/takeout-import';
import { useWorkspace } from '@/stores/workspace';

/** The real one asks the server for the folders; this one has a single folder to pick. */
vi.mock('@/components/folder-picker-dialog', () => ({
  FolderPickerDialog: ({ open, onSelect }: { open: boolean; onSelect: (id: string, name: string) => void }) => (
    open ? <button onClick={() => onSelect('fld_family', 'Family')}>Pick Family</button> : null
  ),
}));

const { default: GoogleTakeoutImport } = await import('./google-takeout');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
const initial = useTakeoutImport.getState();

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
  useTakeoutImport.setState(initial, true);
  localStorage.clear();
  vi.unstubAllGlobals();
});

async function render() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(<MemoryRouter><GoogleTakeoutImport /></MemoryRouter>);
    await Promise.resolve();
  });
  return container;
}

let crc = 1;
const entry = (name: string, size = 10): ZipEntry => ({
  name, isDir: false, size, storedSize: size, method: 0, localHeaderOffset: 0, crc32: crc++, encrypted: false, mtime: null,
});

function chosen() {
  const file = new File(['x'], 'takeout-20261101T120000Z-002.zip');
  const entries = [
    entry('Takeout/Google Photos/Trip/a.jpg'), entry('Takeout/Google Photos/Trip/a.jpg.json'),
    entry('Takeout/Google Photos/Trip/b.mp4'), entry('Takeout/Drive/notes.txt'),
  ];
  const archives = [{ file, status: 'ok' as const, entries }];
  return { archives, plan: buildPlan([{ file, entries }]) };
}

const click = async (el: HTMLElement, text: string) => {
  const button = [...el.querySelectorAll<HTMLElement>('button, label')].find((b) => b.textContent?.includes(text))!;
  await act(async () => { button.click(); });
};
const seeList = (el: HTMLElement) => click(el, 'See list');

describe('Google Takeout import page', () => {
  it('starts on the drop area with the three-step guide', async () => {
    const el = await render();
    expect(el.querySelector('input[type=file][multiple]')).not.toBeNull();
    expect(el.querySelectorAll('ol li')).toHaveLength(3);
    expect(el.querySelector('a[href="https://takeout.google.com"]')).not.toBeNull();
  });

  it('lists the chosen zips, warns about the missing part and says what is inside', async () => {
    useWorkspace.setState({ activeId: 'ws1' });
    useTakeoutImport.setState({ ...chosen(), phase: 'ready' });
    const el = await render();
    const text = el.textContent ?? '';
    expect(text).toContain('takeout-20261101T120000Z-002.zip');
    expect(text).toContain('Google Photos');
    expect(text).toContain('Google Drive');
    // Part 2 chosen, part 1 not: the warning names it.
    expect(el.querySelector('.border-amber-500\\/30')?.textContent).toContain('1');
    const start = [...el.querySelectorAll('button')].find((b) => b.textContent && !b.disabled && b.className.includes('bg-primary'));
    expect(start).toBeTruthy();
  });

  it('names a zip that is missing between two of the same part', async () => {
    const { archives, plan } = chosen();
    const zip = (n: string) => ({ ...archives[0], file: new File(['x'], `takeout-20261101T120000Z-${n}.zip`) });
    useWorkspace.setState({ activeId: 'ws1' });
    useTakeoutImport.setState({ archives: [zip('1-001'), zip('1-003')], plan, phase: 'ready' });
    const el = await render();
    expect(el.querySelector('.border-amber-500\\/30')?.textContent).toContain('1-002');
  });

  it('keeps the folder that is picked while a zip is still being read, although another workspace was open before', async () => {
    const { archives, plan } = chosen();
    useWorkspace.setState({ activeId: 'ws2' });
    useTakeoutImport.setState({ archives: [{ file: archives[0].file, status: 'reading' }], phase: 'ready', workspaceId: 'ws1' });
    const el = await render();
    await click(el, 'Into: Google Takeout');
    await click(el, 'Pick Family');
    expect(el.textContent).toContain('Into: Family / Google Takeout');
    await act(async () => { useTakeoutImport.setState({ archives, plan }); });
    expect(el.textContent).toContain('Into: Family / Google Takeout');
  });

  it('shows progress and a pause button while running', async () => {
    useTakeoutImport.setState({
      ...chosen(), phase: 'running',
      progress: { total: 3, totalBytes: 30, done: 1, doneBytes: 10, resumed: 0, datesApplied: 0, placesApplied: 0, failures: [] },
    });
    const el = await render();
    expect(el.querySelector('[role=progressbar], [data-slot=progress]')).not.toBeNull();
    // No speed measured yet: sizes only.
    expect(el.querySelector('[data-testid=takeout-speed]')).toBeNull();
  });

  it('shows the upload speed and the time left once measured', async () => {
    useTakeoutImport.setState({
      ...chosen(), phase: 'running', bps: 1_000_000,
      progress: { total: 3, totalBytes: 1_510_000_000, done: 1, doneBytes: 10_000_000, resumed: 0, datesApplied: 0, placesApplied: 0, failures: [] },
    });
    const el = await render();
    expect(el.querySelector('[data-testid=takeout-speed]')?.textContent).toMatch(/\/s$/);
    // 1.5 GB at 1 MB/s.
    expect(el.querySelector('[data-testid=takeout-bytes]')?.textContent).toMatch(/25\s?min/);
  });

  it('summarises a finished import and lists failures on request', async () => {
    useTakeoutImport.setState({
      ...chosen(), phase: 'done', rootFolderId: 'fld_takeout',
      progress: { total: 3, totalBytes: 30, done: 3, doneBytes: 30, resumed: 0, datesApplied: 1, placesApplied: 0,
        failures: [{ name: 'b.mp4', dir: 'Google Takeout/Google Photos/Trip', kind: 'video', reason: 'Server error' }] },
    });
    const el = await render();
    expect(el.querySelector('a[href="/files?folder=fld_takeout"]')).not.toBeNull();
    await seeList(el);
    expect(el.textContent).toContain('b.mp4: Server error');
  });

  it('names the zip to download again when files in it are damaged, and does not count them as imported', async () => {
    const zip = 'takeout-20261101T120000Z-002.zip';
    const failure = (name: string, kind: Failure['kind'], code: ZipErrorCode): Failure => (
      { name, dir: 'Google Takeout/Drive', kind, reason: `${code}: for the log`, zip: { file: zip, code } }
    );
    useTakeoutImport.setState({
      ...chosen(), phase: 'done',
      progress: { total: 3, totalBytes: 30, done: 3, doneBytes: 30, resumed: 0, datesApplied: 0, placesApplied: 0,
        failures: [failure('a.jpg', 'photo', 'damaged'), failure('b.mp4', 'video', 'damaged'), failure('c.7z', 'file', 'unsupported')] },
    });
    const el = await render();
    expect(el.textContent).toContain(`2 files are damaged in ${zip}. Download that zip from Google again, then import it again.`);
    expect(el.querySelector('.lucide-check')).toBeNull();
    expect(el.querySelector('.lucide-triangle-alert')).not.toBeNull();
    // One photo, one video and one Drive file were chosen; none of them is in.
    expect([...el.querySelectorAll('.tabular-nums')].map((n) => n.textContent)).toEqual(['0', '0', '1', '0']);
    await seeList(el);
    expect(el.textContent).toContain('a.jpg: Damaged in the zip');
    expect(el.textContent).toContain('c.7z: Compressed in a way we cannot open');
    expect(el.textContent).not.toContain('for the log');
  });

  it('ticks off an import that left nothing out', async () => {
    useTakeoutImport.setState({
      ...chosen(), phase: 'done',
      progress: { total: 3, totalBytes: 30, done: 3, doneBytes: 30, resumed: 0, datesApplied: 1, placesApplied: 0, failures: [] },
    });
    const el = await render();
    expect(el.querySelector('.lucide-check')).not.toBeNull();
    expect(el.querySelector('.lucide-triangle-alert')).toBeNull();
    expect([...el.querySelectorAll('.tabular-nums')].map((n) => n.textContent)).toEqual(['1', '1', '1', '1']);
  });

  it('does not call a chosen zip damaged when the disk could not read it', async () => {
    const { archives } = chosen();
    useTakeoutImport.setState({ archives: [{ file: archives[0].file, status: 'error', error: 'unreadable' }], phase: 'ready' });
    const el = await render();
    expect(el.textContent).toContain('We cannot read takeout-20261101T120000Z-002.zip.');
    expect(el.textContent).not.toContain('This zip is damaged');
  });

  it('says which zip has gone when that is why the import stopped', async () => {
    useTakeoutImport.setState({
      ...chosen(), phase: 'stopped',
      stoppedBecause: { reason: 'unreadable: for the log', zip: { file: 'takeout-20261101T120000Z-002.zip', code: 'unreadable' } },
      progress: { total: 3, totalBytes: 30, done: 1, doneBytes: 10, resumed: 0, datesApplied: 0, placesApplied: 0, failures: [] },
    });
    const el = await render();
    expect(el.textContent).toContain('The import stopped: We cannot read takeout-20261101T120000Z-002.zip. Put it back where it was, or reload this page and choose it again.');
  });

  it('gives the server\'s own words for a refusal that stopped the import', async () => {
    useTakeoutImport.setState({
      ...chosen(), phase: 'stopped', stoppedBecause: { reason: 'Storage limit reached' },
      progress: { total: 3, totalBytes: 30, done: 1, doneBytes: 10, resumed: 0, datesApplied: 0, placesApplied: 0, failures: [] },
    });
    const el = await render();
    expect(el.textContent).toContain('The import stopped: Storage limit reached');
  });
});

describe('Google Takeout import page, for an export that came in before', () => {
  const size = (name: string, bytes: number) => ({ ...entry(name), size: bytes });
  const MB = 1024 * 1024;
  const PART_1 = 'takeout-20261101T120000Z-1-001.zip';
  const PART_3 = 'takeout-20261101T120000Z-3-001 (1).zip';

  /** Part 3 is chosen again, after an import of parts 1 to 3 that left out one of its files. */
  function again() {
    const file = new File(['x'], PART_3);
    const entries = [
      size('Takeout/Google Photos/Trip/a.jpg', 20 * MB), size('Takeout/Google Photos/Trip/a.jpg.json', 1),
      size('Takeout/Google Photos/Rome/b.mp4', 30 * MB), size('Takeout/Drive/notes.txt', 5 * MB),
    ];
    const plan = buildPlan([{ file, entries }]);
    const record = new ImportRecord(localStorage, resumeKey('ws1', null));
    for (const item of plan.items) if (item.name !== 'b.mp4') record.add(item, 'fld_product');
    record.finish([PART_1, PART_1.replace('-1-001', '-2-001'), 'takeout-20261101T120000Z-3-001.zip']);
    return { archives: [{ file, status: 'ok' as const, entries }], plan };
  }

  async function ready() {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"ok":true}')));
    useWorkspace.setState({ activeId: 'ws1' });
    useTakeoutImport.setState({ ...again(), phase: 'ready' });
    const el = await render();
    await act(async () => { await vi.waitFor(() => expect(useTakeoutImport.getState().checking).toBe(false)); });
    return el;
  }

  it('says before it starts how many files stay out, and what the rest needs', async () => {
    const el = await ready();
    expect(el.textContent).toContain('2 files came in with an earlier import. We leave them out unless you turn this on.');
    expect(el.textContent).toContain('Needs 30.0 MB');
    expect(el.textContent).toContain('1 photo · 1 video · 2 albums');
    await click(el, 'Import these files again');
    expect(useTakeoutImport.getState().again).toBe(true);
    expect(el.textContent).toContain('Needs 55.0 MB');
  });

  it('does not miss the parts that came in before, whatever the browser called the new download', async () => {
    const el = await ready();
    expect(el.textContent).toContain('Part 3');
    expect(el.querySelector('.border-amber-500\\/30')).toBeNull();
  });

  it('offers nothing of the kind when nothing came in before', async () => {
    useWorkspace.setState({ activeId: 'ws1' });
    useTakeoutImport.setState({ ...chosen(), phase: 'ready' });
    const el = await render();
    expect(el.textContent).not.toContain('earlier import');
    expect(el.querySelectorAll('[role=checkbox]')).toHaveLength(2);
  });

  const finished = (p: Partial<ReturnType<typeof useTakeoutImport.getState>['progress']>) => {
    const { archives, plan } = again();
    const rest = countItems(plan.items.filter((i) => i.name === 'b.mp4'));
    useTakeoutImport.setState({
      archives, plan, phase: 'done', workspaceId: 'ws1', earlier: { files: 2, rest, zips: [] },
      progress: { total: 3, totalBytes: 55 * MB, done: 3, doneBytes: 55 * MB, resumed: 2, datesApplied: 0, placesApplied: 0, failures: [], ...p },
    });
  };

  it('counts only what this import brought in, and says how many files stayed out', async () => {
    finished({});
    const el = await render();
    expect([...el.querySelectorAll('.tabular-nums')].map((n) => n.textContent)).toEqual(['0', '1', '1', '0']);
    expect(el.textContent).toContain('1 file imported');
    expect(el.textContent).toContain('2 files left out because they came in with an earlier import');
    // Nothing went wrong.
    expect(el.querySelector('.lucide-check')).not.toBeNull();
  });

  it('imports them again with one click', async () => {
    finished({});
    const start = vi.fn(async () => {});
    useTakeoutImport.setState({ start });
    const el = await render();
    await click(el, 'Import these files again');
    expect(useTakeoutImport.getState().again).toBe(true);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('says nothing of them when none stayed out', async () => {
    finished({ resumed: 0 });
    const el = await render();
    expect(el.textContent).not.toContain('earlier import');
  });
});
