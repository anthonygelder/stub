import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../app';
import { prisma } from '../lib/prisma';
import { redis } from '../lib/redis';
import { computeStats } from '../services/stats.service';
import { teamsInTitle, scoreOf } from '../services/score.service';

const app = createApp();
let token: string;
let userId: string;
const tsdb: Record<string, any> = {};

beforeEach(async () => {
  await prisma.collectionStub.deleteMany();
  await prisma.collection.deleteMany();
  await prisma.corroboration.deleteMany();
  await prisma.reaction.deleteMany();
  await prisma.stub.deleteMany();
  await prisma.event.deleteMany();
  await prisma.follow.deleteMany();
  await prisma.user.deleteMany();
  const keys = [...await redis.keys('tsdb:*'), ...await redis.keys('score:*')];
  if (keys.length) await redis.del(...keys);
  for (const k of Object.keys(tsdb)) delete tsdb[k];

  vi.stubGlobal('fetch', vi.fn(async (input: any) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('lookupevent.php')) return new Response(JSON.stringify({ events: tsdb[`id:${url.searchParams.get('id')}`] ?? null }));
    if (url.pathname.endsWith('eventsday.php')) return new Response(JSON.stringify({ events: tsdb[`${url.searchParams.get('l')}:${url.searchParams.get('d')}`] ?? null }));
    throw new Error(`unexpected fetch ${url}`);
  }));

  const res = await request(app).post('/api/auth/register').send({
    email: 'stats@test.com', handle: 'statsfan', displayName: 'Stats Fan', password: 'password123',
  });
  token = res.body.accessToken;
  userId = (await prisma.user.findUnique({ where: { handle: 'statsfan' } }))!.id;
});

afterEach(() => vi.unstubAllGlobals());

async function addStub(event: Record<string, any>, stub: Record<string, any> = {}) {
  const e = await prisma.event.create({ data: { tier: 3, metadata: {}, ...event } as any });
  return prisma.stub.create({ data: { userId, eventId: e.id, personalData: {}, ...stub } });
}

const ev = (over: Record<string, any>) => ({
  type: 'concert', title: 'Show', venueName: null, venueCity: null, eventDate: new Date('2024-01-01'), metadata: {}, ...over,
});

describe('helpers', () => {
  it('reads both teams from common title shapes', () => {
    expect(teamsInTitle('Carolina Panthers at Chicago Bears')).toEqual({ away: 'Carolina Panthers', home: 'Chicago Bears' });
    expect(teamsInTitle('Chicago Bears vs. Carolina Panthers')).toEqual({ home: 'Chicago Bears', away: 'Carolina Panthers' });
    expect(teamsInTitle('Cubs @ Cardinals')).toEqual({ away: 'Cubs', home: 'Cardinals' });
    expect(teamsInTitle('Game at Soldier Field')).toBeNull();
    expect(teamsInTitle('Taylor Swift')).toBeNull();
  });

  it('only treats complete numeric scores as a score', () => {
    expect(scoreOf({ homeTeam: 'A', awayTeam: 'B', homeScore: 3, awayScore: 0 })).toMatchObject({ homeScore: 3 });
    expect(scoreOf({ homeTeam: 'A', awayTeam: 'B', homeScore: null, awayScore: 0 })).toBeNull();
    expect(scoreOf(null)).toBeNull();
  });
});

