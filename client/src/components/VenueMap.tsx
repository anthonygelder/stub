import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { geoAlbers, geoEqualEarth, geoPath, type GeoProjection } from 'd3-geo';
import { api } from '../api/client';
import { loadBasemap, type Basemap } from '../lib/basemap';

export interface MapVenue {
  name: string;
  city: string | null;
  visits: number;
  firstVisit: string;
  lastVisit: string;
  lat?: number;
  lng?: number;
}

const W = 640;
const H = 420;
const PAD = 36;
const ACCENT = '#f5a623';
const SURFACE = '#141414';
/** Smallest area shown (degrees), so one venue gives a region, not a street. */
const MIN_SPAN_LNG = 10;
const MIN_SPAN_LAT = 6;

const fmtMonth = (d: string) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const visitsText = (n: number) => `${n} visit${n === 1 ? '' : 's'}`;
const radius = (visits: number) => Math.min(7 + 3.5 * Math.sqrt(visits - 1), 20);

type Placed = MapVenue & { lat: number; lng: number };
interface Pin { x: number; y: number; r: number; venues: Placed[]; visits: number; key: string }

/** North America gets a conic projection (and state lines); anywhere else, the world. */
function makeProjection(points: Placed[]): { projection: GeoProjection; northAmerica: boolean } {
  const northAmerica = points.every((p) => p.lng > -170 && p.lng < -50 && p.lat > 15 && p.lat < 72);
  const projection = northAmerica ? geoAlbers() : geoEqualEarth();
  let [x0, x1] = [Math.min(...points.map((p) => p.lng)), Math.max(...points.map((p) => p.lng))];
  let [y0, y1] = [Math.min(...points.map((p) => p.lat)), Math.max(...points.map((p) => p.lat))];
  if (x1 - x0 < MIN_SPAN_LNG) { const c = (x0 + x1) / 2; x0 = c - MIN_SPAN_LNG / 2; x1 = c + MIN_SPAN_LNG / 2; }
  if (y1 - y0 < MIN_SPAN_LAT) { const c = (y0 + y1) / 2; y0 = c - MIN_SPAN_LAT / 2; y1 = c + MIN_SPAN_LAT / 2; }
  const xm = (x0 + x1) / 2;
  const ym = (y0 + y1) / 2;
  projection.fitExtent([[PAD, PAD], [W - PAD, H - PAD]], {
    type: 'MultiPoint',
    coordinates: [[x0, y0], [x0, y1], [x1, y0], [x1, y1], [xm, y0], [xm, y1], [x0, ym], [x1, ym]],
  });
  return { projection, northAmerica };
}

/** Venues that would overlap on screen share one pin (Chicago's three arenas at country scale). */
function placePins(points: Placed[], projection: GeoProjection): Pin[] {
  const pins: Pin[] = [];
  const sorted = [...points].sort((a, b) => b.visits - a.visits);
  for (const v of sorted) {
    const xy = projection([v.lng, v.lat]);
    if (!xy) continue;
    const r = radius(v.visits);
    const near = pins.find((p) => Math.hypot(p.x - xy[0], p.y - xy[1]) < (p.r + r) * 0.75);
    if (near) {
      near.venues.push(v);
      near.visits += v.visits;
      near.r = radius(near.visits);
    } else {
      pins.push({ x: xy[0], y: xy[1], r, venues: [v], visits: v.visits, key: `${v.name}|${v.city}` });
    }
  }
  return pins;
}

const pinLabel = (p: Pin) => p.venues.length === 1
  ? `${p.venues[0].name}${p.venues[0].city ? `, ${p.venues[0].city}` : ''}: ${visitsText(p.visits)}`
  : `${p.venues.length} venues near ${p.venues[0].city ?? p.venues[0].name}: ${visitsText(p.visits)}`;

