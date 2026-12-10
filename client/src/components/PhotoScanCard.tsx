import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import {
  readPhotoPoints, pointsNearVenues, matchToImportItem, visitToImportItem,
  type Detection, type ScanResponse, type PhotoPoint, type VenueArea,
} from '../lib/photoScan';

type Phase =
  | { kind: 'idle' }
  | { kind: 'reading'; done: number; total: number }
  | { kind: 'scanning' }
  | { kind: 'results'; read: number; withLocation: number; scan: ScanResponse }
  | { kind: 'importing' };

const SCAN_CHUNK = 5000; // server limit per request
const IMPORT_CHUNK = 100; // server limit per batch

const matchKey = (m: { externalSource: string; externalId: string }) => `${m.externalSource}:${m.externalId}`;
const visitKey = (d: Detection) => `visit:${d.venue.name}|${d.venue.city}|${d.date}`;

/**
 * Pre-tick what's almost certainly right: games, the only show of the night,
 * or a clear headliner (concerts arrive longest set first, so openers follow).
 * Co-headlined bills and festivals are left for the user to pick.
 */
function defaultSelection(detections: Detection[]): Set<string> {
  const sel = new Set<string>();
  for (const d of detections) {
    for (const m of d.matches) if (m.kind === 'sports') sel.add(matchKey(m));
    const concerts = d.matches.filter((m) => m.kind === 'concert');
    const [top, next] = concerts;
    const songs = (m?: { details: Record<string, any> }) => Number(m?.details.songCount ?? 0);
    if (top && (!next || songs(top) >= 1.5 * Math.max(songs(next), 1))) sel.add(matchKey(top));
  }
  return sel;
}

function formatDate(iso: string) {
  return new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' });
}

export function PhotoScanCard() {
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();

  const toggle = (key: string) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  const handleFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (!files.length) return;
    setError('');
    try {
      setPhase({ kind: 'reading', done: 0, total: files.length });
      const { points: allPoints, read, withLocation } = await readPhotoPoints(files, (done, total) =>
        setPhase({ kind: 'reading', done, total }));

      // Filter on the device: only photos taken near a known venue are sent,
      // and only their location and time, never the photos themselves.
      let points: PhotoPoint[] = [];
      if (allPoints.length) {
        const { data: venueData } = await api.get<{ venues: VenueArea[] }>('/import/photos/venues');
        points = pointsNearVenues(allPoints, venueData.venues);
      }

      let scan: ScanResponse = {
        detections: [],
        stats: { photos: allPoints.length, atVenues: 0, games: 0, concerts: 0, concertsEnabled: true, skippedVisits: 0 },
      };
      if (points.length) {
        setPhase({ kind: 'scanning' });
        for (let i = 0; i < points.length; i += SCAN_CHUNK) {
          const chunk: PhotoPoint[] = points.slice(i, i + SCAN_CHUNK);
          const { data } = await api.post<ScanResponse>('/import/photos/scan', { points: chunk });
          scan = {
            detections: [...scan.detections, ...data.detections],
            stats: {
              photos: scan.stats.photos,
              atVenues: scan.stats.atVenues + data.stats.atVenues,
              games: scan.stats.games + data.stats.games,
              concerts: scan.stats.concerts + data.stats.concerts,
              concertsEnabled: data.stats.concertsEnabled,
              skippedVisits: (scan.stats.skippedVisits ?? 0) + (data.stats.skippedVisits ?? 0),
            },
          };
        }
        scan.detections.sort((a, b) => b.date.localeCompare(a.date));
      }
      setSelected(defaultSelection(scan.detections));
      setPhase({ kind: 'results', read, withLocation, scan });
    } catch (err: any) {
      setError(err?.response?.status === 429
        ? "You've scanned a lot of photos in the last hour. Please try again later."
        : 'Something went wrong scanning your photos. Please try again.');
      setPhase({ kind: 'idle' });
    }
  };

  const handleImport = async (detections: Detection[]) => {
    const items: any[] = [];
    for (const d of detections) {
      for (const m of d.matches) if (selected.has(matchKey(m))) items.push(matchToImportItem(m, d));
      if (!d.matches.length && selected.has(visitKey(d))) items.push(visitToImportItem(d));
    }
    if (!items.length) return;
    setPhase({ kind: 'importing' });
    try {
      for (let i = 0; i < items.length; i += IMPORT_CHUNK) {
        await api.post('/import/batch', { source: 'photos', items: items.slice(i, i + IMPORT_CHUNK) });
      }
      navigate('/import/review');
    } catch {
      setError('Import failed. Please try again.');
      setPhase({ kind: 'idle' });
    }
  };

  return (
    <div className="card mb-6">
      <h2 className="font-semibold mb-1">Find events in your photos</h2>
      <p className="text-gray-400 text-sm mb-4">
        Pick photos from games and concerts. We read each photo's location and time on your device,
        so the photos themselves are never uploaded, and match them to stadiums, arenas and concert venues.
      </p>

      {error && <div className="bg-stub-red/10 border border-stub-red/30 text-stub-red rounded-lg p-3 text-sm mb-4">{error}</div>}

      <input ref={fileRef} type="file" accept="image/*" multiple onChange={handleFiles} className="hidden" data-testid="photo-input" />

      {phase.kind === 'idle' && (
        <button onClick={() => fileRef.current?.click()} className="btn-primary w-full">Choose Photos</button>
      )}

      {phase.kind === 'reading' && (
        <div>
          <p className="text-sm text-gray-300 mb-2">Reading photos… {phase.done} / {phase.total}</p>
          <div className="h-1.5 bg-stub-border rounded-full overflow-hidden">
            <div className="h-full bg-stub-accent transition-all" style={{ width: `${(phase.done / phase.total) * 100}%` }} />
          </div>
        </div>
      )}

      {phase.kind === 'scanning' && <p className="text-sm text-gray-300">Looking up games and shows…</p>}
      {phase.kind === 'importing' && <p className="text-sm text-gray-300">Adding to your drafts…</p>}

      {phase.kind === 'results' && (
        <ScanResults
          phase={phase}
          selected={selected}
          onToggle={toggle}
          onImport={() => handleImport(phase.scan.detections)}
          onRescan={() => fileRef.current?.click()}
        />
      )}
    </div>
  );
}

