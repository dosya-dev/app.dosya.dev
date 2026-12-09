/**
 * Album share links and their comments, cached. Glue only - the calls live in
 * @/lib/album-api.
 *
 * Keys: ['album-links', ws, albumId] is the album's links (with their counts),
 * ['album-link-comments', ws, albumId, linkId] one link's comments. Every
 * write invalidates both for the album, because a reply, a delete or a block
 * changes the counts and a revoke stops the thread taking writes.
 */
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useWorkspace } from '@/stores/workspace';
import {
  createAlbumLink, deleteLinkComment, listAlbumLinks, listLinkComments, replyLinkComment, revokeAlbumLink, setVisitorBlocked, updateAlbumLink,
  type AlbumLinkOptions, type LinkComment,
} from '@/lib/album-api';

export const albumLinksQueryKey = (ws: string, albumId: string) => ['album-links', ws, albumId] as const;
export const albumLinkCommentsQueryKey = (ws: string, albumId: string, linkId: string) => ['album-link-comments', ws, albumId, linkId] as const;

function useWs(): string {
  return useWorkspace((s) => s.activeId);
}

function useInvalidateLinks(albumId: string) {
  const qc = useQueryClient();
  const ws = useWs();
  return () => Promise.all([
    qc.invalidateQueries({ queryKey: albumLinksQueryKey(ws, albumId) }),
    qc.invalidateQueries({ queryKey: ['album-link-comments', ws, albumId] }),
  ]);
}

/** The album's links; `albumId` null (links off, or no album yet) asks nothing. */
export function useAlbumLinks(albumId: string | null) {
  const ws = useWs();
  return useQuery({ queryKey: albumLinksQueryKey(ws, albumId ?? ''), queryFn: () => listAlbumLinks(ws, albumId!), enabled: !!ws && !!albumId });
}

/**
 * One link's comments, paged from the newest back (the server pages newest
 * first with a `before` cursor). `comments` is the loaded window oldest
 * first (chat order: the newest at the bottom); `fetchNextPage` loads OLDER
 * comments ("Load older" at the top), as long as `hasNextPage`.
 */
export function useLinkComments(albumId: string, linkId: string | null) {
  const ws = useWs();
  const q = useInfiniteQuery({
    queryKey: albumLinkCommentsQueryKey(ws, albumId, linkId ?? ''),
    enabled: !!ws && !!linkId,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => listLinkComments(ws, albumId, linkId!, { fileId: 'any', before: pageParam }),
    getNextPageParam: (last) => last.older_cursor ?? undefined,
  });
  const comments: LinkComment[] = (q.data?.pages ?? []).flatMap((p) => p.comments).reverse();
  return { ...q, comments };
}

export function useCreateAlbumLink(albumId: string) {
  const ws = useWs();
  const invalidate = useInvalidateLinks(albumId);
  return useMutation({ mutationFn: (opts: AlbumLinkOptions) => createAlbumLink(ws, albumId, opts), onSettled: invalidate });
}

export function useUpdateAlbumLink(albumId: string) {
  const ws = useWs();
  const invalidate = useInvalidateLinks(albumId);
  return useMutation({
    mutationFn: (v: { linkId: string; patch: Partial<AlbumLinkOptions> }) => updateAlbumLink(ws, albumId, v.linkId, v.patch),
    onSettled: invalidate,
  });
}

export function useRevokeAlbumLink(albumId: string) {
  const invalidate = useInvalidateLinks(albumId);
  return useMutation({ mutationFn: (linkId: string) => revokeAlbumLink(linkId), onSettled: invalidate });
}

export function useReplyLinkComment(albumId: string) {
  const ws = useWs();
  const invalidate = useInvalidateLinks(albumId);
  return useMutation({
    mutationFn: (v: { linkId: string; fileId: string | null; body: string }) =>
      replyLinkComment(ws, albumId, v.linkId, v.fileId ? { file_id: v.fileId, body: v.body } : { body: v.body }),
    onSettled: invalidate,
  });
}

export function useDeleteLinkComment(albumId: string) {
  const ws = useWs();
  const invalidate = useInvalidateLinks(albumId);
  return useMutation({
    mutationFn: (v: { linkId: string; commentId: string }) => deleteLinkComment(ws, albumId, v.linkId, v.commentId),
    onSettled: invalidate,
  });
}

export function useSetVisitorBlocked(albumId: string) {
  const ws = useWs();
  const invalidate = useInvalidateLinks(albumId);
  return useMutation({
    mutationFn: (v: { linkId: string; visitorId: string; blocked: boolean }) => setVisitorBlocked(ws, albumId, v.linkId, v.visitorId, v.blocked),
    onSettled: invalidate,
  });
}
