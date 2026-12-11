import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { isNativeApp } from '../lib/platform';
import { PhotoLocations, type PhotoAccess } from '../lib/nativePhotos';
import {
  readPhotoPoints, pointsNearVenues, libraryPointsAtVenues, matchToImportItem, visitToImportItem,
  type Detection, type ScanResponse, type PhotoPoint, type VenueArea,
} from '../lib/photoScan';

type Phase =
  | { kind: 'idle' }
  | { kind: 'reading'; done: number; total: number }
  | { kind: 'library' }
  | { kind: 'scanning' }
  | { kind: 'results'; read: number; withLocation: number; scan: ScanResponse; access?: PhotoAccess }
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

async function getVenueAreas(): Promise<VenueArea[]> {
  const { data } = await api.get<{ venues: VenueArea[] }>('/import/photos/venues');
  return data.venues;
}

/** Points are already filtered to venues on the device; ask the server what was on. */
async function scanPoints(points: PhotoPoint[]): Promise<ScanResponse> {
  let scan: ScanResponse = {
    detections: [],
    stats: { photos: points.length, atVenues: 0, games: 0, concerts: 0, concertsEnabled: true, skippedVisits: 0 },
  };
  for (let i = 0; i < points.length; i += SCAN_CHUNK) {
    const { data } = await api.post<ScanResponse>('/import/photos/scan', { points: points.slice(i, i + SCAN_CHUNK) });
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
  return scan;
}

const scanError = (err: any) => (err?.response?.status === 429
  ? "You've scanned a lot of photos in the last hour. Please try again later."
  : 'Something went wrong scanning your photos. Please try again.');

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

  const showResults = async (atVenues: PhotoPoint[], read: number, withLocation: number, access?: PhotoAccess) => {
    let scan: ScanResponse = {
      detections: [],
      stats: { photos: 0, atVenues: 0, games: 0, concerts: 0, concertsEnabled: true, skippedVisits: 0 },
    };
    if (atVenues.length) {
      setPhase({ kind: 'scanning' });
      scan = await scanPoints(atVenues);
    }
    setSelected(defaultSelection(scan.detections));
    setPhase({ kind: 'results', read, withLocation, scan, access });
  };

  // Web: the user picks photos; EXIF is read in the browser.
  const handleFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (!files.length) return;
    setError('');
    try {
      setPhase({ kind: 'reading', done: 0, total: files.length });
      const { points, read, withLocation } = await readPhotoPoints(files, (done, total) =>
        setPhase({ kind: 'reading', done, total }));
      // Filter on the device: only photos taken near a known venue are sent,
      // and only their location and time, never the photos themselves.
      const atVenues = points.length ? pointsNearVenues(points, await getVenueAreas()) : [];
      await showResults(atVenues, read, withLocation);
    } catch (err) {
      setError(scanError(err));
      setPhase({ kind: 'idle' });
    }
  };

  // iPhone app: read locations straight from the photo library (no picker, no image data).
  const handleLibrary = async () => {
    setError('');
    try {
      setPhase({ kind: 'library' });
      const { points, access, scanned } = await PhotoLocations.scanLibrary();
      if (access === 'denied') {
        setError('Stub doesn’t have access to your photos. Turn it on in Settings › Stub › Photos, then try again.');
        setPhase({ kind: 'idle' });
        return;
      }
      const atVenues = points.length ? libraryPointsAtVenues(points, await getVenueAreas()) : [];
      await showResults(atVenues, scanned, points.length, access);
    } catch (err) {
      setError(scanError(err));
      setPhase({ kind: 'idle' });
    }
  };

  const chooseMorePhotos = async () => {
    try {
      await PhotoLocations.chooseMorePhotos();
    } catch { /* user closed the picker */ }
    await handleLibrary();
  };

  const startScan = () => (isNativeApp ? handleLibrary() : fileRef.current?.click());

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
        {isNativeApp
          ? 'Stub looks for photos taken at stadiums, arenas and concert venues, then finds the game or show that was on. Only each photo’s location and time are read, and your photos never leave your phone.'
          : 'Pick photos from games and concerts. We read each photo’s location and time on your device, so the photos themselves are never uploaded, and match them to stadiums, arenas and concert venues.'}
      </p>

      {error && <div className="bg-stub-red/10 border border-stub-red/30 text-stub-red rounded-lg p-3 text-sm mb-4">{error}</div>}

      {!isNativeApp && (
        <input ref={fileRef} type="file" accept="image/*" multiple onChange={handleFiles} className="hidden" data-testid="photo-input" />
      )}

      {phase.kind === 'idle' && (
        <button onClick={startScan} className="btn-primary w-full">
          {isNativeApp ? 'Scan My Photo Library' : 'Choose Photos'}
        </button>
      )}

      {phase.kind === 'reading' && (
        <div>
          <p className="text-sm text-gray-300 mb-2">Reading photos… {phase.done} / {phase.total}</p>
          <div className="h-1.5 bg-stub-border rounded-full overflow-hidden">
            <div className="h-full bg-stub-accent transition-all" style={{ width: `${(phase.done / phase.total) * 100}%` }} />
          </div>
        </div>
      )}

      {phase.kind === 'library' && <p className="text-sm text-gray-300">Looking through your photo library…</p>}
      {phase.kind === 'scanning' && <p className="text-sm text-gray-300">Looking up games and shows…</p>}
      {phase.kind === 'importing' && <p className="text-sm text-gray-300">Adding to your drafts…</p>}

      {phase.kind === 'results' && (
        <ScanResults
          phase={phase}
          selected={selected}
          onToggle={toggle}
          onImport={() => handleImport(phase.scan.detections)}
          onRescan={startScan}
          onChooseMore={chooseMorePhotos}
        />
      )}
    </div>
  );
}

