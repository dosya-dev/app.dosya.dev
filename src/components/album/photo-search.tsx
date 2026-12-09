/**
 * Album > Photos search (B1). The field sits above the timeline; typing shows
 * what we understood at once (people named on this device, a date, a
 * country) and a pause of 600 ms (3+ characters, or a date, country or
 * person on their own) or Enter runs the search. Each run gets its own
 * AbortController and a sequence number, so only the newest answer lands.
 *
 * People never leave the device: the request carries q, the range and
 * country codes only (searchAlbum). A person in the query is applied here,
 * from the persona's own file set: with other words the server is asked for
 * ids only and the hits are kept when the person is in them; a person alone
 * shows that persona's photos and asks the server nothing. Until this
 * device's Personas engine has answered, every run waits (a person's name
 * parsed too early would travel as q).
 *
 * The query that ran is kept as `?q=` on the Photos route (and handed to a
 * place page, whose back link returns it), so it is still there after a
 * place page was opened on top and closed.
 *
 * While no search ran, `children` (the chips and the normal feed) show;
 * clearing the field brings them back as they were.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertCircle, Archive, CalendarDays, Globe, Loader2, MapPin, RefreshCw, Search, SearchX, Sparkles, User, X } from 'lucide-react';
import type { PersonasEngine } from '@dosya-dev/personas-engine';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { FilePreviewImage } from '@/components/file-preview-image';
import { FileViewer } from '@/components/file-viewer';
import { Timeline } from '@/components/album/timeline';
import { useFavouriteFiles } from '@/hooks/use-favourite-files';
import { mergeSearchItems, searchAlbum, type AlbumSearchResult, type SearchContent, type SearchItem } from '@/lib/album-api';
import { parseAlbumQuery, type ParsedAlbumQuery, type PersonLookup } from '@/lib/album-search-query';
import { intlTag, type Locale } from '@/i18n/locales';
import { useLocale, useT } from '@/lib/i18n';
import { plural, type LibraryItem, type MonthGroup } from '@/lib/library-request';
import type { PhotoRow } from '@/lib/personas-device/ports';
import { toast } from '@/lib/toast';

export const SEARCH_DEBOUNCE_MS = 600;
const MIN_CHARS = 3;
/** The engine's largest page of a persona's photos. */
const PERSONA_PAGE = 500;
const PEOPLE_SUGGESTIONS = 5;
const EMPTY_SET = new Set<string>();
const noop = () => {};
const CONTENT_NOT_ASKED: SearchContent = { available: false, reason: null, can_enable: false, indexing_pending: 0 };

/** The Archived label on a search tile. */
export function ArchivedBadge() {
  const t = useT();
  return (
    <span data-testid="archived-badge" className="inline-flex items-center gap-1 rounded-full bg-black/55 px-2 py-0.5 text-[10px] font-semibold text-white backdrop-blur-sm">
      <Archive className="size-3" /> {t('album.label.archived')}
    </span>
  );
}

export const archivedBadgeFor = (f: LibraryItem): ReactNode => ((f as SearchItem).archived ? <ArchivedBadge /> : null);

/**
 * The workspace's Personas engine on this device: `pending` until its status
 * answers, then `ready` with the engine, or `none` (off, locked, signed out,
 * offline).
 */
type People = { state: 'pending'; engine: null } | { state: 'ready'; engine: PersonasEngine } | { state: 'none'; engine: null };
const PEOPLE_PENDING: People = { state: 'pending', engine: null };
const PEOPLE_NONE: People = { state: 'none', engine: null };

