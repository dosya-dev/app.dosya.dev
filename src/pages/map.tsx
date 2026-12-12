import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import maplibregl from 'maplibre-gl';
import { Protocol } from 'pmtiles';
import { MapPin as MapPinIcon, Loader2 } from 'lucide-react';
import { useWorkspace } from '@/stores/workspace';
import { subscribeThemeChange } from '@/lib/theme';
import { fetchMapPins, type MapPin, type FilePin, type MapFilters } from '@/lib/map-pins';
import { MapFilterPanel } from '@/components/map-filter-panel';
import { markerFor } from '@/lib/map-marker';
import { pinsToFeatures, buildClusterIndex, clustersInView, viewportBboxes } from '@/lib/map-cluster';
import { buildMapStyle, checkBasemapAvailable } from '@/lib/map-style';
import { fileThumbUrl, fileRawUrl } from '@/lib/file-url';
import { FileViewer } from '@/components/file-viewer';
import { FilesSidebar } from '@/components/files-sidebar';
import { filterNavParams, groupNavParams } from '@/lib/files-params';
import { useDir, useT } from '@/lib/i18n';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { apiErrorMessage } from '@/api/client';

let pmtilesRegistered = false;
function ensurePmtiles() {
  if (pmtilesRegistered) return;
  maplibregl.addProtocol('pmtiles', new Protocol().tile);
  pmtilesRegistered = true;
}

// The empty and error states float over the map in a card of their own.
const MAP_CARD = 'pointer-events-auto w-[min(360px,calc(100vw-2rem))] rounded-3xl border bg-background/95 shadow-lg backdrop-blur';

