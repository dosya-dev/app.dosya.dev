import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from '@/lib/toast';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useE2ee, type E2eeEngine, type EncryptedEntry } from '@/stores/e2ee';
import { useWorkspace } from '@/stores/workspace';
import { EncryptedBrowser } from './encrypted-browser';

/**
 * Which Space and folder the Vault page shows, and where it uploads to, when
 * the person switches the storage workspace, leaves the page and comes back,
 * or opens something else before the last answer is in. The real store runs
 * here, on an engine that keeps its own open Space as the real one does.
 */
const FILES: Record<string, EncryptedEntry[]> = {
  'A:': [{ id: 'holiday', name: 'Holiday', kind: 'folder' }, { id: 'a1', name: 'root-of-A.txt', kind: 'file' }],
  'A:holiday': [{ id: 'a2', name: 'beach.txt', kind: 'file' }],
  'E:': [{ id: 'one', name: 'One', kind: 'folder' }, { id: 'two', name: 'Two', kind: 'folder' }],
  'E:one': [],
  'E:two': [],
};

let open: string | null;
let uploads: string[];
let refuse: Set<string>;
/** Calls that wait, and those now waiting: `list A:`, `members A`, `open T`, `upload T`. */
let hold: Set<string>;
let waiting: Map<string, { answer: () => void; fail: () => void }>;

async function step(what: string) {
  if (hold.delete(what)) {
    await new Promise<void>((resolve, reject) => waiting.set(what, { answer: resolve, fail: () => reject(new Error(`${what} failed`)) }));
  }
  if (refuse.has(what)) throw new Error(`${what} refused`);
}

function engine(): E2eeEngine {
  return {
    hasIdentity: async () => true,
    setup: async () => ({ recoveryKeyHex: '' }),
    unlock: async () => {},
    unlockWithRecoveryKey: async () => {},
    destroyIdentity: async () => {},
    lock: () => { open = null; },
    createWorkspace: async (id) => { open = id; },
    readWorkspaceName: async () => null,
    readWorkspaceNameById: async () => null,
    renameWorkspace: async () => {},
    setWorkspaceScope: () => step('attach'),
    openWorkspace: async (id) => {
      await step(`open ${id}`);
      open = id;
    },
    listFolder: async (folderId) => {
      const key = `${open}:${folderId}`;
      await step(`list ${key}`);
      return FILES[key] ?? [{ id: 'x', name: `root-of-${key.split(':')[0]}.txt`, kind: 'file' }];
    },
    uploadFile: async (folderId, name, _bytes, spaceId = open ?? undefined) => {
      await step(`upload ${spaceId}`);
      uploads.push(`${name} -> ${spaceId}:${folderId}`);
      return { fileId: name };
    },
    downloadFile: async () => new Uint8Array(),
    listMembers: async () => {
      const space = open;
      await step(`members ${space}`);
      return [{ userId: 'u', email: `member-of-${space}@example.com`, ed25519Pub: 'k', x25519Pub: 'x' }];
    },
    inviteMember: async () => {},
    revokeMember: async () => {},
    listMyWorkspaces: async () => [],
  };
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
const flush = () => act(async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); });

async function visit() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root!.render(<EncryptedBrowser />); });
  await flush();
}
function leave() {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
}
/** What switching the storage workspace does: another active one, and the page is left. */
async function switchTo(gw: string) {
  leave();
  useWorkspace.setState({ activeId: gw });
  await visit();
}

const buttons = () => [...document.body.querySelectorAll('button')];
async function press(b: HTMLElement | undefined) {
  expect(b).toBeDefined();
  await act(async () => { b!.click(); });
  await flush();
}
const openSpace = (name: string) => press(buttons().find((b) => b.getAttribute('title') === name));
const openFolder = (name: string) => press(buttons().find((b) => b.getAttribute('aria-label') === name));
const answer = async (what: string, how: 'answer' | 'fail' = 'answer') => {
  expect([...waiting.keys()]).toContain(what);
  waiting.get(what)![how]();
  await flush();
};