function useReadyPeople(wsId: string): People {
  const [people, setPeople] = useState<People>(PEOPLE_PENDING);
  useEffect(() => {
    let alive = true;
    setPeople(PEOPLE_PENDING);
    void (async () => {
      try {
        // Loaded on demand: the engine stays out of the Photos bundle.
        const e = (await import('@/lib/personas-device/engine-host')).personasEngine(wsId);
        const st = await e.status();
        if (alive) setPeople(st.state === 'ready' ? { state: 'ready', engine: e } : PEOPLE_NONE);
      } catch {
        // Off, signed out, offline: no people, nothing said.
        if (alive) setPeople(PEOPLE_NONE);
      }
    })();
    return () => { alive = false; };
  }, [wsId]);
  return people;
}

/** Every file id of a persona (all engine pages of 500). */
function personaFileIds(engine: PersonasEngine, personaId: string): Set<string> {
  const ids = new Set<string>();
  let cursor: string | null = null;
  try {
    do {
      const page = engine.personaPhotos(personaId, cursor, PERSONA_PAGE);
      for (const f of page.files) ids.add(f.file_id);
      cursor = page.next;
    } while (cursor);
  } catch {
    // The persona is gone (merged or removed): no photos.
  }
  return ids;
}

/**
 * A Personas listing row as a timeline item (the listing carries the file
 * fields). Its archive state is not known here, so `archived` stays absent:
 * no badge, and the viewer offers no archive action.
 */
function personaItem(r: PhotoRow): SearchItem {
  return {
    id: r.id, name: r.name ?? '', size_bytes: r.size_bytes ?? 0, mime_type: r.mime_type ?? '', extension: r.extension ?? '',
    region: r.region ?? '', created_at: r.created_at ?? 0, updated_at: r.updated_at ?? r.created_at ?? 0,
    current_version: r.current_version ?? 1, lock_mode: r.lock_mode ?? 'none', is_hidden: r.is_hidden ?? 0,
    uploaded_by: r.uploaded_by ?? '', uploader_name: '', share_count: 0, comment_count: 0, is_synced: 0, folder_id: r.folder_id,
    taken_at: Number(r.taken_at ?? r.created_at ?? 0),
  } as unknown as SearchItem;
}

/** A person alone: that persona's photos, newest first, from this device only. */
async function personaOnly(wsId: string, ids: Set<string>): Promise<SearchItem[]> {
  const rows = await (await import('@/lib/personas-device/engine-host')).personasPhotoRows(wsId);
  return [...ids]
    .map((id) => rows.get(id))
    .filter((r): r is PhotoRow => !!r)
    .map(personaItem)
    .sort((a, b) => b.taken_at - a.taken_at);
}

const asksServer = (p: ParsedAlbumQuery) => p.text !== '' || p.range !== null || p.countries.length > 0;

type Phase =
  | { kind: 'loading' }
  | { kind: 'ready'; r: AlbumSearchResult }
  | { kind: 'error' };