// Lucide's default SVG frame (see lucide-react's defaultAttributes) - matched by
// hand so the marker icons render without mounting a React tree into imperative
// maplibre marker elements (which are built with document.createElement, same as
// the cluster-count bubble below).
function iconSvg(paths: string[]): string {
  const body = paths.map((d) => `<path d="${d}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
}
// lucide-react's FileText icon path data.
const FILE_ICON_SVG = iconSvg([
  'M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z',
  'M14 2v5a1 1 0 0 0 1 1h5',
  'M10 9H8',
  'M16 13H8',
  'M16 17H8',
]);
// lucide-react's FolderOpen icon path data.
const FOLDER_ICON_SVG = iconSvg([
  'm6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2',
]);

// Raster types the thumbnail pipeline can rasterize; other image-ish types
// (svg/gif/ico) render directly from their raw URL in the browser instead.
const RASTER_THUMB = new Set(['.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif', '.tiff', '.tif', '.bmp']);
function pinImageUrl(p: FilePin): string {
  const ext = (p.extension || '').toLowerCase();
  return RASTER_THUMB.has(ext) ? fileThumbUrl({ fileId: p.id, size: 128 }) : fileRawUrl({ fileId: p.id });
}
const isRasterFile = (p: MapPin): p is FilePin =>
  p.kind === 'file' && RASTER_THUMB.has((p.extension || '').toLowerCase());

export default function MapPage() {
  const t = useT();
  const navigate = useNavigate();
  const wsId = useWorkspace((s) => s.activeId);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  // Keyed by cluster/pin id so a pan can keep the markers that are still in view
  // rather than rebuilding (and re-fetching) all of them. See renderMarkers.
  const markersRef = useRef<Map<string, maplibregl.Marker>>(new Map());

  const [pins, setPins] = useState<MapPin[]>([]);
  const [counts, setCounts] = useState({ gps: 0, approximate: 0, pending: 0 });
  const [loading, setLoading] = useState(true);
  /** Set when the pins fail to load, so the map never reads "no geotagged photos yet" over it. */
  const [loadError, setLoadError] = useState<string | null>(null);
  const [viewerFile, setViewerFile] = useState<FilePin | null>(null);
  const [showApprox, setShowApprox] = useState(true);
  const [filters, setFilters] = useState<MapFilters>({});
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  // Whether the basemap .pmtiles is provisioned. Until it is (or if the probe
  // fails), the map renders a clean empty background rather than 404-ing on a
  // missing sprite/tiles. Auto-upgrades to the real basemap once available.
  const [hasBasemap, setHasBasemap] = useState(false);
  // The browser could not create a WebGL context (graphics off, blocklisted
  // GPU, a VM). maplibre throws from its constructor, which used to take the
  // whole page down to the router's error screen (Sentry 149598719).
  const [webglFailed, setWebglFailed] = useState(false);

  // All file pins (for the viewer's prev/next + thumbnail strip) - folders never
  // open the viewer, so they're excluded regardless of the approximate filter.
  const filePins = useMemo(() => pins.filter((p): p is FilePin => p.kind === 'file'), [pins]);

  // Pins actually shown on the map: hide IP-derived (approximate) pins when the
  // toggle is off. Clustering runs over exactly this set.
  const visiblePins = useMemo(
    () => (showApprox ? pins : pins.filter((p) => p.source !== 'ip')),
    [pins, showApprox],
  );
  const byId = useMemo(() => new Map(visiblePins.map((p) => [p.id, p] as const)), [visiblePins]);
  const index = useMemo(() => buildClusterIndex(pinsToFeatures(visiblePins)), [visiblePins]);

  const loadPins = useCallback(async () => {
    if (!wsId) return;
    setLoading(true);
    setLoadError(null);
    try {
      const data = await fetchMapPins(wsId, filters);
      if (data.ok) { setPins(data.pins); setCounts(data.counts); }
      else setLoadError((data as { error?: string }).error || t('common.error.somethingWentWrongPleaseTryAgain'));
    } catch (err) {
      // A failed load is not "no geotagged photos yet".
      setLoadError(apiErrorMessage(err));
    }
    setLoading(false);
  }, [wsId, filters, t]);

  useEffect(() => { loadPins(); }, [loadPins]);
  useEffect(() => subscribeThemeChange(() => setDark(document.documentElement.classList.contains('dark'))), []);
  useEffect(() => { checkBasemapAvailable().then(setHasBasemap); }, []);

  // Auto-fit the view to the pins once (like Apple Photos). Without this, pins
  // that all sit in one far-off place (e.g. every upload's IP city) fall outside
  // the default world view and never appear on screen.
  const didFitRef = useRef(false);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || didFitRef.current || pins.length === 0) return;
    didFitRef.current = true;
    let west = 180, south = 90, east = -180, north = -90;
    for (const p of pins) {
      west = Math.min(west, p.longitude); east = Math.max(east, p.longitude);
      south = Math.min(south, p.latitude); north = Math.max(north, p.latitude);
    }
    const fit = () => map.fitBounds([[west, south], [east, north]], { padding: 90, maxZoom: 12, duration: 0 });
    if (map.loaded()) fit(); else map.once('load', fit);
  }, [pins]);

  // Render cluster/pin markers for the current viewport.
  const renderMarkers = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    // Every marker is a DOM node plus (for photos) an image request, so ask only
    // for what is actually on screen. This used to request the whole world
    // because MapLibre's bounds drift outside ±180° once you pan across a world
    // copy, and a raw query with those numbers matches nothing; viewportBboxes
    // wraps them back into range, which is what made the world query necessary.
    // With 2000 photos the difference is ~1000 markers versus a few dozen.
    const b = map.getBounds();
    const bboxes = viewportBboxes({
      west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth(),
    });
    // Build one Apple-style teardrop: rounded photo frame (or file/folder icon),
    // optional count badge, and a downward tail (via CSS ::after).
    const buildPin = (o: { label: string; thumbUrl?: string; iconSvg?: string; count?: number; approx?: boolean; onClick: () => void }) => {
      const el = document.createElement('button');
      el.type = 'button';
      // The pin is a photo or an icon, so it needs a name of its own.
      el.setAttribute('aria-label', o.label);
      el.className = o.approx ? 'dosya-pin dosya-pin--approx' : 'dosya-pin';
      const frame = document.createElement('span');
      frame.className = 'dosya-pin__frame';
      if (o.thumbUrl) {
        // A real <img> child, not an Image() preload writing background-image:
        // this lets the browser defer the fetch, decode it off the main thread,
        // and abandon it outright if the marker is removed (panned away) before
        // it finishes. A shimmer skeleton shows until the photo fades in, which
        // also keeps the old "blank until a reflow" paint quirk fixed.
        frame.classList.add('is-loading');
        const img = document.createElement('img');
        img.loading = 'lazy';
        img.decoding = 'async';
        img.alt = '';
        img.onload = () => { img.classList.add('is-ready'); frame.classList.remove('is-loading'); };
        img.onerror = () => { img.remove(); frame.classList.remove('is-loading'); };
        img.src = o.thumbUrl;
        frame.appendChild(img);
      } else if (o.iconSvg) {
        frame.classList.add('dosya-pin__frame--icon');
        frame.innerHTML = o.iconSvg;
      }
      if (o.count && o.count > 1) {
        const c = document.createElement('span');
        c.className = 'dosya-pin__count';
        c.textContent = o.count > 999 ? `${Math.floor(o.count / 1000)}k` : String(o.count);
        frame.appendChild(c);
      }
      el.appendChild(frame);
      el.onclick = o.onClick;
      return el;
    };

    // Reuse markers that survive a pan/zoom instead of tearing every one down
    // and rebuilding it: recreating a node restarts its image request and its
    // fade-in, which is what made dragging the map flicker and refetch.
    const live = markersRef.current;
    const keep = new Set<string>();

    for (const item of clustersInView(index, bboxes, map.getZoom())) {
      const key = item.kind === 'cluster' ? `c${item.id}` : `p${item.pinId}`;
      keep.add(key);
      if (live.has(key)) continue; // already on the map, at the same coordinate

      let el: HTMLButtonElement;
      if (item.kind === 'cluster') {
        const samples = item.sampleIds.map((id) => byId.get(id)).filter(Boolean) as MapPin[];
        // Prefer a real raster photo as the cover; fall back to any image, then an icon.
        const photo = samples.find(isRasterFile)
          ?? samples.find((p): p is FilePin => p.kind === 'file' && markerFor(p).type === 'thumbnail');
        const rep = photo ?? samples[0];
        el = buildPin({
          label: t('files.label.dragCountItems', { count: item.count }),
          thumbUrl: photo ? pinImageUrl(photo) : undefined,
          iconSvg: photo ? undefined : rep && markerFor(rep).type === 'folder-icon' ? FOLDER_ICON_SVG : FILE_ICON_SVG,
          count: item.count,
          approx: samples.length > 0 && samples.every((p) => p.source === 'ip'),
          // Members sharing one exact coordinate - which every IP-derived pin in
          // a workspace does - can never be separated by zooming, so open the
          // first of them instead of easing into a view that looks identical.
          onClick: () => {
            if (item.expandable) {
              map.easeTo({ center: [item.lon, item.lat], zoom: item.expansionZoom });
            } else {
              const first = samples.find((p): p is FilePin => p.kind === 'file');
              if (first) setViewerFile(first);
            }
          },
        });
      } else {
        const p = byId.get(item.pinId);
        if (!p) continue;
        const marker = markerFor(p);
        if (p.kind === 'file' && marker.type === 'thumbnail') {
          el = buildPin({ label: p.name, thumbUrl: pinImageUrl(p), approx: marker.approximate, onClick: () => setViewerFile(p) });
        } else {
          el = buildPin({
            label: p.name,
            iconSvg: marker.type === 'folder-icon' ? FOLDER_ICON_SVG : FILE_ICON_SVG,
            approx: marker.approximate,
            onClick: () => { if (p.kind === 'file') setViewerFile(p); else navigate(`/files?folder=${p.id}`); },
          });
        }
      }
      live.set(key, new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat([item.lon, item.lat]).addTo(map));
    }

    for (const [key, marker] of live) {
      if (!keep.has(key)) { marker.remove(); live.delete(key); }
    }
  }, [index, byId, navigate, t]);

  // Markers are cached by cluster/pin id across pans, and those ids only mean
  // anything relative to the index that produced them. A new index (filters
  // changed, pins reloaded) must therefore drop the whole cache, or a reused
  // marker would keep a click handler bound to a stale pin object.
  useEffect(() => {
    const live = markersRef.current;
    return () => { live.forEach((m) => m.remove()); live.clear(); };
  }, [index]);

  // Keep the latest renderMarkers available to effects that must not re-run on
  // every data change (the re-style effect) without listing it as a dependency.
  const renderMarkersRef = useRef(renderMarkers);
  renderMarkersRef.current = renderMarkers;

  // Init the map once.
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    ensurePmtiles();
    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: containerRef.current,
        style: buildMapStyle(document.documentElement.classList.contains('dark'), false),
        center: [0, 20],
        zoom: 1.5,
        attributionControl: { compact: true },
      });
    } catch {
      setWebglFailed(true);
      return;
    }
    // The zoom control is placed by the direction effect below.
    // Use the ref, not the captured closure: this handler is registered once on
    // mount, so a bare renderMarkers() would forever call the first render's
    // version (when pins were empty) and wipe markers on every pan/zoom.
    map.on('moveend', () => renderMarkersRef.current());
    // Safety: if the flex/absolute container finished sizing after init, make the
    // canvas match it (a 0-height container at init is a classic blank-map cause).
    map.once('load', () => map.resize());
    mapRef.current = map;
    return () => { map.remove(); mapRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The canvas, tiles and pins never mirror; only the zoom control moves to
  // the other bottom corner so it keeps clear of the (mirrored) side panel.
  const dir = useDir();
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const control = new maplibregl.NavigationControl({ showCompass: false });
    map.addControl(control, dir === 'rtl' ? 'bottom-left' : 'bottom-right');
    return () => { if (mapRef.current) map.removeControl(control); };
  }, [dir]);

  // Re-render markers when data/index changes and once the map is ready.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (map.loaded()) renderMarkers();
    else map.once('load', renderMarkers);
  }, [renderMarkers]);

  // Re-style only when the theme or basemap-availability actually changes vs
  // what's already applied - avoids a redundant setStyle on mount (which races
  // the initial style load and triggers "style not done loading, rebuilding from
  // scratch"). The map is initialized with buildMapStyle(initialDark, false),
  // which is exactly this ref's initial value, so the mount run is skipped.
  const appliedStyleRef = useRef({ dark, hasBasemap });
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (appliedStyleRef.current.dark === dark && appliedStyleRef.current.hasBasemap === hasBasemap) return;
    appliedStyleRef.current = { dark, hasBasemap };
    map.setStyle(buildMapStyle(dark, hasBasemap));
    map.once('styledata', () => renderMarkersRef.current());
  }, [dark, hasBasemap]);

  const countParts = [t('map.label.gpsLocated', { gps: counts.gps })];
  if (counts.approximate > 0) countParts.push(t('map.label.approximateApproximate', { approximate: counts.approximate }));
  if (counts.pending > 0) countParts.push(t('map.label.pendingScanning', { pending: counts.pending }));

  return (
    <div className="absolute inset-0 flex overflow-hidden">
      {/* The same inner files menu as the Files page, so you can jump to a
          filter / group / favourite (all of which live on Files) without
          leaving the map. The outer app rail is already always visible; this
          just restores the inner menu the full-bleed map used to cover.
          File-oriented actions route to /files since the map has no filter of
          its own. */}
      <FilesSidebar
        onFilterChange={(filter) => navigate(`/files?${filterNavParams(new URLSearchParams(), filter)}`)}
        onFavouriteClick={() => navigate('/files')}
        onGroupClick={(groupId) => navigate(`/files?${groupNavParams(new URLSearchParams(), groupId)}`)}
      />

      {/* Map area fills the remaining space. `relative` is the positioning
          context for the overlays below; `flex-1 min-w-0` gives the map a real
          size. MapLibre forces `.maplibregl-map { position: relative }`, so the
          container sizes with h-full/w-full (not inset-0) against this box. */}
      <div className="relative flex-1 min-w-0 h-full overflow-hidden">
        <h1 className="sr-only">{t('common.heading.map')}</h1>
        <div ref={containerRef} className="h-full w-full" />

      <div className="absolute top-4 inset-s-4 z-10 flex flex-col items-start gap-2">
        {/* Count chip */}
        <div className="rounded-full bg-background/90 backdrop-blur px-3 py-1.5 text-sm shadow flex items-center gap-2">
          <MapPinIcon className="size-4 text-muted-foreground" />
          <span>{countParts.join(' · ')}</span>
        </div>

        {/* Filters: folder scope (recursive) + date range. Resetting the fit guard
            re-frames the map to the filtered pins, like Apple Photos. */}
        <MapFilterPanel
          value={filters}
          onChange={(next) => { didFitRef.current = false; setFilters(next); }}
          workspaceId={wsId}
        />

        {/* Approximate-locations filter */}
        <button
          type="button"
          role="switch"
          aria-checked={showApprox}
          onClick={() => setShowApprox((v) => !v)}
          className="rounded-full bg-background/90 backdrop-blur px-3 py-1.5 text-xs shadow flex items-center gap-2 hover:bg-muted/60"
        >
          <span className={`relative w-8 h-4.5 rounded-full transition-colors ${showApprox ? 'bg-green-600' : 'bg-muted'}`}>
            <span className={`absolute top-0.5 size-3.5 bg-white rounded-full shadow transition-all ${showApprox ? 'inset-s-4' : 'inset-s-0.5'}`} />
          </span>
          {t('map.action.showApproximateLocations')}
        </button>
      </div>

      {loading && (
        <div className="absolute inset-0 z-10 flex items-center justify-center pointer-events-none">
          <Loader2 className="size-6 animate-spin text-muted-foreground" />
        </div>
      )}

      {webglFailed && (
        <div className="absolute inset-0 z-20 flex items-center justify-center pointer-events-none">
          <div className={MAP_CARD}>
            <EmptyState
              size="compact"
              icon={MapPinIcon}
              cards="photos"
              title={t('map.error.mapCantBeShownHere')}
              description={t('map.error.turnOnHardwareAccelerationOrTryAnotherBrowser')}
            />
          </div>
        </div>
      )}

      {!webglFailed && !loading && loadError && (
        <div className="absolute inset-0 z-10 flex items-center justify-center pointer-events-none">
          <div className={MAP_CARD}>
            <ErrorState compact icon={MapPinIcon} cards="photos" description={loadError} onRetry={() => { void loadPins(); }} />
          </div>
        </div>
      )}

      {!webglFailed && !loading && !loadError && visiblePins.length === 0 && (
        pins.length === 0 && counts.pending === 0 ? (
          // Genuinely no located items anywhere - distinct from the two cases
          // below, which just hide what's already there (approximate filter)
          // or are still finding out (scan in progress).
          <div className="absolute inset-0 z-10 flex items-center justify-center pointer-events-none">
            <div className={MAP_CARD}>
              <EmptyState
                size="compact"
                icon={MapPinIcon}
                cards="photos"
                title={t('map.tooltip.noGeotaggedPhotosYet')}
                description={t('map.description.photosTakenOnAPhoneUsuallyCarryGpsCoordinatesUploadSome')}
                primary={{ label: t('common.action.goToFiles'), to: '/files' }}
              />
            </div>
          </div>
        ) : (
          <div className="absolute inset-0 z-10 flex items-center justify-center pointer-events-none">
            <div className={MAP_CARD}>
              <EmptyState
                size="compact"
                icon={MapPinIcon}
                cards="photos"
                title={pins.length > 0 ? t('map.label.noPinsToShow') : t('map.empty.noFilesOrFoldersWithALocationYet')}
                description={pins.length > 0
                  ? t('map.description.allLocatedItemsAreApproximateEnableTheToggleAbove')
                  : t('map.status.scanningYourFilesForLocation')}
              />
            </div>
          </div>
        )
      )}

      </div>

      {viewerFile && (
        <FileViewer
          file={viewerFile}
          files={filePins}
          workspaceId={wsId}
          onClose={() => setViewerFile(null)}
          onNavigate={(f) => setViewerFile(f as FilePin)}
          onRefresh={loadPins}
        />
      )}
    </div>
  );
}