describe('computeStats', () => {
  it('counts venue visits under one name, with first and last visit', () => {
    const s = computeStats([
      ev({ title: 'Band A', venueName: 'Red Rocks Amphitheatre', venueCity: 'Morrison', eventDate: new Date('2022-06-01') }),
      ev({ title: 'Band B', venueName: 'RED ROCKS', venueCity: 'Morrison, CO', eventDate: new Date('2024-07-04') }),
      ev({ type: 'sports', title: 'Bears vs Packers', venueName: 'Soldier Field', venueCity: 'Chicago', eventDate: new Date('2023-09-10') }),
      ev({ type: 'comedy', title: 'Comic', venueName: 'The Tiny Room', venueCity: 'Austin', eventDate: new Date('2023-02-02') }),
      ev({ type: 'comedy', title: 'Comic 2', venueName: 'the tiny room', venueCity: 'Austin', eventDate: new Date('2023-03-02') }),
      ev({ type: 'flight', title: 'ORD → LHR', venueName: 'United', venueCity: 'London', eventDate: new Date('2023-05-01') }),
    ]);
    expect(s.totals).toMatchObject({ events: 6, venues: 3, cities: 3, years: 3 });
    expect(s.venues[0]).toMatchObject({ name: 'Red Rocks Amphitheatre', visits: 2, firstVisit: '2022-06-01', lastVisit: '2024-07-04' });
    expect(s.venues[1]).toMatchObject({ name: 'The Tiny Room', visits: 2 });
    // Known venues carry a map position; others don't.
    expect(s.venues[0].lat).toBeCloseTo(39.66, 1);
    expect(s.venues[0].lng).toBeCloseTo(-105.2, 1);
    expect(s.venues[1].lat).toBeUndefined();
    expect(s.venues.find((v) => v.name === 'United')).toBeUndefined();
    expect(s.firstEvent).toMatchObject({ title: 'Band A', date: '2022-06-01' });
    expect(s.latestEvent).toMatchObject({ title: 'Band B' });
    expect(s.byYear).toEqual([{ year: 2022, count: 1 }, { year: 2023, count: 4 }, { year: 2024, count: 1 }]);
    expect(s.busiestMonth).toBeNull();
  });

  it('tallies teams, records, points, artists, songs and league progress', () => {
    const game = (home: string, away: string, hs: number | null, as: number | null, venueName: string, date: string) => ev({
      type: 'sports', title: `${home} vs ${away}`, venueName, eventDate: new Date(date),
      metadata: hs === null ? {} : { league: 'NFL', homeTeam: home, awayTeam: away, homeScore: hs, awayScore: as },
    });
    const s = computeStats([
      game('Chicago Bears', 'Carolina Panthers', 36, 10, 'Soldier Field', '2024-10-06'),
      game('Chicago Bears', 'Green Bay Packers', 17, 24, 'Soldier Field', '2024-11-17'),
      game('Green Bay Packers', 'Chicago Bears', 20, 20, 'Lambeau Field', '2024-12-29'),
      game('Chicago Bears', 'Detroit Lions', null, null, 'Soldier Field', '2024-11-28'),
      ev({ title: 'Taylor Swift', eventDate: new Date('2023-03-17'), metadata: { artist: 'Taylor Swift', songCount: 45 } }),
      ev({ title: 'TAYLOR SWIFT', eventDate: new Date('2023-08-05'), metadata: { songCount: 44 } }),
      ev({ title: 'Opener', eventDate: new Date('2022-05-01') }),
    ]);
    expect(s.topTeams[0]).toEqual({ name: 'Chicago Bears', count: 4, record: { wins: 1, losses: 1, ties: 1 } });
    expect(s.topTeams[1]).toMatchObject({ name: 'Green Bay Packers', count: 2, record: { wins: 1, losses: 0, ties: 1 } });
    expect(s.homeTeamRecord).toEqual({ wins: 1, losses: 1, ties: 1 });
    expect(s.gamesWithScores).toBe(3);
    expect(s.pointsSeen).toBe(36 + 10 + 17 + 24 + 20 + 20);
    expect(s.topArtists[0]).toEqual({ name: 'Taylor Swift', count: 2 });
    expect(s.songsHeard).toBe(89);
    const nfl = s.leagueProgress.find((l) => l.league === 'NFL')!;
    expect(nfl.visited).toBe(2);
    expect(nfl.total).toBeGreaterThanOrEqual(30);
    expect(s.busiestMonth).toEqual({ month: '2024-11', count: 2 });
    // A concert at an NBA arena doesn't count toward the NBA.
    const concertOnly = computeStats([ev({ title: 'Billy Joel', venueName: 'Madison Square Garden', venueCity: 'New York' })]);
    expect(concertOnly.leagueProgress).toEqual([]);
    // The Bears games (league NFL) don't count toward the MLS, though the Fire play there too.
    expect(s.leagueProgress.map((l) => l.league)).toEqual(['NFL']);
  });

  it('handles an empty profile', () => {
    const s = computeStats([]);
    expect(s.totals.events).toBe(0);
    expect(s.homeTeamRecord).toBeNull();
    expect(s.firstEvent).toBeNull();
  });
});

