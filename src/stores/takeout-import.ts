import { create } from 'zustand';
import { api, ApiError, apiErrorMessage } from '@/api/client';
import { t } from '@/lib/i18n';
import { buildPlan, type Archive, type Plan } from '@/lib/takeout/plan';
import { RateMeter } from '@/lib/takeout/rate';
import { browserStorage, destinationsOnRecord, dropStaleRecords } from '@/lib/takeout/record';
import { newSession, TakeoutRun, type Deps, type Earlier, type Progress, type Reason } from '@/lib/takeout/runner';
import { uploadBlob, UploadError, UploadLine } from '@/lib/takeout/upload';
import { entryBlob, fileReader, readZipDirectory, ZipError, type ZipEntry, type ZipErrorCode } from '@/lib/takeout/zip';

/**
 * The Google Takeout import on /integrations/google-takeout.
 *
 * Module-level on purpose: the File handles live only in this tab, and
 * keeping them here (not in the page) lets an import keep running while the
 * user looks at other pages of the app.
 */

export interface ChosenArchive {
  file: File;
  status: 'reading' | 'ok' | 'error';
  error?: ZipErrorCode;
  entries?: ZipEntry[];
}

export type Phase = 'pick' | 'ready' | 'running' | 'paused' | 'stopped' | 'done';

interface Destination {
  id: string | null;
  name: string;
  /** The destination of an earlier import that has been moved into this one since (RunOptions). */
  recordOf?: string | null;
}

const TOP_LEVEL: Destination = { id: null, name: '' };

interface TakeoutState {
  archives: ChosenArchive[];
  applyDates: boolean;
  dedupeAlbums: boolean;
  /** Import the files an earlier import brought in as well. */
  again: boolean;
  dest: Destination;
  /** The person picked `dest`. Otherwise it is the top level, or a suggestion of lookUp. */
  destPicked: boolean;
  /** Where `dest` is, and where an import goes on whichever workspace is open by then. */
  workspaceId: string | null;
  plan: Plan | null;
  /** What earlier imports into `dest` did for the plan; null when there is no record of one. */
  earlier: Earlier | null;
  /** That is being looked up. */
  checking: boolean;
  phase: Phase;
  progress: Progress | null;
  /** Upload speed in bytes per second while running; null until measured. */
  bps: number | null;
  stoppedBecause: Reason | null;
  /** The Google Takeout folder, once a run has finished, for "Open folder". */
  rootFolderId: string | null;
  addFiles: (files: File[]) => void;
  removeArchive: (index: number) => void;
  setOption: (key: 'applyDates' | 'dedupeAlbums' | 'again', value: boolean) => void;
  /** The person picks a folder of this workspace. */
  setDest: (id: string | null, name: string, workspaceId: string) => void;
  /** Finds out what an earlier import brought in, for the page to say before anything is uploaded. */
  lookUp: (workspaceId: string) => Promise<void>;
  /** Starts the import. Goes on with it after a pause, and repeats it for the files that were left out once `again` is set. */
  start: (workspaceId: string) => Promise<void>;
  pause: () => void;
  reset: () => void;
}

let current: TakeoutRun | null = null;
/** What came in since the zips were chosen, over every pause. */
let session = newSession();
/** Counts the look-ups, so that a slow answer never replaces that of a later one. */
let lookUps = 0;

const readyArchives = (archives: ChosenArchive[]): Archive[] =>
  archives.filter((a) => a.status === 'ok').map((a) => ({ file: a.file, entries: a.entries! }));

function replan(s: Pick<TakeoutState, 'archives' | 'dedupeAlbums'>): Plan | null {
  const ready = readyArchives(s.archives);
  return ready.length ? buildPlan(ready, { dedupeAlbums: s.dedupeAlbums }) : null;
}

