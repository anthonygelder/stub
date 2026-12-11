import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../app';
import { prisma } from '../lib/prisma';
import { redis } from '../lib/redis';
import { config } from '../config';
import { findVenues, venuesMatch, teamsMatch } from '../services/photo-scan.service';

const app = createApp();
let token: string;

// Real venue coordinates from src/data/venues.json (rounded slightly).
const SOLDIER_FIELD = { lat: 41.8623, lng: -87.6177 };
const RED_ROCKS = { lat: 39.6654, lng: -105.2057 };
const MGM_MUSIC_HALL = { lat: 42.3463, lng: -71.0952 }; // ~130 m from Fenway Park
const NOWHERE = { lat: 41.95, lng: -87.9 }; // O'Hare-ish, no venue

const tsdbDays: Record<string, any[]> = {};
const setlistDays: Record<string, any[]> = {};
const calls: string[] = [];

function mockFetch() {
  vi.stubGlobal('fetch', vi.fn(async (input: any) => {
    const url = new URL(String(input));
    calls.push(url.toString());
    if (url.hostname.includes('thesportsdb')) {
      const events = tsdbDays[`${url.searchParams.get('l')}:${url.searchParams.get('d')}`] ?? null;
      return new Response(JSON.stringify({ events }), { status: 200 });
    }
    if (url.hostname.includes('setlist.fm')) {
      const list = setlistDays[`${url.searchParams.get('cityName')}:${url.searchParams.get('date')}`];
      if (!list?.length) return new Response('{"code":404}', { status: 404 });
      return new Response(JSON.stringify({ setlist: list, total: list.length, itemsPerPage: 20, page: 1 }), { status: 200 });
    }
    throw new Error(`unexpected fetch ${url}`);
  }));
}

function setlist(id: string, artist: string, venue: string, city: string, date: string, songs = 15) {
  return {
    id, eventDate: date, url: `https://www.setlist.fm/setlist/${id}`,
    artist: { name: artist, mbid: `mbid-${id}` },
    tour: { name: `${artist} Tour` },
    venue: { id: `v-${venue}`, name: venue, city: { name: city } },
    sets: { set: [{ song: Array.from({ length: songs }, (_, i) => ({ name: `Song ${i}` })) }] },
  };
}

beforeEach(async () => {
  await prisma.collectionStub.deleteMany();
  await prisma.collection.deleteMany();
  await prisma.corroboration.deleteMany();
  await prisma.reaction.deleteMany();
  await prisma.stub.deleteMany();
  await prisma.event.deleteMany();
  await prisma.follow.deleteMany();
  await prisma.user.deleteMany();
  const keys = [...await redis.keys('tsdb:*'), ...await redis.keys('setlistfm:*')];
  if (keys.length) await redis.del(...keys);

  for (const k of Object.keys(tsdbDays)) delete tsdbDays[k];
  for (const k of Object.keys(setlistDays)) delete setlistDays[k];
  calls.length = 0;
  mockFetch();
  config.setlistFm.apiKey = 'test-setlist-key';

  const res = await request(app).post('/api/auth/register').send({
    email: 'photos@test.com', handle: 'photofan', displayName: 'Photo Fan', password: 'password123',
  });
  token = res.body.accessToken;
});

afterEach(() => {
  vi.unstubAllGlobals();
  config.setlistFm.apiKey = '';
});

const scan = (points: any[]) =>
  request(app).post('/api/import/photos/scan').set('Authorization', `Bearer ${token}`).send({ points });

describe('venue + name matching', () => {
  it('finds a stadium from a photo inside it, and nothing far away', () => {
    expect(findVenues(SOLDIER_FIELD.lat, SOLDIER_FIELD.lng)[0].name).toBe('Soldier Field');
    expect(findVenues(NOWHERE.lat, NOWHERE.lng)).toEqual([]);
  });

  it('returns every venue in range when venues are neighbours', () => {
    const names = findVenues(MGM_MUSIC_HALL.lat, MGM_MUSIC_HALL.lng).map((v) => v.name);
    expect(names[0]).toBe('MGM Music Hall at Fenway');
    expect(names).toContain('Fenway Park');
  });

  it('matches venue and team names loosely but not across different places', () => {
    expect(venuesMatch('The Forum', 'Kia Forum')).toBe(true);
    expect(venuesMatch('Red Rocks Amphitheatre', 'Red Rocks Amphitheatre')).toBe(true);
    expect(venuesMatch('United Center', 'Soldier Field')).toBe(false);
    expect(teamsMatch('Seattle Sounders', 'Seattle Sounders FC')).toBe(true);
    expect(teamsMatch('Montreal Canadiens', 'Montréal Canadiens')).toBe(true);
    expect(teamsMatch('Oakland Athletics', 'Athletics')).toBe(true);
    expect(teamsMatch('Chicago Bears', 'Chicago Bulls')).toBe(false);
  });
});

