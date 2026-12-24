import { useEffect, useRef, useState } from 'react';
import { useE2ee, errorText, isSending, listingKey, spaceLabel, type EncryptedEntry, type KnownWorkspace } from '@/stores/e2ee';
import { useDir, useT } from '@/lib/i18n';
import { useRovingGrid } from '@/lib/roving-grid';
import { useWorkspace } from '@/stores/workspace';
import { MembersPanel } from '@/components/e2ee/members-panel';
import { SpacesError, VaultSidebar, VAULT_VIEWS, type VaultView } from '@/components/e2ee/vault-sidebar';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { VaultPhotos } from '@/components/e2ee/album/vault-photos';
import { VaultAlbums } from '@/components/e2ee/album/vault-albums';
import { VaultAlbumPage } from '@/components/e2ee/album/vault-album-page';
import { useAlbumVaultEnabled } from '@/hooks/use-album-vault-enabled';
import { stopVaultAlbum, useVaultBackfill } from '@/lib/vault-album/use-vault-album';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toast } from '@/lib/toast';
import { MAX_DROPPED_FILES, readDroppedEntries } from '@/lib/dropped-entries';
import { sayLeftOut } from '@/lib/upload-drop';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '@/components/ui/dialog';
import { ShieldCheck, LogOut, Plus, Folder, File, Upload, Download, ChevronRight, Users, Lock, Loader2 } from 'lucide-react';

/**
 * The unlocked encrypted-workspace surface: pick/create a workspace, browse
 * its (client-decrypted) contents, upload/download. Visually echoes the
 * Files page's card/grid language (see src/pages/files.tsx) without
 * importing its internals - these cards are deliberately lighter (no
 * thumbnails/share/comments, since encrypted entries carry no such metadata
 * yet).
 *
 * Layout mirrors /files: a persistent left Space menu (VaultSidebar) plus the
 * scrolling browser. This component owns the whole split rather than the page,
 * because the Space list and the breadcrumb `folderPath` below have to change
 * together - see VaultSidebar's doc comment.
 */
/** The element the small-screen view tabs control. */
const VAULT_VIEW_PANEL = 'vault-view-panel';

