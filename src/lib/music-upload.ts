/**
 * Uploads into a music album's own folder, and the bookkeeping after: each
 * song that lands is added to the album, in the order the member picked them,
 * and a chosen cover image is saved as the album's cover.
 *
 * Plain functions with no React so a dialog can close (and the page can move
 * on to the album) while the files are still on their way. The upload queue
 * (stores/uploads) is the only place a finished file's id shows up, so these
 * watch it.
 */
import type { QueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { musicQueryKey } from '@/hooks/use-music';
import { addItems, ensureMusicHomeFolder, listItems, reorderItems, updateMusicList } from '@/lib/music-api';
import { isAudio } from '@/lib/helpers';
import { t } from '@/lib/i18n';
import { patiently } from '@/lib/request-limit';
import { toast } from '@/lib/toast';
import { uploadFromPicker } from '@/lib/upload-drop';
import { useUploads } from '@/stores/uploads';
import type { UploadItem } from '@/lib/upload-types';

// `interrupted` is not here: a row the member retries (or resumes with its file) can still complete, and then the song
// is added. A row that is never retried ends when the member clears it from the upload list (finished() sees it gone).
const TERMINAL: ReadonlySet<UploadItem['status']> = new Set(['complete', 'error', 'canceled']);

/** The queue row each picked file became, matched by name and size in pick order (a rejected file still gets a row). */
function rowsFor(files: File[], fresh: UploadItem[]): Array<string | null> {
  const free = [...fresh];
  return files.map((f) => {
    const at = free.findIndex((i) => i.fileName === f.name && i.fileSize === f.size);
    if (at < 0) return null;
    return free.splice(at, 1)[0].id;
  });
}

/** Resolves once the row is finished: its new file id, or null when it failed, was canceled or was cleared away. */
function finished(rowId: string | null): Promise<string | null> {
  if (!rowId) return Promise.resolve(null);
  return new Promise((resolve) => {
    const check = (items: UploadItem[]): boolean => {
      const row = items.find((i) => i.id === rowId);
      if (!row) { resolve(null); return true; }
      if (!TERMINAL.has(row.status)) return false;
      resolve(row.status === 'complete' ? (row.fileId ?? null) : null);
      return true;
    };
    if (check(useUploads.getState().items)) return;
    const off = useUploads.subscribe((s) => { if (check(s.items)) off(); });
  });
}

/**
 * Queues `files` into `folderId` and resolves with each one's new file id
 * (null for one that failed), in pick order. `onReady` is called with each id
 * as soon as it and every file picked before it are done, so the caller always
 * sees them in pick order even when a later file finishes first.
 */
export async function uploadToFolder(
  files: File[],
  workspaceId: string,
  folderId: string | null,
  onReady?: (fileId: string, index: number) => Promise<void> | void,
): Promise<Array<string | null>> {
  if (files.length === 0) return [];
  const before = new Set(useUploads.getState().items.map((i) => i.id));
  await uploadFromPicker(files, { workspace_id: workspaceId, folder_id: folderId });
  const rows = rowsFor(files, useUploads.getState().items.filter((i) => !before.has(i.id)));
  const waits = rows.map(finished);
  const ids: Array<string | null> = [];
  for (let i = 0; i < waits.length; i++) {
    const id = await waits[i];
    ids.push(id);
    if (id && onReady) await onReady(id, i);
  }
  return ids;
}

/** Songs land in the album as they finish, in pick order. Resolves with the ids that were added. */
export async function uploadSongsToAlbum(args: {
  workspaceId: string; listId: string; folderId: string; files: File[]; qc?: QueryClient;
}): Promise<Array<string | null>> {
  const { workspaceId, listId, folderId, files, qc } = args;
  const refresh = () => { void qc?.invalidateQueries({ queryKey: musicQueryKey(workspaceId) }); };
  const send = patiently();
  try {
    return await uploadToFolder(files, workspaceId, folderId, async (id) => {
      await send(() => addItems(workspaceId, listId, [id]));
      refresh();
    });
  } finally {
    refresh();
  }
}

/** The top-level folder the Music getting-started screen uploads into. One fixed name in every language, so a workspace never gets one per language. */
export const MUSIC_FOLDER_NAME = 'Music';

/**
 * The id of the top-level "Music" folder, made if it is not there yet. POST /api/folders finds a folder of that
 * name before it makes one, so this never doubles it; a member confined to one folder gets it inside theirs. Null when
 * it could not be made (no create-folders permission, a lock, the network): the caller then uploads where it would anyway.
 */
export async function ensureMusicFolder(workspaceId: string): Promise<string | null> {
  try {
    const res = await api<{ ok: boolean; folder?: { id: string } }>('/api/folders', {
      method: 'POST',
      body: JSON.stringify({ workspace_id: workspaceId, parent_id: null, name: MUSIC_FOLDER_NAME }),
    });
    return res.ok && res.folder?.id ? res.folder.id : null;
  } catch {
    return null;
  }
}

/** Keeps only the audio files, and says so when some were left out. */
export function audioFilesOnly(files: File[]): File[] {
  const audio = files.filter((f) => isAudio(f.name));
  if (audio.length < files.length) toast.error(t('music.error.onlyAudioFiles'));
  return audio;
}

/** The one path for "upload songs into this album": audio only, into its folder, each added as it lands. */
export async function uploadAudioToAlbum(args: { workspaceId: string; listId: string; files: File[]; qc?: QueryClient }): Promise<Array<string | null>> {
  const audio = audioFilesOnly(args.files);
  if (audio.length === 0) return [];
  try {
    const folderId = await ensureMusicHomeFolder(args.workspaceId, args.listId);
    const ids = await uploadSongsToAlbum({ ...args, folderId, files: audio });
    if (ids.some((id) => !id)) toast.error(t('music.status.someUploadsFailed'));
    return ids;
  } catch {
    toast.error(t('common.error.somethingWentWrong'));
    return [];
  }
}

/** Uploads one image and saves it as the album's cover. Resolves with the file id; null (and a toast) when the upload failed. */
export async function uploadAlbumCover(args: {
  workspaceId: string; listId: string; folderId: string; file: File; qc?: QueryClient;
}): Promise<string | null> {
  const { workspaceId, listId, folderId, file, qc } = args;
  const [id] = await uploadToFolder([file], workspaceId, folderId);
  if (!id) {
    toast.error(t('music.status.coverUploadFailed'));
    return null;
  }
  await updateMusicList(workspaceId, listId, { cover_file_id: id });
  void qc?.invalidateQueries({ queryKey: musicQueryKey(workspaceId) });
  return id;
}

/**
 * Puts the album's songs in `desired` order. Only songs the album really holds
 * are named (the live set is read first), and any it holds that `desired` does
 * not name stay after them, so the reorder always matches the list exactly.
 */
export async function orderAlbum(workspaceId: string, listId: string, desired: string[], qc?: QueryClient): Promise<void> {
  const { items } = await listItems(workspaceId, listId);
  const current = items.map((i) => i.file_id);
  const present = new Set(current);
  const want = desired.filter((id, i) => present.has(id) && desired.indexOf(id) === i);
  const rest = current.filter((id) => !want.includes(id));
  const order = [...want, ...rest];
  if (order.join() !== current.join()) await reorderItems(workspaceId, listId, order);
  void qc?.invalidateQueries({ queryKey: musicQueryKey(workspaceId) });
}