const cards = () => [...container!.querySelectorAll('[data-roving-index]')].map((b) => b.getAttribute('aria-label')!.replace('Download ', ''));
const fileInput = () => container!.querySelector<HTMLInputElement>('input[type="file"]');
const picked = (name: string) => ({ name, arrayBuffer: async () => new ArrayBuffer(1) }) as unknown as File;
async function pick(name: string) {
  const input = fileInput()!;
  Object.defineProperty(input, 'files', { configurable: true, value: [picked(name)] });
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
  await flush();
}

beforeEach(async () => {
  open = null;
  uploads = [];
  refuse = new Set();
  hold = new Set();
  waiting = new Map();
  localStorage.clear();
  useWorkspace.setState({ activeId: 'gw-1' });
  useE2ee.getState().__setEngine(engine());
  useE2ee.getState().lock();
  useE2ee.setState({
    workspaces: [
      { id: 'A', name: 'Private', selfFounded: true, globalWorkspaceId: 'gw-1', shared: false },
      { id: 'T', name: 'Team', selfFounded: false, globalWorkspaceId: 'gw-1', shared: true },
      { id: 'L', name: 'Old', selfFounded: true, globalWorkspaceId: null, shared: false },
      { id: 'E', name: 'Tidy', selfFounded: true, globalWorkspaceId: 'gw-1', shared: false },
    ],
  });
  await useE2ee.getState().unlock('p');
  await visit();
});
afterEach(leave);

describe('EncryptedBrowser: another storage workspace', () => {
  it('shows no Space of the one before, and has nothing to upload into', async () => {
    await openSpace('Private');
    expect(cards()).toEqual(['Holiday', 'root-of-A.txt']);
    await switchTo('gw-2');
    expect(container!.textContent).toContain('Select or create a Space to get started.');
    expect(cards()).toEqual([]);
    expect(fileInput()).toBeNull();
  });

  it('and shows that Space again, with its files, once its own workspace is back', async () => {
    await openSpace('Private');
    await switchTo('gw-2');
    await switchTo('gw-1');
    expect(cards()).toEqual(['Holiday', 'root-of-A.txt']);
    await pick('new.pdf');
    expect(uploads).toEqual(['new.pdf -> A:']);
  });

  it('keeps a Space shared with me, and one that is in no storage workspace, open in all of them', async () => {
    for (const [name, id] of [['Team', 'T'], ['Old', 'L']]) {
      await openSpace(name);
      await switchTo('gw-2');
      expect(cards()).toEqual([`root-of-${id}.txt`]);
      await pick(`for-${id}.pdf`);
      await switchTo('gw-1');
      expect(cards()).toEqual([`root-of-${id}.txt`]);
    }
    expect(uploads).toEqual(['for-T.pdf -> T:', 'for-L.pdf -> L:']);
  });
});