function ScanResults({ phase, selected, onToggle, onImport, onRescan, onChooseMore }: {
  phase: Extract<Phase, { kind: 'results' }>;
  selected: Set<string>;
  onToggle: (key: string) => void;
  onImport: () => void;
  onRescan: () => void;
  onChooseMore: () => void;
}) {
  const { read, withLocation, scan, access } = phase;
  const { detections, stats } = scan;
  const fromLibrary = access !== undefined;
  const skipped = stats.skippedVisits ?? 0;

  let summary = `${fromLibrary ? 'Checked' : 'Read'} ${read} photo${read !== 1 ? 's' : ''}`;
  if (withLocation < read) summary += ` · ${withLocation} ${fromLibrary ? 'with' : 'had'} a location`;
  summary += ` · ${detections.length} venue visit${detections.length !== 1 ? 's' : ''}`;

  return (
    <div>
      <p className="text-gray-400 text-sm mb-3">{summary}</p>

      {access === 'limited' && (
        <p className="text-sm text-gray-300 mb-4">
          Stub can only see the photos you chose.{' '}
          <button onClick={onChooseMore} className="text-stub-accent underline">Choose more photos</button>
        </p>
      )}
      {withLocation === 0 && read > 0 && (
        <p className="text-sm text-gray-300 mb-4">
          {fromLibrary
            ? 'None of these photos have a location saved. To save one with new photos, turn on Location Services for the Camera in Settings › Privacy & Security.'
            : 'None of these photos had location data. Some phones remove it when sharing photos with a website; try exporting the originals, or check that location was on in your camera settings.'}
        </p>
      )}
      {withLocation > 0 && detections.length === 0 && (
        <p className="text-sm text-gray-300 mb-4">No photos were taken at a venue we know yet.</p>
      )}
      {skipped > 0 && (
        <p className="text-xs text-gray-500 mb-3">
          These are your most recent venue visits. {skipped} older visit{skipped !== 1 ? 's weren\'t' : ' wasn\'t'} checked
          {fromLibrary ? ' in this scan.' : `; pick just the older photos to scan ${skipped !== 1 ? 'them' : 'it'}.`}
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
        <button onClick={onRescan} className="btn-secondary">
          {fromLibrary ? 'Scan again' : detections.length ? 'Scan more' : 'Try other photos'}
        </button>
      </div>
    </div>
  );
}
