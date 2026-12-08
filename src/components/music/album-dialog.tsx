/**
 * New album / Edit album. The cover (a picture dropped or chosen; empty means
 * the first song's artwork), title, artist, type, release date, genre and
 * description; for a new album also its songs (picked from Files, or uploaded
 * into the album's own folder) in the order they will play, and who can see it.
 *
 * Making an album: the list is created with the songs picked from Files, then
 * the rest runs in the background so the page can open the album at once:
 * uploads go to the album's folder and each song is added as it lands, in the
 * order shown; a chosen cover is uploaded and saved; "Everyone in this
 * workspace" is a workspace member; "Chosen people" asks the page to open the
 * Share dialog. Editing changes the fields and the cover only; songs are
 * managed on the album page.
 */
import { useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { GripVertical, ImagePlus, Loader2, Music, Plus, Trash2, Upload, X } from 'lucide-react';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { AddSongsDialog } from '@/components/music/add-songs-dialog';
import { ListCover } from '@/components/music/list-cover';
import { ALBUM_TYPES } from '@/components/music/album-types';
import { moved } from '@/components/music/song-table';
import { useCreateMusicList, useSetMusicMembers, useUpdateMusicList } from '@/hooks/use-music';
import { isImage } from '@/lib/helpers';
import { useT } from '@/lib/i18n';
import { ensureMusicHomeFolder, PartialCreateError, type LibrarySong, type MusicAlbumType, type MusicList, type MusicListPatch } from '@/lib/music-api';
import { audioFilesOnly, orderAlbum, uploadAlbumCover, uploadSongsToAlbum } from '@/lib/music-upload';
import { toast } from '@/lib/toast';
import { useWorkspace } from '@/stores/workspace';
import { mmss } from '@dosya-dev/audio-player';

export type AlbumVisibility = 'me' | 'chosen' | 'everyone';

export interface AlbumDialogProps {
  mode: 'create' | 'edit';
  /** The album being edited. */
  list?: MusicList;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** After the album exists (or was changed). `share` asks the page to open the Share dialog. */
  onSaved: (list: MusicList, opts?: { share: boolean }) => void;
}


const TITLE_MAX = 120;
const ARTIST_MAX = 120;
const GENRE_MAX = 60;
const DESCRIPTION_MAX = 2000;

/** The server's rule: YYYY-MM-DD and a day that exists. */
export function isRealDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

interface Entry {
  key: string;
  /** A song already in Files. */
  fileId?: string;
  /** A picked file that uploads when the album is made. */
  file?: File;
  title: string;
  name: string;
  durationMs: number | null;
}

let entrySeq = 0;
const fromSong = (s: LibrarySong): Entry => ({
  key: `f:${s.file_id}`, fileId: s.file_id, title: s.title?.trim() || s.name.replace(/\.[^.]+$/, ''), name: s.name, durationMs: s.duration_ms ?? null,
});
const fromFile = (f: File): Entry => ({
  key: `u:${entrySeq++}`, file: f, title: f.name.replace(/\.[^.]+$/, ''), name: f.name, durationMs: null,
});

export function AlbumDialog(props: AlbumDialogProps) {
  // Mounted only while open, so the fields start from the album (or empty) every time.
  return props.open ? <Form {...props} /> : null;
}

/** Only what differs from the album as it is now, so an unchanged field is never rewritten. */
export function changedFields(list: MusicList, next: object, removeCover: boolean): MusicListPatch {
  const patch: MusicListPatch = {};
  const n = next as Required<Pick<MusicListPatch, 'title' | 'artist' | 'album_type' | 'release_date' | 'genre' | 'description'>>;
  if (n.title !== list.title) patch.title = n.title;
  if (n.artist !== list.artist) patch.artist = n.artist;
  if (n.album_type !== list.album_type) patch.album_type = n.album_type;
  if (n.release_date !== list.release_date) patch.release_date = n.release_date;
  if (n.genre !== list.genre) patch.genre = n.genre;
  if (n.description !== list.description) patch.description = n.description;
  if (removeCover && list.cover_file_id !== null) patch.cover_file_id = null;
  return patch;
}

function Form({ mode, list, onOpenChange, onSaved }: AlbumDialogProps) {
  const t = useT();
  const qc = useQueryClient();
  const ws = useWorkspace((s) => s.activeId);
  const create = useCreateMusicList();
  const update = useUpdateMusicList();
  const setMembers = useSetMusicMembers();
  const editing = mode === 'edit' && !!list;

  const [title, setTitle] = useState(list?.title ?? '');
  const [artist, setArtist] = useState(list?.artist ?? '');
  const [albumType, setAlbumType] = useState<MusicAlbumType>(list?.album_type ?? 'album');
  const [releaseDate, setReleaseDate] = useState(list?.release_date ?? '');
  const [genre, setGenre] = useState(list?.genre ?? '');
  const [description, setDescription] = useState(list?.description ?? '');
  const [cover, setCover] = useState<File | null>(null);
  const [coverUrl, setCoverUrl] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [coverRemoved, setCoverRemoved] = useState(false);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [visibility, setVisibility] = useState<AlbumVisibility>('me');
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  const coverInput = useRef<HTMLInputElement>(null);
  const songInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!cover) { setCoverUrl(null); return; }
    const url = URL.createObjectURL(cover);
    setCoverUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [cover]);

  const showExisting = editing && !!list && !cover && !coverRemoved && (!!list.cover_file_id || list.cover_file_ids.length > 0);
  const name = title.trim();
  const dateOk = releaseDate.trim() === '' || isRealDate(releaseDate.trim());
  const valid = name.length > 0 && dateOk;
  const pending = busy || create.isPending || update.isPending;
  const existingIds = useMemo(() => new Set(entries.flatMap((e) => (e.fileId ? [e.fileId] : []))), [entries]);

  const close = (o: boolean) => { if (!pending) onOpenChange(o); };

  const takeCover = (files: FileList | File[] | null) => {
    const f = files ? Array.from(files).find((x) => isImage(x.name)) : undefined;
    if (!f) { if (files && Array.from(files).length > 0) toast.error(t('music.error.onlyImagesAsCover')); return; }
    setCover(f);
    setCoverRemoved(false);
    setDragging(false);
  };
  const takeSongs = (files: FileList | null) => {
    const all = files ? Array.from(files) : [];
    if (songInput.current) songInput.current.value = '';
    const audio = audioFilesOnly(all);
    if (audio.length > 0) setEntries((prev) => [...prev, ...audio.map(fromFile)]);
  };
  const addPicked = (songs: LibrarySong[]) => setEntries((prev) => {
    const have = new Set(prev.flatMap((e) => (e.fileId ? [e.fileId] : [])));
    return [...prev, ...songs.filter((s) => !have.has(s.file_id)).map(fromSong)];
  });
  const move = (from: number, to: number) => setEntries((prev) => {
    const keys = moved(prev.map((e) => e.key), from, to);
    const byKey = new Map(prev.map((e) => [e.key, e]));
    return keys.map((k) => byKey.get(k)!);
  });

  const fields = () => ({
    title: name,
    artist: artist.trim() || null,
    album_type: albumType,
    release_date: releaseDate.trim() || null,
    genre: genre.trim() || null,
    description: description.trim() || null,
  });

  /** Everything that happens after the album exists and the dialog is gone: cover, uploads, order. */
  const finish = async (made: MusicList, staged: Entry[], all: Entry[], coverFile: File | null) => {
    if (staged.length === 0 && !coverFile) return;
    try {
      const folderId = await ensureMusicHomeFolder(ws, made.id);
      const jobs: Promise<unknown>[] = [];
      if (coverFile) jobs.push(uploadAlbumCover({ workspaceId: ws, listId: made.id, folderId, file: coverFile, qc }));
      if (staged.length > 0) {
        jobs.push((async () => {
          const ids = await uploadSongsToAlbum({ workspaceId: ws, listId: made.id, folderId, files: staged.map((e) => e.file!), qc });
          if (ids.some((id) => !id)) toast.error(t('music.status.someUploadsFailed'));
          // Songs from Files went in first, then the uploads. When the two were mixed, put them in the order shown
          // (orderAlbum only ever names songs the album really holds, so a failed upload or a partial create is fine).
          const landed = new Map(staged.map((e, i) => [e.key, ids[i]]));
          const order = all.flatMap((e) => (e.fileId ? [e.fileId] : landed.get(e.key) ? [landed.get(e.key)!] : []));
          if (all.some((e) => e.fileId)) await orderAlbum(ws, made.id, order, qc);
        })());
      }
      await Promise.all(jobs);
    } catch {
      toast.error(t('common.error.somethingWentWrong'));
    }
  };

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid || pending) return;

    if (editing && list) {
      setBusy(true);
      try {
        const patch = changedFields(list, fields(), coverRemoved && !cover);
        let next: MusicList = list;
        if (Object.keys(patch).length > 0) {
          const saved = await update.mutateAsync({ id: list.id, patch });
          next = saved ?? { ...list, ...patch };
        }
        onOpenChange(false);
        if (Object.keys(patch).length > 0) onSaved(next);
        if (cover) void finish(next, [], [], cover);
      } catch {
        toast.error(t('common.error.somethingWentWrong'));
      } finally {
        setBusy(false);
      }
      return;
    }

    setBusy(true);
    const staged = entries.filter((x) => x.file);
    const fileIds = entries.flatMap((x) => (x.fileId ? [x.fileId] : []));
    let made: MusicList;
    try {
      made = await create.mutateAsync({ kind: 'album', ...fields(), ...(fileIds.length ? { fileIds } : {}) });
    } catch (err) {
      if (err instanceof PartialCreateError) {
        toast.error(t('music.status.createdWithoutAllSongs'));
        made = err.list;
      } else {
        toast.error(t('common.error.somethingWentWrong'));
        setBusy(false);
        return;
      }
    }
    if (visibility === 'everyone') {
      try {
        await setMembers.mutateAsync({ id: made.id, members: [{ principal_type: 'workspace', principal_id: ws, role: 'viewer' }] });
      } catch {
        toast.error(t('music.status.couldNotShareWithWorkspace'));
      }
    }
    setBusy(false);
    onOpenChange(false);
    onSaved(made, { share: visibility === 'chosen' });
    void finish(made, staged, entries, cover);
  };

  const onDropCover = (e: DragEvent) => { e.preventDefault(); takeCover(e.dataTransfer.files); setDragging(false); };
  const submitLabel = editing
    ? t('common.save')
    : t('music.action.createAlbumWithSongs', { count: entries.length });

  return (
    <Dialog open onOpenChange={close}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl" data-testid="album-dialog">
        <form onSubmit={onSubmit} className="flex flex-col gap-5">
          <DialogHeader>
            <DialogTitle>{editing ? t('music.heading.editAlbum') : t('music.heading.newAlbum')}</DialogTitle>
          </DialogHeader>

          <div className="grid gap-5 md:grid-cols-[13rem_minmax(0,1fr)]">
            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium">{t('music.label.cover')}</span>
              <div
                data-testid="album-cover-drop"
                onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
                onDragLeave={() => setDragging(false)}
                onDrop={onDropCover}
                className={`relative aspect-square w-full overflow-hidden rounded-2xl border-2 border-dashed ${dragging ? 'border-green-500 bg-green-500/5' : 'border-border bg-muted/40'}`}
              >
                {coverUrl ? (
                  <img src={coverUrl} alt="" className="size-full object-cover" />
                ) : showExisting ? (
                  <ListCover fileIds={list.cover_file_ids} coverFileId={list.cover_file_id} size="card" kind="album" />
                ) : (
                  <button type="button" onClick={() => coverInput.current?.click()} className="flex size-full flex-col items-center justify-center gap-2 p-3 text-center text-xs text-muted-foreground focus-visible:outline-2 focus-visible:outline-green-500">
                    <ImagePlus className="size-6" aria-hidden="true" />
                    {t('music.description.dropAnImageHere')}
                  </button>
                )}
              </div>
              <input ref={coverInput} type="file" accept="image/*" className="sr-only" tabIndex={-1} data-testid="album-cover-input" onChange={(e) => { takeCover(e.target.files); e.target.value = ''; }} />
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => coverInput.current?.click()}>
                  <ImagePlus className="size-4" /> {t('music.action.chooseImage')}
                </Button>
                {(cover || (editing && list?.cover_file_id && !coverRemoved)) && (
                  <Button type="button" variant="ghost" size="sm" onClick={() => { setCover(null); if (editing) setCoverRemoved(true); }}>
                    <X className="size-4" /> {t('music.action.removeCover')}
                  </Button>
                )}
              </div>
              <p className="text-xs text-muted-foreground">{t('music.description.coverFallback')}</p>
            </div>

            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="album-title" className="text-sm font-medium">{t('music.label.albumTitle')}</label>
                <Input id="album-title" autoFocus value={title} maxLength={TITLE_MAX} onChange={(e) => setTitle(e.target.value)} dir="auto" />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="album-artist" className="text-sm font-medium">{t('music.label.artist')}</label>
                  <Input id="album-artist" value={artist} maxLength={ARTIST_MAX} onChange={(e) => setArtist(e.target.value)} dir="auto" />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="album-type" className="text-sm font-medium">{t('common.label.type')}</label>
                  <select id="album-type" value={albumType} onChange={(e) => setAlbumType(e.target.value as MusicAlbumType)} className="h-9 rounded-md border bg-background px-2 text-sm">
                    {ALBUM_TYPES.map((x) => <option key={x.id} value={x.id}>{t(x.labelKey)}</option>)}
                  </select>
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="album-release" className="text-sm font-medium">{t('music.label.releaseDate')}</label>
                  <Input id="album-release" value={releaseDate} placeholder="YYYY-MM-DD" inputMode="numeric" maxLength={10} aria-invalid={!dateOk} aria-describedby={dateOk ? undefined : 'album-release-error'} onChange={(e) => setReleaseDate(e.target.value)} dir="ltr" />
                  {!dateOk && <p id="album-release-error" role="alert" className="text-xs text-destructive" data-testid="album-date-error">{t('music.error.useARealDate')}</p>}
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="album-genre" className="text-sm font-medium">{t('music.label.genre')}</label>
                  <Input id="album-genre" value={genre} maxLength={GENRE_MAX} onChange={(e) => setGenre(e.target.value)} dir="auto" />
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="album-description" className="text-sm font-medium">{t('album.label.descriptionOptional')}</label>
                <Textarea id="album-description" value={description} maxLength={DESCRIPTION_MAX} rows={3} onChange={(e) => setDescription(e.target.value)} dir="auto" />
              </div>
            </div>
          </div>

          {!editing && (
            <section className="flex flex-col gap-2" aria-label={t('music.label.songs')}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-medium">{t('music.label.songs')}</h3>
                <div className="flex gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => setPicking(true)} data-action="add-from-files">
                    <Plus className="size-4" /> {t('music.action.addFromFiles')}
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => songInput.current?.click()} data-action="upload-songs">
                    <Upload className="size-4" /> {t('common.action.upload')}
                  </Button>
                  <input ref={songInput} type="file" multiple accept="audio/*" className="sr-only" tabIndex={-1} data-testid="album-songs-input" onChange={(e) => takeSongs(e.target.files)} />
                </div>
              </div>
              {entries.length === 0 ? (
                <p className="rounded-lg border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">{t('music.description.noSongsPickedYet')}</p>
              ) : (
                <ol className="flex flex-col rounded-lg border" data-testid="album-entries">
                  {entries.map((en, i) => (
                    <li
                      key={en.key}
                      data-entry={en.key}
                      draggable
                      onDragStart={(e) => { setDragFrom(i); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', en.key); }}
                      onDragOver={(e) => { if (dragFrom === null) return; e.preventDefault(); if (dragOver !== i) setDragOver(i); }}
                      onDrop={(e) => { e.preventDefault(); if (dragFrom !== null) move(dragFrom, i); setDragFrom(null); setDragOver(null); }}
                      onDragEnd={() => { setDragFrom(null); setDragOver(null); }}
                      className={`flex items-center gap-2 border-b px-2 py-1.5 text-sm last:border-b-0 ${dragOver === i && dragFrom !== i ? 'bg-green-500/10' : ''}`}
                    >
                      <button
                        type="button"
                        aria-label={t('music.accessibility.reorderSong', { title: en.title })}
                        onKeyDown={(e) => {
                          if (e.key === 'ArrowUp') { e.preventDefault(); move(i, i - 1); }
                          if (e.key === 'ArrowDown') { e.preventDefault(); move(i, i + 1); }
                        }}
                        className="cursor-grab text-muted-foreground focus-visible:outline-2 focus-visible:outline-green-500"
                      >
                        <GripVertical className="size-4" aria-hidden="true" />
                      </button>
                      <span className="w-5 text-end text-xs tabular-nums text-muted-foreground">{i + 1}</span>
                      <Music className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate font-medium" dir="auto">{en.title}</span>
                        <span className="truncate text-xs text-muted-foreground" dir="auto">
                          {en.name}{en.file ? ` · ${t('music.label.uploadsWhenCreated')}` : ''}
                        </span>
                      </span>
                      <span className="text-xs tabular-nums text-muted-foreground">{en.durationMs ? mmss(en.durationMs / 1000) : ''}</span>
                      <button
                        type="button"
                        aria-label={t('music.accessibility.removeSongFromAlbum', { title: en.title })}
                        onClick={() => setEntries((prev) => prev.filter((x) => x.key !== en.key))}
                        className="rounded p-1 text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-green-500"
                      >
                        <Trash2 className="size-4" aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          )}

          {!editing && (
            <div className="flex flex-col gap-1.5">
              <label htmlFor="album-visibility" className="text-sm font-medium">{t('music.label.whoCanSeeIt')}</label>
              <select id="album-visibility" value={visibility} onChange={(e) => setVisibility(e.target.value as AlbumVisibility)} className="h-9 rounded-md border bg-background px-2 text-sm sm:max-w-xs">
                <option value="me">{t('album.label.onlyMe')}</option>
                <option value="chosen">{t('music.label.chosenPeople')}</option>
                <option value="everyone">{t('album.label.everyoneInThisWorkspace')}</option>
              </select>
            </div>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)} disabled={pending}>{t('common.action.cancel')}</Button>
            <Button type="submit" disabled={!valid || pending} data-action="submit-album">
              {pending && <Loader2 className="size-4 animate-spin" />}
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
        {!editing && <AddSongsDialog open={picking} existingIds={existingIds} onPicked={addPicked} onOpenChange={setPicking} />}
      </DialogContent>
    </Dialog>
  );
}