function countryLabel(code: string, locale: Locale): string {
  try {
    return new Intl.DisplayNames([intlTag(locale) ?? 'en'], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}

export function PhotoSearch({ wsId, children }: { wsId: string; children: ReactNode }) {
  const t = useT();
  const { locale } = useLocale();
  const [params, setParams] = useSearchParams();
  const initial = useRef(params.get('q') ?? '').current;
  const peopleState = useReadyPeople(wsId);
  const engine = peopleState.engine;
  const people: PersonLookup | null = engine;
  const favourites = useFavouriteFiles();

  const [text, setText] = useState(initial);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [active, setActive] = useState<{ raw: string; parsed: ParsedAlbumQuery } | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [loadingMore, setLoadingMore] = useState(false);
  const [viewing, setViewing] = useState<SearchItem | null>(null);

  const seq = useRef(0);
  const ctl = useRef<AbortController | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const parse = useCallback(
    (raw: string) => parseAlbumQuery(raw, { locale, now: new Date(), people }),
    [locale, people],
  );
  // Timers and a held run read the newest engine and parser, never the ones of the render that set them.
  const peopleRef = useRef(peopleState);
  peopleRef.current = peopleState;
  const parseRef = useRef(parse);
  parseRef.current = parse;
  /** A run asked for while Personas had not answered yet; it goes once it has. */
  const held = useRef<string | null>(null);

  useEffect(() => () => {
    clearTimeout(timer.current);
    ctl.current?.abort();
    // An answer arriving after the page left sets nothing.
    seq.current++;
  }, []);

  /** Keeps (or drops) the query on the Photos route, leaving its other params alone. */
  const keepQuery = useCallback((q: string) => {
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (q) next.set('q', q);
      else next.delete('q');
      return next;
    }, { replace: true });
  }, [setParams]);

  const run = useCallback(async (raw: string) => {
    const query = raw.trim();
    clearTimeout(timer.current);
    if (!query) return;
    const ppl = peopleRef.current;
    if (ppl.state === 'pending') {
      // Wait for Personas: parsed now, a person's name would travel as q.
      held.current = query;
      ctl.current?.abort();
      seq.current++;
      setActive({ raw: query, parsed: { text: query, range: null, dateLabel: null, person: null, countries: [] } });
      setPhase({ kind: 'loading' });
      setSuggestOpen(false);
      return;
    }
    held.current = null;
    const eng = ppl.engine;
    const parsed = parseRef.current(query);
    ctl.current?.abort();
    const c = new AbortController();
    ctl.current = c;
    const my = ++seq.current;
    setActive({ raw: query, parsed });
    setPhase({ kind: 'loading' });
    setLoadingMore(false);
    setSuggestOpen(false);
    setViewing(null);
    keepQuery(query);
    try {
      let r: AlbumSearchResult;
      if (parsed.person && eng) {
        const ids = personaFileIds(eng, parsed.person.id);
        if (!asksServer(parsed)) {
          const items = await personaOnly(wsId, ids);
          if (my !== seq.current) return;
          r = { places: [], albums: [], items, nextCursor: null, content: CONTENT_NOT_ASKED };
        } else {
          const res = await searchAlbum(wsId, parsed, { idsOnly: true, signal: c.signal });
          if (my !== seq.current) return;
          r = { ...res, places: [], albums: [], items: res.items.filter((i) => ids.has(i.id)), nextCursor: null };
        }
      } else {
        r = await searchAlbum(wsId, parsed, { signal: c.signal });
      }
      if (my !== seq.current) return;
      setPhase({ kind: 'ready', r });
    } catch {
      if (my !== seq.current) return;
      setPhase({ kind: 'error' });
    }
  }, [wsId, keepQuery]);
  const runRef = useRef(run);
  runRef.current = run;

  // A run held while Personas was pending goes as soon as it has answered.
  useEffect(() => {
    if (peopleState.state !== 'pending' && held.current) void runRef.current(held.current);
  }, [peopleState.state]);

  // A query kept on the route (coming back from a place page) runs once.
  useEffect(() => {
    if (initial.trim()) void runRef.current(initial);
  }, [initial]);

  const clear = useCallback(() => {
    clearTimeout(timer.current);
    ctl.current?.abort();
    seq.current++;
    held.current = null;
    setText('');
    setActive(null);
    setSuggestOpen(false);
    setViewing(null);
    setLoadingMore(false);
    keepQuery('');
  }, [keepQuery]);

  // The Photos tab (or anything else) dropping ?q from the route clears the
  // search; only a change from a query to none, so clear()'s own drop and
  // typing before a run (no ?q yet) do nothing here.
  const routeQ = params.get('q') ?? '';
  const lastRouteQ = useRef(routeQ);
  useEffect(() => {
    const before = lastRouteQ.current;
    lastRouteQ.current = routeQ;
    if (before && !routeQ) clear();
  }, [routeQ, clear]);

  const onChange = (value: string) => {
    setText(value);
    setSuggestOpen(true);
    clearTimeout(timer.current);
    if (held.current !== null) {
      // The held query is no longer what the field says: drop it.
      held.current = null;
      seq.current++;
      setActive(null);
    }
    const query = value.trim();
    if (!query) { clear(); return; }
    const p = parse(query);
    if ([...query].length >= MIN_CHARS || p.range || p.countries.length > 0 || p.person) {
      timer.current = setTimeout(() => { void runRef.current(query); }, SEARCH_DEBOUNCE_MS);
    }
  };

  const loadMore = useCallback(() => {
    if (phase.kind !== 'ready' || !phase.r.nextCursor || loadingMore || !active) return;
    const my = seq.current;
    setLoadingMore(true);
    searchAlbum(wsId, active.parsed, { cursor: phase.r.nextCursor, signal: ctl.current?.signal }).then(
      (res) => {
        if (my !== seq.current) return;
        // Keep paging on next_cursor, never on page length; the first page's
        // content note stays (later pages do not ask content again).
        setPhase((p) => (p.kind === 'ready'
          ? { kind: 'ready', r: { ...p.r, items: mergeSearchItems(p.r.items, res.items), nextCursor: res.nextCursor } }
          : p));
        setLoadingMore(false);
      },
      () => {
        if (my !== seq.current) return;
        setLoadingMore(false);
        toast.error(t('album.search.error'));
      },
    );
  }, [phase, loadingMore, active, wsId, t]);

  // Infinite scroll: the sentinel under the grid loads the next page as it nears the viewport.
  const sentinel = useRef<HTMLDivElement | null>(null);
  const hasMore = phase.kind === 'ready' && !!phase.r.nextCursor;
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !hasMore || loadingMore || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) loadMore(); }, { rootMargin: '800px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, loadingMore, loadMore]);

  // What we understood so far, shown as the person types.
  const draft = useMemo(() => (text.trim() ? parse(text.trim()) : null), [text, parse]);
  const personHits = useMemo(() => {
    if (!engine || !draft) return [];
    const last = text.trim().split(/\s+/).pop() ?? '';
    if ([...last].length < 2) return [];
    return engine.findByName(last, PEOPLE_SUGGESTIONS).filter((p) => p.name !== null && p.id !== draft.person?.id);
  }, [engine, draft, text]);

  const pickPerson = (name: string) => {
    const tokens = text.trim().split(/\s+/);
    tokens[tokens.length - 1] = name;
    const next = tokens.join(' ');
    setText(next);
    void run(next);
  };

  const understood = draft && (draft.person || draft.dateLabel || draft.countries.length > 0);
  const showSuggest = suggestOpen && !!draft && (personHits.length > 0 || !!understood);

  const field = (
    <div
      className="relative"
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setSuggestOpen(false); }}
    >
      <Search className="pointer-events-none absolute inset-s-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <input
        type="search"
        value={text}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => setSuggestOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); void run(text); }
          if (e.key === 'Escape') setSuggestOpen(false);
        }}
        placeholder={t('album.search.placeholder')}
        aria-label={t('album.search.label')}
        dir="auto"
        className="h-10 w-full rounded-lg border border-input bg-background ps-9 pe-10 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-search-cancel-button]:hidden"
      />
      {text && (
        <button
          type="button"
          onClick={clear}
          aria-label={t('album.search.clear')}
          className="absolute inset-e-2 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="size-4" />
        </button>
      )}
      {showSuggest && draft && (
        <div data-testid="search-suggestions" className="absolute inset-x-0 top-full z-30 mt-1 flex flex-col gap-2 rounded-lg border bg-popover p-2 text-sm shadow-lg">
          {understood && (
            <div className="flex flex-wrap gap-1.5">
              {draft.person && (
                <button type="button" onClick={() => void run(text)} className="inline-flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-1 text-xs hover:bg-muted/70">
                  <User className="size-3.5" /> <span dir="auto">{t('album.search.withPerson', { name: draft.person.name })}</span>
                </button>
              )}
              {draft.dateLabel && (
                <button type="button" data-testid="date-chip" onClick={() => void run(text)} className="inline-flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-1 text-xs hover:bg-muted/70">
                  <CalendarDays className="size-3.5" /> {draft.dateLabel}
                </button>
              )}
              {draft.countries.map((cc) => (
                <button key={cc} type="button" data-testid="country-chip" onClick={() => void run(text)} className="inline-flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-1 text-xs hover:bg-muted/70">
                  <Globe className="size-3.5" /> {countryLabel(cc, locale)}
                </button>
              ))}
            </div>
          )}
          {personHits.length > 0 && (
            <div className="flex flex-col">
              <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{t('album.label.people')}</p>
              {personHits.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  data-testid={`person-suggestion-${p.id}`}
                  onClick={() => pickPerson(p.name!)}
                  className="flex items-center gap-2 rounded-md px-2 py-1.5 text-start hover:bg-muted"
                >
                  <User className="size-4 text-muted-foreground" /> <span dir="auto">{p.name}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );

  if (!active) {
    return (
      <>
        {field}
        {children}
      </>
    );
  }

  let body: ReactNode;
  if (phase.kind === 'loading') {
    body = (
      <div className="grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-1 sm:grid-cols-[repeat(auto-fill,minmax(168px,1fr))]" aria-busy="true">
        {Array.from({ length: 12 }, (_, i) => <Skeleton key={i} className="aspect-square rounded-md" />)}
      </div>
    );
  } else if (phase.kind === 'error') {
    body = (
      <div className="flex flex-col items-center justify-center py-20 text-center" data-testid="search-error">
        <AlertCircle className="mb-4 size-12 text-muted-foreground/40" />
        <p className="mb-3 text-sm font-medium">{t('album.search.error')}</p>
        <Button variant="outline" size="sm" onClick={() => void run(active.raw)}><RefreshCw className="size-3" /> {t('common.action.tryAgain')}</Button>
      </div>
    );
  } else {
    const { places, albums, items, content } = phase.r;
    const months: MonthGroup[] = [{ key: 'search', label: active.raw, count: items.length, files: items }];
    body = (
      <div className="flex flex-col gap-7">
        <ContentNote content={content} />
        {places.length > 0 && (
          <section className="flex flex-col gap-2.5" aria-labelledby="album-search-places">
            <h2 id="album-search-places" className="text-[15px] font-semibold">{t('album.label.places')}</h2>
            <div className="flex gap-3 overflow-x-auto pb-1">
              {places.map((p) => (
                <Link
                  key={p.key}
                  to={`/album/search/place/${encodeURIComponent(p.key)}?${new URLSearchParams({ q: active.raw })}`}
                  data-testid={`search-place-${p.key}`}
                  className="group flex w-40 shrink-0 flex-col gap-1.5 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green-500"
                >
                  <span className="relative block aspect-[4/3] overflow-hidden rounded-lg bg-muted">
                    <FilePreviewImage fileId={p.cover_file_id} fileName="cover.jpg" size={256} className="h-full w-full object-cover" fallback={null} />
                    <MapPin className="absolute bottom-2 inset-s-2 size-4 text-white drop-shadow" />
                  </span>
                  <span className="truncate text-sm font-medium" dir="auto">{p.name}</span>
                  <span className="truncate text-xs text-muted-foreground tabular-nums" dir="auto">
                    {p.name !== p.country ? `${p.country} · ` : ''}{plural('media', p.count)}
                  </span>
                </Link>
              ))}
            </div>
          </section>
        )}
        {albums.length > 0 && (
          <section className="flex flex-col gap-2.5" aria-labelledby="album-search-albums">
            <h2 id="album-search-albums" className="text-[15px] font-semibold">{t('album.label.albums')}</h2>
            <div className="flex gap-3 overflow-x-auto pb-1">
              {albums.map((a) => (
                <Link
                  key={a.id}
                  to={`/album/${encodeURIComponent(a.id)}`}
                  data-testid={`search-album-${a.id}`}
                  className="flex w-40 shrink-0 flex-col gap-1.5 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green-500"
                >
                  <span className="block aspect-[4/3] overflow-hidden rounded-lg bg-muted">
                    {a.cover && <FilePreviewImage fileId={a.cover.file_id} fileName="cover.jpg" size={256} className="h-full w-full object-cover" fallback={null} />}
                  </span>
                  <span className="truncate text-sm font-medium" dir="auto">{a.title}</span>
                  <span className="text-xs text-muted-foreground tabular-nums">{plural('media', a.count)}</span>
                </Link>
              ))}
            </div>
          </section>
        )}
        {items.length === 0 && !hasMore ? (
          <EmptyState icon={SearchX} title={t('album.search.noResults', { query: active.raw })} />
        ) : (
          <div>
            {items.length > 0 && (
              <Timeline
                months={months}
                kind="media"
                selected={EMPTY_SET}
                favourites={favourites.ids}
                activeId={viewing?.id ?? null}
                selectable={false}
                onOpen={(f) => { if (f.lock_mode !== 'full_lock') setViewing(f as SearchItem); }}
                onToggleSelect={noop}
                onSelectMany={noop}
                onFavourite={(id) => {
                  favourites.toggle(id).catch(() => toast.error(t('common.error.somethingWentWrong'), t('files.error.couldNotUpdateFavourites')));
                }}
                badgeFor={archivedBadgeFor}
              />
            )}
            <div ref={sentinel} className="flex justify-center pt-8 pb-2">
              {hasMore && (
                <Button variant="outline" size="sm" disabled={loadingMore} onClick={loadMore}>
                  {loadingMore ? <><Loader2 className="size-3.5 animate-spin" /> {t('common.status.loading.loading2')}</> : t('common.action.loadMore')}
                </Button>
              )}
            </div>
          </div>
        )}
        {viewing && (
          <FileViewer
            file={viewing}
            files={items}
            workspaceId={wsId}
            onClose={() => setViewing(null)}
            onNavigate={(f) => setViewing(f as SearchItem)}
            onRefresh={() => void run(active.raw)}
            archiveMode={viewing.archived === undefined ? 'none' : viewing.archived ? 'unarchive' : 'archive'}
            actions={{ isFavourite: favourites.ids.has(viewing.id), onToggleFavourite: (f) => {
              favourites.toggle(f.id).catch(() => toast.error(t('common.error.somethingWentWrong'), t('files.error.couldNotUpdateFavourites')));
            } }}
          />
        )}
      </div>
    );
  }

  return (
    <>
      {field}
      {body}
    </>
  );
}

/**
 * What to say about the AI content part: "still reading" while photos wait
 * to be read; the Settings link only for someone who may switch AI search on
 * when it is off; a quiet note when it is busy. Nothing for a plan without
 * it, a failure, or "not asked".
 */
function ContentNote({ content }: { content: SearchContent }) {
  const t = useT();
  const notes: ReactNode[] = [];
  if (content.indexing_pending > 0) {
    notes.push(<p key="reading" data-testid="still-reading">{t('album.search.stillReading', { count: content.indexing_pending })}</p>);
  }
  if (content.reason === 'off' && content.can_enable) {
    notes.push(
      <Link key="enable" to="/settings#section-ai" data-testid="enable-content" className="inline-flex w-fit items-center gap-1.5 font-medium text-(--brand-text) hover:underline">
        <Sparkles className="size-4" /> {t('album.search.enableContent')}
      </Link>,
    );
  }
  if (content.reason === 'busy') notes.push(<p key="busy" data-testid="content-busy">{t('album.search.busy')}</p>);
  if (notes.length === 0) return null;
  return <div className="flex flex-col gap-1.5 text-sm text-muted-foreground">{notes}</div>;
}