describe('GET /api/users/:handle/stats', () => {
  it('leaves out drafts, and private stubs for other viewers', async () => {
    await addStub({ type: 'concert', title: 'Public Show', venueName: 'Red Rocks Amphitheatre', eventDate: new Date('2024-06-01') });
    await addStub({ type: 'concert', title: 'Private Show', venueName: 'Red Rocks Amphitheatre', eventDate: new Date('2024-06-02') }, { visibility: 'private' });
    await addStub({ type: 'concert', title: 'Draft Show', venueName: 'Somewhere', eventDate: new Date('2024-06-03') }, { isDraft: true });

    const mine = await request(app).get('/api/users/statsfan/stats').set('Authorization', `Bearer ${token}`);
    expect(mine.status).toBe(200);
    expect(mine.body.totals.events).toBe(2);
    expect(mine.body.venues).toEqual([expect.objectContaining({ name: 'Red Rocks Amphitheatre', visits: 2 })]);

    const theirs = await request(app).get('/api/users/statsfan/stats');
    expect(theirs.body.totals.events).toBe(1);
    expect((await request(app).get('/api/users/nobody/stats')).status).toBe(404);
  });
});

describe('score backfill', () => {
  it('fills a missing score by game id and saves it on the event', async () => {
    tsdb['id:222'] = [{ idEvent: '222', strEvent: 'Chicago Bears vs Carolina Panthers', strLeague: 'NFL', strHomeTeam: 'Chicago Bears', strAwayTeam: 'Carolina Panthers', intHomeScore: '36', intAwayScore: '10', dateEvent: '2024-10-06' }];
    await addStub({ type: 'sports', title: 'Chicago Bears vs Carolina Panthers', eventDate: new Date('2024-10-06'), externalSource: 'thesportsdb', externalId: '222' });

    const res = await request(app).get('/api/stubs').set('Authorization', `Bearer ${token}`);
    expect(res.body[0].event.metadata).toMatchObject({ homeScore: 36, awayScore: 10, homeTeam: 'Chicago Bears' });
    expect(res.body[0].event.subtitle).toBe('NFL · 36–10');
    const saved = await prisma.event.findFirst({ where: { externalId: '222' } });
    expect(saved!.metadata).toMatchObject({ homeScore: 36 });

    // Saved, so the next load doesn't ask again.
    (fetch as any).mockClear();
    await request(app).get('/api/stubs').set('Authorization', `Bearer ${token}`);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('finds a hand-added game by venue and date when a team name agrees', async () => {
    tsdb['4391:2024-10-06'] = [{ idEvent: '222', strEvent: 'Chicago Bears vs Carolina Panthers', strLeague: 'NFL', strHomeTeam: 'Chicago Bears', strAwayTeam: 'Carolina Panthers', intHomeScore: '36', intAwayScore: '10', dateEvent: '2024-10-06', dateEventLocal: '2024-10-06' }];
    await addStub({ type: 'sports', title: 'Panthers at Bears', venueName: 'Soldier Field', venueCity: 'Chicago', eventDate: new Date('2024-10-06') });
    await addStub({ type: 'sports', title: 'Fire vs Galaxy', venueName: 'Soldier Field', venueCity: 'Chicago', eventDate: new Date('2024-10-06') });

    const res = await request(app).get('/api/users/statsfan/stubs');
    const byTitle = Object.fromEntries(res.body.map((s: any) => [s.event.title, s.event.metadata]));
    expect(byTitle['Panthers at Bears']).toMatchObject({ homeScore: 36, awayScore: 10 });
    expect(byTitle['Fire vs Galaxy'].homeScore).toBeUndefined();
  });

  it('skips games without a final score yet and today’s games', async () => {
    tsdb['id:333'] = [{ idEvent: '333', strEvent: 'A vs B', strHomeTeam: 'A', strAwayTeam: 'B', intHomeScore: null, intAwayScore: null }];
    await addStub({ type: 'sports', title: 'A vs B', eventDate: new Date('2024-10-06'), externalSource: 'thesportsdb', externalId: '333' });
    await addStub({ type: 'sports', title: 'C vs D', eventDate: new Date(), externalSource: 'thesportsdb', externalId: '444' });

    const res = await request(app).get('/api/stubs').set('Authorization', `Bearer ${token}`);
    expect(res.body.every((s: any) => s.event.metadata.homeScore === undefined)).toBe(true);
    const asked = (fetch as any).mock.calls.map((c: any[]) => String(c[0]));
    expect(asked.some((u: string) => u.includes('id=444'))).toBe(false);
  });
});
