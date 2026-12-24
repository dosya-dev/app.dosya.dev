import { formatNumber, localDigits } from '@/lib/format-locale';
import { useT, useLocale, useDir } from '@/lib/i18n';
import { richText } from '@/lib/rich-text';
import type { MessageKey } from '@/i18n/keys';
import { readViewerIntent } from '@/components/comments/deep-link';
import { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef, memo, type MouseEvent as ReactMouseEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { useSearchParams, Link, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { api, API_BASE, ApiError, apiErrorBody, apiErrorMessage } from '@/api/client';
import { useDocumentTitle } from '@/lib/page-title';
import { useLoadingBar } from '@/lib/loading-bar';
import { folderNavParams, filterNavParams, groupNavParams } from '@/lib/files-params';
import { uploadFromDrop } from '@/lib/upload-drop';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useFilesListing, fetchFilesListing } from '@/hooks/use-files-listing';
import { useLibrary } from '@/hooks/use-library';
import { LibraryView, KIND_ICON, type TileSize } from '@/components/library/library-view';
import { collapseLiveTwins, twinsUnderStills, isLiveStill, isLiveTwin, liveTwinIds, liveTwinOf } from '@/lib/live-photos';
import { LiveBadge } from '@/components/live-badge';
import {
  kindForFilter, sortOptionsFor, plural, KIND_COPY, LIBRARY_QUERY_ROOT,
  loadLibraryLayouts, saveLibraryLayout, type LibrarySort, type LibraryLayout,
} from '@/lib/library-request';
import { usePermissions } from '@/hooks/use-permissions';
import { runBulk, chunkSelection, BULK_CONCURRENCY } from '@/lib/bulk-run';
import { patiently } from '@/lib/request-limit';
import { BulkProgressDialog, type BulkDeleteProgress } from '@/components/bulk-progress-dialog';
import { EmptyTrashDialog, type EmptyTrashState } from '@/components/empty-trash-dialog';
import { collectTrash, trashPagePath, type TrashContents } from '@/lib/empty-trash';
import type { FileItem, FolderItem } from '@/lib/file-types';
import { filesQueryKey, filesRequestPath, FILES_QUERY_ROOT, type FilesView } from '@/lib/files-request';
import { useWorkspace } from '@/stores/workspace';
import { useSession } from '@/stores/session';
import { recordRecent } from '@/lib/search/recent';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog';
import { Upload, FolderPlus, Search, ChevronRight, Home, Download, Share2, Trash2, MoreHorizontal, FolderOpen, Grid3X3, List, Loader2, Lock, Pencil, Copy, Move, Eye, EyeOff, MessageSquare, Star, SlidersHorizontal, RotateCcw, RefreshCw, Info, ArrowUp, ArrowDown, ZoomIn, ZoomOut, FileCode, FileText, FileType, SearchX, Flag } from 'lucide-react';
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Card } from '@/components/ui/card';
import { SelectCheckbox } from '@/components/select-checkbox';
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { ContextMenu, type ContextMenuPosition } from '@/components/context-menu';
import {
  fileMenuItems, renameItem, copyFile, moveItem, trashFile, loadGroups, uploadNewVersion,
  RenameDialog, DeleteItemDialog, AddToGroupDialog, isAlreadyThere, videosLeftNote, type FileDeleteTarget,
} from '@/components/file-actions';
import { menuPoint, pointUnder, isMenuKey } from '@/lib/menu-point';
import { FileInfoDialog, type InfoTarget } from '@/components/file-info-dialog';
import { FileDetailPanel } from '@/components/file-detail-panel';
import { ShareModal, type ShareTarget } from '@/components/share-modal';
import { startArchiveDownload } from '@/lib/archive-download';
import { moveFilesToTrash } from '@/lib/batch-trash';
import { trashFolderInPasses } from '@/lib/folder-trash';
import { purgeTrashedFolder, purgeSummary, bulkPurgeStillEmptying, bulkPurgeCancelled, partialProgressNote, purgeProgressOf, type PurgeResponse, type PurgeOutcome, type UnfinishedFolder } from '@/lib/folder-purge';
import { FileViewer } from '@/components/file-viewer';
import { LockModal, type LockTarget } from '@/components/lock-modal';
import { FolderLockedPanel } from '@/components/folder-locked-panel';
import { HideModal } from '@/components/hide-modal';
import { ReportDialog } from '@/components/moderation/report-dialog';
import type { ReportTarget } from '@/lib/moderation';
import { FilesSidebar } from '@/components/files-sidebar';
import { FilePreviewImage } from '@/components/file-preview-image';
import { OriginBadge } from '@/components/origin-badge';
import { overlayOwnsKeyboard } from '@/lib/overlay-keyboard';
import { humanSize, extOf, fileIconSrc, folderIconSrc, colorFor, hiddenTitle } from '@/lib/helpers';
import { serializeSort, parseSort, toggleSort, DEFAULT_SORT, type SortSpec } from '@/lib/list-sort';
import { ALL_COLUMNS, DEFAULT_VISIBLE, TABLE_COLUMNS_KEY, loadSavedColumns, libraryColumnsFor, DateCell, type ColumnKey, type ColumnDef } from '@/lib/file-columns';
import { useDateFormat } from '@/lib/date-format';
import { toast, type ToastOptions } from '@/lib/toast';
import { validateFolderPath } from '@/lib/validation-policy.generated';
import { translateExternal } from '@/lib/external-text';
import { FolderPickerDialog } from '@/components/folder-picker-dialog';
import { useMoveDrag, type MoveDropTarget } from '@/hooks/use-move-drag';
import { canDragInView, isMoveDrag, mostCommon, type MoveItems } from '@/lib/drag-move';
import { ImportProgressCard } from '@/components/cloud-import/import-progress-card';
import { NewMenu } from '@/components/new-menu';
import { NewFileDialog } from '@/components/new-file-dialog';
import { nameTaken, type NewFileKind } from '@/lib/blank-files';
import { createBlankFile, folderHasName } from '@/lib/new-file';
import { newInOffice, officeSwitchOn, type OfficeApp } from '@/lib/office-launch';
import { textEditorHref, type TextEditorState } from '@/lib/text-edit';

// ── Types ──────────────────────────────────────────────────
// Listing row shapes live in lib/file-types so this page and the file viewer
// cannot drift apart - see the note there.

type ViewMode = 'grid' | 'list';

/** One folder or file of the listing, in on-screen order, for the keyboard model below. */
type NavItem =
  | { key: string; kind: 'folder'; id: string; name: string; folder: FolderItem }
  | { key: string; kind: 'file'; id: string; name: string; file: FileItem };

/** What a row or card needs for its open control (ItemOpen). */
type ItemOpenProps = {
  navKey: string;
  name: string;
  tabbable: boolean;
  onKeyDown: (e: ReactKeyboardEvent<HTMLElement>) => void;
  onFocus: () => void;
};

/**
 * Hover-only controls inside a row or card also show while the item has
 * keyboard focus, and when focused themselves.
 */
const REVEAL_ON_FOCUS = 'group-has-[:focus-visible]:opacity-100 focus-visible:opacity-100';

// Holds message KEYS; the sort menu translates them at render.
const SORT_OPTIONS: { value: string; labelKey: MessageKey }[] = [
  { value: 'newest', labelKey: 'common.option.newest' },
  { value: 'oldest', labelKey: 'common.option.oldest' },
  { value: 'name_asc', labelKey: 'common.option.nameAZ' },
  { value: 'name_desc', labelKey: 'common.option.nameZA' },
  { value: 'largest', labelKey: 'common.option.largest' },
  { value: 'smallest', labelKey: 'common.option.smallest' },
];


// Table column definitions (ColumnKey, ColumnDef, ALL_COLUMNS, DEFAULT_VISIBLE,
// loadSavedColumns) now live in lib/file-columns - the library table layout
// reuses them via libraryColumnsFor there instead of redefining them here.

// Only the filters the API actually narrows by. `shared` is a no-op server-side,
// so an empty view under it means the folder is empty, not that nothing is shared.
// `images`, `videos` and `documents` are deliberately absent: those filters are
// the library view, which owns its own per-kind empty state (and never renders
// this page's folder empty state).
const FILTER_EMPTY_LABELS: Record<string, MessageKey> = {
  hidden: 'files.label.noHiddenFilesHere',
};

// Stable identities so the memoised consumers below don't see a new array on
// every render while the library view is open.
const EMPTY_FOLDERS: FolderItem[] = [];
const EMPTY_BREADCRUMBS: { id: string; name: string }[] = [];

const VIEW_STORAGE_KEY = 'dosya_files_view';

function loadSavedView(): ViewMode {
  const saved = localStorage.getItem(VIEW_STORAGE_KEY);
  return saved === 'list' || saved === 'grid' ? saved : 'grid';
}

const PHOTO_SORT_KEY = 'dosya_photos_sort';
const PHOTO_TILE_KEY = 'dosya_photos_tile';

// One saved sort across every kind: the wire values are identical (only the
// label of the primary date differs), so a sort chosen in Photos carries into
// Videos and any kind's option list validates what was stored.
function loadSavedPhotoSort(): LibrarySort {
  const saved = localStorage.getItem(PHOTO_SORT_KEY);
  return sortOptionsFor('photos').some((o) => o.value === saved) ? (saved as LibrarySort) : 'taken_desc';
}

function loadSavedTileSize(): TileSize {
  return localStorage.getItem(PHOTO_TILE_KEY) === 'large' ? 'large' : 'small';
}

/**
 * Whether a selection can become one share link.
 *
 * A link covers exactly one file, one bundle of files, or one folder - the API
 * has no row shape for "this folder plus these files". Mixed and multi-folder
 * selections are refused rather than silently sharing the part that fits, which
 * is what the bulk Share button used to do.
 */
function canShareSelection(fileCount: number, folderCount: number): boolean {
  if (fileCount > 0 && folderCount === 0) return true;
  return folderCount === 1 && fileCount === 0;
}

// ── Page ───────────────────────────────────────────────────

