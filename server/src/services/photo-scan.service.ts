// Photo scan: turns photo GPS + local timestamps into "you were at this game / show".
//
// The client reads EXIF on the device and sends only coarse points
// ({ lat, lng, localDate, localTime }), never the photos. We match each point to
// a known venue, then ask:
//   - TheSportsDB which game the venue's home team(s) played there that day;
//   - setlist.fm which concerts were at that venue that day.
// Nothing here is persisted; the user confirms results via /api/import/batch.

import venuesData from '../data/venues.json';
import { config } from '../config';
import { redis } from '../lib/redis';
import { logger } from '../lib/logger';

export interface Venue {
  name: string;
  city: string; // "City, Region"
  lat: number;
  lng: number;
  teams: { league: string; name: string }[];
  aliases?: string[];
  radiusM?: number;
  tz: string; // IANA zone, e.g. America/Chicago
}

export interface PhotoPoint {
  lat: number;
  lng: number;
  localDate: string; // YYYY-MM-DD, wall-clock date the photo was taken
  localTime?: string; // HH:MM
}

export interface EventMatch {
  kind: 'sports' | 'concert';
  venue: { name: string; city: string };
  /** How exactly the listing names this venue (internal; stripped from responses). */
  fit?: number;
  externalSource: 'thesportsdb' | 'setlist_fm';
  externalId: string;
  title: string;
  subtitle?: string;
  date: string; // YYYY-MM-DD (local)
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

export const LEAGUE_IDS: Record<string, string> = {
  NFL: '4391',
  NBA: '4387',
  MLB: '4424',
  NHL: '4380',
  MLS: '4346',
};

const VENUES = venuesData as Venue[];

/** Default max distance from a venue's centre point that still counts as "at" it. */
const VENUE_RADIUS_M = 600;
/** Festivals list dozens of sets per day; keep the response reasonable. */
const MAX_CONCERTS_PER_VISIT = 12;

export function distanceMeters(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * Every venue whose radius contains the point, nearest first. Venues cluster
 * (South Philly's three, Fenway Park / MGM Music Hall 130 m apart), so the
 * nearest one alone isn't enough: callers check each for events.
 */
export function findVenues(lat: number, lng: number, venues: Venue[] = VENUES): Venue[] {
  return venues
    .map((v) => ({ v, score: distanceMeters(lat, lng, v.lat, v.lng) / (v.radiusM ?? VENUE_RADIUS_M) }))
    .filter((x) => x.score <= 1)
    .sort((a, b) => a.score - b.score)
    .map((x) => x.v);
}

/**
 * Venue centres, match radii and time zones, for the app to filter photos on the
 * device: only photos taken near a known venue are ever sent to the server. The
 * iPhone app reads photo times as instants and uses `tz` to get the local time.
 */
export function venueAreas(): { lat: number; lng: number; radiusM: number; tz: string }[] {
  return VENUES.map((v) => ({ lat: v.lat, lng: v.lng, radiusM: v.radiusM ?? VENUE_RADIUS_M, tz: v.tz }));
}

const venueKey = (v: { name: string; city: string }) => `${v.name}|${v.city}`;

/**
 * How well a listing's venue name fits this venue (current or former name):
 * 2 = same name, 1 = shares a distinctive word, 0 = no match. Neighbours can
 * share words ("MGM Music Hall at Fenway" / "Fenway Park"), so the scan keeps
 * the strongest fit when one listing matches several venues in range.
 */
export function venueFit(listed: string, venue: Venue): number {
  const names = [venue.name, ...(venue.aliases ?? [])];
  const norm = (n: string) => normWords(n).filter((w) => w !== 'the').join(' ');
  if (names.some((n) => norm(n) === norm(listed))) return 2;
  return names.some((n) => venuesMatch(listed, n)) ? 1 : 0;
}

const isVenue = (listed: string, venue: Venue) => venueFit(listed, venue) > 0;

/**
 * The known venue a printed name refers to (e.g. from a ticket), or null.
 * Exact names win over shared words; the city breaks ties ("Fenway").
 */
export function venueByName(name: string, city?: string | null): Venue | null {
  let best: Venue | null = null;
  let bestScore = 0;
  for (const v of VENUES) {
    const fit = venueFit(name, v);
    if (!fit) continue;
    const sameCity = city && venuesMatch(city.split(',')[0], v.city.split(',')[0]) ? 1 : 0;
    // A shared word alone is weak ("Garden"), so require the city to agree too.
    if (fit === 1 && city && !sameCity) continue;
    const score = fit * 2 + sameCity;
    if (score > bestScore) { best = v; bestScore = score; }
  }
  return best;
}

function normWords(name: string): string[] {
  return name
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

/** Compare team names so "Montréal Canadiens", "CF Montréal", "Seattle Sounders FC" behave. */
export function teamsMatch(a: string, b: string): boolean {
  const strip = (s: string) => normWords(s).filter((t) => !['fc', 'cf', 'sc', 'afc'].includes(t)).join(' ');
  const x = strip(a);
  const y = strip(b);
  if (!x || !y) return false;
  if (x === y || x.includes(y) || y.includes(x)) return true;
  // Same nickname ("Oakland Athletics" vs "Athletics"). Safe because callers
  // only compare teams within one league at one venue.
  const lastX = x.split(' ').pop()!;
  const lastY = y.split(' ').pop()!;
  return lastX.length > 3 && lastX === lastY;
}

const GENERIC_VENUE_WORDS = new Set([
  'the', 'at', 'of', 'and', 'arena', 'stadium', 'center', 'centre', 'theatre', 'theater', 'park',
  'field', 'hall', 'music', 'amphitheatre', 'amphitheater', 'pavilion', 'auditorium', 'club',
  'ballroom', 'live', 'garden', 'dome', 'bowl', 'house', 'performing', 'arts', 'city',
]);

/** Venue names drift (sponsors, "The"), so match on distinctive words. */
export function venuesMatch(a: string, b: string): boolean {
  const wa = normWords(a);
  const wb = normWords(b);
  if (wa.join(' ') === wb.join(' ')) return true;
  const da = wa.filter((w) => !GENERIC_VENUE_WORDS.has(w));
  const db = new Set(wb.filter((w) => !GENERIC_VENUE_WORDS.has(w)));
  return da.some((w) => db.has(w));
}

/** Events that ended after midnight are still "that day's" event. */
function candidateDates(p: PhotoPoint): string[] {
  const dates = [p.localDate];
  if (p.localTime && p.localTime < '04:00') {
    const d = new Date(`${p.localDate}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 1);
    dates.push(d.toISOString().slice(0, 10));
  }
  return dates;
}

async function cached<T>(key: string, date: string, load: () => Promise<T>): Promise<T> {
  try {
    const hit = await redis.get(key);
    if (hit) return JSON.parse(hit);
  } catch { /* Redis optional */ }
  const value = await load();
  // Past days don't change; today's scores/setlists might.
  const isPast = date < new Date().toISOString().slice(0, 10);
  try { await redis.setex(key, isPast ? 7 * 86400 : 900, JSON.stringify(value)); } catch { /* Redis optional */ }
  return value;
}

// ── Sports (TheSportsDB) ─────────────────────────────────────────────

const num = (v: any): number | null => (v === null || v === undefined || v === '' ? null : Number(v));

export async function fetchLeagueDay(leagueId: string, date: string): Promise<any[]> {
  return cached(`tsdb:day:${leagueId}:${date}`, date, async () => {
    const url = `${config.sportsDb.baseUrl}/${config.sportsDb.apiKey}/eventsday.php?d=${date}&l=${leagueId}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`TheSportsDB HTTP ${res.status}`);
    const body: any = await res.json();
    return body?.events ?? [];
  });
}

export function toSportsMatch(e: any, league: string, venue: Venue): EventMatch {
  const homeScore = num(e.intHomeScore);
  const awayScore = num(e.intAwayScore);
  return {
    kind: 'sports',
    venue: { name: venue.name, city: venue.city },
    fit: 2, // matched by home team, not by name
    externalSource: 'thesportsdb',
    externalId: String(e.idEvent),
    title: e.strEvent,
    subtitle: [e.strLeague || league, homeScore !== null && awayScore !== null ? `${homeScore}–${awayScore}` : null]
      .filter(Boolean).join(' · '),
    date: e.dateEventLocal || e.dateEvent,
    time: (e.strTimeLocal || e.strTime || '').slice(0, 5) || undefined,
    details: {
      league: e.strLeague || league,
      homeTeam: e.strHomeTeam,
      awayTeam: e.strAwayTeam,
      homeScore,
      awayScore,
      homeBadge: e.strHomeTeamBadge || undefined,
      awayBadge: e.strAwayTeamBadge || undefined,
      poster: e.strThumb || e.strPoster || undefined,
    },
  };
}

/** Every known venue (read-only). */
export function allVenues(): readonly Venue[] {
  return VENUES;
}

/**
 * One game by TheSportsDB id, with its final score if played. Null if unknown.
 * Finished games are cached for a week; anything without a score for an hour.
 */
export async function lookupGame(idEvent: string): Promise<EventMatch['details'] & { title: string; date: string } | null> {
  const key = `tsdb:event:${idEvent}`;
  try {
    const hit = await redis.get(key);
    if (hit) return JSON.parse(hit);
  } catch { /* Redis optional */ }
  const url = `${config.sportsDb.baseUrl}/${config.sportsDb.apiKey}/lookupevent.php?id=${encodeURIComponent(idEvent)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(8_000) });
  if (!res.ok) throw new Error(`TheSportsDB HTTP ${res.status}`);
  const body: any = await res.json();
  const e = body?.events?.[0];
  const game = e ? {
    title: e.strEvent,
    date: e.dateEventLocal || e.dateEvent,
    league: e.strLeague,
    homeTeam: e.strHomeTeam,
    awayTeam: e.strAwayTeam,
    homeScore: num(e.intHomeScore),
    awayScore: num(e.intAwayScore),
  } : null;
  const final = game && game.homeScore !== null && game.awayScore !== null;
  try { await redis.setex(key, final ? 7 * 86400 : 3600, JSON.stringify(game)); } catch { /* Redis optional */ }
  return game;
}

/** The game this venue hosted on the given date, if any. */
export async function findGame(venue: Venue, date: string): Promise<EventMatch | null> {
  for (const league of [...new Set(venue.teams.map((t) => t.league))]) {
    const leagueId = LEAGUE_IDS[league];
    if (!leagueId) continue;
    const homeTeams = venue.teams.filter((t) => t.league === league).map((t) => t.name);
    let events: any[];
    try {
      events = await fetchLeagueDay(leagueId, date);
    } catch (err: any) {
      logger.warn('Photo scan: schedule lookup failed', { league, date, error: err.message });
      continue;
    }
    const hit = events.find((e) =>
      (e.dateEventLocal || e.dateEvent) === date &&
      (homeTeams.some((t) => teamsMatch(t, e.strHomeTeam || '')) ||
        (e.strVenue && isVenue(e.strVenue, venue))),
    );
    if (hit) return toSportsMatch(hit, league, venue);
  }
  return null;
}

// ── Concerts (setlist.fm) ────────────────────────────────────────────

// setlist.fm allows ~2 requests/second on a standard key; space uncached calls.
let lastSetlistCall = 0;
async function setlistThrottle() {
  const wait = lastSetlistCall + 550 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastSetlistCall = Date.now();
}

async function fetchCitySetlists(city: string, date: string): Promise<any[]> {
  return cached(`setlistfm:city:${city.toLowerCase()}:${date}`, date, async () => {
    const [y, m, d] = date.split('-');
    const all: any[] = [];
    // Big cities can have several pages of shows on a Saturday; cap at 3.
    for (let page = 1; page <= 3; page++) {
      await setlistThrottle();
      const url = `${config.setlistFm.baseUrl}/search/setlists?cityName=${encodeURIComponent(city)}&date=${d}-${m}-${y}&p=${page}`;
      const res = await fetch(url, {
        headers: { 'x-api-key': config.setlistFm.apiKey, Accept: 'application/json' },
        signal: AbortSignal.timeout(10_000),
      });
      if (res.status === 404) break; // setlist.fm's "no results"
      if (!res.ok) throw new Error(`setlist.fm HTTP ${res.status}`);
      const body: any = await res.json();
      const items: any[] = body?.setlist ?? [];
      // Keep only what we need; full setlists are large.
      all.push(...items.map((s) => ({
        id: s.id,
        eventDate: s.eventDate,
        artist: s.artist?.name,
        artistMbid: s.artist?.mbid,
        tour: s.tour?.name,
        venue: s.venue?.name,
        venueId: s.venue?.id,
        city: s.venue?.city?.name,
        url: s.url,
        songCount: (s.sets?.set ?? []).reduce((n: number, set: any) => n + (set.song?.length ?? 0), 0),
      })));
      const total = Number(body?.total ?? 0);
      const perPage = Number(body?.itemsPerPage ?? 20);
      if (page * perPage >= total) break;
    }
    return all;
  });
}

/** Concerts at this venue on the given date (headliner first, by song count). */
export async function findConcerts(venue: Venue, date: string): Promise<EventMatch[]> {
  if (!config.setlistFm.apiKey) return [];
  const city = venue.city.split(',')[0].trim();
  let setlists: any[];
  try {
    setlists = await fetchCitySetlists(city, date);
  } catch (err: any) {
    logger.warn('Photo scan: setlist lookup failed', { city, date, error: err.message });
    return [];
  }
  return setlists
    .filter((s) => s.venue && isVenue(s.venue, venue))
    .sort((a, b) => b.songCount - a.songCount)
    .slice(0, MAX_CONCERTS_PER_VISIT)
    .map((s): EventMatch => ({
      kind: 'concert',
      venue: { name: venue.name, city: venue.city },
      fit: venueFit(s.venue, venue),
      externalSource: 'setlist_fm',
      externalId: String(s.id),
      title: s.artist,
      subtitle: s.tour || undefined,
      date,
      details: { artist: s.artist, artistMbid: s.artistMbid, tour: s.tour, setlistUrl: s.url, songCount: s.songCount, venueName: s.venue },
    }));
}

// ── Scan ─────────────────────────────────────────────────────────────

export async function scanPhotoPoints(points: PhotoPoint[]): Promise<{
  detections: Detection[];
  stats: {
    photos: number; atVenues: number; games: number; concerts: number; concertsEnabled: boolean;
    /** Venue visits not looked up because the scan hit config.photoScan.maxVisits. */
    skippedVisits: number;
  };
}> {
  // Group photos into visits by (nearest venue, local date), remembering every
  // venue in range so neighbouring venues get checked too.
  const visits = new Map<string, { nearest: Venue; candidates: Map<string, Venue>; points: PhotoPoint[] }>();
  for (const p of points) {
    const inRange = findVenues(p.lat, p.lng);
    if (!inRange.length) continue;
    const key = `${venueKey(inRange[0])}|${p.localDate}`;
    const visit = visits.get(key) ?? { nearest: inRange[0], candidates: new Map<string, Venue>(), points: [] as PhotoPoint[] };
    for (const v of inRange) visit.candidates.set(venueKey(v), v);
    visit.points.push(p);
    visits.set(key, visit);
  }

  // Look up the most recent visits first, and only up to the per-scan cap.
  const ordered = [...visits.values()].sort((a, b) => b.points[0].localDate.localeCompare(a.points[0].localDate));
  const toCheck = ordered.slice(0, config.photoScan.maxVisits);
  const skippedVisits = ordered.length - toCheck.length;

  const detections: Detection[] = [];
  for (const { nearest, candidates, points: pts } of toCheck) {
    const times = pts.map((p) => p.localTime).filter(Boolean).sort() as string[];
    const dates = [...new Set(pts.flatMap(candidateDates))];
    let matches: EventMatch[] = [];
    let date = pts[0].localDate;
    for (const d of dates) {
      // Candidates are nearest-first; one listing may match several of them.
      const best = new Map<string, EventMatch>();
      for (const venue of candidates.values()) {
        const [game, concerts] = await Promise.all([findGame(venue, d), findConcerts(venue, d)]);
        for (const m of [...(game ? [game] : []), ...concerts]) {
          const key = `${m.externalSource}:${m.externalId}`;
          const prev = best.get(key);
          if (!prev || (m.fit ?? 0) > (prev.fit ?? 0)) best.set(key, m);
        }
      }
      matches = [...best.values()].map(({ fit: _fit, ...m }) => m);
      if (matches.length) { date = d; break; }
    }
    const venue = matches[0]?.venue ?? { name: nearest.name, city: nearest.city };
    detections.push({ venue, date, photoCount: pts.length, firstPhotoTime: times[0], matches });
  }

  // Merge visits that describe the same outing: same event found twice (photos
  // from the car park and the seats, or after midnight), or same venue + date.
  const merged: Detection[] = [];
  for (const d of detections) {
    const ids = new Set(d.matches.map((m) => `${m.externalSource}:${m.externalId}`));
    const into = merged.find((m) =>
      m.matches.some((x) => ids.has(`${x.externalSource}:${x.externalId}`)) ||
      (m.date === d.date && venueKey(m.venue) === venueKey(d.venue)),
    );
    if (!into) { merged.push(d); continue; }
    into.photoCount += d.photoCount;
    if (d.firstPhotoTime && (!into.firstPhotoTime || d.firstPhotoTime < into.firstPhotoTime)) into.firstPhotoTime = d.firstPhotoTime;
    const have = new Set(into.matches.map((x) => `${x.externalSource}:${x.externalId}`));
    into.matches.push(...d.matches.filter((x) => !have.has(`${x.externalSource}:${x.externalId}`)));
    if (into.matches.length && !have.size) { into.venue = into.matches[0].venue; into.date = d.date; }
  }
  merged.sort((a, b) => b.date.localeCompare(a.date));

  return {
    detections: merged,
    stats: {
      photos: points.length,
      atVenues: merged.reduce((n, d) => n + d.photoCount, 0),
      games: merged.reduce((n, d) => n + d.matches.filter((m) => m.kind === 'sports').length, 0),
      concerts: merged.reduce((n, d) => n + d.matches.filter((m) => m.kind === 'concert').length, 0),
      concertsEnabled: Boolean(config.setlistFm.apiKey),
      skippedVisits,
    },
  };
}