describe('POST /api/import/photos/scan', () => {
  it('requires auth and validates input', async () => {
    expect((await request(app).post('/api/import/photos/scan').send({ points: [] })).status).toBe(401);
    expect((await scan([{ lat: 999, lng: 0, localDate: '2024-10-06' }])).status).toBe(400);
    expect((await scan([{ lat: 41, lng: -87, localDate: '06/10/2024' }])).status).toBe(400);
  });

  it('finds the game at a stadium and ignores photos away from venues', async () => {
    tsdbDays['4391:2024-10-06'] = [
      { idEvent: '111', strEvent: 'Minnesota Vikings vs New York Jets', strLeague: 'NFL', strHomeTeam: 'Minnesota Vikings', strAwayTeam: 'New York Jets', dateEvent: '2024-10-06', dateEventLocal: '2024-10-06', strVenue: 'Tottenham Hotspur Stadium' },
      { idEvent: '222', strEvent: 'Chicago Bears vs Carolina Panthers', strLeague: 'NFL', strHomeTeam: 'Chicago Bears', strAwayTeam: 'Carolina Panthers', intHomeScore: '36', intAwayScore: '10', dateEvent: '2024-10-06', dateEventLocal: '2024-10-06', strTimeLocal: '12:00:00', strVenue: 'Soldier Field' },
    ];
    const res = await scan([
      { ...SOLDIER_FIELD, localDate: '2024-10-06', localTime: '12:40' },
      { ...SOLDIER_FIELD, localDate: '2024-10-06', localTime: '14:10' },
      { ...NOWHERE, localDate: '2024-10-06', localTime: '18:00' },
    ]);
    expect(res.status).toBe(200);
    expect(res.body.detections).toHaveLength(1);
    const d = res.body.detections[0];
    expect(d).toMatchObject({ venue: { name: 'Soldier Field' }, date: '2024-10-06', photoCount: 2, firstPhotoTime: '12:40' });
    expect(d.matches).toHaveLength(1);
    expect(d.matches[0]).toMatchObject({
      kind: 'sports', externalSource: 'thesportsdb', externalId: '222',
      title: 'Chicago Bears vs Carolina Panthers', subtitle: 'NFL · 36–10', time: '12:00',
    });
    expect(res.body.stats).toMatchObject({ photos: 3, atVenues: 2, games: 1, concerts: 0, concertsEnabled: true });
  });

  it('finds concerts, headliner first, at a concert venue', async () => {
    setlistDays['Morrison:14-06-2024'] = [
      setlist('s1', 'Opening Act', 'Red Rocks Amphitheatre', 'Morrison', '14-06-2024', 6),
      setlist('s2', 'Headliner', 'Red Rocks Amphitheatre', 'Morrison', '14-06-2024', 22),
      setlist('s3', 'Someone Else', 'Morrison Inn', 'Morrison', '14-06-2024', 10),
    ];
    const res = await scan([{ ...RED_ROCKS, localDate: '2024-06-14', localTime: '21:30' }]);
    expect(res.status).toBe(200);
    const titles = res.body.detections[0].matches.map((m: any) => m.title);
    expect(titles).toEqual(['Headliner', 'Opening Act']);
    expect(res.body.detections[0].matches[0]).toMatchObject({ kind: 'concert', externalSource: 'setlist_fm', externalId: 's2', subtitle: 'Headliner Tour' });
    const setlistCall = calls.find((c) => c.includes('setlist.fm'))!;
    expect(setlistCall).toContain('cityName=Morrison');
    expect(setlistCall).toContain('date=14-06-2024');
  });

  it('checks neighbouring venues: a show at MGM Music Hall next to Fenway Park', async () => {
    setlistDays['Boston:20-09-2024'] = [setlist('mgm1', 'Indie Band', 'MGM Music Hall at Fenway', 'Boston', '20-09-2024')];
    tsdbDays['4424:2024-09-20'] = []; // no Red Sox home game
    const res = await scan([{ ...MGM_MUSIC_HALL, localDate: '2024-09-20', localTime: '20:15' }]);
    expect(res.body.detections).toHaveLength(1);
    expect(res.body.detections[0].venue.name).toBe('MGM Music Hall at Fenway');
    expect(res.body.detections[0].matches.map((m: any) => m.title)).toEqual(['Indie Band']);
  });

  it('credits a Fenway Park show to Fenway Park even from a photo nearer the music hall', async () => {
    setlistDays['Boston:21-09-2024'] = [setlist('fp1', 'Stadium Act', 'Fenway Park', 'Boston', '21-09-2024')];
    tsdbDays['4424:2024-09-21'] = [];
    const res = await scan([{ ...MGM_MUSIC_HALL, localDate: '2024-09-21', localTime: '20:15' }]);
    expect(res.body.detections[0].matches).toHaveLength(1);
    expect(res.body.detections[0].matches[0]).toMatchObject({ title: 'Stadium Act', venue: { name: 'Fenway Park' } });
    expect(res.body.detections[0].matches[0].fit).toBeUndefined();
  });

  it('counts after-midnight photos toward the previous evening', async () => {
    setlistDays['Morrison:14-06-2024'] = [setlist('late1', 'Late Show', 'Red Rocks Amphitheatre', 'Morrison', '14-06-2024')];
    const res = await scan([
      { ...RED_ROCKS, localDate: '2024-06-14', localTime: '22:45' },
      { ...RED_ROCKS, localDate: '2024-06-15', localTime: '00:20' },
    ]);
    expect(res.body.detections).toHaveLength(1);
    expect(res.body.detections[0]).toMatchObject({ date: '2024-06-14', photoCount: 2 });
  });

  it('reports a venue visit even when no event is found, and skips concerts without a key', async () => {
    config.setlistFm.apiKey = '';
    const res = await scan([{ ...RED_ROCKS, localDate: '2024-06-14', localTime: '21:30' }]);
    expect(res.body.detections[0]).toMatchObject({ venue: { name: 'Red Rocks Amphitheatre' }, matches: [] });
    expect(res.body.stats.concertsEnabled).toBe(false);
    expect(calls.some((c) => c.includes('setlist.fm'))).toBe(false);
  });

  it('caches schedule lookups', async () => {
    tsdbDays['4391:2024-10-06'] = [];
    await scan([{ ...SOLDIER_FIELD, localDate: '2024-10-06', localTime: '12:40' }]);
    const first = calls.filter((c) => c.includes('thesportsdb')).length;
    await scan([{ ...SOLDIER_FIELD, localDate: '2024-10-06', localTime: '13:40' }]);
    expect(calls.filter((c) => c.includes('thesportsdb')).length).toBe(first);
  });
});

