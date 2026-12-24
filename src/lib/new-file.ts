/**
 * Creates a blank file from the files page's "New" menu.
 *
 * One PUT, the same the text editor's save makes, but WITHOUT `file_id`: this
 * is a new file, and the 201 body carries its id so the caller can open it
 * straight away. The shared upload runner is not used because it never hands
 * the id back.
 *
 * The upload API quietly turns a same-name upload into a new version of the
 * existing file. A "new" file must never do that, so the folder is asked for
 * the name first (`q` narrows to this folder only, as a substring match, so
 * the answer is filtered to exact, case-insensitive hits on files AND
 * folders). That answer can miss a file, one made a moment later or one hidden
 * from this person, so the upload itself insists on a new file too.
 */
import { api, apiErrorBody } from '@/api/client';
import { blankFileBlob, nameTaken, NEW_FILE_SPECS, type NewFileKind } from '@/lib/blank-files';
import { t } from '@/lib/i18n';
import { isNameConflict } from '@/lib/name-conflict';

export interface CreateBlankFileInput {
  workspaceId: string;
  /** null = workspace root. */
  folderId: string | null;
  /** Already normalised (extension right) and validated. */
  name: string;
  kind: NewFileKind;
  /** Unlock token of a full_lock folder being browsed, as the listing sends it. */
  unlockToken?: string | null;
}

export type CreateBlankFileResult =
  | { ok: true; fileId: string; name: string }
  | { ok: false; conflict: true }
  | { ok: false; conflict?: false; error: string };

/** Whether the folder already holds a file or folder called `name`, per the API. */
export async function folderHasName(input: Pick<CreateBlankFileInput, 'workspaceId' | 'folderId' | 'name' | 'unlockToken'>): Promise<boolean> {
  const params = new URLSearchParams({ workspace_id: input.workspaceId, q: input.name, per_page: '500' });
  if (input.folderId) {
    params.set('folder_id', input.folderId);
    if (input.unlockToken) params.set('ut', input.unlockToken);
  }
  const res = await api<{ ok: boolean; files?: { name: string }[]; folders?: { name: string }[] }>(`/api/files?${params}`);
  return nameTaken(input.name, [...(res.files ?? []), ...(res.folders ?? [])]);
}

export async function createBlankFile(input: CreateBlankFileInput): Promise<CreateBlankFileResult> {
  if (await folderHasName(input)) return { ok: false, conflict: true };

  const query = new URLSearchParams({ workspace_id: input.workspaceId, file_name: input.name, expected_version: '0' });
  if (input.folderId) query.set('folder_id', input.folderId);
  let file: { id: string; name?: string } | undefined;
  try {
    ({ file } = await api<{ file?: { id: string; name?: string } }>(`/api/upload/file?${query}`, {
      method: 'PUT',
      headers: { 'Content-Type': NEW_FILE_SPECS[input.kind].mimeType },
      body: blankFileBlob(input.kind),
    }));
  } catch (err) {
    if (isNameConflict(apiErrorBody(err))) return { ok: false, conflict: true };
    throw err;
  }
  if (!file?.id) return { ok: false, error: t('files.error.couldNotCreateTheFile') };
  return { ok: true, fileId: file.id, name: file.name ?? input.name };
}