describe('EncryptedBrowser: the folder on screen', () => {
  it('is the one the path says after leaving the page inside a folder and coming back', async () => {
    await openSpace('Private');
    await openFolder('Holiday');
    expect(cards()).toEqual(['beach.txt']);
    leave();
    await visit();
    expect(buttons().some((b) => b.textContent === 'Holiday')).toBe(false);
    expect(cards()).toEqual(['Holiday', 'root-of-A.txt']);
    await pick('new.pdf');
    expect(uploads).toEqual(['new.pdf -> A:']);
  });

  it('is that one too when the folder left behind was still loading', async () => {
    await openSpace('Private');
    hold.add('list A:holiday');
    await openFolder('Holiday');
    leave();
    await visit();
    await answer('list A:holiday');
    expect(cards()).toEqual(['Holiday', 'root-of-A.txt']);
  });

  it('offers Try again when the page was left while its Space was opening, and it could not be listed', async () => {
    hold.add('open A');
    await openSpace('Private');
    leave();
    await visit();
    refuse.add('list A:');
    await answer('open A');
    expect(container!.querySelector('[data-testid="error-state"]')).not.toBeNull();
    refuse.clear();
    await press(buttons().find((b) => b.textContent === 'Try again'));
    expect(cards()).toEqual(['Holiday', 'root-of-A.txt']);
  });

  it('never shows the cards of the folder before it, however long its own take', async () => {
    await openSpace('Private');
    hold.add('list A:holiday').add('members A');
    await openFolder('Holiday');
    // Something else that ends meanwhile does not bring the old cards back.
    const other = useE2ee.getState().refreshMembers();
    await flush();
    await answer('members A');
    await other;
    await flush();
    expect(cards()).toEqual([]);
    expect(container!.textContent).not.toContain('This folder is empty');
    await answer('list A:holiday');
    expect(cards()).toEqual(['beach.txt']);
  });

  it('keeps its path and its files when another Space does not open', async () => {
    await openSpace('Private');
    await openFolder('Holiday');
    refuse.add('open T');
    await openSpace('Team');
    expect(container!.textContent).toContain('open T refused');
    expect(buttons().some((b) => b.textContent === 'Holiday')).toBe(true);
    expect(cards()).toEqual(['beach.txt']);
    await pick('new.pdf');
    expect(uploads).toEqual(['new.pdf -> A:holiday']);
  });

  it('is not replaced by the failure of a folder or member list asked for in another Space', async () => {
    hold.add('list A:');
    await openSpace('Private');
    await openSpace('Team');
    expect(cards()).toEqual(['root-of-T.txt']);
    await answer('list A:', 'fail');
    expect(container!.querySelector('[data-testid="error-state"]')).toBeNull();
    expect(cards()).toEqual(['root-of-T.txt']);

    hold.add('members A');
    await openSpace('Private');
    await openSpace('Team');
    await answer('members A', 'fail');
    await press(buttons().find((b) => b.textContent?.trim() === 'Members'));
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.querySelector('[data-testid="error-state"]')).toBeNull();
    expect(dialog.textContent).toContain('member-of-T@example.com');
  });

  it('is not taken for failed when an upload into it fails and an older list comes in after that', async () => {
    refuse.add('upload T');
    for (const older of ['list A:', 'members A']) {
      hold.add(older);
      await openSpace('Private');
      await openSpace('Team');
      await pick('new.pdf');
      expect(container!.textContent).toContain('upload T refused');
      await answer(older);
      expect(container!.querySelector('[data-testid="error-state"]')).toBeNull();
      expect(cards()).toEqual(['root-of-T.txt']);
    }
    await press(buttons().find((b) => b.textContent?.trim() === 'Members'));
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.querySelector('[data-testid="error-state"]')).toBeNull();
    expect(dialog.textContent).toContain('member-of-T@example.com');
  });

  it('keeps showing its files when it cannot be listed again after an upload', async () => {
    await openSpace('Private');
    refuse.add('list A:');
    await pick('new.pdf');
    expect(uploads).toEqual(['new.pdf -> A:']);
    expect(container!.textContent).toContain('list A: refused');
    expect(cards()).toEqual(['Holiday', 'root-of-A.txt']);
  });
});

