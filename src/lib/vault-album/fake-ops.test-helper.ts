/** An in-memory Space for the Vault album tests: folders of entries with bytes, and a log of every call. */
import { StaleWriteError, type VaultFileOps, type VaultFolderEntry } from './store.generated';

interface Item { entry: VaultFolderEntry; bytes: Uint8Array }

export interface FakeSpace extends VaultFileOps {
  folders: Map<string, Map<string, Item>>;
  calls: { op: string; folderId: string; id?: string; name?: string }[];
  writable: boolean;
  addFile(folderId: string, name: string, bytes?: Uint8Array, timestamp?: number): string;
  addFolder(parentId: string, id: string, name: string): void;
}

let refSeq = 0;
const newRef = () => (++refSeq).toString(16).padStart(64, '0');

export function fakeSpace(me = 'u1'): FakeSpace {
  const folders = new Map<string, Map<string, Item>>();
  const calls: FakeSpace['calls'] = [];
  let seq = 0;
  const folder = (id: string) => {
    let f = folders.get(id);
    if (!f) { f = new Map(); folders.set(id, f); }
    return f;
  };
  const space: FakeSpace = {
    folders,
    calls,
    writable: true,
    addFile(folderId, name, bytes = new Uint8Array([1]), timestamp = 1_700_000_000_000) {
      const id = `f${++seq}`;
      folder(folderId).set(id, { entry: { id, name, kind: 'file', contentRef: newRef(), timestamp }, bytes });
      return id;
    },
    addFolder(parentId, id, name) {
      folder(parentId).set(id, { entry: { id, name, kind: 'folder', contentRef: '', timestamp: 1 }, bytes: new Uint8Array() });
      folder(id);
    },
    async list(folderId) {
      calls.push({ op: 'list', folderId });
      return [...(folders.get(folderId)?.values() ?? [])].map((i) => ({ ...i.entry }));
    },
    async ensureFolder(parentId, folderId, name) {
      calls.push({ op: 'ensureFolder', folderId, id: folderId, name });
      if (!folder(parentId).has(folderId)) space.addFolder(parentId, folderId, name);
    },
    async upload(folderId, name, bytes) {
      calls.push({ op: 'upload', folderId, name });
      const id = `e${++seq}`;
      folder(folderId).set(id, { entry: { id, name, kind: 'file', contentRef: newRef(), timestamp: Date.now() }, bytes: bytes.slice() });
      return id;
    },
    async update(folderId, entryId, bytes, expectRef) {
      calls.push({ op: 'update', folderId, id: entryId });
      const item = folders.get(folderId)?.get(entryId);
      if (!item || item.entry.contentRef !== expectRef) throw new StaleWriteError();
      item.bytes = bytes.slice();
      item.entry = { ...item.entry, contentRef: newRef() };
    },
    async download(folderId, entryId) {
      calls.push({ op: 'download', folderId, id: entryId });
      const item = folders.get(folderId)?.get(entryId);
      if (!item) throw new Error('missing');
      return item.bytes.slice();
    },
    async remove(folderId, entryId) {
      calls.push({ op: 'remove', folderId, id: entryId });
      folders.get(folderId)?.delete(entryId);
    },
    canWrite: () => space.writable,
    me: () => me,
  };
  return space;
}
