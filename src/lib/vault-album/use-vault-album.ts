/**
 * React hooks over the open Space's album store (B3). Every query is keyed
 * `['vault-album', spaceId, …]`, lives only in the in-memory query cache
 * (the app persists no query), and is dropped when the Space changes or the
 * Vault locks. All of it is off unless Album in Vault is on for the Space.
 */
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { create } from 'zustand';
import { useE2ee } from '@/stores/e2ee';
import { useSession } from '@/stores/session';
import { useAlbumVaultEnabled } from '@/hooks/use-album-vault-enabled';
import { deviceTrips, type DeviceTrip } from '@/lib/places-core.generated';
import type { AlbumOp, PhotoIndexEntry, VaultAlbum, VaultAlbumLayout } from './format.generated';
import { onVaultSpaceClosed, vaultAlbumContext, type VaultAlbumContext } from './context';
import { acquireThumbUrl, clearThumbUrls } from './thumb-urls';
import { loadPlaceIndex } from './places';
import { runBackfill } from './backfill';

export const VAULT_ALBUM_ROOT = 'vault-album';
export const BACKFILL_LIMIT = 1000;
export const BACKFILL_BATCH = 50;

/** Shorter-lived than the app default: decrypted data should not linger in memory. */
const QUERY_OPTS = { staleTime: 60_000, gcTime: 120_000, refetchOnWindowFocus: false, retry: 1 } as const;

/** The open Space's store when Album in Vault is on for it, else null. */
export function useVaultAlbumContext(): VaultAlbumContext | null {
  const spaceId = useE2ee((s) => (s.status === 'unlocked' ? s.activeWorkspaceId : null));
  const engine = useE2ee((s) => s.engine);
  const me = useSession((s) => s.user?.id ?? '');
  const enabled = useAlbumVaultEnabled();
  const qc = useQueryClient();
  useEffect(() => onVaultSpaceClosed(() => qc.removeQueries({ queryKey: [VAULT_ALBUM_ROOT] })), [qc]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => (enabled && spaceId ? vaultAlbumContext() : null), [enabled, spaceId, engine, me]);
}

/** Whether this member can change albums in the open Space (false for a legacy unconfirmed key). */
export function useVaultCanWrite(): boolean {
  const ctx = useVaultAlbumContext();
  return !!ctx && ctx.ops.canWrite();
}

export function useVaultIndex() {
  const ctx = useVaultAlbumContext();
  return useQuery<PhotoIndexEntry[]>({
    queryKey: [VAULT_ALBUM_ROOT, ctx?.spaceId ?? null, 'index'],
    queryFn: () => ctx!.store.readIndex(),
    enabled: !!ctx,
    ...QUERY_OPTS,
  });
}

export function useVaultAlbums() {
  const ctx = useVaultAlbumContext();
  return useQuery<VaultAlbum[]>({
    queryKey: [VAULT_ALBUM_ROOT, ctx?.spaceId ?? null, 'albums'],
    queryFn: () => ctx!.store.listAlbums(),
    enabled: !!ctx,
    ...QUERY_OPTS,
  });
}

export function useVaultAlbum(id: string | null) {
  const ctx = useVaultAlbumContext();
  return useQuery<VaultAlbum | null>({
    queryKey: [VAULT_ALBUM_ROOT, ctx?.spaceId ?? null, 'album', id],
    queryFn: () => ctx!.store.getAlbum(id!),
    enabled: !!ctx && !!id,
    ...QUERY_OPTS,
  });
}

/** A thumbnail as a `blob:` URL (null while loading, when missing, or for `name` null). */
export function useVaultThumbUrl(name: string | null): string | null {
  const ctx = useVaultAlbumContext();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    setUrl(null);
    if (!ctx || !name) return;
    let alive = true;
    const held = acquireThumbUrl(ctx.spaceId, name, () => ctx.store.readThumb(name));
    void held.url.then((u) => {
      if (alive) setUrl(u);
    });
    return () => {
      alive = false;
      held.release();
    };
  }, [ctx, name]);
  return url;
}

/**
 * Trips worked out on this device from the photos' coordinates. The city list
 * is fetched only when some photo has coordinates, and coordinates never leave
 * the device.
 */
export function useVaultTrips() {
  const ctx = useVaultAlbumContext();
  const index = useVaultIndex();
  const items = useMemo(
    () =>
      (index.data ?? [])
        .filter((e) => typeof e.lat === 'number' && typeof e.lng === 'number')
        .map((e) => ({ id: e.fileId, taken_at: e.taken_at, lat: e.lat!, lng: e.lng! })),
    [index.data],
  );
  return useQuery<DeviceTrip[]>({
    queryKey: [VAULT_ALBUM_ROOT, ctx?.spaceId ?? null, 'trips', index.dataUpdatedAt],
    queryFn: async () => (items.length === 0 ? [] : deviceTrips(items, await loadPlaceIndex())),
    enabled: !!ctx && index.isSuccess,
    ...QUERY_OPTS,
  });
}