/** A folder; null when it was deleted or is in the trash, undefined when there is no telling. An import waits for this, so not for long. */
async function askFolder(id: string): Promise<{ name: string; parent_id: string | null } | null | undefined> {
  try {
    const { folder } = await api<{ folder: { name: string; parent_id: string | null; is_deleted?: number } }>(`/api/folders/${id}`, { signal: AbortSignal.timeout?.(10_000) });
    return folder.is_deleted ? null : folder;
  } catch (err) {
    return err instanceof ApiError && err.status === 404 ? null : undefined;
  }
}

function realDeps(workspaceId: string): Deps {
  const line = new UploadLine();
  return {
    readEntry: entryBlob,
    async ensureFolder(path, parentId) {
      // A multi-segment name creates the missing folders and reuses the ones
      // that exist, so a resumed import lands in the same folders.
      const res = await api<{ ok: boolean; error?: string; folder?: { id: string } }>('/api/folders', {
        method: 'POST', body: JSON.stringify({ workspace_id: workspaceId, parent_id: parentId, name: path }),
      }).catch((err) => {
        // Worded for the page, and with the status the run decides by.
        throw new UploadError(apiErrorMessage(err), err instanceof ApiError ? err.status : 0);
      });
      if (!res.ok || !res.folder?.id) throw new Error(res.error ?? t('common.error.couldNotCreateFolder'));
      return res.folder.id;
    },
    upload: (blob, target) => uploadBlob(blob, { workspaceId, ...target }, line),
    async postMeta(items) {
      await api('/api/files/takeout-metadata', { method: 'POST', body: JSON.stringify({ workspace_id: workspaceId, items }) });
    },
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    folderGone: async (id) => (await askFolder(id)) === null,
    storage: browserStorage,
  };
}

const onBeforeUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); };