/** Map of the venues a person has been to; pins grow with visits. */
export function VenueMap({ venues }: { venues: MapVenue[] }) {
  const placed = useMemo(
    () => venues.filter((v): v is Placed => typeof v.lat === 'number' && typeof v.lng === 'number'),
    [venues],
  );
  const unplaced = venues.filter((v) => typeof v.lat !== 'number');
  const view = useMemo(() => (placed.length ? makeProjection(placed) : null), [placed]);
  const pins = useMemo(() => (view ? placePins(placed, view.projection) : []), [placed, view]);
  const [basemap, setBasemap] = useState<Basemap | null>(null);
  const [mapError, setMapError] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    if (!view) return;
    let cancelled = false;
    loadBasemap(view.northAmerica)
      .then((b) => { if (!cancelled) setBasemap(b); })
      .catch(() => { if (!cancelled) setMapError(true); });
    return () => { cancelled = true; };
  }, [view]);

  const path = useMemo(() => (view ? geoPath(view.projection) : null), [view]);
  const chosen = pins.find((p) => p.key === selected) ?? null;

  if (!venues.length) {
    return <p className="text-sm text-gray-500 py-8 text-center">Add a stub with a venue to start your map.</p>;
  }

  return (
    <div>
      {view && path && (
        <div className="rounded-xl overflow-hidden border border-stub-border bg-[#0d0d0d]">
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto block" role="group"
            aria-label={`Map of ${placed.length} venue${placed.length === 1 ? '' : 's'}`}
            onClick={() => setSelected(null)}>
            {basemap && (
              <g aria-hidden="true">
                {basemap.countries.features.map((f, i) => (
                  <path key={i} d={path(f) ?? ''} fill="#222222" stroke="#333333" strokeWidth={0.6} />
                ))}
                {basemap.states && <path d={path(basemap.states) ?? ''} fill="none" stroke="#333333" strokeWidth={0.5} />}
              </g>
            )}
            {mapError && (
              <text x={W / 2} y={H - 12} textAnchor="middle" fontSize={11} fill="#6b7280">Map outlines didn’t load</text>
            )}
            {pins.map((p) => {
              const isSel = p.key === selected;
              return (
                <g key={p.key} role="button" tabIndex={0} aria-label={pinLabel(p)} aria-pressed={isSel}
                  className="cursor-pointer focus:outline-none"
                  onClick={(e) => { e.stopPropagation(); setSelected(isSel ? null : p.key); }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelected(isSel ? null : p.key); }
                  }}>
                  <title>{pinLabel(p)}</title>
                  {/* Bigger invisible target than the dot, for fingers. */}
                  <circle cx={p.x} cy={p.y} r={Math.max(p.r + 6, 14)} fill="transparent" />
                  <circle cx={p.x} cy={p.y} r={p.r} fill={ACCENT} fillOpacity={isSel ? 1 : 0.85}
                    stroke={isSel ? '#ffffff' : SURFACE} strokeWidth={2} />
                  {p.venues.length > 1 && (
                    <text x={p.x} y={p.y} dy="0.35em" textAnchor="middle" fontSize={10} fontWeight={700} fill="#111">
                      {p.venues.length}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        </div>
      )}

      <div aria-live="polite" className="min-h-[1rem]">
        {chosen ? (
          <ul className="mt-3 card space-y-2" aria-label="Selected venues">
            {[...chosen.venues].sort((a, b) => b.visits - a.visits).map((v) => (
              <li key={`${v.name}|${v.city}`} className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0">
                  <span className="text-white font-medium">{v.name}</span>
                  {v.city && <span className="text-gray-500"> · {v.city}</span>}
                  <span className="block text-xs text-gray-500">
                    {v.firstVisit === v.lastVisit ? fmtMonth(v.firstVisit) : `${fmtMonth(v.firstVisit)} – ${fmtMonth(v.lastVisit)}`}
                  </span>
                </span>
                <span className="shrink-0 text-gray-300 tabular-nums">{visitsText(v.visits)}</span>
              </li>
            ))}
          </ul>
        ) : placed.length > 0 ? (
          <p className="mt-2 text-xs text-gray-500">Tap a pin to see the venue. Bigger pins, more visits.</p>
        ) : null}
      </div>

      {unplaced.length > 0 && (
        <details className="mt-4 text-sm">
          <summary className="cursor-pointer text-gray-400">
            {unplaced.length} venue{unplaced.length === 1 ? ' isn’t' : 's aren’t'} on the map
          </summary>
          <p className="text-xs text-gray-500 mt-2 mb-2">
            We have locations for major stadiums, arenas and amphitheaters so far.
          </p>
          <ul className="space-y-1">
            {unplaced.map((v) => (
              <li key={`${v.name}|${v.city}`} className="flex justify-between gap-3 text-gray-300">
                <span>{v.name}{v.city && <span className="text-gray-500"> · {v.city}</span>}</span>
                <span className="tabular-nums text-gray-400">{visitsText(v.visits)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/** The profile's Map tab: everywhere this person has been. */
export function MapPanel({ handle }: { handle: string }) {
  const { data, isLoading, error } = useQuery<{ venues: MapVenue[]; totals: { venues: number; cities: number } }>({
    queryKey: ['stats', handle],
    queryFn: async () => (await api.get(`/users/${handle}/stats`)).data,
  });
  if (isLoading) return <p className="text-gray-400 py-8 text-center">Loading…</p>;
  if (error || !data) return <p className="text-gray-400 py-8 text-center">Couldn’t load the map.</p>;
  return (
    <section aria-label="Venue map">
      <p className="text-sm text-gray-400 mb-3">
        {data.totals.venues} venue{data.totals.venues === 1 ? '' : 's'} in {data.totals.cities} cit{data.totals.cities === 1 ? 'y' : 'ies'}
      </p>
      <VenueMap venues={data.venues} />
    </section>
  );
}
