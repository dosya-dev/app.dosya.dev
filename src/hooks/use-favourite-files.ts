/**
 * The member's favourite files in the active workspace, over the same
 * /api/favourites calls the Files page and the Files bar use. Changes are
 * announced with the `dosya:favourites-changed` event those two already
 * listen for, and heard back from them, so every star stays in step.
 */
import { useCallback, useEffect, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { LIBRARY_QUERY_ROOT } from '@/lib/library-request';
import { patiently } from '@/lib/request-limit';
import { useWorkspace } from '@/stores/workspace';

export const FAVOURITES_CHANGED_EVENT = 'dosya:favourites-changed';
const favouritesKey = (ws: string) => ['favourite-files', ws] as const;

async function fetchFavouriteIds(ws: string): Promise<string[]> {
  const data = await api<{ ok: boolean; files?: { file_id: string }[] }>(`/api/favourites?workspace_id=${encodeURIComponent(ws)}`);
  return (data.files ?? []).map((f) => f.file_id);
}

export function useFavouriteFiles() {
  const ws = useWorkspace((s) => s.activeId);
  const qc = useQueryClient();
  const query = useQuery({ queryKey: favouritesKey(ws), queryFn: () => fetchFavouriteIds(ws), enabled: !!ws });
  const ids = useMemo(() => new Set(query.data ?? []), [query.data]);

  useEffect(() => {
    const onChanged = () => { void qc.invalidateQueries({ queryKey: favouritesKey(ws) }); };
    window.addEventListener(FAVOURITES_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(FAVOURITES_CHANGED_EVENT, onChanged);
  }, [qc, ws]);

  const settle = useCallback(() => {
    // The event refreshes this list too (the listener above), the Files page and the Files bar.
    window.dispatchEvent(new Event(FAVOURITES_CHANGED_EVENT));
    // The Favourites chip is a library feed of its own.
    void qc.invalidateQueries({ queryKey: [LIBRARY_QUERY_ROOT, ws] });
  }, [qc, ws]);

  const add = useCallback(async (fileIds: string[]) => {
    const fresh = fileIds.filter((id) => !ids.has(id));
    const send = patiently();
    try {
      for (const id of fresh) {
        await send(() => api('/api/favourites', { method: 'POST', body: JSON.stringify({ file_id: id, workspace_id: ws }) }));
      }
    } finally {
      if (fresh.length > 0) settle();
    }
  }, [ids, ws, settle]);

  const toggle = useCallback(async (fileId: string) => {
    try {
      if (ids.has(fileId)) {
        await api(`/api/favourites?workspace_id=${encodeURIComponent(ws)}&file_id=${encodeURIComponent(fileId)}`, { method: 'DELETE' });
      } else {
        await api('/api/favourites', { method: 'POST', body: JSON.stringify({ file_id: fileId, workspace_id: ws }) });
      }
    } finally {
      settle();
    }
  }, [ids, ws, settle]);

  return { ids, add, toggle };
}