export const useTakeoutImport = create<TakeoutState>((set, get) => ({
  archives: [],
  applyDates: true,
  dedupeAlbums: true,
  again: false,
  dest: TOP_LEVEL,
  destPicked: false,
  workspaceId: null,
  plan: null,
  earlier: null,
  checking: false,
  phase: 'pick',
  progress: null,
  bps: null,
  stoppedBecause: null,
  rootFolderId: null,

  addFiles(files) {
    const { archives } = get();
    const known = new Set(archives.map((a) => `${a.file.name}|${a.file.size}`));
    const fresh = files.filter((f) => !known.has(`${f.name}|${f.size}`));
    if (fresh.length === 0) return;
    set({ archives: [...archives, ...fresh.map((file) => ({ file, status: 'reading' as const }))].sort((a, b) => a.file.name.localeCompare(b.file.name)), phase: 'ready' });
    fresh.forEach(async (file) => {
      let patch: Partial<ChosenArchive>;
      try {
        patch = { status: 'ok', entries: await readZipDirectory(fileReader(file), file.size) };
      } catch (err) {
        patch = { status: 'error', error: err instanceof ZipError ? err.code : 'damaged' };
      }
      set((s) => {
        const next = s.archives.map((a) => (a.file === file ? { ...a, ...patch } : a));
        return { archives: next, plan: replan({ archives: next, dedupeAlbums: s.dedupeAlbums }) };
      });
    });
  },

  removeArchive(index) {
    const s = get();
    const archives = s.archives.filter((_, i) => i !== index);
    const plan = replan({ archives, dedupeAlbums: s.dedupeAlbums });
    set({ archives, plan, phase: archives.length ? s.phase : 'pick' });
    if (plan) return;
    // What an earlier import did for the zips goes with the last of them.
    lookUps++;
    set({ again: false, earlier: null, checking: false });
  },

  setOption(key, value) {
    set((s) => {
      const next = { ...s, [key]: value };
      return { [key]: value, plan: key === 'dedupeAlbums' ? replan(next) : s.plan } as Partial<TakeoutState>;
    });
  },

  setDest(id, name, workspaceId) {
    set({ dest: { id, name }, destPicked: true, workspaceId, earlier: null });
    void get().lookUp(workspaceId);
  },

  async lookUp(workspaceId) {
    const { plan, archives, applyDates, phase, workspaceId: last } = get();
    if (!plan || phase !== 'ready') return;
    const lookUp = ++lookUps;
    // A folder of the workspace that was open before is none of this one's.
    if (last !== null && last !== workspaceId) set({ dest: TOP_LEVEL, destPicked: false, earlier: null });
    const picked = get().destPicked;
    let dest = picked ? get().dest : TOP_LEVEL;
    const onRecord = destinationsOnRecord(workspaceId);
    if (onRecord.length === 0) return set({ workspaceId, dest, earlier: null, checking: false });
    set({ workspaceId, checking: true });

    // Never started: they only tell what they would leave out.
    const into = ({ id, recordOf }: Destination) => (
      new TakeoutRun(readyArchives(archives), plan, { workspaceId, destFolderId: id, recordOf, applyDates }, realDeps(workspaceId))
    );
    const asked = dest;
    let run = into(asked);
    await run.check();
    // The folder these files went to before is the one to go on with, and a page
    // that was loaded anew has forgotten it. People move that folder as well: the
    // rest is to join it where it is now.
    for (const recordOf of onRecord) {
      const other = into({ ...asked, recordOf });
      const hasMore = () => other.earlier.files > run.earlier.files;
      // A few files in a folder that another export went to say nothing: a small one can be in both.
      const suits = () => !picked && (other.goesOn || other.earlier.files * 2 >= plan.items.length);
      if (!hasMore()) continue;
      const imported = await other.openFolder();
      const now = imported && await askFolder(imported);
      const id = now ? now.parent_id : recordOf;
      if (id !== asked.id && !suits()) continue;
      await other.check();
      if (!hasMore() || (id !== asked.id && !suits())) continue;
      const folder = id === asked.id ? asked : id && await askFolder(id);
      if (folder) [run, dest] = [other, { id, name: folder.name, recordOf: id === recordOf ? undefined : recordOf }];
    }
    if (lookUp === lookUps) set({ dest, earlier: run.earlier, checking: false });
  },

  async start(workspaceId) {
    const s = get();
    if (!s.plan || current) return;
    // Going on with an import, it is still the one that was started.
    const goesOn = s.phase !== 'ready';
    if (!goesOn) session = newSession();
    const into = goesOn ? s.workspaceId ?? workspaceId : workspaceId;
    const meter = new RateMeter();
    const run = new TakeoutRun(
      readyArchives(s.archives), s.plan,
      { workspaceId: into, destFolderId: s.dest.id, recordOf: s.dest.recordOf, applyDates: s.applyDates, again: s.again, session },
      realDeps(into),
      (p) => {
        meter.add(Date.now(), p.doneBytes);
        set({ progress: { ...p, failures: [...p.failures] }, bps: meter.bps() });
      },
    );
    current = run;
    lookUps++;
    meter.add(Date.now(), run.progress.doneBytes);
    set({
      phase: 'running', progress: { ...run.progress }, bps: null, stoppedBecause: null, workspaceId: into, checking: false,
      // With files in it, a suggested folder is where the next export goes too.
      destPicked: s.destPicked || s.dest.id !== null,
    });
    window.addEventListener('beforeunload', onBeforeUnload);
    try {
      const outcome = await run.run();
      if (outcome === 'done') set({ rootFolderId: await run.openFolder() });
      set({
        phase: outcome === 'done' ? 'done' : outcome,
        progress: { ...run.progress, failures: [...run.progress.failures] },
        earlier: run.earlier,
        bps: null,
        stoppedBecause: run.stoppedBecause,
      });
    } finally {
      current = null;
      window.removeEventListener('beforeunload', onBeforeUnload);
    }
  },

  pause() { current?.pause(); },

  reset() {
    if (current) return;
    lookUps++;
    set({ archives: [], plan: null, phase: 'pick', progress: null, bps: null, stoppedBecause: null, rootFolderId: null, again: false, earlier: null, checking: false });
  },
}));

dropStaleRecords();