function ScanResults({ phase, selected, onToggle, onImport, onRescan }: {
  phase: Extract<Phase, { kind: 'results' }>;
  selected: Set<string>;
  onToggle: (key: string) => void;
  onImport: () => void;
  onRescan: () => void;
}) {
  const { read, withLocation, scan } = phase;
  const { detections, stats } = scan;

  let summary = `Read ${read} photo${read !== 1 ? 's' : ''}`;
  if (withLocation < read) summary += ` · ${withLocation} had a location`;
  summary += ` · ${detections.length} venue visit${detections.length !== 1 ? 's' : ''}`;

  return (
    <div>
      <p className="text-gray-400 text-sm mb-3">{summary}</p>

      {withLocation === 0 && (
        <p className="text-sm text-gray-300 mb-4">
          None of these photos had location data. Some phones remove it when sharing photos with a website;
          try exporting the originals, or check that location was on in your camera settings.
        </p>
      )}
      {withLocation > 0 && detections.length === 0 && (
        <p className="text-sm text-gray-300 mb-4">No photos were taken at a venue we know yet.</p>
      )}
      {(stats.skippedVisits ?? 0) > 0 && (
        <p className="text-xs text-gray-500 mb-3">
          These are your most recent venue visits. {stats.skippedVisits} older visit{stats.skippedVisits !== 1 ? 's weren\'t' : ' wasn\'t'} checked;
          pick just the older photos to scan {stats.skippedVisits !== 1 ? 'them' : 'it'}.
        </p>
      )}
      {!stats.concertsEnabled && detections.length > 0 && (
        <p className="text-xs text-gray-500 mb-3">Concert lookup isn't set up on this server yet, so only games are matched.</p>
      )}

      <div className="grid gap-3 mb-4">
        {detections.map((d) => (
          <div key={visitKey(d)} className="border border-stub-border rounded-lg p-3">
            <div className="flex items-baseline justify-between gap-2 mb-2">
              <p className="font-medium text-sm truncate">{d.venue.name}</p>
              <p className="text-gray-500 text-xs shrink-0">{formatDate(d.date)} · {d.photoCount} photo{d.photoCount !== 1 ? 's' : ''}</p>
            </div>
            {d.matches.length ? (
              <div className="grid gap-1.5">
                {d.matches.map((m) => (
                  <label key={matchKey(m)} className="flex items-start gap-3 cursor-pointer">
                    <input type="checkbox" className="mt-1 accent-stub-accent" checked={selected.has(matchKey(m))} onChange={() => onToggle(matchKey(m))} />
                    <span className="min-w-0">
                      <span className="block text-sm">{m.kind === 'concert' ? '🎵' : '🏟️'} {m.title}</span>
                      {(m.subtitle || m.venue.name !== d.venue.name) && (
                        <span className="block text-xs text-gray-500">
                          {[m.subtitle, m.venue.name !== d.venue.name ? m.venue.name : null].filter(Boolean).join(' · ')}
                        </span>
                      )}
                    </span>
                  </label>
                ))}
              </div>
            ) : (
              <label className="flex items-start gap-3 cursor-pointer">
                <input type="checkbox" className="mt-1 accent-stub-accent" checked={selected.has(visitKey(d))} onChange={() => onToggle(visitKey(d))} />
                <span className="text-sm text-gray-400">We couldn't find the event. Add it anyway as “Game at {d.venue.name}”.</span>
              </label>
            )}
          </div>
        ))}
      </div>

      <div className="flex gap-2">
        {detections.length > 0 && (
          <button onClick={onImport} disabled={selected.size === 0} className="btn-primary flex-1">
            Add {selected.size} to my stubs
          </button>
        )}
        <button onClick={onRescan} className="btn-secondary">{detections.length ? 'Scan more' : 'Try other photos'}</button>
      </div>
    </div>
  );
}