describe('EncryptedBrowser: an upload that is still running', () => {
  /** The Upload button above the files, and the one an empty folder has. */
  const upload = () => buttons().find((b) => /^Upload(ing)?$/.test(b.textContent!.trim()))!;
  const shows = () => ({ says: upload().textContent!.trim(), disabled: upload().disabled });
  const RUNNING = { says: 'Uploading', disabled: true };
  const READY = { says: 'Upload', disabled: false };

  it('shows as running after leaving the page and coming back, with the files that are there already', async () => {
    await openSpace('Private');
    expect(shows()).toEqual(READY);
    hold.add('upload A');
    await pick('new.pdf');
    expect(shows()).toEqual(RUNNING);
    leave();
    await visit();
    expect(cards()).toEqual(['Holiday', 'root-of-A.txt']);
    expect(shows()).toEqual(RUNNING);
    await answer('upload A');
    expect(uploads).toEqual(['new.pdf -> A:']);
    expect(shows()).toEqual(READY);
  });

  it('and in every folder of its Space, wherever it goes to', async () => {
    await openSpace('Private');
    await openFolder('Holiday');
    hold.add('upload A');
    await pick('new.pdf');
    leave();
    await visit();
    // At the top of the Space now, one above where the file goes.
    expect(shows()).toEqual(RUNNING);
    await openFolder('Holiday');
    expect(cards()).toEqual(['beach.txt']);
    expect(shows()).toEqual(RUNNING);
    await answer('upload A');
    expect(uploads).toEqual(['new.pdf -> A:holiday']);
    expect(shows()).toEqual(READY);
  });

  it('does not stand in the way of an upload into another Space', async () => {
    await openSpace('Private');
    hold.add('upload A');
    await pick('for-A.pdf');
    await openSpace('Team');
    expect(shows()).toEqual(READY);
    await pick('for-T.pdf');
    expect(uploads).toEqual(['for-T.pdf -> T:']);
    expect(shows()).toEqual(READY);
    await openSpace('Private');
    expect(shows()).toEqual(RUNNING);
    await answer('upload A');
    expect(shows()).toEqual(READY);
  });

  it('nor does it end with a switch of the storage workspace', async () => {
    await openSpace('Private');
    hold.add('upload A');
    await pick('new.pdf');
    await switchTo('gw-2');
    await switchTo('gw-1');
    expect(shows()).toEqual(RUNNING);
    await answer('upload A');
    expect(shows()).toEqual(READY);
  });

  it('is over when it fails, also on another page', async () => {
    await openSpace('Private');
    hold.add('upload A');
    await pick('new.pdf');
    leave();
    await visit();
    await answer('upload A', 'fail');
    expect(shows()).toEqual(READY);
    await pick('again.pdf');
    expect(uploads).toEqual(['again.pdf -> A:']);
  });

  it('is over when the Vault is locked, and the one started after that is not taken for it', async () => {
    await openSpace('Private');
    hold.add('upload A');
    await pick('old.pdf');
    const old = waiting.get('upload A')!;
    leave();
    useE2ee.getState().lock();
    await useE2ee.getState().unlock('p');
    await visit();
    await openSpace('Private');
    expect(shows()).toEqual(READY);
    hold.add('upload A');
    await pick('new.pdf');
    expect(shows()).toEqual(RUNNING);
    old.fail();
    await flush();
    expect(shows()).toEqual(RUNNING);
    await answer('upload A');
    expect(shows()).toEqual(READY);
  });

  it('is not hidden behind "This folder is empty" in the folder it goes into, and its button starts no second one elsewhere', async () => {
    const empty = () => container!.textContent!.includes('This folder is empty');
    await openSpace('Tidy');
    await openFolder('One');
    expect(empty()).toBe(true);
    hold.add('upload E');
    await pick('new.pdf');
    leave();
    await visit();
    await openFolder('One');
    expect(empty()).toBe(false);
    await press(buttons().find((b) => b.textContent === 'Tidy' && !b.title));
    await openFolder('Two');
    // Nothing goes in here, so it is empty. But nothing else can be started yet.
    expect(empty()).toBe(true);
    expect(buttons().find((b) => b.textContent!.trim() === 'Upload files')!.disabled).toBe(true);
    await answer('upload E');
    expect(buttons().find((b) => b.textContent!.trim() === 'Upload files')!.disabled).toBe(false);
  });
});