export function EncryptedBrowser() {
  const t = useT();
  const workspaces = useE2ee((s) => s.workspaces);
  const activeWorkspaceId = useE2ee((s) => s.activeWorkspaceId);
  // P2e: the active GLOBAL storage workspace (separate from the E2EE Space
  // above) - drives which Spaces show under "My Spaces" and is re-read on
  // every render this component does, so switching global workspaces
  // re-filters the list (see mySpaces/sharedSpacesList below).
  const activeGlobalId = useWorkspace((s) => s.activeId);
  const entries = useE2ee((s) => s.entries);
  const entriesKey = useE2ee((s) => s.entriesKey);
  const folderFailed = useE2ee((s) => s.folderFailed);
  const busy = useE2ee((s) => s.busy);
  // An upload goes on while this page is left, or shows another folder or
  // Space. No second one is started into the same Space until it is done.
  const uploading = useE2ee((s) => isSending(s, s.activeWorkspaceId));
  const error = useE2ee((s) => errorText(s, t));
  const lock = useE2ee((s) => s.lock);
  const createWorkspace = useE2ee((s) => s.createWorkspace);
  const openWorkspace = useE2ee((s) => s.openWorkspace);
  const refreshMyWorkspaces = useE2ee((s) => s.refreshMyWorkspaces);
  const refreshFolder = useE2ee((s) => s.refreshFolder);
  const refreshMembers = useE2ee((s) => s.refreshMembers);
  const uploadFiles = useE2ee((s) => s.uploadFiles);
  const downloadEntry = useE2ee((s) => s.downloadEntry);

  const [newWsOpen, setNewWsOpen] = useState(false);
  const [newWsName, setNewWsName] = useState('');
  const [membersOpen, setMembersOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  // Subfolder navigation: the store's refreshFolder/uploadFiles/downloadEntry
  // all accept an optional folderId, and listFolder can return kind:'folder'
  // entries, so a flat root-only view would leave any nested folder
  // permanently unreachable. This local breadcrumb stack drives that folderId.
  // It is kept with the Space it leads through: in any other one it is empty.
  const [trail, setTrail] = useState<{ spaceId: string | null; path: { id: string; name: string }[] }>({ spaceId: null, path: [] });
  const folderPath = trail.spaceId === activeWorkspaceId ? trail.path : [];
  const setFolderPath = (path: { id: string; name: string }[]) => setTrail({ spaceId: useE2ee.getState().activeWorkspaceId, path });
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Album in Vault (B3): which view of the open Space shows, and the album
  // open inside Albums. Both go back to Files whenever the Space changes.
  const albumVault = useAlbumVaultEnabled();
  const [viewState, setViewState] = useState<VaultView>('files');
  const [openAlbumId, setOpenAlbumId] = useState<string | null>(null);
  // Load failures, kept here because the store's one `error` is cleared by the
  // next call (opening a Space lists the folder, then the members): a failed
  // load must show an error with Try again, never "No files yet" / "No members
  // yet" / "No Spaces yet".
  const [spacesError, setSpacesError] = useState<string | null>(null);
  const [folderError, setFolderError] = useState<string | null>(null);
  const [membersError, setMembersError] = useState<string | null>(null);
  const view: VaultView = albumVault ? viewState : 'files';
  const selectView = (v: VaultView) => {
    setViewState(v);
    setOpenAlbumId(null);
  };
  useEffect(() => {
    setViewState('files');
    setOpenAlbumId(null);
  }, [activeWorkspaceId]);
  const dir = useDir();
  // The small-screen tab row: arrows (in reading direction), Home and End
  // move the selection and the focus, one Tab stop for the row.
  const onTabsKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const at = VAULT_VIEWS.findIndex((x) => x.view === view);
    const forward = dir === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
    const back = dir === 'rtl' ? 'ArrowRight' : 'ArrowLeft';
    let next = -1;
    if (e.key === forward) next = (at + 1) % VAULT_VIEWS.length;
    else if (e.key === back) next = (at - 1 + VAULT_VIEWS.length) % VAULT_VIEWS.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = VAULT_VIEWS.length - 1;
    if (next < 0) return;
    e.preventDefault();
    const v = VAULT_VIEWS[next]!.view;
    selectView(v);
    e.currentTarget.querySelector<HTMLElement>(`#vault-tab-${v}`)?.focus();
  };
  // The view below the tabs is their panel (only while the tab row exists).
  const viewPanelProps = albumVault ? { role: 'tabpanel', id: VAULT_VIEW_PANEL, 'aria-labelledby': `vault-tab-${view}` } : {};
  // Leaving the Vault stops the backfill and revokes every thumbnail URL.
  useEffect(() => () => stopVaultAlbum(), []);
  // One Tab stop for the cards; the arrows move between them (lib/roving-grid).
  const roving = useRovingGrid(entries.length, dir);
  // Opening a folder removes the card that had focus; once the folder's own
  // listing is on screen, focus goes to its first card instead of the page.
  const focusFirstCard = useRef(false);
  useEffect(() => {
    if (!focusFirstCard.current || busy) return;
    focusFirstCard.current = false;
    roving.containerRef.current?.querySelector<HTMLElement>('[data-roving-index="0"]')?.focus();
  });

  // P2e: split the flat Space list into this account's OWN Spaces scoped to
  // the active global workspace ("My Spaces" - plus a null-scope legacy
  // fallback so pre-P2e Spaces don't vanish) and every Space shared WITH this
  // account ("Shared with me" - shown regardless of the active workspace).
  // Recomputed on every render, which is correct here: the component already
  // re-renders whenever `workspaces` or `activeGlobalId` changes (both are
  // subscribed above), so these always reflect the live values.
  const mySpaces = workspaces.filter(
    (w) => !w.shared && (w.globalWorkspaceId === activeGlobalId || w.globalWorkspaceId == null),
  );
  const sharedSpacesList = workspaces.filter((w) => w.shared);
  // Only a Space from those lists is on screen. One of another storage
  // workspace stays open behind it, and shows again once that is back.
  const activeWorkspace = [...mySpaces, ...sharedSpacesList].find((w) => w.id === activeWorkspaceId) ?? null;
  const currentFolderId = folderPath.length > 0 ? folderPath[folderPath.length - 1].id : '';
  // The cards wait until the entries in the store are this folder's own.
  const here = listingKey(activeWorkspaceId, currentFolderId);
  const listed = entriesKey === null || entriesKey === here;
  // Files are on their way into this very folder, so it is not empty.
  const filling = useE2ee((s) => s.sending[here] !== undefined) && entries.length === 0;
  // Why there are none, also when this page was left and opened again since.
  const folderProblem = folderError ?? (folderFailed && !listed ? t('vault.error.couldNotLoadFolder') : null);
  const waiting = busy || ((!listed || filling) && !folderProblem);

  // On mount (i.e. right after unlock - this component only renders once
  // status === 'unlocked') AND whenever the active global workspace changes,
  // pull in this account's Spaces (own + shared) so both switching workspaces
  // and a fresh invite show up in the bar below without a manual refresh.
  useEffect(() => {
    void loadSpaces();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeGlobalId]);

  // The store still has what was listed when this page was left, in whichever
  // folder that was, or is still at it. The path starts at the root again, so
  // list the root.
  useEffect(() => {
    if (activeWorkspace && (busy || !listed)) void loadFolder(currentFolderId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeGlobalId]);

  /** The store's failure from the call that just finished, as shown text, or null. */
  const lastFailure = () => {
    const s = useE2ee.getState();
    return s.error === null ? null : (errorText(s, t) ?? s.error);
  };
  const loadSpaces = async () => {
    // refreshMyWorkspaces sets `error` only on failure and never clears it, so
    // a failure is an `error` that changed during the call. On Try again the
    // store still holds this list's own last failure: clear that one (only
    // that one, never another screen's error) so a repeat of it is seen.
    if (spacesError !== null && lastFailure() === spacesError) useE2ee.setState({ error: null, errorKey: null });
    setSpacesError(null);
    const before = useE2ee.getState().error;
    await refreshMyWorkspaces();
    const after = useE2ee.getState().error;
    setSpacesError(after !== null && after !== before ? lastFailure() : null);
  };
  // Only the last load of each kind says whether it failed: an earlier one
  // that comes back late was for another folder or Space.
  const loads = useRef({ folder: 0, members: 0 });
  const loadFolder = async (folderId: string) => {
    const load = ++loads.current.folder;
    setFolderError(null);
    await refreshFolder(folderId);
    if (load === loads.current.folder) setFolderError(lastFailure());
  };
  const loadMembers = async () => {
    const load = ++loads.current.members;
    setMembersError(null);
    await refreshMembers();
    if (load === loads.current.members) setMembersError(lastFailure());
  };
  /** The root folder and the members of the Space that just opened. */
  const loadSpace = async (id: string) => {
    setFolderPath([]);
    setMembersError(null);
    await loadFolder('');
    if (useE2ee.getState().activeWorkspaceId === id) await loadMembers();
  };

  const handleSelectWorkspace = async (id: string) => {
    setViewState('files');
    setOpenAlbumId(null);
    await openWorkspace(id);
    // Only follow up with a listing if the open actually succeeded - the
    // engine rejects unknown/un-openable workspaces, and firing
    // refreshFolder anyway would overwrite that error with a generic
    // "Could not load folder." message.
    if (useE2ee.getState().activeWorkspaceId === id) await loadSpace(id);
  };

  const handleCreateWorkspace = async () => {
    const name = newWsName.trim();
    if (!name) return;
    const known = useE2ee.getState().workspaces.map((w) => w.id);
    await createWorkspace(name);
    const id = useE2ee.getState().activeWorkspaceId;
    if (id && !known.includes(id)) {
      setNewWsOpen(false);
      setNewWsName('');
      await loadSpace(id);
    }
  };

  const handleOpenFolder = async (entry: EncryptedEntry) => {
    // Only when the card had focus (a keyboard open): a pointer open leaves focus alone.
    focusFirstCard.current = document.activeElement instanceof HTMLElement && document.activeElement.hasAttribute('data-roving-index');
    setFolderPath([...folderPath, { id: entry.id, name: entry.name }]);
    await loadFolder(entry.id);
  };

  const handleBreadcrumb = async (index: number) => {
    if (index < 0) {
      setFolderPath([]);
      await loadFolder('');
      return;
    }
    const next = folderPath.slice(0, index + 1);
    setFolderPath(next);
    await loadFolder(next[next.length - 1].id);
  };

  const handleFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) uploadFiles(e.target.files, currentFolderId);
    e.target.value = '';
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault(); e.stopPropagation();
    if (activeWorkspaceId) setDragging(true);
  };
  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault(); e.stopPropagation();
    if (e.currentTarget === e.target) setDragging(false);
  };
  // The vault encrypts each file against its space key and has no folder-tree
  // import path yet, so a dropped folder is expanded only far enough to upload
  // the loose files alongside it and say plainly what was left out. Passing
  // dataTransfer.files straight through (as this did) handed the encryptor an
  // unreadable directory handle, which failed as an opaque error.
  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault(); e.stopPropagation(); setDragging(false);
    if (!activeWorkspaceId) return;
    void readDroppedEntries(e.dataTransfer, MAX_DROPPED_FILES, true).then((tree) => {
      const loose = tree.entries.map((entry) => entry.file);
      // Into the Space and folder they were dropped on, also when reading them took a while.
      if (loose.length > 0) uploadFiles(loose, currentFolderId, activeWorkspaceId);
      sayLeftOut(tree);
      if (tree.hadDirectory) {
        toast.info(
          t('vault.error.foldersAreNotSupportedInTheVaultYet'),
          loose.length > 0
            ? t('vault.feedback.uploadedLoosecountPluralOneLooseFileOtherLooseFiles', { looseCount: loose.length })
            : t('vault.feedback.dropTheFolderSFilesDirectlyToEncryptThem'),
        );
      }
    });
  };

  return (
    <div className="flex h-full overflow-hidden">
      {/* The backfill starts from Photos or Albums, never from Files (once per Space open). */}
      {albumVault && activeWorkspace && view !== 'files' && <VaultAlbumBackfill />}
      {/* Space menu (md and up). Below md this renders nothing and the chip
          row further down takes over - see VaultSidebar's doc comment. */}
      <VaultSidebar
        mySpaces={mySpaces}
        sharedSpaces={sharedSpacesList}
        activeId={activeWorkspaceId}
        onSelect={handleSelectWorkspace}
        onNewSpace={() => setNewWsOpen(true)}
        views={albumVault && activeWorkspace ? { active: view, onSelect: selectView } : undefined}
        spacesError={spacesError}
        onRetrySpaces={() => { void loadSpaces(); }}
      />

      <div className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-6">
          {/* Header */}
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Badge variant="secondary" className="gap-1">
                <ShieldCheck className="size-3 text-(--brand-text)" /> {t('vault.status.endToEndEncrypted')}
              </Badge>
              <h1 className="text-lg font-semibold">Vault</h1>
            </div>
            <Button variant="outline" size="sm" className="gap-1.5" onClick={() => lock()}>
              <LogOut className="size-3.5 rtl:-scale-x-100" /> {t('common.action.lock')}
            </Button>
          </div>

          {/* A load failure shown by its own error state below is not repeated here. */}
          {error && error !== folderError && error !== spacesError && (
            <div dir="auto" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
              {error}
            </div>
          )}

          {/* Mobile-only Space bar (md:hidden - the sidebar covers every wider
              viewport). Split into "My Spaces" (scoped to the active global
              workspace, see mySpaces above) and "Shared with me" (always shown).
              The "New Space" button lives with the "My Spaces" group and stays
              visible even when that group is empty, so there's always a way to
              create the first Space. Each heading hides when its own group is
              empty; the pre-existing "Select or create a Space" empty state
              below still covers the case where BOTH groups are empty (it keys
              off `activeWorkspace`, which is null whenever there are no Spaces
              at all). */}
          <div className="flex flex-col gap-3 md:hidden">
            {spacesError && <SpacesError text={spacesError} onRetry={() => { void loadSpaces(); }} />}
            <div className="flex flex-col gap-1.5">
              {mySpaces.length > 0 && (
                <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{t('vault.label.mySpaces')}</p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                {mySpaces.map((ws) => (
                  <SpaceChip
                    key={ws.id}
                    workspace={ws}
                    active={ws.id === activeWorkspaceId}
                    onClick={() => handleSelectWorkspace(ws.id)}
                  />
                ))}
                <Button variant="outline" size="sm" className="gap-1.5" onClick={() => setNewWsOpen(true)}>
                  <Plus className="size-3.5" /> {t('vault.action.newSpace')}
                </Button>
              </div>
            </div>

            {sharedSpacesList.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{t('vault.label.sharedWithMe')}</p>
                <div className="flex flex-wrap items-center gap-2">
                  {sharedSpacesList.map((ws) => (
                    <SpaceChip
                      key={ws.id}
                      workspace={ws}
                      active={ws.id === activeWorkspaceId}
                      onClick={() => handleSelectWorkspace(ws.id)}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Below md, the open Space's views as a tab row (the sidebar has them as rows). */}
          {albumVault && activeWorkspace && (
            <div role="tablist" tabIndex={-1} aria-label={spaceLabel(activeWorkspace, t)} onKeyDown={onTabsKeyDown} className="flex gap-1 rounded-lg bg-muted p-1 md:hidden" data-vault-view-tabs>
              {VAULT_VIEWS.map(({ view: v, key, icon: Icon }) => (
                <button
                  key={v}
                  type="button"
                  role="tab"
                  id={`vault-tab-${v}`}
                  aria-selected={view === v}
                  aria-controls={VAULT_VIEW_PANEL}
                  tabIndex={view === v ? 0 : -1}
                  data-vault-tab={v}
                  onClick={() => selectView(v)}
                  className={`flex flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition-colors ${
                    view === v ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <Icon className="size-3.5" aria-hidden="true" /> {t(key)}
                </button>
              ))}
            </div>
          )}

          {/* Photos and Albums of the open Space (Album in Vault). */}
          {activeWorkspace && view !== 'files' && (
            <div className="min-h-64 rounded-xl border p-4" data-vault-album-view={view} {...viewPanelProps}>
              {view === 'photos' ? (
                <VaultPhotos />
              ) : openAlbumId ? (
                <VaultAlbumPage albumId={openAlbumId} onBack={() => setOpenAlbumId(null)} />
              ) : (
                <VaultAlbums onOpen={setOpenAlbumId} />
              )}
            </div>
          )}

          {/* Folder view */}
          {activeWorkspace && view !== 'files' ? null : activeWorkspace ? (
            <div
              className="relative min-h-64 rounded-xl border border-dashed p-4"
              {...viewPanelProps}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
            >
              {dragging && (
                <div className="absolute inset-0 z-10 flex items-center justify-center rounded-xl border-2 border-dashed border-primary bg-primary/5">
                  <div className="flex flex-col items-center gap-2 text-primary-text">
                    <Upload className="size-10" />
                    <p className="text-sm font-semibold">{t('vault.label.dropFilesToEncryptUpload')}</p>
                  </div>
                </div>
              )}

              <div className="mb-3 flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-1 text-xs">
                  <button onClick={() => handleBreadcrumb(-1)} className="font-medium hover:text-foreground text-muted-foreground truncate">
                    {spaceLabel(activeWorkspace, t)}
                  </button>
                  {folderPath.map((f, i) => (
                    <span key={f.id} className="flex items-center gap-1 shrink-0">
                      <ChevronRight className="size-3 text-muted-foreground rtl:-scale-x-100" />
                      <button onClick={() => handleBreadcrumb(i)} className="text-muted-foreground hover:text-foreground truncate max-w-32" dir="auto">
                        {f.name}
                      </button>
                    </span>
                  ))}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button variant="outline" size="sm" className="gap-1.5" onClick={() => setMembersOpen(true)}>
                    <Users className="size-3.5" /> {t('common.action.members')}
                  </Button>
                  <Button size="sm" className="gap-1.5" onClick={() => fileInputRef.current?.click()} disabled={busy || uploading}>
                    {uploading ? <Loader2 className="size-3.5 animate-spin" /> : <Upload className="size-3.5" />} {t(uploading ? 'upload.heading.uploading' : 'common.action.upload')}
                  </Button>
                </div>
                <input ref={fileInputRef} type="file" multiple className="hidden" onChange={handleFileInput} />
              </div>

              {waiting ? (
                <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
                  {Array.from({ length: 8 }).map((_, i) => (
                    <Skeleton key={i} className="aspect-3/2 w-full rounded-xl" />
                  ))}
                </div>
              ) : folderProblem ? (
                <ErrorState
                  title={t('vault.error.couldNotLoadFolder')}
                  description={folderProblem === t('vault.error.couldNotLoadFolder') ? null : folderProblem}
                  onRetry={() => { void loadFolder(currentFolderId); }}
                  icon={Folder}
                  cards="files"
                />
              ) : entries.length === 0 ? (
                <EmptyState
                  icon={Lock}
                  cards="files"
                  title={t('files.tooltip.thisFolderIsEmpty')}
                  description={t('vault.empty.filesYouAddHereAreEncryptedInThisBrowserFirst')}
                  primary={{ label: t('common.action.uploadFiles'), onClick: () => fileInputRef.current?.click(), icon: Upload, disabled: busy || uploading }}
                />
              ) : (
                <div ref={roving.containerRef} data-nav-grid="" className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
                  {entries.map((entry, i) =>
                    entry.kind === 'folder' ? (
                      <EncryptedFolderCard key={entry.id} name={entry.name} onClick={() => handleOpenFolder(entry)} control={roving.itemProps(i)} />
                    ) : (
                      <EncryptedFileCard
                        key={entry.id}
                        name={entry.name}
                        onDownload={() => downloadEntry(entry.id, entry.name, entry.folderId ?? currentFolderId)}
                        control={roving.itemProps(i)}
                      />
                    ),
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed py-16 text-center">
              <ShieldCheck className="mb-3 size-10 text-muted-foreground/30" />
              <p className="text-sm text-muted-foreground">{t('vault.description.selectOrCreateASpaceToGetStarted')}</p>
            </div>
          )}
        </div>
      </div>

      {/* New workspace dialog */}
      <Dialog open={newWsOpen} onOpenChange={setNewWsOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{t('vault.heading.newSpace')}</DialogTitle>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="e2ee-ws-name">{t('common.label.name')}</Label>
            <Input
              id="e2ee-ws-name"
              autoFocus
              value={newWsName}
              onChange={(e) => setNewWsName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') handleCreateWorkspace(); }}
              placeholder={t('vault.placeholder.eGPersonalDocuments')}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNewWsOpen(false)}>{t('common.cancel')}</Button>
            <Button onClick={handleCreateWorkspace} disabled={!newWsName.trim() || busy}>{t('common.action.create')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Members panel - invite/revoke + the §11/§8 disclosures */}
      {activeWorkspace && (
        <MembersPanel
          open={membersOpen}
          onOpenChange={setMembersOpen}
          workspaceName={spaceLabel(activeWorkspace, t)}
          loadError={membersError}
          onRetry={() => { void loadMembers(); }}
        />
      )}
    </div>
  );
}

/** Starts the Vault photo backfill once per Space open, from the Photos or Albums view. Renders nothing. */
function VaultAlbumBackfill() {
  useVaultBackfill();
  return null;
}

// ── Lightweight cards mirroring files.tsx's FolderCard/FileCard look ───────

/** A single selectable Space chip, shared by the "My Spaces" and "Shared with me" groups. */
function SpaceChip({
  workspace, active, onClick,
}: { workspace: KnownWorkspace; active: boolean; onClick: () => void }) {
  const t = useT();
  return (
    <button
      onClick={onClick}
      className={`whitespace-nowrap flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
        active
          ? 'border-primary bg-primary/10 text-primary-text'
          : 'text-muted-foreground hover:bg-muted/60'
      }`}
    >
      {spaceLabel(workspace, t)}
      {workspace.shared && (
        <Badge variant="secondary" className="text-[9px]">{t('common.label.shared.shared')}</Badge>
      )}
    </button>
  );
}

/** Roving-tabindex props for a card's one control (from useRovingGrid). */
type CardControl = React.HTMLAttributes<HTMLElement> & { 'data-roving-index'?: number };

export function EncryptedFolderCard({ name, onClick, control }: { name: string; onClick: () => void; control?: CardControl }) {
  const t = useT();
  return (
    <Card
      className="relative gap-0 cursor-pointer py-0 p-3 transition-all hover:-translate-y-px hover:shadow-md"
      onClick={onClick}
    >
      {/* The card opens from the keyboard too: a real button over the whole
          card, named by the folder. Its click bubbles to the card's. */}
      <button
        type="button"
        aria-label={name}
        {...control}
        className="absolute inset-0 z-[1] cursor-pointer rounded-[inherit] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      />
      <div className="mb-2 flex items-center gap-2">
        <Folder className="size-6 text-muted-foreground" />
      </div>
      <p className="truncate text-xs font-medium" dir="auto">{name}</p>
      <p className="text-[10px] text-muted-foreground">{t('vault.label.encryptedFolder')}</p>
    </Card>
  );
}

export function EncryptedFileCard({ name, onDownload, control }: { name: string; onDownload: () => void; control?: CardControl }) {
  const t = useT();
  const ext = (name.split('.').pop() || t('common.label.fileBadge')).toUpperCase();
  return (
    <Card className="group relative aspect-3/2 gap-0 overflow-hidden rounded-xl p-0 py-0 ring-1 ring-black/5 transition-all hover:-translate-y-px hover:shadow-lg dark:ring-white/10">
      <div className="absolute inset-0 flex items-center justify-center bg-linear-to-br from-muted to-background">
        <File className="size-8 text-muted-foreground/50" />
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-3/5 bg-linear-to-t from-black/80 via-black/40 to-transparent" />
      <span className="absolute top-2 inset-e-2 rounded-full bg-black/45 px-2 py-0.5 text-[10px] font-mono font-semibold uppercase tracking-wider text-white backdrop-blur-sm">
        {ext}
      </span>
      {/* Download is the card's one action, so it is the card's keyboard
          stop, and it shows whenever it has focus. */}
      <button
        type="button"
        {...control}
        className="absolute bottom-2 inset-e-2 z-10 flex size-8 items-center justify-center rounded-full bg-black/35 opacity-0 backdrop-blur-sm transition-colors hover:bg-black/55 group-hover:opacity-100 focus-visible:opacity-100 outline-none focus-visible:ring-2 focus-visible:ring-ring"
        title={t('common.action.download')}
        aria-label={t('profile.action.downloadPfilename', { pFilename: name })}
        onClick={(e) => { e.stopPropagation(); onDownload(); }}
      >
        <Download className="size-4 text-white" />
      </button>
      <p className="absolute inset-x-0 bottom-0 z-0 truncate p-2.5 pe-12 font-mono text-sm font-semibold text-white drop-shadow" dir="auto">
        {name}
      </p>
    </Card>
  );
}
