import exifr from 'exifr';

export interface PhotoPoint {
  lat: number;
  lng: number;
  localDate: string; // YYYY-MM-DD
  localTime?: string; // HH:MM
}

export interface ReadResult {
  points: PhotoPoint[];
  read: number;
  withLocation: number;
}

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * Pull GPS + capture time out of a photo, on the device. Only these numbers
 * leave the phone; the photo itself is never uploaded.
 */
export async function readPhotoPoint(file: File): Promise<PhotoPoint | null> {
  let tags: any;
  try {
    tags = await exifr.parse(file, {
      gps: true, exif: true, tiff: true,
      ifd1: false, xmp: false, icc: false, iptc: false, jfif: false, ihdr: false,
    });
  } catch {
    return null;
  }
  if (!tags || typeof tags.latitude !== 'number' || typeof tags.longitude !== 'number') return null;
  if (tags.latitude === 0 && tags.longitude === 0) return null;

  // exifr revives EXIF's zone-less "YYYY:MM:DD HH:MM:SS" as a local-time Date, so
  // the local getters give back the wall-clock time at the venue.
  const taken: Date | undefined = tags.DateTimeOriginal || tags.CreateDate || tags.ModifyDate;
  let when: Date;
  if (taken instanceof Date && !isNaN(taken.getTime())) when = taken;
  else if (file.lastModified) when = new Date(file.lastModified);
  else return null;

  return {
    lat: tags.latitude,
    lng: tags.longitude,
    localDate: `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}`,
    localTime: `${pad(when.getHours())}:${pad(when.getMinutes())}`,
  };
}

/** Read many photos with bounded concurrency; near-duplicate points are collapsed. */
export async function readPhotoPoints(
  files: File[],
  onProgress?: (done: number, total: number) => void,
  concurrency = 6,
): Promise<ReadResult> {
  const seen = new Map<string, PhotoPoint>();
  let withLocation = 0;
  let done = 0;
  let next = 0;

  async function worker() {
    while (next < files.length) {
      const file = files[next++];
      const p = await readPhotoPoint(file);
      if (p) {
        withLocation++;
        // ~10 m and 1 minute resolution is plenty for venue matching.
        const key = `${p.lat.toFixed(4)},${p.lng.toFixed(4)},${p.localDate},${p.localTime}`;
        if (!seen.has(key)) seen.set(key, p);
      }
      onProgress?.(++done, files.length);
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, files.length) }, worker));
  return { points: [...seen.values()], read: files.length, withLocation };
}

export interface VenueArea {
  lat: number;
  lng: number;
  radiusM: number;
  /** IANA time zone, e.g. America/Chicago. */
  tz: string;
}

function distanceMeters(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * Keep only points taken near a known venue. Runs on the device, so the
 * location of a photo taken anywhere else (home, work) never leaves the phone.
 */
export function pointsNearVenues(points: PhotoPoint[], venues: VenueArea[]): PhotoPoint[] {
  return points.filter((p) => venues.some((v) => distanceMeters(p.lat, p.lng, v.lat, v.lng) <= v.radiusM));
}

/** The venue area a point falls in (nearest relative to its radius), if any. */
export function areaFor(lat: number, lng: number, areas: VenueArea[]): VenueArea | null {
  let best: VenueArea | null = null;
  let bestScore = Infinity;
  for (const a of areas) {
    // Cheap reject before the trig: 0.02° latitude is ~2.2 km, wider than any radius.
    if (Math.abs(lat - a.lat) > 0.02) continue;
    const score = distanceMeters(lat, lng, a.lat, a.lng) / a.radiusM;
    if (score <= 1 && score < bestScore) { best = a; bestScore = score; }
  }
  return best;
}

/** Wall-clock date and time of an instant in a time zone. */
export function localDateTime(timestamp: number, timeZone: string): { localDate: string; localTime: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date(timestamp)).map((p) => [p.type, p.value]),
  );
  return { localDate: `${parts.year}-${parts.month}-${parts.day}`, localTime: `${parts.hour}:${parts.minute}` };
}

/**
 * iPhone photo library: points are instants (iOS stores capture time as UTC).
 * Keep those taken at a venue, on the device, and convert each to the venue's
 * local time, which is what game and concert schedules use.
 */
export function libraryPointsAtVenues(
  points: { lat: number; lng: number; timestamp: number }[],
  areas: VenueArea[],
): PhotoPoint[] {
  const out: PhotoPoint[] = [];
  for (const p of points) {
    const area = areaFor(p.lat, p.lng, areas);
    if (area) out.push({ lat: p.lat, lng: p.lng, ...localDateTime(p.timestamp, area.tz) });
  }
  return out;
}

export interface EventMatch {
  kind: 'sports' | 'concert';
  venue: { name: string; city: string };
  externalSource: 'thesportsdb' | 'setlist_fm';
  externalId: string;
  title: string;
  subtitle?: string;
  date: string;
  time?: string;
  details: Record<string, any>;
}

export interface Detection {
  venue: { name: string; city: string };
  date: string;
  photoCount: number;
  firstPhotoTime?: string;
  matches: EventMatch[];
}

export interface ScanResponse {
  detections: Detection[];
  stats: {
    photos: number; atVenues: number; games: number; concerts: number; concertsEnabled: boolean;
    /** Older venue visits the server skipped because the scan hit its per-scan cap. */
    skippedVisits?: number;
  };
}

const cityOnly = (city: string) => city.split(',')[0].trim();

/** A confirmed match as an /import/batch item (becomes a draft stub). */
export function matchToImportItem(m: EventMatch, d: Detection) {
  return {
    type: m.kind,
    title: m.title,
    subtitle: m.subtitle,
    venueName: m.venue.name,
    venueCity: cityOnly(m.venue.city),
    eventDate: `${m.date}T00:00:00.000Z`,
    eventTime: m.time,
    externalSource: m.externalSource,
    externalId: m.externalId,
    metadata: { detectedFrom: 'photos', ...m.details },
    personalData: { photoCount: d.photoCount, firstPhotoTime: d.firstPhotoTime },
  };
}

/** A visit with no identified event: the user knows what it was. */
export function visitToImportItem(d: Detection, kind: 'sports' | 'concert' = 'sports') {
  return {
    type: kind,
    title: `${kind === 'concert' ? 'Show' : 'Game'} at ${d.venue.name}`,
    venueName: d.venue.name,
    venueCity: cityOnly(d.venue.city),
    eventDate: `${d.date}T00:00:00.000Z`,
    metadata: { detectedFrom: 'photos', unconfirmed: true },
    personalData: { photoCount: d.photoCount, firstPhotoTime: d.firstPhotoTime },
  };
}