describe('importing scan results', () => {
  it('accepts source "photos" and keeps the subtitle', async () => {
    const res = await request(app).post('/api/import/batch').set('Authorization', `Bearer ${token}`).send({
      source: 'photos',
      items: [{
        type: 'concert', title: 'Headliner', subtitle: 'Headliner Tour', venueName: 'Red Rocks Amphitheatre',
        venueCity: 'Morrison', eventDate: '2024-06-14T00:00:00.000Z', externalSource: 'setlist_fm', externalId: 's2',
      }],
    });
    expect(res.status).toBe(201);
    expect(res.body.stubs[0]).toMatchObject({ importSource: 'photos', isDraft: true });
    expect(res.body.stubs[0].event).toMatchObject({ title: 'Headliner', subtitle: 'Headliner Tour', externalId: 's2' });
  });
});

describe('scan limits', () => {
  it('looks up only the most recent visits, up to the per-scan cap', async () => {
    const saved = config.photoScan.maxVisits;
    config.photoScan.maxVisits = 2;
    try {
      const res = await scan([
        { ...SOLDIER_FIELD, localDate: '2024-10-06', localTime: '12:40' },
        { ...SOLDIER_FIELD, localDate: '2024-09-08', localTime: '12:40' },
        { ...RED_ROCKS, localDate: '2024-06-14', localTime: '21:30' },
      ]);
      expect(res.status).toBe(200);
      expect(res.body.detections.map((d: any) => d.date)).toEqual(['2024-10-06', '2024-09-08']);
      expect(res.body.stats.skippedVisits).toBe(1);
      // The skipped Red Rocks visit triggered no setlist lookups.
      expect(calls.some((c) => c.includes('Morrison'))).toBe(false);
    } finally {
      config.photoScan.maxVisits = saved;
    }
  });

  it('limits how many scans one user can run per hour', async () => {
    const saved = config.photoScan.hourlyLimit;
    config.photoScan.hourlyLimit = 2;
    try {
      const point = [{ ...NOWHERE, localDate: '2024-10-06', localTime: '18:00' }];
      expect((await scan(point)).status).toBe(200);
      expect((await scan(point)).status).toBe(200);
      const third = await scan(point);
      expect(third.status).toBe(429);
      expect(third.body.error).toMatch(/too many photo scans/i);
    } finally {
      config.photoScan.hourlyLimit = saved;
    }
  });
});

describe('GET /api/import/photos/venues', () => {
  it('returns venue areas for filtering on the device', async () => {
    expect((await request(app).get('/api/import/photos/venues')).status).toBe(401);
    const res = await request(app).get('/api/import/photos/venues').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.venues.length).toBeGreaterThan(100);
    for (const v of res.body.venues) expect(Object.keys(v).sort()).toEqual(['lat', 'lng', 'radiusM', 'tz']);
    // Time zones let the iPhone app turn photo instants into local times.
    expect(res.body.venues.find((v: any) => v.lat === 41.86234)).toMatchObject({ radiusM: 600, tz: 'America/Chicago' }); // Soldier Field
    expect(res.body.venues.find((v: any) => v.lat === 33.67598)).toMatchObject({ radiusM: 1500, tz: 'America/Los_Angeles' }); // Empire Polo Club
  });
});