describe('EncryptedBrowser: the members of a Space', () => {
  it('do not show the failure of the Space before it while its files are still loading', async () => {
    refuse.add('members A');
    await openSpace('Private');
    expect(container!.textContent).toContain('members A refused');
    hold.add('list T:');
    await openSpace('Team');
    await press(buttons().find((b) => b.textContent?.trim() === 'Members'));
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.querySelector('[data-testid="error-state"]')).toBeNull();
    await answer('list T:');
    expect(dialog.textContent).toContain('member-of-T@example.com');
  });
});

describe('EncryptedBrowser: files dropped on a Space', () => {
  it('go into it, also when another one is opened while they are read', async () => {
    await openSpace('Private');
    await openFolder('Holiday');
    let read!: () => void;
    const slow = { name: 'dropped.pdf', isFile: true, isDirectory: false, file: (done: (f: File) => void) => { read = () => done(picked('dropped.pdf')); } };
    const drop = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(drop, 'dataTransfer', { value: { items: [{ webkitGetAsEntry: () => slow }] } });
    await act(async () => { fileInput()!.dispatchEvent(drop); });
    await openSpace('Team');
    read();
    await flush();
    expect(uploads).toEqual(['dropped.pdf -> A:holiday']);
    // And the Space on screen is left as it was: listed, and ready.
    expect(cards()).toEqual(['root-of-T.txt']);
  });

  it('say what was left out: a folder is not walked, an unreadable file is named', async () => {
    const said = vi.spyOn(toast, 'error');
    await openSpace('Private');
    const gone = { name: 'gone.txt', isFile: true, isDirectory: false, file: (_done: unknown, fail: (e: Error) => void) => fail(new Error('NotReadable')) };
    const trip = { name: 'Trip', isFile: false, isDirectory: true, createReader: () => { throw new Error('walked'); } };
    const loose = { name: 'a.txt', isFile: true, isDirectory: false, file: (done: (f: File) => void) => done(picked('a.txt')) };
    const drop = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(drop, 'dataTransfer', { value: { items: [trip, gone, loose].map((e) => ({ webkitGetAsEntry: () => e })) } });
    await act(async () => { fileInput()!.dispatchEvent(drop); });
    await flush();
    expect(said.mock.calls.map(([title, more]) => [title, more])).toEqual([['1 file left out', 'gone.txt']]);
    expect(uploads[0]).toMatch(/^a\.txt -> A:/);
    said.mockRestore();
  });
});

describe('EncryptedBrowser: a new Space', () => {
  async function make(name: string) {
    await press(buttons().find((b) => b.getAttribute('title') === 'New Space'));
    const input = document.querySelector<HTMLInputElement>('#e2ee-ws-name')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, name);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await press(buttons().find((b) => b.textContent === 'Create'));
  }

  it('opens at its own root, with its own members', async () => {
    await openSpace('Private');
    await openFolder('Holiday');
    await make('Plans');
    const id = useE2ee.getState().activeWorkspaceId!;
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(cards()).toEqual([`root-of-${id}.txt`]);
    await pick('new.pdf');
    expect(uploads).toEqual([`new.pdf -> ${id}:`]);
    await press(buttons().find((b) => b.textContent?.trim() === 'Members'));
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain(`member-of-${id}@example.com`);
    expect(dialog.textContent).not.toContain('member-of-A@example.com');
  });

  it('is the one on screen, and is made only once, when it could not be attached to the storage workspace', async () => {
    await openSpace('Private');
    refuse.add('attach');
    await make('Plans');
    const made = useE2ee.getState().workspaces.filter((w) => w.name === 'Plans');
    // In no storage workspace yet: the first upload attaches it.
    expect(made).toEqual([{ id: open, name: 'Plans', selfFounded: true, shared: false, globalWorkspaceId: null, stub: false }]);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(useE2ee.getState().activeWorkspaceId).toBe(open);
    expect(cards()).toEqual([`root-of-${open}.txt`]);
    await pick('new.pdf');
    expect(uploads).toEqual([`new.pdf -> ${open}:`]);
  });
});