export default function FilesPage() {
  const t = useT();
  const { locale } = useLocale();
  const dir = useDir();
  // "file" / "folder" as a lowercase noun for sentences that slot it in
  // ("Delete file?", "The folder has been renamed.").
  const nounOf = (type: string | undefined) =>
    (type === 'folder' ? t('common.label.folder') : t('common.label.fileTitleCase')).toLocaleLowerCase(locale);
  // The bulk-delete question names what is selected ("3 files and 2 folders"):
  // the two counts are joined with the language's own "and".
  const bulkSelectionSentence = (key: 'files.description.permanentlyDeleteSelectedsummary' | 'files.description.deleteSelectedsummary') => {
    const parts: string[] = [];
    if (selected.size > 0) parts.push(t('file-requests.status.ruploadCountPluralOneFileOtherFiles', { rUpload_count: selected.size }));
    if (selectedFolders.size > 0) parts.push(t('files.label.folders', { count: selectedFolders.size }));
    const summary = new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' }).format(parts);
    return t(key, { selectedSummary: summary });
  };
  const wsId = useWorkspace((s: { activeId: string }) => s.activeId);
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  // Search lives in the URL (?q=) so it survives a refresh and can be linked
  // to. `searchInput` is the raw typed value that keeps the field responsive;
  // it is committed to the URL - and therefore to the API - only after a pause,
  // instead of firing a request per keystroke.
  const search = searchParams.get('q') ?? '';
  const [searchInput, setSearchInput] = useState(search);
  const debouncedSearch = useDebouncedValue(searchInput, 300);

  // Back/forward and the sidebar can change ?q= without going through the
  // input, so mirror external changes back into the field.
  useEffect(() => {
    setSearchInput((cur) => (cur === search ? cur : search));
  }, [search]);

  useEffect(() => {
    if (debouncedSearch === search) return;
    const p = new URLSearchParams(searchParams);
    if (debouncedSearch) p.set('q', debouncedSearch);
    else p.delete('q');
    // A page number only means something within one result set.
    p.delete('page');
    setSearchParams(p, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedSearch]);
  const [sort, setSort] = useState<SortSpec>(DEFAULT_SORT);
  const sortParam = serializeSort(sort);
  const changeSort = (next: SortSpec) => {
    setSort(next);
    // A page number only means something within one ordering - restart at 1.
    if (searchParams.get('page')) {
      const p = new URLSearchParams(searchParams);
      p.delete('page');
      setSearchParams(p, { replace: true });
    }
  };
  // Named `viewMode` (not `view`) because `view` names the FilesView passed to
  // useFilesListing below - this is grid/list display mode, unrelated to that.
  const [viewMode, setViewMode] = useState<ViewMode>(loadSavedView);
  const changeView = (next: ViewMode) => {
    setViewMode(next);
    localStorage.setItem(VIEW_STORAGE_KEY, next);
  };
  const [visibleColumns, setVisibleColumns] = useState<Set<ColumnKey>>(loadSavedColumns);
  const [columnPickerOpen, setColumnPickerOpen] = useState(false);
  // "Exact dates": every date cell shows the full local date/time instead of
  // "3d ago". Lives in the column picker because it is a display preference
  // for the same table, and persists like the column set does.
  const exactDates = useDateFormat((s) => s.exact);
  const setExactDates = useDateFormat((s) => s.setExact);

  const toggleColumn = (key: ColumnKey) => {
    // Name is always visible, and so is the library table's primary date: it
    // is the column the library is ordered by. In the folder listing "Date
    // taken" is an ordinary optional column.
    if (key === 'name' || (key === 'taken' && isLibraryView)) return;
    setVisibleColumns((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      localStorage.setItem(TABLE_COLUMNS_KEY, JSON.stringify([...next]));
      return next;
    });
  };
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [selectedFolders, setSelectedFolders] = useState<Set<string>>(new Set());
  const [dragging, setDragging] = useState(false);

  // Detail panel
  const [selectedFile, setSelectedFile] = useState<FileItem | null>(null);

  // Share modal. `target` is what the API will be asked to share; `name` is
  // only for display.
  const [shareTarget, setShareTarget] = useState<{ target: ShareTarget; name: string } | null>(null);

  // File viewer
  const [viewerFile, setViewerFile] = useState<FileItem | null>(null);

  // Favourites
  const [favourites, setFavourites] = useState<Set<string>>(new Set());

  // Lock modal
  const [lockTarget, setLockTarget] = useState<LockTarget | null>(null);

  // Get-info dialog
  const [infoTarget, setInfoTarget] = useState<InfoTarget | null>(null);

  // Unlock gate - tracks unlocked file IDs and pending unlock prompts
  const [unlockedFiles] = useState(() => new Map<string, string>()); // fileId → unlock_token
  const [unlockPrompt, setUnlockPrompt] = useState<{ file: FileItem; action: 'detail' | 'view' } | null>(null);
  const [unlockPassword, setUnlockPassword] = useState('');
  const [unlockError, setUnlockError] = useState('');
  const [unlocking, setUnlocking] = useState(false);

  const openFileWithLockCheck = (file: FileItem, action: 'detail' | 'view') => {
    if (isDeletedView && action === 'detail') {
      // Trash view is read-only for row activation: no detail panel means no
      // reachable "Delete file" button and no live Delete/Backspace shortcut
      // (both gated on `selectedFile`, which now never gets set here). A
      // plain click just selects the row; Restore/Delete permanently only
      // happen through the trash dropdown/context menu built for this view.
      // This is the single funnel every "open the detail panel" call site
      // goes through (grid card click, list row click, and the ?panel=
      // deep-link restore), so gating here covers all of them at once.
      toggleSelect(file.id);
      return;
    }
    if (file.lock_mode === 'full_lock' && !unlockedFiles.has(file.id)) {
      setUnlockPrompt({ file, action });
      setUnlockPassword('');
      setUnlockError('');
      return;
    }
    if (action === 'detail') setSelectedFile(file);
    else setViewerFile(file);
  };

  /**
   * Dismiss the unlock prompt and clear what was typed. Closing used to leave
   * `unlockPassword` set, so reopening the dialog - for the same file or a
   * different one - showed the previous attempt still in the field.
   */
  const closeUnlockPrompt = () => {
    setUnlockPrompt(null);
    setUnlockPassword('');
    setUnlockError('');
  };

  const handleUnlockSubmit = async () => {
    if (!unlockPrompt || !unlockPassword.trim()) return;
    setUnlocking(true);
    setUnlockError('');
    try {
      const res = await api<{ ok: boolean; unlock_token?: string; error?: string }>(`/api/files/${unlockPrompt.file.id}/unlock`, {
        method: 'POST', body: JSON.stringify({ password: unlockPassword }),
      });
      if (res.ok && res.unlock_token) {
        unlockedFiles.set(unlockPrompt.file.id, res.unlock_token);
        const { file, action } = unlockPrompt;
        closeUnlockPrompt();
        if (action === 'detail') setSelectedFile(file);
        else setViewerFile(file);
      } else {
        setUnlockError(res.error ?? t('files.error.incorrectPassword'));
        setUnlockPassword('');
      }
    } catch (err) {
      // api() throws on non-2xx, so a rejected password lands here - surface
      // the server's message and reset the field like the else-branch does.
      setUnlockError(apiErrorMessage(err, t('common.error.canTReachTheServerCheckYourConnectionAnd')));
      if (err instanceof ApiError) setUnlockPassword('');
    }
    setUnlocking(false);
  };

  // Hide modal
  const [hideTarget, setHideTarget] = useState<{ id: string; name: string; type: 'file' | 'folder' } | null>(null);

  // Upload new version (hidden file input)
  const [versionUploadTarget, setVersionUploadTarget] = useState<string | null>(null);

  // Add to group (files and folders)
  const [addToGroupTarget, setAddToGroupTarget] = useState<{ id: string; name: string; type: 'file' | 'folder' } | null>(null);
  const [availableGroups, setAvailableGroups] = useState<{ id: string; name: string; color: string }[]>([]);

  // Context menu
  const [ctxPos, setCtxPos] = useState<ContextMenuPosition | null>(null);
  const [ctxTarget, setCtxTarget] = useState<{ type: 'file' | 'folder' | 'blank'; item?: FileItem | FolderItem } | null>(null);
  // Report (Guideline 1.2): offered on what another member uploaded or created.
  const [reportTarget, setReportTarget] = useState<ReportTarget | null>(null);

  // Modals
  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);
  /** The "New" menu's blank-file name dialog; null while closed. */
  const [newFileKind, setNewFileKind] = useState<NewFileKind | null>(null);
  /** `permanent`/`fileCount` are only set for the Deleted view's row-level purge, which reuses this same dialog. */
  const [deleteTarget, setDeleteTarget] = useState<FileDeleteTarget | null>(null);
  /** True while the single-item delete confirm's request is in flight. Keeps
   * the confirm button (and the rest of the dialog) locked so a second click
   * can't send a follow-up DELETE that lands on the now-trashed item and
   * silently purges it - see `handleDelete`. */
  const [deleting, setDeleting] = useState(false);
  /**
   * Files removed so far by a multi-pass folder purge. Null when no purge is
   * running - a purge that finishes in one pass never shows a progress line.
   */
  const [purgeProgress, setPurgeProgress] = useState<number | null>(null);
  /** Pending bulk delete awaiting confirmation - `permanent` distinguishes the Deleted view's irreversible purge. */
  const [bulkDeleteConfirm, setBulkDeleteConfirm] = useState<{ permanent: boolean } | null>(null);
  /** A bulk action is in flight - disables the bulk bar so a second click
   *  can't fire the same requests against a selection already being mutated. */
  const [bulkBusy, setBulkBusy] = useState(false);
  // Drives the blocking progress modal; null while no bulk delete is running.
  const [bulkProgress, setBulkProgress] = useState<BulkDeleteProgress | null>(null);
  const [bulkCancelRequested, setBulkCancelRequested] = useState(false);
  // Cancel for the run in flight: the runner polls its signal between requests,
  // and a rest at the request limit ends with it. A ref, so the run sees the
  // click without re-rendering its way into a stale closure.
  const bulkCancelRef = useRef<AbortController | null>(null);
  // "Empty trash": null while closed, else where its confirm dialog stands.
  const [emptyTrash, setEmptyTrash] = useState<EmptyTrashState | null>(null);
  // Bumped on every open and close, so a count still paging when the dialog
  // is dismissed (or reopened) cannot write its answer into the next one.
  const emptyTrashRun = useRef(0);
  const workspaceName = useSession((s) => s.workspaces?.find((w) => w.id === wsId)?.name ?? '');
  /** File/folder ids with a restore request in flight - guards row-level
   * Restore (context menu / dropdown) against the same double-click race,
   * which has previously double-credited storage at the API layer. */
  const [restoringIds, setRestoringIds] = useState<Set<string>>(new Set());
  const [renameTarget, setRenameTarget] = useState<{ id: string; name: string; type: 'file' | 'folder' } | null>(null);
  const [renameName, setRenameName] = useState('');
  const [moveOpen, setMoveOpen] = useState<{ id: string; type: 'file' | 'folder' } | null>(null);
  const [bulkMoveOpen, setBulkMoveOpen] = useState(false);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const highlightTimer = useRef<number | null>(null);
  // Guards the one-shot restore of an open file/viewer from the URL on first load,
  // so the state→URL mirror effect doesn't wipe the param before it's been read.
  const openRestored = useRef(false);
  // Read once: a refresh or a later file must not replay the anchor.
  // Scoped to the deep-linked file id, so no other file (arrow-key navigation,
  // a later open after any kind of close) ever inherits the anchor.
  const viewerIntent = useRef({ fileId: searchParams.get('view'), ...readViewerIntent(searchParams) });
  // A file opened by the URL restore that is not in the current listing (a
  // subfolder file, or one past the first page). The render-time sync below
  // would otherwise close it straight away for being absent from `files`.
  const restoredOutsideListing = useRef<string | null>(null);

  const currentFolderId = searchParams.get('folder') || null;
  const deepLinkFileId = searchParams.get('file');
  const currentPage = parseInt(searchParams.get('page') || '1');

  // ── Load files ─────────────────────────────────────────────

  const currentFilter = searchParams.get('filter') || '';
  const currentGroup = searchParams.get('group') || '';
  const isDeletedView = currentFilter === 'deleted';

  // The Images, Videos and Documents filters are the library view: a
  // workspace-wide, month-grouped feed from /api/library instead of the folder
  // listing. Which kind is asked for is the only difference between the three -
  // everything below that reads `files` / `selected` (viewer, bulk bar, context
  // menu, modals) works unchanged because the rows have the FileItem shape.
  const libraryKind = kindForFilter(currentFilter);
  const isLibraryView = libraryKind !== null;
  const sortOptions = useMemo(() => (libraryKind ? sortOptionsFor(libraryKind) : []), [libraryKind]);
  // The toolbar's stand-in for the breadcrumb icon; the fallback is never
  // rendered (the slot is a breadcrumb outside the library).
  const LibraryIcon = KIND_ICON[libraryKind ?? 'photos'];
  const [photoSort, setPhotoSort] = useState<LibrarySort>(loadSavedPhotoSort);
  const changePhotoSort = (next: LibrarySort) => { setPhotoSort(next); localStorage.setItem(PHOTO_SORT_KEY, next); };
  const [tileSize, setTileSize] = useState<TileSize>(loadSavedTileSize);
  const changeTileSize = (next: TileSize) => { setTileSize(next); localStorage.setItem(PHOTO_TILE_KEY, next); };

  // Tiles or a table, remembered per kind rather than for the library as a
  // whole: photos are a contact sheet and documents are a list of names and
  // dates, so one shared preference would always be wrong for one of them.
  // The folder listing keeps its own `viewMode` - the two never interfere.
  const [libraryLayouts, setLibraryLayouts] = useState(loadLibraryLayouts);
  const libraryLayout: LibraryLayout = libraryKind ? libraryLayouts[libraryKind] : 'grid';
  const changeLibraryLayout = (next: LibraryLayout) => {
    if (!libraryKind) return;
    setLibraryLayouts((prev) => ({ ...prev, [libraryKind]: next }));
    saveLibraryLayout(libraryKind, next);
    // The column picker belongs to the table; going back to tiles unmounts it,
    // so drop the open flag with it rather than let it reopen on the way back.
    if (next === 'grid') setColumnPickerOpen(false);
  };

  // Where an upload started from this page lands. The library view spans every
  // folder and ignores the `folder` param (which filterNavParams preserves so
  // leaving the filter returns you to it), so there is no "current folder" to
  // upload into there - it would also be mislabelled, since the name comes
  // from breadcrumbs this view has none of.
  const uploadFolderId = isLibraryView ? null : currentFolderId;

  // The "New" menu (toolbar and right-click). Not in the library view (no
  // current folder to create in) nor the hidden view (a new item there would
  // not be hidden, so it would vanish from the view it was made in). The
  // trash never renders it.
  const canCreateHere = !isLibraryView && currentFilter !== 'hidden';

  /**
   * Unlock tokens for full_lock folders, keyed by folder id.
   *
   * Immutable state rather than the mutable Map `unlockedFiles` uses: these
   * tokens feed the listing REQUEST, so the `view` memo below has to recompute
   * when one arrives. Mutating a Map in place would leave the folder locked
   * until some unrelated render happened to come along.
   *
   * Not persisted. The server token lasts an hour, but keeping it in
   * sessionStorage would mean a locked folder silently reopens for anyone who
   * later sits down at the same browser - the opposite of what the lock is for.
   */
  const [folderTokens, setFolderTokens] = useState<Record<string, string>>({});
  const currentFolderToken = currentFolderId ? folderTokens[currentFolderId] ?? null : null;

  const view: FilesView | null = useMemo(
    () => (wsId && !isLibraryView ? {
      workspaceId: wsId,
      folderId: currentFolderId,
      filter: currentFilter,
      group: currentGroup,
      sort: sortParam,
      search,
      page: currentPage,
      unlockToken: currentFolderToken,
    } : null),
    [wsId, isLibraryView, currentFolderId, currentFilter, currentGroup, sortParam, search, currentPage, currentFolderToken],
  );

  const queryClient = useQueryClient();
  const listing = useFilesListing(view);
  const library = useLibrary(wsId && libraryKind ? { workspaceId: wsId, kind: libraryKind, sort: photoSort, q: search } : null);

  // One data model, two sources. Exactly one of the two hooks is enabled at a
  // time (each gets `null` when the other is on), so this is a switch, not a
  // merge - and no consumer below has to know which one it is reading.
  const folders = isLibraryView ? EMPTY_FOLDERS : listing.folders;
  const files: FileItem[] = isLibraryView ? library.files : listing.files;
  // Grids collapse a Live Photo's twin video under its still; list view keeps
  // the twin as a row right under the still. Counts and selection use `files`.
  const gridFiles = useMemo(() => collapseLiveTwins(files), [files]);
  const listFiles = useMemo(() => twinsUnderStills(files), [files]);
  // Deleting a Live Photo still offers to take its twin video along - the
  // twin may already be out of view (paged, filtered, collapsed under the
  // still in the grid), so this always names it by id from `files`, not from
  // whatever happens to be on screen.
  const fileDeleteTarget = (f: FileItem, permanent: boolean = isDeletedView) => ({
    id: f.id, name: f.name, type: 'file' as const, permanent,
    twin: isLiveStill(f) ? { id: f.live_video_id!, name: liveTwinOf(files, f)?.name ?? t('files.label.itsLivePhotoVideo') } : null,
    withTwin: true,
  });
  const breadcrumbs = isLibraryView ? EMPTY_BREADCRUMBS : listing.breadcrumbs;
  const pagination = isLibraryView ? null : listing.pagination;
  const canLock = isLibraryView ? library.canLock : listing.canLock;
  const canHide = isLibraryView ? library.canHide : listing.canHide;
  const loading = isLibraryView ? library.isLoading : listing.isLoading;
  // The listing is the wait people feel most; the hairline covers it as well
  // as the chunk, and the skeleton below still shapes the space.
  useLoadingBar(loading);
  const isPlaceholder = isLibraryView ? library.isPlaceholder : listing.isPlaceholder;
  const loadError = isLibraryView ? library.error : listing.error;
  const loadErrorCode = isLibraryView ? null : listing.errorCode;
  // What the trash left out is said, or somebody whose unlock has run out would
  // take a deleted file for gone.
  const lockedItemsNote = isDeletedView && listing.lockedItemsHidden
    ? t('files.description.someItemsAreNotShownBecauseTheyWereDeletedFromALockedFolder')
    : null;
  // Every mutation calls this; both caches are invalidated so a delete in the
  // folder view is gone from the library and vice versa.
  //
  // Neither hook's own `refresh` is used, because each derives its workspace
  // from the view it was given and exactly one of the two views is non-null
  // at a time: in library mode `listing.refresh` would invalidate
  // ['files', undefined], out of it `library.refresh` would invalidate
  // ['library', undefined], and neither partial key matches anything. Both
  // roots are invalidated by `wsId` here instead, which is live in both
  // modes - and it has to be explicit, since staleTime is 30s and remounting
  // the other view would not refetch on its own.
  const loadFiles = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: [FILES_QUERY_ROOT, wsId] });
    queryClient.invalidateQueries({ queryKey: [LIBRARY_QUERY_ROOT, wsId] });
  }, [queryClient, wsId]);

  const { can, userId: currentUserId } = usePermissions();
  const canNewFolder = canCreateHere && can('create_folders');
  const canNewFile = canCreateHere && can('upload_files');

  /**
   * Whether Delete should be offered for one file.
   *
   * Mirrors what files/[id]/index.ts actually checks: `delete_any_file` covers
   * everything, otherwise `delete_own_files` covers only what this member
   * uploaded. Doing this per-file rather than "either permission → show it"
   * is what keeps a member from being offered Delete on a colleague's upload
   * that the server will refuse.
   */
  const canDeleteFile = (f: FileItem): boolean =>
    can('delete_any_file') || (can('delete_own_files') && f.uploaded_by === currentUserId);
  // Folders reuse the file delete keys on the server (restore and purge both
  // ask them, judged on created_by), so the trash view asks the same question.
  const canDeleteFolder = (f: FolderItem): boolean =>
    can('delete_any_file') || (can('delete_own_files') && f.created_by === currentUserId);

  // Keep an open viewer honest against the refreshed listing: a rename from
  // the viewer's own menu updates its header, a delete closes it. Without
  // this the viewer holds the stale row it was opened with. State adjusts
  // during render on the listing change (the React-documented pattern).
  if (viewerFile) {
    const fresh = files.find((f) => f.id === viewerFile.id);
    if (fresh) {
      // Now in the listing: the normal sync applies from here on.
      restoredOutsideListing.current = null;
      if (fresh !== viewerFile) setViewerFile(fresh);
    } else if (restoredOutsideListing.current !== viewerFile.id) {
      setViewerFile(null);
    }
  }

  // The search box's "Recent" list includes files opened here.
  useEffect(() => {
    // Only plain folder browsing: trash and filtered/library views would link to the wrong place.
    if (!viewerFile || currentFilter) return;
    recordRecent(useSession.getState().user?.id, wsId, {
      id: `file:${viewerFile.id}`, kind: 'file', title: viewerFile.name,
      href: `/files?${currentFolderId ? `folder=${currentFolderId}&` : ''}file=${viewerFile.id}`,
    });
  }, [viewerFile?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Warm a folder's first page while the pointer is still travelling to it.
   * By the time the click lands the payload is usually already cached, so the
   * folder opens with no network wait at all.
   */
  const prefetchFolder = useCallback((folderId: string) => {
    if (!view || isDeletedView) return; // trashed folders are not browsable this way
    // A locked folder would 403 on every hover. Skipping keeps the unlock a
    // deliberate act instead of a stream of rejected requests, and keeps the
    // prompt's own request the only thing that can populate this key.
    if (folders.find((f) => f.id === folderId)?.lock_mode === 'full_lock' && !folderTokens[folderId]) return;
    // Mirror folderNavParams: a group is a flat, folder-spanning view, so
    // entering a folder (even one shown as a group member) always exits the
    // group. Keeping view.group here would prefetch a group_id-qualified key
    // that the click's actual navigation never requests.
    const next: FilesView = { ...view, folderId, group: '', page: 1 };
    queryClient.prefetchQuery({
      queryKey: filesQueryKey(next),
      // Shares useFilesListing's validation (see fetchFilesListing) so an
      // ok:false body can never be cached under this key as if it were data.
      queryFn: () => fetchFilesListing(filesRequestPath(next)),
    });
  }, [queryClient, view, isDeletedView, folders, folderTokens]);

  // Hover-intent delay for the prefetch above. The folders query has no LIMIT,
  // so a busy directory renders every subfolder - firing prefetchFolder
  // straight off onMouseEnter meant one diagonal mouse sweep toward a target
  // crossed every intervening row and fired a full /api/files request (several
  // D1 round trips plus a recursive CTE) for each. A single ref is enough: at
  // most one row is "the current hover target" at a time, so entering a new
  // row before the timer fires is exactly the "was never actually the intent"
  // case this is supposed to skip.
  const HOVER_PREFETCH_DELAY_MS = 120;
  const prefetchTimer = useRef<number | null>(null);
  const scheduleFolderPrefetch = useCallback((folderId: string) => {
    if (prefetchTimer.current != null) window.clearTimeout(prefetchTimer.current);
    prefetchTimer.current = window.setTimeout(() => {
      prefetchTimer.current = null;
      prefetchFolder(folderId);
    }, HOVER_PREFETCH_DELAY_MS);
  }, [prefetchFolder]);
  const cancelFolderPrefetch = useCallback(() => {
    if (prefetchTimer.current != null) {
      window.clearTimeout(prefetchTimer.current);
      prefetchTimer.current = null;
    }
  }, []);
  useEffect(() => () => {
    if (prefetchTimer.current != null) window.clearTimeout(prefetchTimer.current);
  }, []);

  // Reflect the current folder in the browser tab title. Moved below the hook
  // because `breadcrumbs` now comes from it instead of local state.
  useDocumentTitle(breadcrumbs.length > 0 ? t('files.label.nameFiles', { name: breadcrumbs[breadcrumbs.length - 1].name }) : t('common.label.files'));

  // A filtered view stays applied while you browse into folders, so an empty
  // result usually means "nothing of this type here" rather than an empty folder.
  const filterEmptyKey = isDeletedView ? undefined : FILTER_EMPTY_LABELS[currentFilter];
  const filterEmptyLabel = filterEmptyKey ? t(filterEmptyKey) : '';

  // How many items the last load returned - sizes the skeleton so switching
  // filters doesn't flash 8 placeholder rows when the view only has 1 item.
  const lastItemCount = useRef<number | null>(null);

  // Selection is per-view: ids from the previous folder must not survive into the
  // next one. Keyed on the view rather than the fetched rows, so a background
  // revalidation that happens to return changed data does not wipe an in-progress
  // multi-select. `view` is null throughout the library view, so that view's own
  // identity (which kind - null when it is off - its sort, the search that
  // narrows it, and the workspace it is reading) has to be listed too -
  // otherwise a selection made before a search, a workspace switch or a hop
  // from Videos to Documents survives into the new grid and the bulk bar acts
  // on items that are no longer on screen.
  useEffect(() => { clearSelection(); }, [view, libraryKind, photoSort, search, wsId]);

  useEffect(() => {
    if (!isPlaceholder) lastItemCount.current = folders.length + files.length;
  }, [folders, files, isPlaceholder]);

  // Cloud-import completion invalidates the files cache app-wide via a
  // module-scope store subscription (see lib/query-client.ts) rather than a
  // page-scoped effect here - a page-scoped listener only reacts while this
  // page happens to be mounted, and cloud imports are long-running
  // background jobs that routinely finish while the user is elsewhere.

  // Deep-link from the upload dock (?file=<id>): once that file is in the loaded
  // list, scroll it into view and flash the highlight. Keyed on the param VALUE
  // (so clicking a different file while already here re-triggers) and the loaded
  // files. The param is stripped after so the same file can be re-opened, and the
  // clear timer is ref-held so stripping the param doesn't cancel it.
  useEffect(() => {
    if (!deepLinkFileId || !files.some((f) => f.id === deepLinkFileId)) return;
    const id = deepLinkFileId;
    setHighlightId(id);
    requestAnimationFrame(() => {
      document.getElementById(`file-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    if (highlightTimer.current) clearTimeout(highlightTimer.current);
    highlightTimer.current = window.setTimeout(() => setHighlightId((cur) => (cur === id ? null : cur)), 2600);
    const next = new URLSearchParams(searchParams);
    next.delete('file');
    setSearchParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deepLinkFileId, files]);

  // Restore an open file/viewer from the URL after a refresh. `view=<id>` reopens
  // the full viewer, `panel=<id>` reopens the detail panel. Runs once, after the
  // first file load, and falls back to fetching the file directly if it isn't on
  // the current page/folder. Sets `openRestored` so the mirror effect below can
  // take over without racing to clear the param.
  useEffect(() => {
    if (openRestored.current || loading) return;
    const viewId = searchParams.get('view');
    const panelId = searchParams.get('panel');
    const id = viewId || panelId;
    const action: 'view' | 'detail' = viewId ? 'view' : 'detail';
    if (!id) { openRestored.current = true; return; }
    const inList = files.find((f) => f.id === id);
    if (inList) { openFileWithLockCheck(inList, action); openRestored.current = true; return; }
    let cancelled = false;
    (async () => {
      try {
        const res = await api<{ ok: boolean; file?: FileItem }>(`/api/files/${id}`);
        if (!cancelled && res.ok && res.file) {
          if (action === 'view') restoredOutsideListing.current = res.file.id;
          openFileWithLockCheck(res.file, action);
        }
      } catch { /* stale/deleted file - the mirror effect will drop the param */ }
      finally { if (!cancelled) openRestored.current = true; }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, files]);

  // Mirror the open file/viewer into the URL so it survives a refresh. Viewer wins
  // if both are somehow set. Guarded until the initial restore has run.
  useEffect(() => {
    if (!openRestored.current) return;
    // Both one-shots end with the deep-linked viewer: closed, or another file.
    if (viewerFile?.id !== viewerIntent.current.fileId) {
      viewerIntent.current = { fileId: null, tab: null, anchor: null, commentId: null };
    }
    if (viewerFile?.id !== restoredOutsideListing.current) restoredOutsideListing.current = null;
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (viewerFile) { next.set('view', viewerFile.id); next.delete('panel'); }
      else if (selectedFile) { next.set('panel', selectedFile.id); next.delete('view'); }
      else { next.delete('view'); next.delete('panel'); }
      next.delete('tab'); next.delete('t'); next.delete('p'); next.delete('comment');
      return next.toString() === prev.toString() ? prev : next;
    }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewerFile, selectedFile]);

  // Load favourites
  const loadFavourites = useCallback(async () => {
    if (!wsId) return;
    try {
      const data = await api<{ ok: boolean; files?: { file_id: string }[] }>(`/api/favourites?workspace_id=${wsId}`);
      if (data.ok && data.files) setFavourites(new Set(data.files.map((f) => f.file_id)));
    } catch { /* optional feature */ }
  }, [wsId]);
  useEffect(() => { loadFavourites(); }, [loadFavourites]);

  // Refresh star state when the FilesSidebar removes a favourite (and vice
  // versa - both components keep their own favourites state).
  useEffect(() => {
    const onChanged = () => loadFavourites();
    window.addEventListener('dosya:favourites-changed', onChanged);
    return () => window.removeEventListener('dosya:favourites-changed', onChanged);
  }, [loadFavourites]);

  // Upload-complete invalidation lives at module scope in lib/query-client.ts
  // now, not here - see its docstring for why a page-scoped effect isn't
  // enough. This page still repaints from the cache like any other query
  // subscriber once that invalidation lands.

  const toggleFavourite = async (fileId: string) => {
    const isFav = favourites.has(fileId);
    try {
      if (isFav) {
        await api(`/api/favourites?workspace_id=${wsId}&file_id=${fileId}`, { method: 'DELETE' });
        setFavourites((prev) => { const next = new Set(prev); next.delete(fileId); return next; });
      } else {
        await api('/api/favourites', { method: 'POST', body: JSON.stringify({ file_id: fileId, workspace_id: wsId }) });
        setFavourites((prev) => new Set(prev).add(fileId));
      }
      // Tell the FilesSidebar (separate state) to refresh its favourites list
      window.dispatchEvent(new Event('dosya:favourites-changed'));
    } catch { toast.error(t('common.error.somethingWentWrong'), t('files.error.couldNotUpdateFavourites')); }
  };

  const handleVersionUpload = (fileId: string, file: File) => {
    if (!wsId) return;
    uploadNewVersion(wsId, fileId, file, t);
  };

  // Trigger hidden file input when version upload target is set
  useEffect(() => {
    if (versionUploadTarget) {
      document.getElementById('version-upload-input')?.click();
    }
  }, [versionUploadTarget]);

  // ── Actions ────────────────────────────────────────────────

  /**
   * Names of folders we have navigated into, so a locked one can be named in
   * the unlock prompt. It has to be remembered on the way IN: once the listing
   * 403s there is no payload left to read the name from - no rows, no
   * breadcrumbs - and the prompt would only ever say "This folder".
   *
   * A ref, not state: it never drives rendering on its own, and it must survive
   * the failed query that the render below reads it during.
   */
  const folderNames = useRef<Record<string, string>>({});

  // The folder whose password is asked for: the locked one above the opened
  // folder when the refusal names it, else the opened folder itself. None when
  // the lock is out of this member's reach, because no password would help.
  const folderToUnlock = loadErrorCode !== 'folder_locked' || !currentFolderId ? null
    : !listing.lockedAbove ? { id: currentFolderId, name: folderNames.current[currentFolderId] ?? null }
    : listing.lockedAbove.id ? { id: listing.lockedAbove.id, name: listing.lockedAbove.name }
    : null;

  const onFolderUnlocked = (folderId: string, token: string) => {
    setFolderTokens((prev) => ({ ...prev, [folderId]: token }));
    // An unlock opens more than this page: everything below the folder, and what
    // the trash left out of it. The unlocked folder itself is asked for again by
    // its new token, which is part of its key.
    const refetchType = folderId === currentFolderId ? 'none' : 'active';
    queryClient.invalidateQueries({ queryKey: [FILES_QUERY_ROOT, wsId], refetchType });
    queryClient.invalidateQueries({ queryKey: [LIBRARY_QUERY_ROOT, wsId], refetchType });
  };

  const navigateToFolder = (folderId: string | null) => {
    if (folderId) {
      const name = folders.find((f) => f.id === folderId)?.name;
      if (name) folderNames.current[folderId] = name;
    }
    clearSelection();
    setSearchParams(folderNavParams(searchParams, folderId));
  };

  const handleCreateFolder = async () => {
    if (!newFolderName.trim()) return;
    // The field accepts a path ("Projects/Q2/Designs"), so this is the path
    // validator, not the single-name one: it applies the caps on the whole
    // path, the cap on each name, and the single-segment character policy to
    // every part - the same checks the route applies, in the same order, naming
    // the same offending segment.
    const folderError = validateFolderPath(newFolderName);
    if (folderError) { toast.error(t('common.error.folderCouldNotBeCreated'), translateExternal(folderError, 'toast')); return; }
    setCreatingFolder(true);
    try {
      const res = await api<{ ok: boolean; error?: string; folder?: { id: string } }>('/api/folders', {
        method: 'POST', body: JSON.stringify({ workspace_id: wsId, parent_id: currentFolderId, name: newFolderName.trim() }),
      });
      if (res.ok) {
        // A group is a flat collection, not a real parent folder, so the new
        // folder is created at the workspace root. Without this it was then
        // invisible in the group view the user created it from, which read as
        // "New folder does nothing". Enrol it so it shows up where it was made.
        if (currentGroup && res.folder?.id) {
          try {
            await api(`/api/groups/${currentGroup}`, { method: 'POST', body: JSON.stringify({ folder_id: res.folder.id }) });
            window.dispatchEvent(new Event('dosya:groups-changed'));
          } catch { /* the folder exists either way; the group view just won't list it */ }
        }
        toast.success(t('common.feedback.folderCreated'), currentGroup
          ? t('files.feedback.yourNewFolderIsReadyAndWasAddedToThisGroup')
          : t('files.feedback.yourNewFolderIsReadyToUse'));
        setCreateFolderOpen(false); setNewFolderName(''); loadFiles();
      }
      else toast.error(t('files.error.folderFailed'), res.error ?? t('common.error.theFolderCouldNotBeCreated'));
    } catch { toast.error(t('files.error.folderFailed'), t('common.error.theFolderCouldNotBeCreated')); }
    setCreatingFolder(false);
  };

  /** The full-page Markdown/text editor, in this tab; its Close comes back with history Back. */
  const openTextEditor = (fileId: string) => {
    const state: TextEditorState = { back: true };
    navigate(textEditorHref(fileId), { state });
  };

  /**
   * Creates a blank file from the "New" menu in the current folder, then opens
   * it: a Word document in the ONLYOFFICE editor, Markdown and text in the
   * full-page text editor. Resolves to an inline error for the name dialog (a taken
   * name), or null; a server failure is a toast and leaves the dialog open.
   */
  // "New in Microsoft Word for the web" (Excel, PowerPoint): the tab opens
  // from the click and Office fills the new empty file (lib/office-launch).
  // Behind the tester switch while Microsoft 365 is in testing.
  const officeEnabled = useSession((s) => !!s.user?.features?.office_online && officeSwitchOn(s.user?.email));
  const handleNewInOffice = (app: OfficeApp) => {
    if (!wsId) return;
    const folderId = currentFolderId;
    newInOffice({
      app,
      workspaceId: wsId,
      folderId,
      nameTaken: (name) => folderHasName({ workspaceId: wsId, folderId, name, unlockToken: currentFolderToken }),
    })
      .then(() => loadFiles())
      .catch((e) => toast.error(t('files.error.couldNotCreateTheFile'), apiErrorMessage(e)));
  };

  const handleCreateFile = async (name: string, kind: NewFileKind): Promise<string | null> => {
    if (!wsId) return null;
    const taken = t('files.error.aFileWithThisNameAlreadyExists');
    // The loaded rows are this folder's only in plain browsing: a group spans
    // folders, and a filter may too. The API check below covers every view.
    if (!currentFilter && !currentGroup && nameTaken(name, [...files, ...folders])) return taken;
    try {
      const res = await createBlankFile({ workspaceId: wsId, folderId: currentFolderId, name, kind, unlockToken: currentFolderToken });
      if (!res.ok) {
        if (res.conflict) return taken;
        toast.error(t('files.error.couldNotCreateTheFile'), res.error);
        return null;
      }
      // Same reason as a new folder made from a group view: enrol it so it
      // shows up where it was made. Best-effort, the file exists either way.
      if (currentGroup) {
        try {
          await api(`/api/groups/${currentGroup}`, { method: 'POST', body: JSON.stringify({ file_id: res.fileId }) });
          window.dispatchEvent(new Event('dosya:groups-changed'));
        } catch { /* stored either way; the group view just won't list it */ }
      }
      setNewFileKind(null);
      toast.success(t('files.feedback.createdName', { name: res.name }));
      loadFiles();
      if (kind === 'docx') {
        // Same as "Open in editor". A browser that blocks the new tab (the
        // click is a few requests old by now) gets the editor in this tab.
        if (!window.open(`/editor/${res.fileId}`, '_blank')) navigate(`/editor/${res.fileId}`);
      } else {
        // Markdown and text open in the full-page text editor, in this tab;
        // its Close comes back here.
        openTextEditor(res.fileId);
      }
      return null;
    } catch (err) {
      toast.error(t('files.error.couldNotCreateTheFile'), apiErrorMessage(err));
      return null;
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setPurgeProgress(null);
    try {
      const ep = deleteTarget.type === 'file' ? `/api/files/${deleteTarget.id}` : `/api/folders/${deleteTarget.id}`;
      // A folder takes one request per pass, and any of them can meet the request limit.
      const send = patiently();
      // Permanently purging a folder is BOUNDED server-side: it works until
      // its round-trip budget runs out, answers 202 `complete:false`, and
      // expects to be asked again (the call is idempotent, and the folder rows
      // survive an unfinished pass precisely so the next call can pick up
      // where it stopped). Every other delete here is a single call.
      if (deleteTarget.type === 'folder' && deleteTarget.permanent) {
        const outcome = await purgeTrashedFolder(async () => {
          const body = await send(() => api<PurgeResponse>(`${ep}?if_trashed=1`, { method: 'DELETE' }));
          setPurgeProgress((prev) => (prev ?? 0) + (body.files_affected ?? 0));
          return body;
        });
        const message = purgeSummary(outcome, deleteTarget.name);
        if (message.kind === 'success') toast.success(message.title, message.body);
        else toast.info(message.title, message.body);
      } else if (deleteTarget.type === 'folder') {
        // Moved over several passes so a big folder cannot hold up everything
        // else in the workspace; the dialog counts the files as they go.
        const outcome = await trashFolderInPasses(
          deleteTarget.id,
          (path) => send(() => api<PurgeResponse>(path, { method: 'DELETE' })),
          setPurgeProgress,
        );
        if (outcome.complete) toast.success(t('common.feedback.deleted'), t('common.feedback.deletetargetnameWasDeleted', { deleteTargetName: deleteTarget.name }));
        else toast.info(t('files.label.stillEmptying'), t('files.description.purgeprogresstolocalestringFilePurgeprogressPluralOneOtherSRemovedSoFar', { purgeProgressToLocaleString: formatNumber(outcome.filesAffected), purgeProgress: outcome.filesAffected }));
      } else {
        await trashFile(deleteTarget, t);
      }
      // The deleted row can be part of the current bulk selection even though
      // this is the single-item delete path - clear explicitly so a stale id
      // for a now-gone row doesn't linger in `selected`/`selectedFolders`.
      setPurgeProgress(null);
      // A deep-linked file the listing never held would otherwise stay open
      // on the viewer's exemption after being deleted from its own menu.
      if (deleteTarget.id === restoredOutsideListing.current) restoredOutsideListing.current = null;
      setDeleteTarget(null); clearSelection(); loadFiles();
    } catch (err) {
      // A row-level permanent delete on a folder that isn't a trash root
      // 404/400s with an explanatory message ("...restore or delete that
      // one instead") - surface it instead of a generic failure.
      const reason = apiErrorMessage(err, t('files.error.theItemCouldNotBeDeleted'));
      // A purge that died partway still emptied whatever the earlier passes
      // emptied. Reporting only the failure told the user nothing had happened
      // over files that are gone for good. The dialog stays open with its
      // progress line intact for the same reason.
      const progress = purgeProgressOf(err);
      if (progress && !deleteTarget.permanent) loadFiles();
      toast.error(
        t('common.error.deleteFailed'),
        progress && !deleteTarget.permanent
          ? [reason, partialProgressNote([{ name: deleteTarget.name, filesAffected: progress.filesAffected, remaining: progress.remaining }])].filter(Boolean).join(' ')
          : progress && progress.filesAffected > 0
          ? t('files.error.removedFilesaffectedtolocalestringFileProgressfilesaffectedPluralOneOtherSThenThePurge', { filesAffectedToLocaleString: formatNumber(progress.filesAffected), progressFilesAffected: progress.filesAffected, reason })
          : reason,
      );
      // Somebody put it back: it is not in this list any more, and asking again changes nothing.
      if (apiErrorBody(err)?.code === 'not_in_trash') { setPurgeProgress(null); setDeleteTarget(null); clearSelection(); loadFiles(); }
    }
    setDeleting(false);
  };

  // Row-level restore for a single trashed folder. Bulk restore (below)
  // covers multi-select; this is the context-menu/dropdown "Restore" action.
  // Guarded by `restoringIds` so a rapid double-click (or reopening the menu
  // before the first request lands) can't fire two overlapping restores of
  // the same folder.
  const handleRestoreFolder = async (f: FolderItem) => {
    if (restoringIds.has(f.id)) return;
    setRestoringIds((prev) => new Set(prev).add(f.id));
    try {
      const res = await api<{ ok: boolean; name?: string; restored_to_root?: boolean }>(`/api/folders/${f.id}`, { method: 'PUT' });
      // `res.name` is the conflict-resolved name the server actually used
      // (e.g. "Photos (1)" if "Photos" already exists at the destination) -
      // prefer it over the row's cached name.
      const restoredName = res.name ?? f.name;
      if (res.restored_to_root) {
        toast.info(t('common.feedback.restored'), t('files.feedback.restorednameRestoredToTheWorkspaceRootItsOriginalFolderIs', { restoredName }));
      } else {
        toast.success(t('common.feedback.restored'), t('files.feedback.restorednameRestored', { name: restoredName }));
      }
      // Restoring drops this row out of the Deleted view - clear explicitly so
      // a stale id for it can't linger in the bulk selection.
      clearSelection(); loadFiles();
    } catch (err) {
      // Surfaces the 409 storage-cap message and the 400 "not a trash root"
      // message from PUT /api/folders/:id rather than a generic failure.
      toast.error(t('common.error.restoreFailed'), apiErrorMessage(err, t('files.error.theFolderCouldNotBeRestored')));
    }
    setRestoringIds((prev) => { const next = new Set(prev); next.delete(f.id); return next; });
  };

  // Row-level restore for a single trashed file - the file-side equivalent of
  // handleRestoreFolder above (same double-click guard).
  const handleRestoreFile = async (f: FileItem) => {
    if (restoringIds.has(f.id)) return;
    setRestoringIds((prev) => new Set(prev).add(f.id));
    try {
      await api(`/api/files/${f.id}`, { method: 'PUT' });
      toast.success(t('common.feedback.restored'), t('files.feedback.fnameRestored', { name: f.name }));
      // Restoring drops this row out of the Deleted view - clear explicitly so
      // a stale id for it can't linger in the bulk selection.
      clearSelection(); loadFiles();
    } catch (err) {
      toast.error(t('common.error.restoreFailed'), apiErrorMessage(err, t('files.error.theFileCouldNotBeRestored')));
    }
    setRestoringIds((prev) => { const next = new Set(prev); next.delete(f.id); return next; });
  };

  const handleRename = async () => {
    if (!renameTarget || !renameName.trim()) return;
    if (await renameItem(renameTarget, renameName, t, locale)) { setRenameTarget(null); loadFiles(); }
  };

  const handleDownload = (fileId: string) => { window.open(`${API_BASE}/api/files/${fileId}/download`, '_blank'); };

  // Only the buffered fallback (a selection too large for a URL) can report a
  // refusal here; the streamed path shows the API's own answer in its tab.
  // Covers both answers this can carry: a selection refused before anything
  // started, and a multi-part download where some parts did not begin. Neither
  // is "Download failed", which claims more than either one says.
  const archiveError = (message: string, note?: ToastOptions) => toast.error(t('common.error.downloadProblem'), message, note);

  // Streamed straight to the browser's downloads (see lib/archive-download):
  // buffering the ZIP into a Blob first pinned the whole archive in memory.
  const handleDownloadFolder = (folderId: string) => {
    // One folder is always one request, however many files are inside it.
    void startArchiveDownload({ folderIds: [folderId] }, { onError: archiveError });
  };

  const handleCopy = async (fileId: string) => {
    if (await copyFile(fileId, currentFolderId, files, t)) loadFiles();
  };

  const handleMove = async (folderId: string | null) => {
    if (!moveOpen) return;
    // The moved row leaves the current folder - clear explicitly so a stale
    // id for it can't linger in the bulk selection.
    if (await moveItem(moveOpen, folderId, files, t)) { setMoveOpen(null); clearSelection(); loadFiles(); }
  };

  const openShare = (fileId: string, fileName: string) => {
    setShareTarget({ target: { kind: 'file', fileIds: [fileId] }, name: fileName });
  };

  const openFolderShare = (folderId: string, folderName: string) => {
    setShareTarget({ target: { kind: 'folder', folderId }, name: folderName });
  };

  // Microsoft 365's Share button (CheckFileInfo FileSharingUrl and
  // CheckContainerInfo SharingUrl, apps/api/src/lib/wopi/urls.ts) lands here
  // as ?share=<fileId> or ?share_folder=<folderId>: dosya's own share dialog
  // opens for it, once, and the parameter leaves the URL.
  const shareIntent = useRef({ file: searchParams.get('share'), folder: searchParams.get('share_folder') });
  useEffect(() => {
    const { file, folder } = shareIntent.current;
    if (!file && !folder) return;
    shareIntent.current = { file: null, folder: null };
    const next = new URLSearchParams(searchParams);
    next.delete('share');
    next.delete('share_folder');
    setSearchParams(next, { replace: true });
    if (!can('create_share_links')) return;
    let cancelled = false;
    (async () => {
      try {
        if (file) {
          const res = await api<{ ok: boolean; file?: { id: string; name: string } }>(`/api/files/${encodeURIComponent(file)}`);
          if (!cancelled && res.ok && res.file) openShare(res.file.id, res.file.name);
        } else if (folder) {
          const res = await api<{ ok: boolean; folder?: { id: string; name: string } }>(`/api/folders/${encodeURIComponent(folder)}`);
          if (!cancelled && res.ok && res.folder) openFolderShare(res.folder.id, res.folder.name);
        }
      } catch { /* gone, or not visible to this user: nothing to share */ }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * Share the current selection behind one link.
   *
   * A link is one folder OR a set of files - never both, because the API has no
   * row shape for a mixed share. The bulk button is disabled outside those two
   * cases (see the toolbar), so this only ever sees a valid selection.
   */
  const openBulkShare = () => {
    const fileIds = Array.from(selected);
    const folderIds = Array.from(selectedFolders);

    // Belt-and-braces: the toolbar button is disabled for a mixed selection,
    // so this is unreachable today, but the function must not depend on that
    // to stay correct - a second caller (a shortcut, a command palette, a
    // drop target) must not be able to reopen the silent-partial-share bug.
    if (fileIds.length > 0 && folderIds.length > 0) return;

    if (fileIds.length === 0 && folderIds.length === 1) {
      const f = folders.find((x) => x.id === folderIds[0]);
      openFolderShare(folderIds[0], f?.name ?? t('common.label.folder'));
      return;
    }
    if (fileIds.length === 0) return;

    const name = fileIds.length === 1
      ? files.find((f) => f.id === fileIds[0])?.name ?? t('files.label.1File')
      : t('common.label.filecountFiles', { fileCount: fileIds.length });
    setShareTarget({
      target: fileIds.length === 1
        ? { kind: 'file', fileIds: [fileIds[0]] }
        : { kind: 'bundle', fileIds },
      name,
    });
  };

  const openMoveModal = (id: string, type: 'file' | 'folder') => {
    setMoveOpen({ id, type });
  };

  const openAddToGroup = async (id: string, name: string, type: 'file' | 'folder') => {
    const groups = await loadGroups(wsId, t);
    if (groups) { setAvailableGroups(groups); setAddToGroupTarget({ id, name, type }); }
  };

  const toggleSelect = (id: string) => {
    const file = files.find((f) => f.id === id);
    if (file?.lock_mode === 'full_lock' && !unlockedFiles.has(id)) return;
    setSelected((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  };

  const toggleSelectFolder = (id: string) => {
    setSelectedFolders((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  };

  const selectAll = useCallback(() => {
    setSelected(new Set(files.filter((f) => f.lock_mode !== 'full_lock' || unlockedFiles.has(f.id)).map((f) => f.id)));
    setSelectedFolders(new Set(folders.map((f) => f.id)));
  }, [files, folders, unlockedFiles]);

  const clearSelection = () => { setSelected(new Set()); setSelectedFolders(new Set()); };
  const totalSelected = selected.size + selectedFolders.size;
  // The Live Photo videos a bulk action would carry along. Derived once: the
  // bulk-delete dialog named it three times in a single line, walking the whole
  // page's rows on every render of an open dialog to answer the same question.
  const selectedTwinIds = useMemo(() => liveTwinIds(files, selected), [files, selected]);

  // Drag a file or folder onto another folder to move it. Mouse only: "Move
  // to..." stays the keyboard path. Nothing moves on drop - the drop opens a
  // confirm, and Move there runs the same bulk move as the toolbar.
  // `dropMove` outlives `dropMoveOpen` so the question stays put while the dialog fades out.
  const [dropMove, setDropMove] = useState<{ items: MoveItems; target: MoveDropTarget } | null>(null);
  const [dropMoveOpen, setDropMoveOpen] = useState(false);
  const dropMoveConfirmRef = useRef<HTMLButtonElement>(null);
  const moveDrag = useMoveDrag({
    enabled: !!wsId && canDragInView({ isDeleted: isDeletedView, isHidden: currentFilter === 'hidden', isLibrary: isLibraryView }),
    workspaceId: wsId,
    // A group spans folders, so where its items live is unknown here.
    sourceFolderId: currentGroup ? undefined : currentFolderId,
    selectedFiles: selected,
    selectedFolders,
    countLabel: (count) => t('files.label.dragCountItems', { count }),
    itemLabel: (item) => (item.kind === 'file' ? files.find((f) => f.id === item.id) : folders.find((f) => f.id === item.id))?.name,
    onDrop: (items, target) => { setDropMove({ items, target }); setDropMoveOpen(true); },
  });
  // Dragging needs the permission "Move to..." asks for that kind of item.
  const fileDragProps = (f: FileItem) => (can('upload_files') ? moveDrag.dragSourceProps({ id: f.id, kind: 'file' }) : {});
  const folderDragProps = (f: FolderItem) => (can('rename_folders') ? moveDrag.dragSourceProps({ id: f.id, kind: 'folder' }) : {});
  // Design standard for confirmations: "Are you sure?" as the title, and a
  // description that says exactly what is about to move where.
  const dropMoveDescription = (m: { items: MoveItems; target: MoveDropTarget }) => {
    const fileCount = m.items.fileIds.length;
    const folderCount = m.items.folderIds.length;
    const folder = <strong className="font-semibold text-foreground"><bdi>{m.target.name}</bdi></strong>;
    if (fileCount + folderCount === 1) {
      const name = fileCount === 1
        ? files.find((f) => f.id === m.items.fileIds[0])?.name
        : folders.find((f) => f.id === m.items.folderIds[0])?.name;
      if (name) {
        return richText(t('files.description.youAreMovingNameToFolder'), {
          name: <strong className="font-semibold text-foreground"><bdi>{name}</bdi></strong>,
          folder,
        });
      }
    }
    if (fileCount > 0 && folderCount > 0) {
      return richText(t('files.description.youAreMovingFilesAndFoldersToFolder', { files: fileCount, folders: folderCount }), { folder });
    }
    return fileCount > 0
      ? richText(t('files.description.youAreMovingFilesToFolder', { files: fileCount }), { folder })
      : richText(t('files.description.youAreMovingFoldersToFolder', { folders: folderCount }), { folder });
  };
  const confirmDropMove = () => {
    if (!dropMove || !dropMoveOpen) return;
    const { items, target } = dropMove;
    setDropMoveOpen(false);
    void applyBulkMove(target.id, items);
  };
  // The bulk bar collapses instead of unmounting (see its render below), so the
  // count has to survive the collapse - otherwise the label reads "0 selected"
  // for the 140ms it spends shrinking.
  const lastSelectedCount = useRef(0);
  const lastSelectionHadFiles = useRef(false);
  const lastSelectionCanShare = useRef(false);
  if (totalSelected > 0) {
    lastSelectedCount.current = totalSelected;
    lastSelectionHadFiles.current = selected.size > 0;
    lastSelectionCanShare.current = canShareSelection(selected.size, selectedFolders.size);
  }
  const shownSelected = totalSelected || lastSelectedCount.current;
  const shownSelectionHasFiles = totalSelected > 0 ? selected.size > 0 : lastSelectionHadFiles.current;
  // Same reason as the count above: the Share button's verdict has to survive
  // the collapse, or it flips to disabled and grows a tooltip for the 140ms the
  // bar spends shrinking.
  const shownCanShare = totalSelected > 0
    ? canShareSelection(selected.size, selectedFolders.size)
    : lastSelectionCanShare.current;

  // Bulk delete is confirmation-gated (see the bulk-delete dialog near the
  // single-item one below). Deleting a folder takes everything inside it, and
  // the bulk bar's Delete button sits one click away from Download/Move, so
  // firing the request straight from the toolbar was too easy to do by
  // accident. `bulkDeleteConfirm` holds the pending mode; these two runners
  // are only ever reached from the dialog's confirm button.
  //
  // 20 file ids per batch-delete request: small enough that the progress bar
  // moves visibly on a 100-item selection, large enough that request overhead
  // stays a rounding error (the endpoint itself accepts up to 500). Folders go
  // one at a time in bounded passes, as the single-folder delete does.
  const SOFT_DELETE_CHUNK = 20;
  const runBulkDelete = async () => {
    // The confirm button takes a second click while its dialog fades out, and a
    // second run finds everything moved already and would call that a failure.
    if (bulkBusy) return;
    setBulkDeleteConfirm(null);
    setBulkBusy(true);
    // One batch-delete request over the whole selection has no observable
    // progress, so the selection is chunked and sent sequentially - each chunk
    // that lands moves the bar. Soft delete stays non-cancelable: the modal
    // blocks until every chunk settles, matching the old all-or-nothing feel.
    const fileIds = Array.from(selected);
    // The photos that take their video along, uncounted. One that was picked itself is in `fileIds`.
    const stills = files.filter((f) => f.live_video_id && !selected.has(f.live_video_id));
    const folderIds = Array.from(selectedFolders);
    const total = fileIds.length + folderIds.length;
    let done = 0;
    let failed = 0;
    let filesMoved = 0;
    const partial: UnfinishedFolder[] = [];
    const send = patiently();
    setBulkProgress({ done, total, permanent: false });
    for (const chunk of chunkSelection(fileIds, [], SOFT_DELETE_CHUNK)) {
      const size = chunk.file_ids.length;
      const { moved } = await moveFilesToTrash(wsId, chunk.file_ids, stills, send);
      failed += size - moved;
      done += size;
      setBulkProgress({ done, total, permanent: false });
    }
    for (const id of folderIds) {
      const name = folders.find((f) => f.id === id)?.name ?? t('files.label.aFolder');
      const before = filesMoved;
      try {
        const outcome = await trashFolderInPasses(
          id,
          (path) => send(() => api<PurgeResponse>(path, { method: 'DELETE' })),
          (moved) => { filesMoved = before + moved; setBulkProgress({ done, total, permanent: false, filesMoved }); },
        );
        if (!outcome.complete) {
          failed += 1;
          partial.push({ name, filesAffected: outcome.filesAffected, remaining: outcome.remaining });
        }
      } catch (err) {
        failed += 1;
        const progress = purgeProgressOf(err);
        if (progress) partial.push({ name, filesAffected: progress.filesAffected, remaining: progress.remaining });
      }
      done += 1;
      setBulkProgress({ done, total, permanent: false, filesMoved });
    }
    setBulkProgress(null);
    setBulkBusy(false);
    clearSelection(); loadFiles();
    if (failed === 0) toast.success(t('common.feedback.deleted'), t('files.feedback.totalPluralOneItemOtherItemsDeleted', { total }));
    else toast.error(t('files.error.someItemsCouldNotBeDeleted'), [t('files.error.totalfailedDeletedFailedFailed', { totalFailed: total - failed, failed }), partialProgressNote(partial)].filter(Boolean).join(' '));
  };

  const bulkDownloadZip = async () => {
    // A selection too long for one URL arrives as several ZIPs (see
    // lib/archive-download), so say how many rather than promising "your ZIP"
    // while three downloads land. `parts === 0` means it was refused and
    // `onError` has already said why.
    const { parts } = await startArchiveDownload(
      { fileIds: Array.from(selected), folderIds: Array.from(selectedFolders) },
      { onError: archiveError },
    );
    if (parts === 1) toast.success(t('common.feedback.downloadStarted'), t('files.feedback.yourZipIsBeingPreparedByTheBrowser'));
    else if (parts > 1) toast.success(t('common.feedback.downloadStarted'), t('files.feedback.tooManyItemsForOneFileArrivingAsPartsZips', { parts }));
  };

  const bulkMove = () => { if (totalSelected > 0) setBulkMoveOpen(true); };

  // The bulk runners below use runBulk rather than an awaited for-loop: a
  // 50-item selection used to cost 50 sequential round trips, which is what
  // made these actions feel hung. A selection of several hundred meets the
  // request limit, so each of them sends through its own patiently().
  //
  // `items` defaults to the selection (the toolbar's Move); a drag-and-drop
  // move passes what was dragged, which may be one unselected row.
  const applyBulkMove = async (
    destFolderId: string | null,
    items: MoveItems = { fileIds: Array.from(selected), folderIds: Array.from(selectedFolders) },
  ) => {
    setBulkBusy(true);
    const send = patiently();
    // What the server said for each refused item ("Cannot move a folder into
    // its own subfolder"), so the toast can say why instead of guessing.
    const reasons: string[] = [];
    const noteFailure = (err: unknown): never => {
      reasons.push(apiErrorMessage(err, t('files.error.theFileCouldNotBeMoved')));
      throw err;
    };
    const wentAlong = new Set<string>();
    const moveFile = (id: string) => send(() =>
      api(`/api/files/${id}/move`, { method: 'PUT', body: JSON.stringify({ folder_id: destFolderId }) }));
    const fileRes = await runBulk(items.fileIds, async (id) => {
      await moveFile(id).catch(noteFailure);
      wentAlong.add(id);
    });
    // Move takes a Live Photo's twin along, exactly as the single-file move
    // and the bulk delete do. The twin's own row is often not selected (the
    // grid collapses it under the still), so it is added by the same rule -
    // and kept out of the counts, which report the selection the user made.
    // It stays when its photo was refused: moved alone, it would pair up with
    // the photo that has its name over there.
    const picked = new Set(items.fileIds);
    const videosLeft: unknown[] = [];
    await runBulk(liveTwinIds(files, wentAlong).filter((id) => !picked.has(id)), (id) => moveFile(id).catch((err) => {
      if (!isAlreadyThere(err)) videosLeft.push(err);
    }));
    // circular-move / already-here errors land in `fail`
    const folderRes = await runBulk(items.folderIds, (id) => send(() =>
      api(`/api/folders/${id}/move`, { method: 'PUT', body: JSON.stringify({ parent_id: destFolderId }) })).catch(noteFailure));
    const ok = fileRes.ok + folderRes.ok;
    const fail = fileRes.fail + folderRes.fail;
    setBulkBusy(false);
    setBulkMoveOpen(false); clearSelection(); loadFiles();
    const withVideos = (body: string) => (videosLeft.length ? `${body} ${videosLeftNote(videosLeft, t)}` : body);
    if (fail === 0) {
      const say = videosLeft.length ? toast.info : toast.success;
      say(t('files.feedback.moved'), withVideos(t('files.feedback.okPluralOneItemOtherItemsMoved', { ok })));
      return;
    }
    const reason = mostCommon(reasons);
    if (!reason) toast.info(t('files.feedback.moveFinished'), withVideos(t('files.error.okMovedFailSkippedEGCanTMoveAFolderIntoItself', { ok, fail })));
    else if (ok === 0 && fail === 1) toast.error(t('common.error.moveFailed'), reason);
    else if (ok === 0) toast.error(t('common.error.moveFailed'), t('files.error.okMovedFailNotMovedReason', { ok, fail, reason }));
    else toast.info(t('files.feedback.moveFinished'), withVideos(t('files.error.okMovedFailNotMovedReason', { ok, fail, reason })));
  };

  const bulkRestore = async () => {
    setBulkBusy(true);
    const send = patiently();
    const fileRes = await runBulk(Array.from(selected), (id) => send(() =>
      api(`/api/files/${id}`, { method: 'PUT' })));
    const folderRes = await runBulk(Array.from(selectedFolders), (id) => send(() =>
      api<{ ok: boolean; restored_to_root?: boolean }>(`/api/folders/${id}`, { method: 'PUT' })));
    const ok = fileRes.ok + folderRes.ok;
    const fail = fileRes.fail + folderRes.fail;
    const toRoot = folderRes.results.filter((r) => r?.restored_to_root).length;
    setBulkBusy(false);
    clearSelection(); loadFiles();
    if (fail > 0) toast.error(t('files.error.someItemsCouldNotBeRestored'), t('files.error.okRestoredFailFailed', { ok, fail }));
    else if (toRoot > 0) toast.info(t('common.feedback.restored'), t('files.feedback.okPluralOneItemOtherItemsRestoredTorootWent', { ok, toRoot }));
    else toast.success(t('common.feedback.restored'), t('files.feedback.okPluralOneItemOtherItemsRestored', { ok }));
  };

  // `explicit` is Empty trash handing over the whole trash, counted across
  // every page; without it the run takes the selection, as the bulk bar does.
  const runBulkPermanentDelete = async (explicit?: TrashContents) => {
    setBulkDeleteConfirm(null);
    setBulkBusy(true);
    bulkCancelRef.current = new AbortController();
    const { signal } = bulkCancelRef.current;
    const send = patiently(signal);
    setBulkCancelRequested(false);
    const fileIds = explicit ? explicit.fileIds : Array.from(selected);
    const folderIds = explicit ? explicit.folderIds : Array.from(selectedFolders);
    const total = fileIds.length + folderIds.length;
    let done = 0;
    setBulkProgress({ done, total, permanent: true });
    // Cancel stops launching new requests; the few already in flight settle
    // first, so `done` can still tick up briefly after the click.
    const opts = {
      shouldStop: () => signal.aborted,
      onItemDone: () => { done++; setBulkProgress({ done, total, permanent: true }); },
    };
    // Permanent delete is a SECOND DELETE on the item itself - there is no
    // /permanent sub-route, and the one this used to call 404'd silently
    // while still reporting success. `if_trashed`: what somebody restored since
    // the list was read stays, and counts as not deleted.
    const fileRes = await runBulk(fileIds, (id) => send(() =>
      api(`/api/files/${id}?if_trashed=1`, { method: 'DELETE' })), BULK_CONCURRENCY, opts);
    // Folders go through the same bounded loop the row-level purge uses: the
    // API empties one until its round-trip budget runs out and answers 202,
    // expecting to be asked again. Counting that 202 as a finished item is how
    // this path used to report "1 item permanently deleted" over a folder that
    // was still half full.
    // `shouldStop` is threaded INTO the loop as well as into runBulk: without
    // it a cancel waits out the whole inner purge - up to fifty sequential
    // round trips for the folder already in flight.
    const failedPartials = new Map<string, { filesAffected: number; remaining: number }>();
    const folderRes = await runBulk(folderIds, (id) =>
      purgeTrashedFolder(
        () => send(() => api<PurgeResponse>(`/api/folders/${id}?if_trashed=1`, { method: 'DELETE' })),
        { shouldStop: () => signal.aborted },
      ).catch((err: unknown) => {
        // runBulk swallows the rejection to keep the batch going, so the work
        // this folder had already done is recorded here or lost.
        const progress = purgeProgressOf(err);
        if (progress) failedPartials.set(id, progress);
        throw err;
      }),
      BULK_CONCURRENCY, opts);

    // The row is still in the listing (an unfinished purge deliberately leaves
    // it there), so its name is to hand.
    const folderName = (id: string) => folders.find((f) => f.id === id)?.name ?? t('files.label.aFolder');
    const completedFolders = folderRes.results.filter((r) => r?.complete).length;
    const unfinished = folderRes.results
      .map((outcome, i) => ({ outcome, id: folderIds[i] }))
      .filter((r): r is { outcome: PurgeOutcome; id: string } => !!r.outcome && !r.outcome.complete)
      .map(({ outcome, id }) => ({
        name: folderName(id),
        filesAffected: outcome.filesAffected,
        remaining: outcome.remaining,
      }));
    const failedProgress = [...failedPartials].map(([id, progress]) => ({
      name: folderName(id),
      filesAffected: progress.filesAffected,
      remaining: progress.remaining,
    }));

    // Only files that went and folders that FINISHED are deleted items.
    const deleted = fileRes.ok + completedFolders;
    const fail = fileRes.fail + folderRes.fail;
    const skipped = total - fileRes.ok - folderRes.ok - fail;
    setBulkProgress(null);
    setBulkBusy(false);
    setBulkCancelRequested(false);
    clearSelection(); loadFiles();
    if (signal.aborted) {
      // A half-emptied folder is still in the trash, and says so here - along
      // with what it did manage before the cancel landed.
      const message = bulkPurgeCancelled({
        deleted,
        leftInTrash: skipped + fail + unfinished.length,
        partial: [...unfinished, ...failedProgress],
      });
      toast.info(message.title, message.body);
    } else if (unfinished.length > 0) {
      const message = bulkPurgeStillEmptying({ deleted, failed: fail, incomplete: unfinished });
      toast.info(message.title, message.body);
    } else if (fail === 0) {
      toast.success(t('common.feedback.deleted'), t('files.feedback.deletedPluralOneItemOtherItemsPermanentlyDeleted', { deleted }));
    } else {
      const note = partialProgressNote(failedProgress);
      toast.error(t('files.error.someItemsCouldNotBeDeleted'), t('files.error.deletedDeletedFailFailedHasnote', { deleted, fail, hasNote: note ? 'true' : 'other', note }));
    }
  };

  // Empty trash. Opening the dialog starts the count; the confirm button only
  // comes alive once it lands and the workspace name has been typed.
  const openEmptyTrash = async () => {
    const run = ++emptyTrashRun.current;
    setEmptyTrash({ phase: 'counting' });
    // The name is what gets typed; without it the dialog could never be confirmed.
    if (!workspaceName) void useSession.getState().fetchWorkspaces().catch(() => {});
    try {
      const contents = await collectTrash(
        (page) => fetchFilesListing(trashPagePath(wsId, page)),
        { file: canDeleteFile, folder: canDeleteFolder },
        { shouldStop: () => emptyTrashRun.current !== run },
      );
      if (emptyTrashRun.current === run) setEmptyTrash({ phase: 'ready', contents });
    } catch (err) {
      if (emptyTrashRun.current === run) setEmptyTrash({ phase: 'error', message: apiErrorMessage(err, t('files.error.weCouldntLoadTheTrash')) });
    }
  };
  const closeEmptyTrash = () => { emptyTrashRun.current++; setEmptyTrash(null); };
  const confirmEmptyTrash = (contents: TrashContents) => {
    closeEmptyTrash();
    void runBulkPermanentDelete(contents);
  };

  // ── Drag and drop ─────────────────────────────────────────

  // The trash is read-only - a drop there would try to upload into a
  // trashed folder (or the root while merely browsing trash), so uploading
  // is disabled outright rather than left to fail server-side. preventDefault
  // /stopPropagation must still run unconditionally though - skipping them
  // (as this used to) leaves the browser's native drop behaviour unguarded,
  // so a stray file drop navigates the whole tab away from the app.
  //
  // A drag-to-move (MOVE_DRAG_TYPE, see useMoveDrag) is never an upload: no
  // overlay, and over anything that is not a valid folder target the drop is
  // refused ("none") rather than handed to the upload runner.
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault(); e.stopPropagation();
    if (isMoveDrag(e.dataTransfer)) { e.dataTransfer.dropEffect = 'none'; return; }
    if (!isDeletedView) setDragging(true);
  };
  const handleDragLeave = (e: React.DragEvent) => { e.preventDefault(); e.stopPropagation(); if (isMoveDrag(e.dataTransfer)) return; if (e.currentTarget === e.target) setDragging(false); };
  // Dropped files are handed to the shared upload runner, same as the Uploads
  // page. It sends credentials, uses multipart above the size threshold, and
  // surfaces per-file progress/retry in the dock. The previous inline loop
  // uploaded sequentially with a single credential-less PUT and swallowed
  // every failure, so a rejected upload looked identical to a successful one.
  //
  // uploadFromDrop must be called SYNCHRONOUSLY here: it reads dataTransfer.items
  // (the only API that can see inside a dropped folder) before its first await,
  // and that list is dead the moment this handler returns.
  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault(); e.stopPropagation(); setDragging(false);
    if (isMoveDrag(e.dataTransfer)) return;
    if (isDeletedView || !wsId) return;
    // In a group view there is no current folder, so the file lands at the
    // workspace root - passing the group makes the runner enrol it once the
    // upload finishes, so it appears where it was dropped.
    void uploadFromDrop(
      e.dataTransfer,
      { workspace_id: wsId, folder_id: uploadFolderId, group_id: currentGroup || null },
      currentGroup ? { note: t('files.description.filesWillBeAddedToThisGroup') } : {},
    ).then((res) => {
      // Folders exist server-side before their files finish uploading, so the
      // listing has to be refetched or the tree the user just dropped is
      // invisible until they navigate away and back.
      if (res.folders > 0) loadFiles();
    });
  };

  // ── Keyboard: one Tab stop for the whole listing ───────────
  //
  // Ported from the desktop Files page. Every row and card has an open
  // control (ItemOpen below): Enter opens, Space selects, the arrows move,
  // Shift+arrows extend the selection, Shift+F10 or the menu key opens the
  // item's menu, Delete and F2 act on it. Only one of them is in the Tab
  // order at a time (roving tabindex), so Tab moves past the listing in one
  // step instead of through every row.

  const listingRef = useRef<HTMLDivElement>(null);
  /** The listing in on-screen order: folders first, then the files of the view on screen. */
  const navItems = useMemo<NavItem[]>(() => [
    ...folders.map((f) => ({ key: `d:${f.id}`, kind: 'folder' as const, id: f.id, name: f.name, folder: f })),
    ...(viewMode === 'list' ? listFiles : gridFiles).map((f) => ({ key: `f:${f.id}`, kind: 'file' as const, id: f.id, name: f.name, file: f })),
  ], [folders, listFiles, gridFiles, viewMode]);
  const navIndex = useMemo(() => new Map(navItems.map((it, i) => [it.key, i])), [navItems]);
  /** The item that holds the listing's Tab stop. */
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const tabStopKey = focusKey !== null && navIndex.has(focusKey) ? focusKey : navItems[0]?.key ?? null;
  /** Where a Shift+arrow range starts. */
  const selectAnchor = useRef<string | null>(null);
  /** After opening a folder from the keyboard: focus its first item once its own listing is on screen. */
  const pendingFocus = useRef<{ folder: string | null } | null>(null);

  const navElement = (key: string): HTMLElement | null => {
    for (const el of listingRef.current?.querySelectorAll<HTMLElement>('[data-nav-key]') ?? []) {
      if (el.getAttribute('data-nav-key') === key) return el;
    }
    return null;
  };
  const focusNavElement = (el: HTMLElement) => {
    el.focus({ preventScroll: true });
    el.scrollIntoView?.({ block: 'nearest' });
  };
  const moveFocusTo = (index: number) => {
    const item = navItems[index];
    if (!item) return;
    setFocusKey(item.key);
    const el = navElement(item.key);
    if (el) focusNavElement(el);
  };

  // The previous folder's rows stay on screen (keepPreviousData) until the
  // new listing lands, so wait for the real one before taking focus.
  useLayoutEffect(() => {
    const want = pendingFocus.current;
    if (!want || loading || listing.isPlaceholder || currentFolderId !== want.folder) return;
    pendingFocus.current = null;
    const first = navItems[0];
    if (!first) return;
    const el = navElement(first.key);
    if (el) { setFocusKey(first.key); focusNavElement(el); }
  });

  /**
   * The item a navigation key moves to, or null for a key that is not one.
   * The list moves by row. The grid moves by what is on screen: Up/Down go
   * to the nearest card in the row above or below (the folder and file
   * grids have their own column counts), Left/Right follow the reading
   * direction.
   */
  const navTarget = (key: string, index: number, from: HTMLElement): number | null => {
    const last = navItems.length - 1;
    if (key === 'Home') return 0;
    if (key === 'End') return last;
    if (viewMode === 'list') {
      if (key === 'ArrowDown') return Math.min(last, index + 1);
      if (key === 'ArrowUp') return Math.max(0, index - 1);
      return null;
    }
    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      const forward = (key === 'ArrowRight') !== (dir === 'rtl');
      return Math.max(0, Math.min(last, index + (forward ? 1 : -1)));
    }
    if (key !== 'ArrowDown' && key !== 'ArrowUp') return null;
    const down = key === 'ArrowDown';
    const here = from.getBoundingClientRect();
    if (here.width > 0 || here.height > 0) {
      const midY = here.top + here.height / 2;
      const midX = here.left + here.width / 2;
      let best: { i: number; dy: number; dx: number } | null = null;
      for (const el of listingRef.current?.querySelectorAll<HTMLElement>('[data-nav-key]') ?? []) {
        const i = navIndex.get(el.getAttribute('data-nav-key') ?? '');
        if (i === undefined || i === index) continue;
        const r = el.getBoundingClientRect();
        if (down ? r.top <= midY : r.bottom >= midY) continue;
        const dy = Math.abs(r.top - here.top);
        const dx = Math.abs(r.left + r.width / 2 - midX);
        if (!best || dy < best.dy - 1 || (Math.abs(dy - best.dy) <= 1 && dx < best.dx)) best = { i, dy, dx };
      }
      // Nothing that way: the edge of the grid stays put.
      return best ? best.i : index;
    }
    // No layout to measure: step by the grid's column count.
    const grid = from.closest('[data-nav-grid]');
    const cols = grid ? Math.max(1, getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length) : 1;
    return Math.max(0, Math.min(last, index + (down ? cols : -cols)));
  };

  /** Shift+arrow: the selection becomes the run from the anchor to `to`. */
  const selectRange = (fromKey: string, to: number) => {
    const from = navIndex.get(fromKey) ?? to;
    const lo = Math.min(from, to);
    const hi = Math.max(from, to);
    const fileIds = new Set<string>();
    const folderIds = new Set<string>();
    for (let i = lo; i <= hi; i++) {
      const it = navItems[i];
      if (it.kind === 'folder') folderIds.add(it.id);
      else if (it.file.lock_mode !== 'full_lock' || unlockedFiles.has(it.id)) fileIds.add(it.id);
    }
    setSelected(fileIds);
    setSelectedFolders(folderIds);
  };

  const openItem = (item: NavItem) => {
    if (item.kind === 'folder') {
      // Focus would fall to the page when this row goes; give it to the
      // first item of the folder being opened instead.
      pendingFocus.current = { folder: item.id };
      navigateToFolder(item.id);
    } else {
      openFileWithLockCheck(item.file, 'view');
    }
  };

  /** Delete on a focused item: the selection it belongs to, else the item itself. False when not allowed. */
  const deleteFromKeyboard = (item: NavItem): boolean => {
    const inSelection = item.kind === 'file' ? selected.has(item.id) : selectedFolders.has(item.id);
    if (inSelection && totalSelected > 1) {
      if (!isDeletedView && !can('delete_any_file') && !can('delete_own_files')) return false;
      setBulkDeleteConfirm({ permanent: isDeletedView });
      return true;
    }
    if (item.kind === 'folder') {
      const f = item.folder;
      if (isDeletedView) {
        // Only a trash root can be purged (a descendant 400s), as the row menu says.
        if (!f.is_trash_root || !canDeleteFolder(f)) return false;
        setDeleteTarget({ id: f.id, name: f.name, type: 'folder', permanent: true, fileCount: f.file_count });
        return true;
      }
      if (!can('delete_any_file') && !can('delete_own_files')) return false;
      setDeleteTarget({ id: f.id, name: f.name, type: 'folder' });
      return true;
    }
    if (!canDeleteFile(item.file)) return false;
    setDeleteTarget(fileDeleteTarget(item.file));
    return true;
  };

  const renameFromKeyboard = (item: NavItem): boolean => {
    if (isDeletedView || !can(item.kind === 'folder' ? 'rename_folders' : 'rename_files')) return false;
    setRenameTarget({ id: item.id, name: item.name, type: item.kind });
    setRenameName(item.name);
    return true;
  };

  const onItemKey = (e: ReactKeyboardEvent<HTMLElement>, item: NavItem) => {
    const index = navIndex.get(item.key);
    if (index === undefined) return;
    const k = e.key;
    if (k === 'Enter') { e.preventDefault(); openItem(item); return; }
    if (k === ' ') {
      // Always handled: a Space the button kept would click it, and a click opens.
      e.preventDefault();
      if (item.kind === 'folder') toggleSelectFolder(item.id); else toggleSelect(item.id);
      selectAnchor.current = item.key;
      return;
    }
    if (isMenuKey(e)) {
      e.preventDefault();
      e.stopPropagation();
      setCtxPos({ ...pointUnder(e.currentTarget, dir), keyboard: true });
      setCtxTarget(item.kind === 'folder' ? { type: 'folder', item: item.folder } : { type: 'file', item: item.file });
      return;
    }
    // Handled here, so the page's own Delete/F2 (which act on the selection
    // or the detail panel's file) must not run a second time.
    if (k === 'Delete' || k === 'Backspace') { if (deleteFromKeyboard(item)) { e.preventDefault(); e.stopPropagation(); } return; }
    if (k === 'F2') { if (renameFromKeyboard(item)) { e.preventDefault(); e.stopPropagation(); } return; }
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const to = navTarget(k, index, e.currentTarget);
    if (to === null) return;
    e.preventDefault();
    if (e.shiftKey) selectRange(selectAnchor.current ?? item.key, to);
    else selectAnchor.current = navItems[to]?.key ?? null;
    moveFocusTo(to);
  };

  /** Props for one item's open control. */
  const itemOpenProps = (item: NavItem): ItemOpenProps => ({
    navKey: item.key,
    name: item.name,
    tabbable: item.key === tabStopKey,
    onKeyDown: (e) => onItemKey(e, item),
    onFocus: () => setFocusKey((cur) => (cur === item.key ? cur : item.key)),
  });
  const folderNav = (f: FolderItem): NavItem => ({ key: `d:${f.id}`, kind: 'folder', id: f.id, name: f.name, folder: f });
  const fileNav = (f: FileItem): NavItem => ({ key: `f:${f.id}`, kind: 'file', id: f.id, name: f.name, file: f });

  /** A folder's "more" menu: the same in a list row and on a grid card. */
  const folderDropdown = (f: FolderItem): ReactNode => (isDeletedView ? (
    f.is_trash_root && canDeleteFolder(f) && (
      <FileDropdown
        name={f.name}
        onRestore={() => handleRestoreFolder(f)}
        restoreDisabled={restoringIds.has(f.id)}
        onDelete={() => setDeleteTarget({ id: f.id, name: f.name, type: 'folder', permanent: true, fileCount: f.file_count })}
        deleteLabel={t('files.action.deletePermanently')}
      />
    )
  ) : (
    <FileDropdown
      name={f.name}
      onDownload={() => handleDownloadFolder(f.id)}
      onRename={() => { setRenameTarget({ id: f.id, name: f.name, type: 'folder' }); setRenameName(f.name); }}
      onMove={() => openMoveModal(f.id, 'folder')}
      onDelete={() => setDeleteTarget({ id: f.id, name: f.name, type: 'folder' })}
      onAddToGroup={() => openAddToGroup(f.id, f.name, 'folder')}
    />
  ));

  // ── Keyboard shortcuts ────────────────────────────────────

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const el = e.target instanceof HTMLElement ? e.target : null;
      if (el && (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable)) return;
      // The viewer has its own keys, and a dialog or menu keeps its own.
      if (viewerFile || overlayOwnsKeyboard(el)) return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        // Multi-select wins over the detail panel. This used to look at
        // `selectedFile` only, so Ctrl+A followed by Delete silently deleted
        // one file and left the other 99 selected rows untouched.
        if (selected.size > 0 || selectedFolders.size > 0) {
          e.preventDefault();
          setBulkDeleteConfirm({ permanent: isDeletedView });
        } else if (selectedFile) {
          // `selectedFile` can no longer be set while isDeletedView is true -
          // openFileWithLockCheck gates every "open the detail panel" call
          // site - so this branch is already inert in the trash view.
          setDeleteTarget(fileDeleteTarget(selectedFile));
        }
      }
      if ((e.ctrlKey || e.metaKey) && e.key === 'a') {
        e.preventDefault(); selectAll();
      }
      if (e.key === 'F2' && selectedFile) {
        e.preventDefault();
        setRenameTarget({ id: selectedFile.id, name: selectedFile.name, type: 'file' });
        setRenameName(selectedFile.name);
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [selectedFile, viewerFile, selectAll, selected, selectedFolders, isDeletedView]);

  // ── Context menu ───────────────────────────────────────────

  // At the cursor for a right click; under the item for the keyboard (the
  // menu key, Shift+F10), which raises the event with no pointer position.
  const onContextMenu = (e: ReactMouseEvent, type: 'file' | 'folder' | 'blank', item?: FileItem | FolderItem) => {
    e.preventDefault(); e.stopPropagation();
    setCtxPos(menuPoint(e, dir));
    setCtxTarget({ type, item });
  };

  const fileCtxItems = (f: FileItem) => {
    if (isDeletedView) {
      // Read-only in the trash, mirroring folderCtxItems below: a second
      // DELETE on an already-trashed file is a permanent purge (rows + R2
      // object), so this view offers only Restore and an unmistakably
      // irreversible Delete permanently - not the routine "Delete" above,
      // and none of Rename/Copy/Move/Share/Download/Lock/Hide, which 404
      // against the is_deleted=0 predicate those routes filter on anyway.
      // Both doors ask delete_own_files / delete_any_file on the server, so a
      // role without them (a Viewer) is shown neither rather than a 403 toast.
      if (!canDeleteFile(f)) return [{ label: t('files.action.getInfo'), icon: <Info />, onClick: () => setInfoTarget({ type: 'file', item: f }) }];
      return [
        { label: t('common.action.restore'), icon: <RotateCcw />, onClick: () => handleRestoreFile(f), disabled: restoringIds.has(f.id) },
        { label: '', separator: true, onClick: () => {}, icon: null },
        { label: t('files.action.deletePermanently'), icon: <Trash2 />, onClick: () => setDeleteTarget(fileDeleteTarget(f, true)), danger: true },
      ];
    }
    return fileMenuItems(f, {
      t, can, canLock, canHide, canDelete: canDeleteFile(f), isFavourite: favourites.has(f.id),
      onView: () => openFileWithLockCheck(f, 'view'),
      onOpenTextEditor: () => openTextEditor(f.id),
      onDownload: () => handleDownload(f.id),
      onShare: () => openShare(f.id, f.name),
      onComments: () => navigate(`/comments?file_id=${f.id}&workspace_id=${wsId}&name=${encodeURIComponent(f.name)}`),
      onToggleFavourite: () => toggleFavourite(f.id),
      onInfo: () => setInfoTarget({ type: 'file', item: f }),
      onRename: () => { setRenameTarget({ id: f.id, name: f.name, type: 'file' }); setRenameName(f.name); },
      onCopy: () => handleCopy(f.id),
      onMove: () => openMoveModal(f.id, 'file'),
      onAddToGroup: () => openAddToGroup(f.id, f.name, 'file'),
      onUploadVersion: () => setVersionUploadTarget(f.id),
      onVersionHistory: () => openFileWithLockCheck(f, 'view'),
      onLock: () => setLockTarget({ id: f.id, name: f.name, type: 'file', size_bytes: f.size_bytes, extension: f.extension, lock_mode: f.lock_mode }),
      onHide: () => setHideTarget({ id: f.id, name: f.name, type: 'file' }),
      onDelete: () => setDeleteTarget(fileDeleteTarget(f)),
      onReport: currentUserId && f.uploaded_by !== currentUserId
        ? () => setReportTarget({ type: 'file', id: f.id, name: f.name, workspaceId: wsId, reportedUserId: f.uploaded_by })
        : undefined,
    });
  };

  const folderCtxItems = (f: FolderItem) => {
    if (isDeletedView) {
      // Read-only in the trash: browsing (Open) and inspecting (Get info)
      // stay, but nothing that mutates a live folder makes sense here.
      // Restore/Delete permanently only apply to a trash root - a
      // descendant surfaced by browsing into one 400s on both endpoints.
      const items: { label: string; icon: React.ReactNode; onClick: () => void; separator?: boolean; danger?: boolean; disabled?: boolean }[] = [
        { label: t('files.open'), icon: <FolderOpen />, onClick: () => navigateToFolder(f.id) },
        { label: t('files.action.getInfo'), icon: <Info />, onClick: () => setInfoTarget({ type: 'folder', item: f }) },
      ];
      if (f.is_trash_root && canDeleteFolder(f)) {
        items.push(
          { label: '', separator: true, onClick: () => {}, icon: null },
          { label: t('common.action.restore'), icon: <RotateCcw />, onClick: () => handleRestoreFolder(f), disabled: restoringIds.has(f.id) },
          { label: t('files.action.deletePermanently'), icon: <Trash2 />, onClick: () => setDeleteTarget({ id: f.id, name: f.name, type: 'folder', permanent: true, fileCount: f.file_count }), danger: true },
        );
      }
      return items;
    }
    // Same permission mirroring as fileCtxItems. `Move to...` follows
    // rename_folders because that is what folders/[id]/move.ts now checks -
    // that route had no permission check at all, so a viewer could rearrange
    // the whole tree while being refused a rename.
    return [
      { label: t('files.open'), icon: <FolderOpen />, onClick: () => navigateToFolder(f.id) },
      { label: t('common.action.download'), icon: <Download />, hidden: !can('download_files'), onClick: () => handleDownloadFolder(f.id) },
      { label: t('common.action.share'), icon: <Share2 />, hidden: !can('create_share_links'), onClick: () => openFolderShare(f.id, f.name) },
      { label: t('files.action.getInfo'), icon: <Info />, onClick: () => setInfoTarget({ type: 'folder', item: f }) },
      { label: '', separator: true, onClick: () => {}, icon: null },
      { label: t('common.action.rename'), icon: <Pencil />, hidden: !can('rename_folders'), onClick: () => { setRenameTarget({ id: f.id, name: f.name, type: 'folder' }); setRenameName(f.name); } },
      { label: t('files.label.moveTo'), icon: <Move />, hidden: !can('rename_folders'), onClick: () => openMoveModal(f.id, 'folder') },
      { label: t('files.action.addToGroup'), icon: <FolderPlus />, onClick: () => openAddToGroup(f.id, f.name, 'folder') },
      { label: '', separator: true, onClick: () => {}, icon: null },
      { label: f.lock_mode !== 'none' ? t('common.label.unlock') : t('files.label.lock'), icon: <Lock />, hidden: !canLock, onClick: () => setLockTarget({ id: f.id, name: f.name, type: 'folder', file_count: f.file_count, total_size_bytes: f.total_size_bytes, lock_mode: f.lock_mode }) },
      { label: f.is_hidden ? t('files.label.unhide') : t('files.label.hide'), icon: f.is_hidden ? <Eye /> : <EyeOff />, hidden: !canHide, onClick: () => setHideTarget({ id: f.id, name: f.name, type: 'folder' }) },
      { label: '', separator: true, onClick: () => {}, icon: null },
      // Same rule as a file's Report: hidden on a folder you created yourself.
      {
        label: t('moderation.action.report'), icon: <Flag />, hidden: !currentUserId || f.created_by === currentUserId,
        onClick: () => setReportTarget({ type: 'folder', id: f.id, name: f.name, workspaceId: wsId, reportedUserId: f.created_by }),
      },
      { label: t('common.delete'), icon: <Trash2 />, hidden: !can('delete_any_file') && !can('delete_own_files'), onClick: () => setDeleteTarget({ id: f.id, name: f.name, type: 'folder' }), danger: true },
    ];
  };

  const blankCtxItems = isDeletedView
    ? [{ label: t('common.action.refresh'), icon: <RefreshCw />, onClick: () => loadFiles() }]
    : [
        { label: t('common.action.refresh'), icon: <RefreshCw />, onClick: () => loadFiles() },
        { label: '', separator: true, onClick: () => {}, icon: null },
        // "New": no submenus in the shared context menu, so a labelled group.
        { label: t('files.action.new'), heading: true, hidden: !canNewFolder && !canNewFile, onClick: () => {} },
        { label: t('common.label.folder'), icon: <FolderPlus />, hidden: !canNewFolder, onClick: () => setCreateFolderOpen(true) },
        { label: t('files.action.markdownFile'), icon: <FileCode />, hidden: !canNewFile, onClick: () => setNewFileKind('md') },
        { label: t('files.action.textFile'), icon: <FileText />, hidden: !canNewFile, onClick: () => setNewFileKind('txt') },
        { label: t('files.action.wordDocument'), icon: <FileType />, hidden: !canNewFile, onClick: () => setNewFileKind('docx') },
        { label: '', separator: true, hidden: !canNewFolder && !canNewFile, onClick: () => {}, icon: null },
        { label: t('common.action.uploadFiles'), icon: <Upload />, hidden: !can('access_upload') || !can('upload_files'), onClick: () => navigate(uploadHref) },
      ];

  // Carries the current folder, or the current group, through to the Uploads
  // page so a file started from a group view is enrolled into that group when
  // it lands (a group is a flat collection, so it can't be a `folder` target).
  const uploadHref = uploadFolderId
    ? `/uploads?folder=${uploadFolderId}&folder_name=${encodeURIComponent(breadcrumbs.at(-1)?.name ?? '')}`
    : currentGroup
      ? `/uploads?group=${currentGroup}`
      : '/uploads';

  // Column-header sorts (e.g. Uploader ↑) aren't among the six dropdown
  // presets - append a synthetic entry so the trigger still shows a label.
  const sortSelectItems = (SORT_OPTIONS.some((o) => o.value === sortParam)
    ? SORT_OPTIONS.map((o) => ({ value: o.value, label: t(o.labelKey) }))
    : [...SORT_OPTIONS.map((o) => ({ value: o.value, label: t(o.labelKey) })), {
        value: sortParam,
        label: t('files.label.allColumnsfindcSortdirascSelectTrueOther', { ALL_COLUMNSFindC: ALL_COLUMNS.find((c) => c.key === sort.key)?.label ?? sort.key, sortDirAsc: sort.dir === 'asc' ? 'true' : 'false' }),
      }]);

  // In the trash, "Modified" doubles as "Deleted" (its only meaningful
  // reading there) and is forced visible - like the always-on Name column -
  // so a first-time visitor sees when something was removed without having
  // to dig into the column picker.
  //
  // The library table adds the kind's primary date ("Date taken" for photos,
  // "Date created" otherwise) - the column its rows are actually ordered by -
  // and forces it visible for the same reason. The three branches are
  // mutually exclusive: a filter is the trash, a library kind, or neither.
  const displayColumns: ColumnDef[] = useMemo(() => {
    if (libraryKind) return libraryColumnsFor(libraryKind);
    return isDeletedView
      ? ALL_COLUMNS.map((c) => c.key === 'modified'
          ? {
              ...c,
              get label() { return t('common.label.deleted'); },
              render: (f: FileItem) => f.deleted_at ? <DateCell ts={f.deleted_at} /> : '-',
              renderFolder: (f: FolderItem) => f.deleted_at ? <DateCell ts={f.deleted_at} /> : '-',
            }
          : c)
      : ALL_COLUMNS;
  }, [isDeletedView, libraryKind]);
  const effectiveVisibleColumns = useMemo(
    () => {
      if (isLibraryView) return new Set(visibleColumns).add('taken');
      return isDeletedView ? new Set(visibleColumns).add('modified') : visibleColumns;
    },
    [isLibraryView, isDeletedView, visibleColumns],
  );
  // Hoisted out of the row loops: this used to be recomputed per row, so a
  // 100-file listing allocated 100 identical filtered arrays on every render.
  const activeColumns = useMemo(
    () => displayColumns.filter((c) => effectiveVisibleColumns.has(c.key)),
    [displayColumns, effectiveVisibleColumns],
  );

  // Under the rows, and under a page without any: in the trash every row of a
  // page can be left out while later pages still have some to show.
  const pager = pagination && pagination.total_pages > 1 && (
    <div className="flex items-center justify-center gap-2 mt-6">
      <Button variant="outline" size="sm" disabled={currentPage <= 1} onClick={() => { const p = new URLSearchParams(searchParams); p.set('page', String(currentPage - 1)); setSearchParams(p); }}>{t('common.action.previous')}</Button>
      <span className="text-xs text-muted-foreground">{t('files.label.pageCurrentpageOfPaginationtotalPages', { page: currentPage, pageCount: pagination.total_pages })}</span>
      <Button variant="outline" size="sm" disabled={currentPage >= pagination.total_pages} onClick={() => { const p = new URLSearchParams(searchParams); p.set('page', String(currentPage + 1)); setSearchParams(p); }}>{t('common.next')}</Button>
    </div>
  );

  return (
    <div className="flex h-full overflow-hidden">
      {/* Files sidebar */}
      <FilesSidebar
        onFilterChange={(filter) => setSearchParams(filterNavParams(searchParams, filter))}
        onFavouriteClick={async (fileId) => {
          const f = files.find((x) => x.id === fileId);
          if (f) { openFileWithLockCheck(f, 'view'); return; }
          // File not in the current list (e.g. clicked from a group in another
          // folder) - fetch it directly, then open.
          try {
            const res = await api<{ ok: boolean; file?: FileItem }>(`/api/files/${fileId}`);
            if (res.ok && res.file) openFileWithLockCheck(res.file, 'view');
          } catch { toast.error(t('files.error.couldNotOpenFile'), t('files.error.theFileCouldNotBeLoaded')); }
        }}
        onGroupClick={(groupId) => setSearchParams(groupNavParams(searchParams, groupId))}
        folderDrop={{ targetProps: moveDrag.dropTargetProps, isOver: moveDrag.isOver }}
      />

      {/* Main content */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden relative" onContextMenu={(e) => onContextMenu(e, 'blank')} onDragOver={handleDragOver} onDragLeave={handleDragLeave} onDrop={handleDrop}>
        {/* Drop overlay. Always mounted and toggled by data-dragging rather than
            conditionally rendered: unmounting is what made this a hard cut in
            BOTH directions, and an exit animation is impossible on an element
            React has already removed. `invisible` keeps it out of the
            accessibility tree while idle, and transitioning visibility with
            opacity holds it on screen for the length of the fade out. */}
        <div
          data-dragging={dragging ? 'true' : undefined}
          aria-hidden={!dragging}
          className="group/drop invisible absolute inset-0 z-30 flex items-center justify-center rounded-lg border-2 border-dashed border-primary bg-primary/5 opacity-0 transition-[opacity,visibility] duration-150 ease-(--ease-out-strong) pointer-events-none data-dragging:visible data-dragging:opacity-100"
        >
          <div className="flex max-w-full scale-[0.97] flex-col items-center gap-2 px-6 text-primary-text transition-transform duration-150 ease-(--ease-out-strong) group-data-dragging/drop:scale-100 motion-reduce:scale-100 motion-reduce:transition-none">
            <Upload className="size-10" />
            <p className="text-sm font-semibold">{t('files.label.dropFilesOrFoldersToUpload')}</p>
            <p className="max-w-full truncate text-xs opacity-70">{uploadFolderId ? t('files.label.toBreadcrumbsatname', { valueName: breadcrumbs.at(-1)?.name ?? t('common.label.folder').toLocaleLowerCase(locale) }) : t('files.label.toRootFolder')}</p>
          </div>
        </div>
      {/* Toolbar. It wraps: when the path and the controls no longer fit on
          one row, the controls drop to a second row instead of the path being
          drawn over them. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-3 border-b shrink-0">
        {isLibraryView ? (
          /* The library spans every folder, so there is no path to walk -
             the breadcrumb is replaced by the view's name and its size. */
          <div className="flex items-center gap-2.5 text-sm flex-1 min-w-0">
            <LibraryIcon className="size-4 shrink-0" />
            <span className="font-semibold">{KIND_COPY[libraryKind].title}</span>
            <span className="text-xs text-muted-foreground tabular-nums whitespace-nowrap truncate">
              {library.isLoading ? t('common.label.loading') : t('files.label.librarykindAllFolders', { libraryKind: plural(libraryKind, library.total) })}
            </span>
          </div>
        ) : (
          /* The path takes what is left of the row, but never less than
             min-w-64: below that the controls wrap to their own row. Every
             crumb truncates with its full name in the tooltip. A short name
             never shrinks and a long one keeps min-w-16 (a few letters and the
             ellipsis), so no crumb shrinks to a bare chevron. Parent folders
             are capped at max-w-40; the current folder has no cap, so it uses
             the free space and gives way first (flex shrinks the widest most). The clip
             (with a margin, so the drop-target outline still shows) stops a
             very deep path from ever painting over the controls. */
          <div className="flex items-center gap-1 text-sm flex-1 min-w-64 overflow-clip [overflow-clip-margin:4px]">
            {/* Every crumb is also a drop target for drag-to-move; the root is
                named "Home" in the confirm, as the location line names it. */}
            <button onClick={() => navigateToFolder(null)} aria-label={t('common.label.home')} title={t('common.label.home')} {...moveDrag.dropTargetProps({ id: null, name: t('common.label.home') })} className={`shrink-0 rounded-sm text-muted-foreground hover:text-foreground ${moveDrag.isOver(null) ? 'text-foreground outline-2 outline-offset-2 outline-primary bg-primary/10' : ''}`}><Home className="size-4" /></button>
            {/* A deep path keeps the first folder and the last two; the ones in
                between fold into a "..." menu instead of shrinking to bare
                chevrons. */}
            {(breadcrumbs.length > 3
              ? [breadcrumbs[0], null, ...breadcrumbs.slice(-2)]
              : breadcrumbs
            ).map((b, i, shown) => b === null ? (
              <span key="__folded" className="flex items-center gap-1 shrink-0">
                <ChevronRight className="size-3 shrink-0 text-muted-foreground rtl:-scale-x-100" />
                <DropdownMenu>
                  <DropdownMenuTrigger aria-label={t('files.action.more')} title={t('files.action.more')} className="rounded-sm px-0.5 text-muted-foreground hover:text-foreground hover:bg-muted/50">
                    <MoreHorizontal className="size-3.5" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="min-w-44 max-w-72">
                    {breadcrumbs.slice(1, -2).map((h) => (
                      <DropdownMenuItem key={h.id} onClick={() => navigateToFolder(h.id)} className="text-xs">
                        <FolderOpen className="size-3.5 shrink-0" />
                        <span className="truncate" dir="auto">{h.name}</span>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              </span>
            ) : (
              <span key={b.id} className={`flex items-center gap-1 ${b.name.length > 6 ? 'min-w-16' : 'shrink-0'}`}>
                <ChevronRight className="size-3 shrink-0 text-muted-foreground rtl:-scale-x-100" />
                <button onClick={() => navigateToFolder(b.id)} title={b.name} {...moveDrag.dropTargetProps({ id: b.id, name: b.name })} className={`rounded-sm text-xs font-medium hover:text-foreground text-muted-foreground text-start truncate min-w-0 ${i === shown.length - 1 ? '' : 'max-w-40'} ${moveDrag.isOver(b.id) ? 'text-foreground outline-2 outline-offset-2 outline-primary bg-primary/10' : ''}`} dir="auto">{b.name}</button>
              </span>
            ))}
          </div>
        )}
        {/* The controls are one group, so when the row is too narrow they
            move under the path together instead of one at a time. */}
        <div className="flex flex-wrap items-center gap-3 ms-auto">
        <div className="relative w-48">
          <Search className="size-3.5 absolute inset-s-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input value={searchInput} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearchInput(e.target.value)} placeholder={isLibraryView ? KIND_COPY[libraryKind].searchPlaceholder : t('files.placeholder.searchFiles')} className="h-8 text-xs ps-8" />
        </div>
        {isLibraryView ? (
          <Select value={photoSort} onValueChange={(v) => changePhotoSort((v ?? 'taken_desc') as LibrarySort)} items={sortOptions}>
            <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              {sortOptions.map((o) => <SelectItem key={o.value} value={o.value} className="text-xs">{o.label}</SelectItem>)}
            </SelectContent>
          </Select>
        ) : (
          <Select value={sortParam} onValueChange={(v) => changeSort(parseSort(v ?? ''))} items={sortSelectItems}>
            <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              {sortSelectItems.map((o) => <SelectItem key={o.value} value={o.value} className="text-xs">{o.label}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
        {isLibraryView ? (
          /* Every kind can be tiles or a table, so the library gets the same
             grid/list toggle the folder listing has - against its own per-kind
             preference, not `viewMode`. The tile-size toggle only follows the
             tiles (documents included now that they can be a grid); a table is
             one size, and gets the column picker below instead. */
          <>
            <div className="flex border rounded-md overflow-hidden">
              <button title={t('files.action.grid')} aria-label={t('files.action.grid')} aria-pressed={libraryLayout === 'grid'} onClick={() => changeLibraryLayout('grid')} className={`p-1.5 ${libraryLayout === 'grid' ? 'bg-accent text-accent-foreground' : 'hover:bg-muted/50'}`}><Grid3X3 className="size-3.5" /></button>
              <button title={t('files.action.list')} aria-label={t('files.action.list')} aria-pressed={libraryLayout === 'list'} onClick={() => changeLibraryLayout('list')} className={`p-1.5 ${libraryLayout === 'list' ? 'bg-accent text-accent-foreground' : 'hover:bg-muted/50'}`}><List className="size-3.5" /></button>
            </div>
            {libraryLayout === 'grid' && (
              <div className="flex border rounded-md overflow-hidden">
                <button title={t('files.action.smallTiles')} aria-label={t('files.action.smallTiles')} aria-pressed={tileSize === 'small'} onClick={() => changeTileSize('small')} className={`p-1.5 ${tileSize === 'small' ? 'bg-accent text-accent-foreground' : 'hover:bg-muted/50'}`}><ZoomOut className="size-3.5" /></button>
                <button title={t('files.action.largeTiles')} aria-label={t('files.action.largeTiles')} aria-pressed={tileSize === 'large'} onClick={() => changeTileSize('large')} className={`p-1.5 ${tileSize === 'large' ? 'bg-accent text-accent-foreground' : 'hover:bg-muted/50'}`}><ZoomIn className="size-3.5" /></button>
              </div>
            )}
          </>
        ) : (
          <div className="flex border rounded-md overflow-hidden">
            <button aria-label={t('files.action.grid')} title={t('files.action.grid')} aria-pressed={viewMode === 'grid'} onClick={() => changeView('grid')} className={`p-1.5 ${viewMode === 'grid' ? 'bg-accent text-accent-foreground' : 'hover:bg-muted/50'}`}><Grid3X3 className="size-3.5" /></button>
            <button aria-label={t('files.action.list')} title={t('files.action.list')} aria-pressed={viewMode === 'list'} onClick={() => changeView('list')} className={`p-1.5 ${viewMode === 'list' ? 'bg-accent text-accent-foreground' : 'hover:bg-muted/50'}`}><List className="size-3.5" /></button>
          </div>
        )}
        {/* One picker, two tables: the folder listing's list view and the
            library's, each gated on the mode that owns it. */}
        {((viewMode === 'list' && !isLibraryView) || (isLibraryView && libraryLayout === 'list')) && (
          <DropdownMenu open={columnPickerOpen} onOpenChange={setColumnPickerOpen}>
            <DropdownMenuTrigger
              className={`h-8 px-2 text-xs border rounded-md flex items-center gap-1.5 hover:bg-muted/50 ${columnPickerOpen ? 'bg-muted' : ''}`}
              title={t('files.tooltip.tableColumns')}
            >
              <SlidersHorizontal className="size-3.5" /> {t('files.label.columns')}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-44">
              {displayColumns.map((col) => (
                <DropdownMenuCheckboxItem
                  key={col.key}
                  checked={effectiveVisibleColumns.has(col.key)}
                  onCheckedChange={() => toggleColumn(col.key)}
                  closeOnClick={false}
                  disabled={col.key === 'name' || (col.key === 'taken' && isLibraryView) || (isDeletedView && col.key === 'modified')}
                  className="text-xs"
                >
                  {col.label}
                </DropdownMenuCheckboxItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuCheckboxItem
                checked={exactDates}
                onCheckedChange={(v) => setExactDates(!!v)}
                closeOnClick={false}
                className="text-xs"
                title={t('files.tooltip.showTheFullDateAndTimeInEveryDateColumn')}
              >
                {t('files.label.exactDates')}
              </DropdownMenuCheckboxItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {!isDeletedView && (
          <>
            {/* Same gates as the right-click menu's "New" group and Upload
                files entry: these were once shown to every role. */}
            <NewMenu
              onNewFolder={canNewFolder ? () => setCreateFolderOpen(true) : undefined}
              onNewFile={canNewFile ? setNewFileKind : undefined}
              onNewOffice={canNewFile && officeEnabled && !currentGroup ? handleNewInOffice : undefined}
            />
            {can('access_upload') && can('upload_files') && <Link to={uploadHref}><Button size="sm" className="h-8 text-xs gap-1.5"><Upload className="size-3.5" /> {t('common.action.upload')}</Button></Link>}
          </>
        )}
        </div>
      </div>

      {/* Trash notice - items here still count against storage; only a
          permanent delete reclaims it. Static text, not a dismissible
          banner. */}
      {isDeletedView && (
        <div className="flex items-center gap-3 px-5 py-2 border-b shrink-0 text-xs text-muted-foreground bg-muted/30">
          <span className="min-w-0 flex-1">
            {t('files.description.itemsInTheTrashStillCountAgainstYourStorage')}
            {/* With no row to show it stands in the empty state below instead. */}
            {lockedItemsNote && (files.length > 0 || folders.length > 0) && (
              <span className="mt-0.5 block text-foreground">{lockedItemsNote}</span>
            )}
          </span>
          {/* The whole trash, so only offered at its root - inside a trashed
              folder it would read as "empty this folder" - and only to a role
              that may delete anyone's files. A member limited to their own
              would empty part of it; they keep select + Delete permanently. */}
          {!currentFolderId && can('delete_any_file') && (files.length > 0 || folders.length > 0) && (
            <Button
              variant="outline" size="sm"
              className="h-7 shrink-0 text-xs text-destructive border-destructive/30"
              disabled={bulkBusy}
              onClick={() => void openEmptyTrash()}
            >
              <Trash2 className="size-3 me-1" /> {t('files.action.emptyTrash')}
            </Button>
          )}
        </div>
      )}

      {/* Bulk bar. Selecting one file used to insert this row instantly and
          shove the whole grid down by its height; it now collapses on a
          grid-template-rows track. 140ms is deliberately near the perceptual
          floor - selection happens dozens of times a session, so this has to
          read as "the bar was already there", not as an animation. `inert`
          keeps its buttons out of tab order while it is collapsed. */}
      <div
        inert={totalSelected === 0}
        className={`grid shrink-0 transition-[grid-template-rows] duration-[140ms] ease-(--ease-out-strong) motion-reduce:transition-none ${totalSelected > 0 ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}
      >
        <div className="min-h-0 overflow-hidden">
        <div className="flex items-center gap-2 px-5 py-2 bg-primary/10 border-b flex-wrap">
          <Badge variant="secondary">{t('files.status.shownselectedSelected', { totalSelected: shownSelected })}</Badge>
          {bulkBusy && <Loader2 className="size-3.5 animate-spin text-muted-foreground" />}
          {isDeletedView ? (
            <>
              <Button variant="outline" size="sm" className="h-7 text-xs" disabled={bulkBusy} onClick={bulkRestore}><RotateCcw className="size-3 me-1" /> {t('common.action.restore')}</Button>
              <Button variant="outline" size="sm" className="h-7 text-xs text-destructive border-destructive/30" disabled={bulkBusy} onClick={() => setBulkDeleteConfirm({ permanent: true })}><Trash2 className="size-3 me-1" /> {t('files.action.deletePermanently')}</Button>
            </>
          ) : (
            <>
              {can('download_files') && <Button variant="outline" size="sm" className="h-7 text-xs" disabled={bulkBusy} onClick={bulkDownloadZip}><Download className="size-3 me-1" /> {t('files.action.downloadZIP')}</Button>}
              {/* Rendered whenever the role may share at all, unlike its
                  siblings: a folder-only selection needs to be told WHY it
                  cannot share, not handed an empty gap where the button was.
                  A role WITHOUT create_share_links gets no button, because for
                  them there is no selection that would make it work. */}
              {can('create_share_links') && (
                <Button
                  variant="outline" size="sm" className="h-7 text-xs"
                  disabled={bulkBusy || !shownCanShare}
                  title={shownCanShare ? undefined : t('files.action.aLinkCoversOneFolderOrASetOfFiles')}
                  onClick={openBulkShare}
                >
                  <Share2 className="size-3 me-1" /> {t('common.action.share')}
                </Button>
              )}
              {(can('upload_files') || can('rename_folders')) && <Button variant="outline" size="sm" className="h-7 text-xs" disabled={bulkBusy} onClick={bulkMove}><Move className="size-3 me-1" /> {t('files.action.move')}</Button>}
              {(can('delete_any_file') || can('delete_own_files')) && <Button variant="outline" size="sm" className="h-7 text-xs text-destructive border-destructive/30" disabled={bulkBusy} onClick={() => setBulkDeleteConfirm({ permanent: false })}><Trash2 className="size-3 me-1" /> {t('common.delete')}</Button>}
            </>
          )}
          <div className="ms-auto flex gap-1.5">
            <Button variant="outline" size="sm" className="h-7 text-xs" onClick={selectAll}>{t('common.action.selectAll')}</Button>
            <Button variant="outline" size="sm" className="h-7 text-xs" onClick={clearSelection}>{t('common.action.clear')}</Button>
          </div>
        </div>
        </div>
      </div>

      {/* Content + Detail Panel */}
      <div className="flex-1 flex min-h-0">
        {/* File list */}
        <div role="presentation" className="flex-1 overflow-y-auto p-5" onClick={() => setSelectedFile(null)}>
          {/* Cloud import progress - collapses to nothing (empty:hidden) when no job is active */}
          <div className="mb-4 empty:hidden"><ImportProgressCard /></div>
          {isLibraryView ? (
            <LibraryView
              kind={libraryKind}
              months={library.months}
              total={library.total}
              loaded={library.loaded}
              hasMore={library.hasMore}
              isLoading={library.isLoading}
              isLoadingMore={library.isLoadingMore}
              error={library.error}
              search={search}
              selected={selected}
              favourites={favourites}
              unlockedFiles={unlockedFiles}
              activeId={selectedFile?.id ?? null}
              tileSize={tileSize}
              layout={libraryLayout}
              columns={activeColumns}
              uploadHref={uploadHref}
              onLoadMore={library.loadMore}
              onRetry={library.refresh}
              onOpen={(f) => openFileWithLockCheck(f, 'view')}
              onToggleSelect={toggleSelect}
              onSelectMany={(ids) => setSelected((prev) => new Set([...prev, ...ids]))}
              onFavourite={toggleFavourite}
              onContextMenu={(e, f) => onContextMenu(e, 'file', f)}
            />
          ) : loading ? <FileSkeleton view={viewMode} count={lastItemCount.current ?? undefined} /> : folderToUnlock ? (
            /* Not the generic error panel: this is not a failure, it is a gate.
               Reached by clicking a locked folder, deep-linking into one, or an
               unlock token expiring after its hour - all three land here.
               Keyed, so a second lock on the way starts with an empty field. */
            <FolderLockedPanel
              key={folderToUnlock.id}
              folderId={folderToUnlock.id}
              folderName={folderToUnlock.name}
              onUnlocked={(token) => onFolderUnlocked(folderToUnlock.id, token)}
              onBack={() => navigateToFolder(null)}
            />
          ) : loadError ? (
            /* Distinct from the empty state on purpose - "this folder is
               empty" is a lie when the request failed, and without a retry
               the only way out was a full page reload. */
            <ErrorState
              icon={FolderOpen}
              cards="files"
              title={t('files.error.couldNotLoadThisFolder')}
              // No password field here, so the text does not ask for one.
              description={loadErrorCode === 'folder_locked' ? t('files.label.thisFolderIsLocked') : loadError}
              onRetry={loadFiles}
            />
          ) : folders.length === 0 && files.length === 0 ? (
            <>
            {/* The search before the trash: a term without a hit says nothing
                about what else is in there. */}
            <EmptyState
              icon={search ? SearchX : isDeletedView ? Trash2 : FolderOpen}
              title={
                lockedItemsNote ? t('common.label.trash')
                  : search ? t('files.tooltip.noFilesMatchYourSearch')
                  : isDeletedView ? t('files.tooltip.trashIsEmpty')
                  : currentGroup ? t('files.tooltip.thisGroupIsEmpty')
                  : filterEmptyLabel ? filterEmptyLabel
                  : t('files.tooltip.thisFolderIsEmpty')
              }
              description={
                lockedItemsNote ? lockedItemsNote
                  : search ? t('search.label.tryADifferentSearchTerm')
                  : isDeletedView ? t('files.empty.deletedFilesWaitHereUntilYouRestoreThem')
                  : currentGroup ? t('files.description.rightClickAnyFileOrFolderAndChooseAddToGroupTo')
                  : filterEmptyLabel ? undefined
                  : t('files.description.dropFilesOrWholeFoldersAnywhereOnThisPageToUpload')
              }
              primary={
                filterEmptyLabel && !search && !currentGroup
                  ? { label: t('files.action.showAllFiles'), onClick: () => setSearchParams(filterNavParams(searchParams, '')) }
                  : (!isDeletedView && !search && !currentGroup && can('access_upload') && can('upload_files'))
                    ? { label: t('common.action.uploadFiles'), to: uploadHref, icon: Upload }
                    : undefined
              }
              secondary={
                (!isDeletedView && !search && !currentGroup && !filterEmptyLabel)
                  ? (canNewFolder
                    ? { label: t('common.action.newFolder'), onClick: () => setCreateFolderOpen(true), icon: FolderPlus }
                    : { label: t('files.action.importFromDrive'), to: '/integrations/google' })
                  : undefined
              }
            />
            {pager}
            </>
          ) : (
            /* animate-content-in: bridges the cut from skeleton blocks to real
               rows with a 120ms opacity fade. Opacity only - this is data the
               user is about to read, so nothing slides and nothing staggers. */
            <div ref={listingRef} className="animate-content-in">
              {folders.length > 0 && viewMode === 'grid' && (
                <div className="mb-5">
                  <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-2">{t('common.label.folders')}</p>
                  <div data-nav-grid="" className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
                    {folders.map((f) => (
                      <FolderCard key={f.id} folder={f}
                        open={itemOpenProps(folderNav(f))}
                        menu={folderDropdown(f)}
                        selected={selectedFolders.has(f.id)}
                        anySelected={totalSelected > 0}
                        onClick={(e) => { if (e.ctrlKey || e.metaKey) { e.stopPropagation(); toggleSelectFolder(f.id); } else navigateToFolder(f.id); }}
                        onSelect={() => toggleSelectFolder(f.id)}
                        onContextMenu={(e) => onContextMenu(e, 'folder', f)}
                        onPrefetch={() => scheduleFolderPrefetch(f.id)}
                        onPrefetchCancel={cancelFolderPrefetch}
                        dragProps={{ ...folderDragProps(f), ...moveDrag.dropTargetProps({ id: f.id, name: f.name }) }}
                        dropActive={moveDrag.isOver(f.id)} />
                    ))}
                  </div>
                </div>
              )}
              {files.length > 0 && viewMode === 'grid' && (
                <div>
                  <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-2">{t('common.label.files')}</p>
                  <div data-nav-grid="" className={`grid grid-cols-2 md:grid-cols-3 ${selectedFile ? 'lg:grid-cols-3' : 'lg:grid-cols-4'} gap-3`}>
                    {gridFiles.map((f) => (
                      <FileCard key={f.id} file={f} view="grid"
                        open={itemOpenProps(fileNav(f))}
                        domId={`file-${f.id}`}
                        selected={selected.has(f.id)}
                        anySelected={selected.size > 0}
                        active={selectedFile?.id === f.id || highlightId === f.id}
                        highlight={highlightId === f.id}
                        isFavourite={favourites.has(f.id)}
                        trashed={isDeletedView}
                        onClick={(e) => { e.stopPropagation(); if (e.ctrlKey || e.metaKey) toggleSelect(f.id); else openFileWithLockCheck(f, 'detail'); }}
                        onSelect={() => toggleSelect(f.id)}
                        onNameClick={() => openFileWithLockCheck(f, 'view')}
                        onContextMenu={(e) => onContextMenu(e, 'file', f)}
                        onDownload={() => handleDownload(f.id)}
                        onShare={() => openShare(f.id, f.name)}
                        onRename={() => { setRenameTarget({ id: f.id, name: f.name, type: 'file' }); setRenameName(f.name); }}
                        onDelete={() => setDeleteTarget(fileDeleteTarget(f))}
                        onCopy={() => handleCopy(f.id)}
                        onMove={() => openMoveModal(f.id, 'file')}
                        onFavourite={() => toggleFavourite(f.id)}
                        onComments={() => navigate(`/comments?file_id=${f.id}&workspace_id=${wsId}&name=${encodeURIComponent(f.name)}`)}
                        onRestore={canDeleteFile(f) ? () => handleRestoreFile(f) : undefined}
                        restoreDisabled={restoringIds.has(f.id)}
                        dragProps={fileDragProps(f)} />
                    ))}
                  </div>
                </div>
              )}
              {viewMode === 'list' && (files.length > 0 || folders.length > 0) && (
                // A table to assistive tech (rows of cells under sortable
                // column headers), the desktop app's aria-rowindex pattern.
                <div role="table" aria-label={breadcrumbs.at(-1)?.name ?? t('common.label.files')} aria-rowcount={folders.length + listFiles.length + 1}>
                  {/* Table header - click a column to sort by it, click again to flip */}
                  <div role="row" aria-rowindex={1} className="flex items-center gap-3 px-3 py-1.5 text-[10px] font-semibold text-muted-foreground uppercase tracking-wider border-b mb-0.5">
                    <div role="columnheader" className="w-7 shrink-0" />
                    {activeColumns.map((col) => (
                      <div
                        key={col.key}
                        role="columnheader"
                        aria-sort={sort.key === col.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}
                        className={`flex ${col.key === 'name' ? 'flex-1 min-w-40' : col.width}`}
                      >
                        <button
                          onClick={() => { if (col.key === 'taken' && isLibraryView) return; changeSort(toggleSort(sort, col.key)); }}
                          title={t('common.action.sortByLabeltolowercase', { labelToLowerCase: col.label.toLocaleLowerCase(locale) })}
                          className={`flex min-w-0 items-center gap-1 text-start uppercase tracking-wider hover:text-foreground transition-colors ${sort.key === col.key ? 'text-foreground' : ''}`}
                        >
                          <span className="truncate">{col.label}</span>
                          {sort.key === col.key && (sort.dir === 'asc'
                            ? <ArrowUp className="size-2.5 shrink-0" />
                            : <ArrowDown className="size-2.5 shrink-0" />)}
                        </button>
                      </div>
                    ))}
                    <div role="columnheader" className="w-8 shrink-0"><span className="sr-only">{t('common.accessibility.moreActions')}</span></div>
                  </div>
                  {/* Folder rows - pinned above files, same columns */}
                  {folders.map((f, fi) => (
                      // The real control is the open button stretched over it; the click and keys here are pointer and bubbling shortcuts.
                      // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus
                      <div
                        key={f.id}
                        role="row"
                        aria-rowindex={fi + 2}
                        // relative: the row is the box its open control (ItemOpen) covers.
                        className={`relative flex items-center gap-3 px-3 py-2 rounded-lg hover:bg-muted/50 cursor-pointer group ${moveDrag.isOver(f.id) ? 'ring-2 ring-inset ring-primary bg-primary/10' : selectedFolders.has(f.id) ? 'bg-primary/10' : ''}`}
                        onClick={(e) => { if (e.ctrlKey || e.metaKey) { e.stopPropagation(); toggleSelectFolder(f.id); } else navigateToFolder(f.id); }}
                        onContextMenu={(e) => onContextMenu(e, 'folder', f)}
                        onMouseEnter={() => scheduleFolderPrefetch(f.id)}
                        onMouseLeave={cancelFolderPrefetch}
                        {...folderDragProps(f)}
                        {...moveDrag.dropTargetProps({ id: f.id, name: f.name })}
                      >
                        <div role="cell" className="flex items-center gap-3 shrink-0">
                          <SelectCheckbox
                            checked={selectedFolders.has(f.id)}
                            onCheckedChange={() => toggleSelectFolder(f.id)}
                            tabIndex={-1}
                            aria-label={t('common.accessibility.selectName', { name: f.name })}
                            className={`relative z-[2] size-4 shrink-0 transition-all ${selectedFolders.has(f.id) ? '' : `opacity-0 group-hover:opacity-100 ${REVEAL_ON_FOCUS}`} ${totalSelected > 0 ? 'opacity-100!' : ''}`}
                          />
                          <span className="relative shrink-0">
                            <img src={folderIconSrc(f.file_count, !!f.is_synced)} alt="" className="w-7 h-7 object-contain" />
                            <OriginBadge origin={f.origin} />
                          </span>
                        </div>
                        {activeColumns.map((col) => {
                          if (col.key === 'name') {
                            return (
                              <div key="name" role="cell" className="flex-1 min-w-40 flex items-center gap-2">
                                <ItemOpen {...itemOpenProps(folderNav(f))} />
                                <span className="text-sm font-medium truncate" dir="auto">{f.name}</span>
                                <span className="text-xs text-muted-foreground shrink-0">{t('common.label.filecountFiles', { fileCount: f.file_count })}</span>
                                {f.lock_mode !== 'none' && <Lock className="size-3 text-muted-foreground shrink-0" />}
                                {!!f.is_hidden && (
                                  <span title={hiddenTitle(f.hidden_mode)} className="shrink-0 inline-flex">
                                    <EyeOff className="size-3 text-muted-foreground" />
                                  </span>
                                )}
                              </div>
                            );
                          }
                          return <div key={col.key} role="cell" className={`text-xs text-muted-foreground truncate ${col.width}`}>{col.renderFolder ? col.renderFolder(f) : '-'}</div>;
                        })}
                        <div role="cell" className="relative z-[2] w-8 shrink-0">
                          {folderDropdown(f)}
                        </div>
                      </div>
                  ))}
                  {/* Table rows */}
                  {listFiles.map((f, li) => {
                    const isActive = selectedFile?.id === f.id || highlightId === f.id;
                    const isSel = selected.has(f.id);
                    return (
                      // The real control is the open button stretched over it; the click and keys here are pointer and bubbling shortcuts.
                      // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus
                      <div
                        key={f.id}
                        id={`file-${f.id}`}
                        role="row"
                        aria-rowindex={folders.length + li + 2}
                        // The row the detail panel shows, said in words as well as green.
                        aria-current={selectedFile?.id === f.id ? 'true' : undefined}
                        className={`relative flex items-center gap-3 px-3 py-2 rounded-lg hover:bg-muted/50 cursor-pointer group ${isLiveTwin(f) ? 'ps-9 ' : ''}${highlightId === f.id ? 'animate-upload-flash ' : ''}${isActive ? 'bg-green-50 dark:bg-green-950/20 border border-green-200 dark:border-green-900' : isSel ? 'bg-primary/10' : ''}`}
                        onClick={(e) => { e.stopPropagation(); if (e.ctrlKey || e.metaKey) toggleSelect(f.id); else openFileWithLockCheck(f, 'detail'); }}
                        onContextMenu={(e) => onContextMenu(e, 'file', f)}
                        {...fileDragProps(f)}
                      >
                        <div role="cell" className="flex items-center gap-3 shrink-0">
                          <SelectCheckbox
                            checked={isSel}
                            onCheckedChange={() => toggleSelect(f.id)}
                            tabIndex={-1}
                            aria-label={t('common.accessibility.selectName', { name: f.name })}
                            className={`relative z-[2] size-4 shrink-0 transition-all ${isSel ? '' : `opacity-0 group-hover:opacity-100 ${REVEAL_ON_FOCUS}`} ${selected.size > 0 ? 'opacity-100!' : ''}`}
                          />
                          <RowThumbnail fileId={f.id} fileName={f.name} />
                        </div>
                        {activeColumns.map((col) => {
                          if (col.key === 'name') {
                            return (
                              <div key="name" role="cell" className="flex-1 min-w-40 flex items-center gap-2">
                                <ItemOpen {...itemOpenProps(fileNav(f))} />
                                {/* Above the row's open control, so a click on the name
                                    still opens the viewer; Enter on the row does the same. */}
                                <button tabIndex={-1} className="relative z-[2] text-sm font-medium truncate hover:underline text-start" dir="auto" onClick={(e) => { e.stopPropagation(); openFileWithLockCheck(f, 'view'); }}>{f.name}</button>
                                {isLiveStill(f) && <LiveBadge size="pill" />}
                                {isLiveTwin(f) && <span className="text-[10px] text-muted-foreground">{t('common.label.livePhotoVideo')}</span>}
                                {favourites.has(f.id) && <Star className="size-3 text-warning fill-orange-400 shrink-0" />}
                              </div>
                            );
                          }
                          return <div key={col.key} role="cell" className={`text-xs text-muted-foreground truncate ${col.width}`}>{col.render(f)}</div>;
                        })}
                        <div role="cell" className="relative z-[2] w-8 shrink-0">
                          {isDeletedView ? (
                            canDeleteFile(f) && (
                              <FileDropdown
                                name={f.name}
                                onRestore={() => handleRestoreFile(f)}
                                restoreDisabled={restoringIds.has(f.id)}
                                onDelete={() => setDeleteTarget(fileDeleteTarget(f, true))}
                                deleteLabel={t('files.action.deletePermanently')}
                              />
                            )
                          ) : (
                            <FileDropdown
                              name={f.name}
                              onDownload={() => handleDownload(f.id)}
                              onShare={() => openShare(f.id, f.name)}
                              onRename={() => { setRenameTarget({ id: f.id, name: f.name, type: 'file' }); setRenameName(f.name); }}
                              onDelete={() => setDeleteTarget(fileDeleteTarget(f))}
                              onCopy={() => handleCopy(f.id)}
                              onMove={() => openMoveModal(f.id, 'file')}
                              onAddToGroup={() => openAddToGroup(f.id, f.name, 'file')}
                            />
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              {pager}
            </div>
          )}
        </div>

        {/* Detail panel */}
        {selectedFile && (
          <FileDetailPanel
            file={selectedFile}
            onClose={() => setSelectedFile(null)}
            // Same predicates as the viewer overlay's `actions` below: the
            // panel hides a button whose callback is absent.
            onDownload={can('download_files') ? handleDownload : undefined}
            onCopy={can('upload_files') ? handleCopy : undefined}
            onDelete={canDeleteFile(selectedFile) ? () => setDeleteTarget(fileDeleteTarget(selectedFile)) : undefined}
            onShare={can('create_share_links') ? (id, name) => openShare(id, name) : undefined}
            onView={(id) => { const f = files.find((x) => x.id === id); if (f) openFileWithLockCheck(f, 'view'); }}
            onRefresh={loadFiles}
          />
        )}
      </div>

      {/* Right-click context menu */}
      <ContextMenu
        position={ctxPos}
        label={ctxTarget?.item ? t('common.accessibility.actionsForName', { name: ctxTarget.item.name }) : undefined}
        onClose={() => { setCtxPos(null); setCtxTarget(null); }}
        items={
          ctxTarget?.type === 'file' ? fileCtxItems(ctxTarget.item as FileItem) :
          ctxTarget?.type === 'folder' ? folderCtxItems(ctxTarget.item as FolderItem) :
          blankCtxItems
        }
      />

      <NewFileDialog kind={newFileKind} onClose={() => setNewFileKind(null)} onCreate={handleCreateFile} />

      {/* Create folder dialog */}
      <Dialog open={createFolderOpen} onOpenChange={setCreateFolderOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>{t('files.heading.createNewFolder')}</DialogTitle></DialogHeader>
          <Input placeholder={t('files.placeholder.eGBrandAssetsOrProjectsQ2Designs')} value={newFolderName} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setNewFolderName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && handleCreateFolder()} />
          <p className="text-xs text-muted-foreground">{richText(t('files.description.useEmphasis1ToCreateNestedFoldersEGEmphasis2Creates3Levels'), { emphasis1: <strong>/</strong>, emphasis2: <code className="bg-muted px-1 rounded text-[11px]">Projects/Q2/Designs</code> })}</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateFolderOpen(false)}>{t('common.cancel')}</Button>
            <Button onClick={handleCreateFolder} disabled={creatingFolder}>{creatingFolder ? <Loader2 className="size-4 animate-spin me-1.5" /> : null} {t('common.action.create')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete dialog - also drives the Deleted view's row-level "Delete
          permanently" for files and folders (deleteTarget.permanent). */}
      <DeleteItemDialog
        target={deleteTarget}
        deleting={deleting}
        purgeProgress={purgeProgress}
        onChange={setDeleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
      />

      {/* Bulk delete dialog - covers both the normal bulk Delete and the
          Deleted view's irreversible "Delete permanently". Counts are read
          live from the selection rather than captured into
          `bulkDeleteConfirm`, so the numbers can never drift from what the
          confirm button actually deletes. */}
      <Dialog open={!!bulkDeleteConfirm} onOpenChange={() => setBulkDeleteConfirm(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>
              {bulkDeleteConfirm?.permanent ? t('files.heading.deletePermanently') : t('files.heading.deleteSelectedItems')}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-2 text-sm text-muted-foreground">
            <p>
              {bulkDeleteConfirm?.permanent ? (
                bulkSelectionSentence('files.description.permanentlyDeleteSelectedsummary')
              ) : (
                bulkSelectionSentence('files.description.deleteSelectedsummary')
              )}
            </p>
            {selectedTwinIds.length > 0 && <p className="text-xs text-muted-foreground">{t('files.description.includesSelectedtwinidscountPluralOneLivePhotoVideoOtherLive', { selectedTwinIdsCount: selectedTwinIds.length })}</p>}
            {selectedFolders.size > 0 && (
              <p>
                {bulkDeleteConfirm?.permanent
                  ? t('files.description.everythingInsideTheSelectedFolderSelectedfolderssizePluralOneOtherSIs', { selectedFoldersSize: selectedFolders.size })
                  : t('files.description.everythingInsideTheSelectedFolderSelectedfolderssizePluralOneOtherSIs.otherSIsDeletedToo', { selectedFoldersSize: selectedFolders.size })}
              </p>
            )}
            <p className={bulkDeleteConfirm?.permanent ? 'text-destructive' : undefined}>
              {bulkDeleteConfirm?.permanent
                ? t('files.error.thisCannotBeUndone')
                : t('files.description.youCanRestoreTheseFromTheDeletedViewTheyKeepUsing')}
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setBulkDeleteConfirm(null)}>{t('common.cancel')}</Button>
            <Button
              variant="destructive"
              onClick={bulkDeleteConfirm?.permanent ? () => runBulkPermanentDelete() : runBulkDelete}
            >
              {bulkDeleteConfirm?.permanent ? t('files.action.deletePermanently') : t('common.delete')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Blocking progress while a bulk delete runs; cancel only on the permanent path */}
      <EmptyTrashDialog
        state={emptyTrash}
        workspaceName={workspaceName}
        onClose={closeEmptyTrash}
        onRetry={() => void openEmptyTrash()}
        onConfirm={confirmEmptyTrash}
      />

      <BulkProgressDialog
        progress={bulkProgress}
        cancelRequested={bulkCancelRequested}
        onCancel={bulkProgress?.permanent
          ? () => { bulkCancelRef.current?.abort(); setBulkCancelRequested(true); }
          : undefined}
      />

      {/* Rename dialog */}
      <RenameDialog open={!!renameTarget} name={renameName} onNameChange={setRenameName} onClose={() => setRenameTarget(null)} onSubmit={handleRename} />

      {/* Move dialog */}
      {moveOpen && (
        <FolderPickerDialog
          open
          onClose={() => setMoveOpen(null)}
          workspaceId={wsId}
          selectedId={null}
          onSelect={(id) => handleMove(id)}
          title={t('files.tooltip.moveToFolder')}
          confirmLabel={t('files.action.move')}
          excludeId={moveOpen.type === 'folder' ? moveOpen.id : null}
        />
      )}

      {/* Bulk move dialog */}
      {bulkMoveOpen && (
        <FolderPickerDialog
          open
          onClose={() => setBulkMoveOpen(false)}
          workspaceId={wsId}
          selectedId={null}
          onSelect={(id) => applyBulkMove(id)}
          title={t('files.tooltip.moveToFolder')}
          confirmLabel={t('files.action.move')}
          confirmDisabled={bulkBusy}
          excludeId={null}
        />
      )}

      {/* Drag-to-move confirm. Nothing has moved yet; Move runs the same
          bulk move as the toolbar. Focus starts on Move so Enter confirms;
          Escape and Cancel close without moving. */}
      <Dialog open={dropMoveOpen} onOpenChange={setDropMoveOpen}>
        <DialogContent className="max-w-sm" initialFocus={dropMoveConfirmRef}>
          <DialogHeader>
            <DialogTitle>{t('common.heading.areYouSure')}</DialogTitle>
            <DialogDescription className="break-words">{dropMove ? dropMoveDescription(dropMove) : null}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDropMoveOpen(false)}>{t('common.cancel')}</Button>
            <Button ref={dropMoveConfirmRef} onClick={confirmDropMove}>{t('files.action.move')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Share modal */}
      <ShareModal
        open={!!shareTarget}
        target={shareTarget?.target ?? null}
        name={shareTarget?.name ?? ''}
        workspaceId={wsId}
        onClose={() => { setShareTarget(null); loadFiles(); }}
      />

      {/* Lock modal */}
      <LockModal
        open={!!lockTarget}
        target={lockTarget}
        onClose={() => setLockTarget(null)}
        onDone={loadFiles}
      />

      {/* Hide modal */}
      <HideModal
        open={!!hideTarget}
        target={hideTarget}
        onClose={() => setHideTarget(null)}
        // Hiding/unhiding can drop the row out of the current view (the
        // default listing excludes hidden items; the Hidden filter shows only
        // them) - clear explicitly so a stale id can't linger in the selection.
        onDone={() => { clearSelection(); loadFiles(); }}
      />

      <ReportDialog target={reportTarget} onClose={() => setReportTarget(null)} />

      {/* Get-info dialog */}
      <FileInfoDialog
        target={infoTarget}
        location={breadcrumbs.length ? breadcrumbs.map((b) => b.name).join(' / ') : t('common.label.home')}
        onClose={() => setInfoTarget(null)}
      />

      {/* Add to group dialog */}
      <AddToGroupDialog target={addToGroupTarget} groups={availableGroups} onClose={() => setAddToGroupTarget(null)} />

      {/* Unlock password dialog */}
      <Dialog open={!!unlockPrompt} onOpenChange={() => closeUnlockPrompt()}>
        <DialogContent className="max-w-xs">
          <DialogHeader><DialogTitle className="flex items-center gap-2"><Lock className="size-4" /> {t('files.heading.fileIsLocked')}</DialogTitle></DialogHeader>
          <p className="text-xs text-muted-foreground">{richText(t('files.description.enterThePasswordToAccessFileName'), { fileName: <span className="font-semibold text-foreground break-all"><bdi>{unlockPrompt?.file.name}</bdi></span> })}</p>
          {unlockError && <p dir="auto" className="text-xs text-destructive bg-destructive/10 border border-destructive/20 rounded-md px-3 py-2">{unlockError}</p>}
          <Input
            type="password"
            value={unlockPassword}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setUnlockPassword(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleUnlockSubmit()}
            placeholder={t('files.placeholder.enterPassword')}
            className="h-9"
            autoFocus
          />
          <DialogFooter>
            <Button variant="outline" onClick={closeUnlockPrompt}>{t('common.cancel')}</Button>
            <Button onClick={handleUnlockSubmit} disabled={unlocking}>
              {unlocking && <Loader2 className="size-4 animate-spin me-1.5" />} {t('common.action.unlock')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Hidden file input for version upload */}
      <input
        type="file"
        id="version-upload-input"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file && versionUploadTarget) {
            handleVersionUpload(versionUploadTarget, file);
            setVersionUploadTarget(null);
          }
          e.target.value = '';
        }}
      />

      {/* File viewer */}
      {viewerFile && (
        <FileViewer
          file={viewerFile}
          unlockToken={unlockedFiles.get(viewerFile.id) ?? null}
          files={files}
          workspaceId={wsId}
          initialTab={viewerFile.id === viewerIntent.current.fileId ? viewerIntent.current.tab ?? undefined : undefined}
          initialAnchor={viewerFile.id === viewerIntent.current.fileId ? viewerIntent.current.anchor : null}
          initialCommentId={viewerFile.id === viewerIntent.current.fileId ? viewerIntent.current.commentId : null}
          onEditText={(f) => openTextEditor(f.id)}
          onClose={() => setViewerFile(null)}
          onNavigate={(f) => {
            // Arrow-key / prev-next navigation has to clear the same lock gate
            // as opening a file directly. This used to assign the file
            // straight into the viewer, so stepping onto a full-locked file
            // displayed it without ever asking for the password.
            const next = f as FileItem;
            if (next.lock_mode === 'full_lock' && !unlockedFiles.has(next.id)) {
              setViewerFile(null);
              setUnlockPrompt({ file: next, action: 'view' });
              setUnlockPassword('');
              setUnlockError('');
              return;
            }
            setViewerFile(next);
          }}
          onRefresh={loadFiles}
          // Each callback is passed only when the role can perform it - the
          // viewer hides the control when the callback is absent, mirroring
          // the context menu's `hidden` flags. Nothing mutating in the trash.
          actions={isDeletedView ? undefined : {
            isFavourite: favourites.has(viewerFile.id),
            onToggleFavourite: (f) => toggleFavourite(f.id),
            onShare: can('create_share_links') ? (f) => openShare(f.id, f.name) : undefined,
            onRename: can('rename_files') ? (f) => { setRenameTarget({ id: f.id, name: f.name, type: 'file' }); setRenameName(f.name); } : undefined,
            onMove: can('upload_files') ? (f) => openMoveModal(f.id, 'file') : undefined,
            onLock: canLock ? (f) => setLockTarget({ id: f.id, name: f.name, type: 'file', size_bytes: f.size_bytes, extension: f.extension, lock_mode: f.lock_mode }) : undefined,
            onDelete: canDeleteFile(viewerFile) ? (f) => setDeleteTarget(fileDeleteTarget(f)) : undefined,
          }}
        />
      )}
      </div>{/* end main content */}
    </div>
  );
}

// ── Item open control ──────────────────────────────────────

/**
 * A row's or card's open control: a transparent button over the whole item,
 * beside (not around) its checkbox and buttons, the desktop Files page's
 * pattern. It is the item's one keyboard stop (roving: only the listing's
 * current item is tabbable) and carries the item's name.
 */
function ItemOpen({ navKey, name, tabbable, onKeyDown, onFocus }: ItemOpenProps) {
  return (
    <button
      type="button"
      data-open=""
      data-nav-key={navKey}
      aria-label={name}
      tabIndex={tabbable ? 0 : -1}
      // pointer-events-none: a pointer still lands on what is under it (the
      // name, a date's full-time tooltip) and the click reaches the item's own
      // handler. This control is for the keyboard and assistive tech, whose
      // activation is a click that bubbles to the same handler.
      className="pointer-events-none absolute inset-0 z-[1] rounded-[inherit] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      onKeyDown={onKeyDown}
      onFocus={onFocus}
    />
  );
}

// ── Folder Card ────────────────────────────────────────────

/** The drag/drop props useMoveDrag hands out, as a card accepts them. */
type DragHandlers = Pick<React.HTMLAttributes<HTMLElement>, 'draggable' | 'onDragStart' | 'onDragEnd' | 'onDragEnter' | 'onDragOver' | 'onDragLeave' | 'onDrop'>;

function FolderCard({ open, menu, folder, selected, anySelected, onClick, onSelect, onContextMenu, onPrefetch, onPrefetchCancel, dragProps, dropActive }: {
  /** The card's open control (keyboard: Enter opens, Space selects, Shift+F10 the menu). */
  open: ItemOpenProps;
  /** The "more" menu, the same one the folder's list row has. */
  menu?: ReactNode;
  folder: FolderItem; selected?: boolean; anySelected?: boolean;
  onClick: (e: ReactMouseEvent) => void; onSelect: () => void; onContextMenu: (e: ReactMouseEvent) => void;
  onPrefetch: () => void; onPrefetchCancel: () => void;
  /** Drag-to-move: the card as a drag source and as a drop target (see useMoveDrag). */
  dragProps?: DragHandlers; dropActive?: boolean;
}) {
  const t = useT();
  const iconSrc = folderIconSrc(folder.file_count, !!folder.is_synced);

  return (
    <Card {...dragProps} className={`gap-0 py-0 p-3 hover:shadow-md hover:-translate-y-px transition-all cursor-pointer group relative ${dropActive ? 'ring-2 ring-primary bg-primary/10' : selected ? 'ring-2 ring-primary' : ''}`} onClick={onClick} onContextMenu={onContextMenu} onMouseEnter={onPrefetch} onMouseLeave={onPrefetchCancel}>
      <ItemOpen {...open} />
      <SelectCheckbox
        checked={!!selected}
        onCheckedChange={() => onSelect()}
        tabIndex={-1}
        aria-label={t('common.accessibility.selectName', { name: folder.name })}
        className={`absolute top-2 inset-e-2 z-20 size-4 transition-all ${selected ? '' : `opacity-0 group-hover:opacity-100 ${REVEAL_ON_FOCUS}`} ${anySelected ? 'opacity-100!' : ''}`}
      />
      {menu && <div className="absolute bottom-2 inset-e-2 z-20">{menu}</div>}
      <div className="flex items-center gap-2 mb-2">
        <span className="relative">
          <img src={iconSrc} alt="" className="size-6" />
          <OriginBadge origin={folder.origin} />
        </span>
        {(folder.lock_mode !== 'none' || !!folder.is_hidden) && (
          <span className="ms-auto flex items-center gap-1">
            {folder.lock_mode !== 'none' && <Lock className="size-3 text-muted-foreground" />}
            {!!folder.is_hidden && (
              <span title={hiddenTitle(folder.hidden_mode)} className="inline-flex">
                <EyeOff className="size-3 text-muted-foreground" />
              </span>
            )}
          </span>
        )}
      </div>
      <p className="text-xs font-medium truncate" dir="auto">{folder.name}</p>
      <p className="text-[10px] text-muted-foreground">{t('common.label.filecountFiles', { fileCount: folder.file_count })}</p>
    </Card>
  );
}

// ── File Card ──────────────────────────────────────────────

function FileCard({ open, file, view, selected, anySelected, active, highlight, domId, isFavourite, trashed, onClick, onSelect, onNameClick, onContextMenu, onDownload, onShare, onRename, onDelete, onCopy, onMove, onFavourite, onComments, onRestore, restoreDisabled, dragProps }: {
  /** The card's open control (keyboard: Enter opens, Space selects, Shift+F10 the menu). */
  open?: ItemOpenProps;
  file: FileItem; view: ViewMode; selected: boolean; anySelected?: boolean; active?: boolean; highlight?: boolean; domId?: string; isFavourite?: boolean;
  /** Trash view - the card offers only Restore/Delete permanently (see the
   * dropdown below); Download/Share/Rename/Copy/Move/favourite are hidden. */
  trashed?: boolean;
  onClick: (e: ReactMouseEvent) => void; onSelect: () => void; onNameClick: () => void; onContextMenu: (e: ReactMouseEvent) => void;
  onDownload?: () => void; onShare?: () => void; onRename?: () => void; onDelete: () => void; onCopy?: () => void; onMove?: () => void; onFavourite?: () => void; onComments?: () => void;
  onRestore?: () => void; restoreDisabled?: boolean;
  /** Drag-to-move source handlers (see useMoveDrag); absent where dragging does nothing. */
  dragProps?: DragHandlers;
}) {
  const t = useT();
  const ext = extOf(file.name).toUpperCase() || t('common.label.fileBadge');

  if (view === 'list') {
    return (
      // The real control is the open button stretched over it; the click and keys here are pointer and bubbling shortcuts.
      // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
      <div id={domId} className={`relative flex items-center gap-3 px-3 py-2.5 rounded-lg hover:bg-muted/50 cursor-pointer group ${isLiveTwin(file) ? 'ps-9 ' : ''}${highlight ? 'animate-upload-flash ' : ''}${active ? 'bg-green-50 dark:bg-green-950/20 border border-green-200 dark:border-green-900' : selected ? 'bg-primary/10' : ''}`} onClick={onClick} onContextMenu={onContextMenu} {...dragProps}>
        {open && <ItemOpen {...open} />}
        <SelectCheckbox
          checked={selected}
          onCheckedChange={() => onSelect()}
          tabIndex={open ? -1 : undefined}
          aria-label={t('common.accessibility.selectName', { name: file.name })}
          className={`relative z-[2] size-4 shrink-0 transition-all ${selected ? '' : `opacity-0 group-hover:opacity-100 ${REVEAL_ON_FOCUS}`} ${anySelected ? 'opacity-100!' : ''}`}
        />
        <img src={fileIconSrc(file.name)} alt={ext} className="w-7 h-7 shrink-0" />
        <button tabIndex={open ? -1 : undefined} className="relative z-[2] text-sm font-medium flex-1 truncate text-start hover:underline" dir="auto" onClick={(e) => { e.stopPropagation(); onNameClick(); }}>{file.name}</button>
        {isLiveStill(file) && <LiveBadge size="pill" />}
        {isLiveTwin(file) && <span className="text-[10px] text-muted-foreground">{t('common.label.livePhotoVideo')}</span>}
        {file.current_version > 1 && <Badge variant="secondary" className="text-[9px]">{t('files.status.vFilecurrentVersion', { version: file.current_version })}</Badge>}
        {file.comment_count > 0 && <Badge variant="secondary" className="text-[9px]"><MessageSquare className="size-2.5 me-1" />{localDigits(file.comment_count)}</Badge>}
        <span className="text-xs text-muted-foreground">{humanSize(file.size_bytes)}</span>
        <span className="text-xs text-muted-foreground"><DateCell ts={file.updated_at} /></span>
        {file.share_count > 0 && <Badge variant="secondary" className="text-[9px]"><Share2 className="size-2.5 me-1" />{localDigits(file.share_count)}</Badge>}
        {isFavourite && <Star className="size-3 text-warning fill-orange-400 shrink-0" />}
        {trashed ? (
          // No onRestore = the row may not be acted on (see canDeleteFile); the
          // permanent delete shares that gate, so the whole menu goes.
          onRestore && <span className="relative z-[2]"><FileDropdown name={file.name} onRestore={onRestore} restoreDisabled={restoreDisabled} onDelete={onDelete} deleteLabel={t('files.action.deletePermanently')} /></span>
        ) : (
          <span className="relative z-[2]"><FileDropdown name={file.name} onDownload={onDownload} onShare={onShare} onRename={onRename} onDelete={onDelete} onCopy={onCopy} onMove={onMove} /></span>
        )}
      </div>
    );
  }

  return (
    <Card id={domId} {...dragProps} className={`gap-0 py-0 p-0 overflow-hidden rounded-xl aspect-3/2 transition-all cursor-pointer group relative hover:-translate-y-px hover:shadow-lg ${highlight ? 'animate-upload-flash ' : ''}${active ? 'ring-2 ring-(--brand-text)' : selected ? 'ring-2 ring-primary' : 'ring-1 ring-black/5 dark:ring-white/10'}`} onClick={onClick} onContextMenu={onContextMenu}>
      {/* Full-bleed image */}
      <FileThumbnail fileId={file.id} fileName={file.name} ext={ext} />
      {open && <ItemOpen {...open} />}

      {/* Legibility scrims: top for the pills, bottom for filename + actions */}
      <div className="absolute inset-x-0 top-0 h-14 bg-linear-to-b from-black/55 to-transparent pointer-events-none" />
      <div className="absolute inset-x-0 bottom-0 h-3/5 bg-linear-to-t from-black/85 via-black/40 to-transparent pointer-events-none" />
      {isLiveStill(file) && <LiveBadge size="tile" className="absolute top-2 inset-s-9 z-10" />}

      {/* Top-left: multi-select checkbox (hidden for fully-locked files) */}
      {file.lock_mode !== 'full_lock' && (
        <SelectCheckbox
          checked={selected}
          onCheckedChange={() => onSelect()}
          tabIndex={open ? -1 : undefined}
          aria-label={t('common.accessibility.selectName', { name: file.name })}
          className={`absolute top-2 inset-s-2 z-20 size-5 rounded-full border-white/70 bg-black/30 backdrop-blur-sm transition-all data-[state=checked]:bg-primary data-[state=checked]:border-primary ${selected ? '' : `opacity-0 group-hover:opacity-100 ${REVEAL_ON_FOCUS}`} ${anySelected ? 'opacity-100!' : ''}`}
        />
      )}

      {/* Top-right: lock (if any) + hidden (if any) + file-format pill */}
      <div className="absolute top-2 inset-e-2 z-10 flex items-center gap-1">
        {file.lock_mode !== 'none' && (
          <span className="flex items-center justify-center size-6 rounded-full bg-black/45 backdrop-blur-sm">
            <Lock className="size-3 text-white" />
          </span>
        )}
        {!!file.is_hidden && (
          <span title={hiddenTitle(file.hidden_mode)} className="flex items-center justify-center size-6 rounded-full bg-black/45 backdrop-blur-sm">
            <EyeOff className="size-3 text-white" />
          </span>
        )}
        <span className="px-2 py-0.5 rounded-full bg-black/45 backdrop-blur-sm text-[10px] font-mono font-semibold uppercase tracking-wider text-white">{ext}</span>
      </div>

      {/* Right vertical action rail: trashed → just the Restore/Delete
          permanently dropdown; live → favourite · (comments) · share · settings */}
      <div className="absolute inset-e-2 bottom-2 z-20 flex flex-col gap-2 opacity-90 group-hover:opacity-100 transition-opacity">
        {!trashed && (
          <>
            {/* Favourite (single star - the app's favourite flag) */}
            <button
              tabIndex={open ? -1 : undefined}
              className="flex items-center justify-center size-8 rounded-full bg-black/35 hover:bg-black/55 backdrop-blur-sm transition-colors"
              title={isFavourite ? t('common.action.removeFromFavourites') : t('common.label.addToFavourites')}
              aria-label={isFavourite ? t('common.action.removeFromFavourites') : t('common.label.addToFavourites')}
              aria-pressed={!!isFavourite}
              onClick={(e) => { e.stopPropagation(); onFavourite?.(); }}
            >
              <Star className={`size-4 ${isFavourite ? 'text-orange-400 fill-orange-400' : 'text-white'}`} />
            </button>
            {file.comment_count > 0 && (
              <button
                tabIndex={open ? -1 : undefined}
                className="relative flex items-center justify-center size-8 rounded-full bg-black/35 hover:bg-black/55 backdrop-blur-sm transition-colors"
                title={t('files.action.filecommentCountPluralOneCommentOtherCommentsOpen', { fileComment_count: file.comment_count })}
                aria-label={t('files.action.filecommentCountPluralOneCommentOtherCommentsOpen', { fileComment_count: file.comment_count })}
                onClick={(e) => { e.stopPropagation(); onComments?.(); }}
              >
                <MessageSquare className="size-4 text-white" />
                <span className="absolute -top-1 -inset-e-1 min-w-4 h-4 px-1 rounded-full bg-blue-500 text-[9px] font-mono text-white flex items-center justify-center">{localDigits(file.comment_count)}</span>
              </button>
            )}
            {/* Share */}
            <button
              tabIndex={open ? -1 : undefined}
              className="flex items-center justify-center size-8 rounded-full bg-black/35 hover:bg-black/55 backdrop-blur-sm transition-colors"
              title={file.share_count > 0 ? t('files.action.sharedFileshareCountManage', { shareCount: file.share_count }) : t('common.action.share')}
              aria-label={file.share_count > 0 ? t('files.action.sharedFileshareCountManage', { shareCount: file.share_count }) : t('common.action.share')}
              onClick={(e) => { e.stopPropagation(); onShare?.(); }}
            >
              <Share2 className={`size-4 ${file.share_count > 0 ? 'text-green-400' : 'text-white'}`} />
            </button>
          </>
        )}
        {/* Settings / more */}
        <div role="presentation" onClick={(e) => e.stopPropagation()}>
          {trashed ? (
            <FileDropdown overlay name={file.name} onRestore={onRestore} restoreDisabled={restoreDisabled} onDelete={onDelete} deleteLabel={t('files.action.deletePermanently')} />
          ) : (
            <FileDropdown overlay name={file.name} onDownload={onDownload} onShare={onShare} onRename={onRename} onDelete={onDelete} onCopy={onCopy} onMove={onMove} />
          )}
        </div>
      </div>

      {/* Bottom-left: filename + meta line (padded so it clears the rail) */}
      <div className="absolute inset-x-0 bottom-0 z-10 p-2.5 pe-12">
        <div className="flex items-center gap-1.5 min-w-0">
          <Tooltip>
            <TooltipTrigger
              render={
                <button tabIndex={open ? -1 : undefined} className="font-mono text-sm font-semibold text-white truncate text-start hover:underline drop-shadow min-w-0" dir="auto" onClick={(e) => { e.stopPropagation(); onNameClick(); }}>{file.name}</button>
              }
            />
            <TooltipContent side="top" align="start" className="font-mono break-all max-w-xs"><bdi>{file.name}</bdi></TooltipContent>
          </Tooltip>
          {file.current_version > 1 && <span className="shrink-0 rounded border border-white/30 px-1 text-[9px] font-mono text-white/80">{t('common.label.vVersion', { version: file.current_version })}</span>}
        </div>
        <p className="font-mono text-[11px] text-white/70 truncate drop-shadow"><bdi>{humanSize(file.size_bytes)}</bdi> · <bdi><DateCell ts={file.updated_at} /></bdi></p>
      </div>
    </Card>
  );
}

// ── Small row thumbnail (table view): preview if image, else icon ──

// memo'd on purpose: this is the per-row image, and the page re-renders on
// every one of its many state changes (typing, opening a dialog, selecting).
// Its props are primitives, so the comparison is free and always correct.
const RowThumbnail = memo(function RowThumbnail({ fileId, fileName }: { fileId: string; fileName: string }) {
  return (
    <FilePreviewImage
      fileId={fileId}
      fileName={fileName}
      size={128}
      className="w-7 h-7 shrink-0 rounded object-cover bg-muted"
      fallback={<img src={fileIconSrc(fileName)} alt="" className="w-7 h-7 shrink-0" />}
    />
  );
});

// ── File thumbnail with error fallback ─────────────────────

const FileThumbnail = memo(function FileThumbnail({ fileId, fileName, ext }: { fileId: string; fileName: string; ext: string }) {
  const t = useT();
  const badge = (
    <div
      className="w-full h-full flex items-center justify-center"
      style={{ background: `linear-gradient(135deg, ${colorFor(fileName)}22, #0a0a0a)` }}
    >
      <span
        className="font-mono text-xl font-bold tracking-widest uppercase"
        style={{ color: colorFor(fileName) }}
      >
        {ext || t('common.label.fileBadge')}
      </span>
    </div>
  );

  return (
    <div className="absolute inset-0 bg-neutral-900">
      <FilePreviewImage
        fileId={fileId}
        fileName={fileName}
        size={512}
        className="w-full h-full object-cover"
        fallback={badge}
      />
    </div>
  );
});

// ── Dropdown menu (three dots) ─────────────────────────────

function FileDropdown({ name, onDownload, onShare, onRename, onDelete, onCopy, onMove, onAddToGroup, onRestore, restoreDisabled, deleteLabel, overlay }: {
  /** The item's name, for the trigger's label ("Actions for report.pdf"). */
  name: string;
  onDownload?: () => void; onShare?: () => void; onRename?: () => void; onDelete: () => void; onCopy?: () => void; onMove?: () => void; onAddToGroup?: () => void;
  /** Trashed rows (file or folder) pass this instead of onRename/onMove/etc - see deleteLabel for the matching "Delete permanently" copy. */
  onRestore?: () => void; restoreDisabled?: boolean; deleteLabel?: string; overlay?: boolean;
}) {
  const t = useT();
  return (
    <DropdownMenu>
      {/* One button: the trigger renders as it (a button nested in the
          trigger's own button was two Tab stops and an unnamed outer one).
          Out of the Tab order like the rest of the item's controls: the
          item's open control is its one stop, and Shift+F10 there opens
          the same actions. */}
      <DropdownMenuTrigger
        render={<button type="button" tabIndex={-1} aria-label={t('common.accessibility.actionsForName', { name })} title={t('files.action.more')} />}
        onClick={(e) => e.stopPropagation()}
        className={overlay
          ? 'flex items-center justify-center size-7 rounded-full bg-white/10 hover:bg-white/25 backdrop-blur-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring'
          : `opacity-0 group-hover:opacity-100 ${REVEAL_ON_FOCUS} data-[popup-open]:opacity-100 p-1 rounded hover:bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring`}
      >
        <MoreHorizontal className={overlay ? 'size-4 text-white' : 'size-3.5'} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {onRestore && <DropdownMenuItem disabled={restoreDisabled} onClick={onRestore}><RotateCcw className="size-3 me-2" /> {t('common.action.restore')}</DropdownMenuItem>}
        {onDownload && <DropdownMenuItem onClick={onDownload}><Download className="size-3 me-2" /> {t('common.action.download')}</DropdownMenuItem>}
        {onShare && <DropdownMenuItem onClick={onShare}><Share2 className="size-3 me-2" /> {t('common.action.share')}</DropdownMenuItem>}
        {onCopy && <DropdownMenuItem onClick={onCopy}><Copy className="size-3 me-2" /> {t('common.copy')}</DropdownMenuItem>}
        {onMove && <DropdownMenuItem onClick={onMove}><Move className="size-3 me-2" /> {t('files.label.moveTo')}</DropdownMenuItem>}
        {onAddToGroup && <DropdownMenuItem onClick={onAddToGroup}><FolderPlus className="size-3 me-2" /> {t('files.action.addToGroup')}</DropdownMenuItem>}
        {onRename && <DropdownMenuItem onClick={onRename}><Pencil className="size-3 me-2" /> {t('common.action.rename')}</DropdownMenuItem>}
        <DropdownMenuSeparator />
        <DropdownMenuItem className="text-destructive" onClick={onDelete}><Trash2 className="size-3 me-2" /> {deleteLabel ?? t('common.delete')}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ── Skeleton ───────────────────────────────────────────────

function FileSkeleton({ view, count }: { view: ViewMode; count?: number }) {
  // Size the placeholder set to the last known item count (min 1) so a view
  // with a single file doesn't flash a full page of skeleton rows.
  const n = (max: number) => Math.min(Math.max(count ?? max, 1), max);
  const rows = (max: number) => Array.from({ length: n(max) }, (_, i) => i);
  if (view === 'list') {
    return <div className="space-y-1">{rows(6).map((i) => <div key={i} className="flex items-center gap-3 px-3 py-2.5"><Skeleton className="w-8 h-8 rounded-md" /><Skeleton className="h-3.5 w-40" /><Skeleton className="h-3 w-16 ms-auto" /></div>)}</div>;
  }
  return <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">{rows(8).map((i) => <Skeleton key={i} className="w-full aspect-3/2 rounded-xl" />)}</div>;
}
