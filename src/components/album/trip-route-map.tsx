// The map at the top of a trip page (Album > Places > a trip): a live MapLibre
// map framed on the trip's stops, joined by a green line in the order the trip
// reached them, each stop a numbered pin with its name and dates; the place
// sections below carry the same numbers. Scrolling the page never zooms the
// map (cooperative gestures: Ctrl or ⌘ plus scroll, or two fingers). MapLibre
// loads with this component only. When no map can be made (no WebGL) the box
// goes away rather than sit empty.
import { useEffect, useRef, useState } from 'react';
import type { Map as MapLibreMap, Marker } from 'maplibre-gl';
import { stopsBounds } from '@/lib/trip-map';
import { useIsDark } from './trip-mini-map';

export interface RouteStop {
  name: string;
  /** A second line under the name, such as "Aug 3 – 4". */
  detail: string;
  latitude: number;
  longitude: number;
}

const ROUTE_SOURCE = 'trip-route';

function pinElement(n: number, stop: RouteStop): HTMLElement {
  const el = document.createElement('div');
  el.className = 'flex flex-col items-center gap-1 pointer-events-none';
  const dot = document.createElement('span');
  dot.className = 'grid size-7 place-items-center rounded-full bg-white text-[12.5px] font-bold text-neutral-900 shadow-[0_0_0_3px_#22c55e]';
  dot.textContent = String(n);
  const label = document.createElement('span');
  label.className = 'flex flex-col items-center rounded-lg border bg-background/90 px-2 py-1 leading-tight whitespace-nowrap shadow-sm';
  const name = document.createElement('span');
  name.className = 'text-[13px] font-semibold text-foreground';
  name.textContent = stop.name;
  const detail = document.createElement('span');
  detail.className = 'text-[11.5px] text-muted-foreground tabular-nums';
  detail.textContent = stop.detail;
  label.append(name, detail);
  el.append(dot, label);
  return el;
}

function RouteMap({ stops, dark, onFail }: { stops: RouteStop[]; dark: boolean; onFail: () => void }) {
  const ref = useRef<HTMLDivElement | null>(null);
  // Read through a ref: a new onFail each render must not remake the map.
  const failRef = useRef(onFail);
  failRef.current = onFail;

  useEffect(() => {
    const container = ref.current;
    const bounds = stopsBounds(stops);
    if (!container || !bounds) return;
    let map: MapLibreMap | null = null;
    const markers: Marker[] = [];
    let live = true;
    (async () => {
      try {
        const [{ default: maplibregl }, { Protocol }, { buildMapStyleNoLabels, checkBasemapAvailable }] = await Promise.all([
          import('maplibre-gl'),
          import('pmtiles'),
          import('@/lib/map-style'),
        ]);
        maplibregl.addProtocol('pmtiles', new Protocol().tile);
        const hasBasemap = await checkBasemapAvailable();
        if (!live) return;
        map = new maplibregl.Map({
          container,
          style: buildMapStyleNoLabels(dark, hasBasemap),
          bounds,
          fitBoundsOptions: { padding: 64, maxZoom: 11 },
          cooperativeGestures: true,
          attributionControl: { compact: true },
          dragRotate: false,
        });
        map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
        map.on('load', () => {
          if (!map || stops.length < 2) return;
          map.addSource(ROUTE_SOURCE, {
            type: 'geojson',
            data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: stops.map((s) => [s.longitude, s.latitude]) } },
          });
          map.addLayer({
            id: ROUTE_SOURCE, type: 'line', source: ROUTE_SOURCE,
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: { 'line-color': '#22c55e', 'line-width': 4 },
          });
        });
        stops.forEach((s, i) => {
          // Anchored at the top so the number sits on the spot and the label hangs below it.
          const m = new maplibregl.Marker({ element: pinElement(i + 1, s), anchor: 'top', offset: [0, -14] })
            .setLngLat([s.longitude, s.latitude])
            .addTo(map!);
          markers.push(m);
        });
      } catch {
        if (live) failRef.current();
      }
    })();
    return () => {
      live = false;
      markers.forEach((m) => m.remove());
      map?.remove();
    };
  }, [stops, dark]);

  return <div ref={ref} className="size-full" />;
}

export function TripRouteMap({ stops }: { stops: RouteStop[] }) {
  const dark = useIsDark();
  const [failed, setFailed] = useState(false);
  if (failed || stops.length === 0) return null;
  return (
    <div data-trip-route-map className="h-64 overflow-hidden rounded-2xl border bg-muted sm:h-72">
      {/* Remade on a theme change: a new style would drop the route layer. */}
      <RouteMap key={dark ? 'd' : 'l'} stops={stops} dark={dark} onFail={() => setFailed(true)} />
    </div>
  );
}