function invalidateAlbums(qc: QueryClient, spaceId: string) {
  // Albums only: re-reading the photo index for a caption would download every shard again.
  return qc.invalidateQueries({
    predicate: (q) => q.queryKey[0] === VAULT_ALBUM_ROOT && q.queryKey[1] === spaceId && (q.queryKey[2] === 'albums' || q.queryKey[2] === 'album'),
  });
}

function need(ctx: VaultAlbumContext | null): VaultAlbumContext {
  if (!ctx) throw new Error('vault album: no open Space');
  return ctx;
}

export function useVaultAlbumMutations() {
  const ctx = useVaultAlbumContext();
  const qc = useQueryClient();
  const createAlbum = useMutation({
    mutationFn: (i: { title: string; layout: VaultAlbumLayout; items?: string[] }) => need(ctx).store.createAlbum(i),
    onSuccess: () => (ctx ? invalidateAlbums(qc, ctx.spaceId) : undefined),
  });
  const mutateAlbum = useMutation({
    mutationFn: (v: { id: string; op: AlbumOp }) => need(ctx).store.mutateAlbum(v.id, v.op),
    onSuccess: (album) => {
      if (!ctx) return;
      qc.setQueryData([VAULT_ALBUM_ROOT, ctx.spaceId, 'album', album.id], album);
      return invalidateAlbums(qc, ctx.spaceId);
    },
  });
  const deleteAlbum = useMutation({
    mutationFn: (id: string) => need(ctx).store.deleteAlbum(id),
    onSuccess: () => (ctx ? invalidateAlbums(qc, ctx.spaceId) : undefined),
  });
  return { createAlbum, mutateAlbum, deleteAlbum };
}

// ── backfill ──

interface BackfillState {
  spaceId: string | null;
  running: boolean;
  done: number;
  total: number;
}

const useBackfillState = create<BackfillState>(() => ({ spaceId: null, running: false, done: 0, total: 0 }));
let startedFor: VaultAlbumContext | null = null;
/** The Space open whose backfill ran to its end: never started again for it. */
let finishedFor: VaultAlbumContext | null = null;
let backfillAbort: AbortController | null = null;

/**
 * Stop the backfill and revoke every thumbnail URL (the Vault browser
 * unmounting). A backfill cut short this way may start again when Photos or
 * Albums of the same Space open is shown; one that finished does not.
 */
export function stopVaultAlbum(): void {
  backfillAbort?.abort();
  backfillAbort = null;
  startedFor = null;
  useBackfillState.setState({ spaceId: null, running: false, done: 0, total: 0 });
  clearThumbUrls();
}

onVaultSpaceClosed(stopVaultAlbum);

/**
 * Starts the backfill once per Space open (writers only) and reports its
 * progress. Mounted by the Photos and Albums views only: opening a Space in
 * Files costs no walk and no downloads.
 */
export function useVaultBackfill(): { running: boolean; done: number; total: number } {
  const ctx = useVaultAlbumContext();
  const qc = useQueryClient();
  useEffect(() => {
    if (!ctx || startedFor === ctx || finishedFor === ctx || !ctx.ops.canWrite()) return;
    startedFor = ctx;
    backfillAbort?.abort();
    const ac = new AbortController();
    backfillAbort = ac;
    const spaceId = ctx.spaceId;
    const indexKey = [VAULT_ALBUM_ROOT, spaceId, 'index'];
    useBackfillState.setState({ spaceId, running: true, done: 0, total: 0 });
    runBackfill(ctx.store, ctx.ops, {
      limit: BACKFILL_LIMIT,
      batch: BACKFILL_BATCH,
      signal: ac.signal,
      onProgress: (done, total) => {
        if (ac.signal.aborted) return;
        useBackfillState.setState({ done, total });
        // A committed batch shows up in the grid without waiting for the end.
        if (done > 0 && done % BACKFILL_BATCH === 0) void qc.invalidateQueries({ queryKey: indexKey });
      },
    })
      .catch(() => {
        // The grid shows what is indexed; the next Space open tries again.
      })
      .finally(() => {
        if (ac.signal.aborted) return;
        finishedFor = ctx;
        useBackfillState.setState({ running: false });
        void qc.invalidateQueries({ queryKey: indexKey });
      });
  }, [ctx, qc]);
  return useVaultBackfillProgress();
}

/** The backfill's progress for the open Space, without starting it. */
export function useVaultBackfillProgress(): { running: boolean; done: number; total: number } {
  const ctx = useVaultAlbumContext();
  const s = useBackfillState();
  if (!ctx || s.spaceId !== ctx.spaceId) return { running: false, done: 0, total: 0 };
  return { running: s.running, done: s.done, total: s.total };
}

/** Test seam: set the progress shown for a Space. */
export function __setBackfillProgress(p: BackfillState): void {
  useBackfillState.setState(p);
}
