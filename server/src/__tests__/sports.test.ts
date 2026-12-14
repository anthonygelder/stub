import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../app';
import { prisma } from '../lib/prisma';
import { redis } from '../lib/redis';
import { searchTeams } from '../services/sports.service';
import { computeStats } from '../services/stats.service';

const app = createApp();
let token: string;
const tsdb: Record<string, any[]> = {};
const NFL = '4391';

const game = (over: Record<string, any>) => ({
  idEvent: '9001', strLeague: 'NFL', strEvent: 'Chicago Bears vs Carolina Panthers',
  strHomeTeam: 'Chicago Bears', strAwayTeam: 'Carolina Panthers',
  dateEvent: '2024-10-06', dateEventLocal: '2024-10-06', strTimeLocal: '12:00:00',
  intHomeScore: '36', intAwayScore: '10', strVenue: 'Soldier Field', ...over,
});

beforeEach(async () => {
  await prisma.collectionStub.deleteMany();
  await prisma.collection.deleteMany();
  await prisma.corroboration.deleteMany();
  await prisma.reaction.deleteMany();
  await prisma.stub.deleteMany();
  await prisma.event.deleteMany();
  await prisma.follow.deleteMany();
  await prisma.user.deleteMany();
  const keys = await redis.keys('tsdb:*');
  if (keys.length) await redis.del(...keys);
  for (const k of Object.keys(tsdb)) delete tsdb[k];

  vi.stubGlobal('fetch', vi.fn(async (input: any) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('eventsday.php')) {
      return new Response(JSON.stringify({ events: tsdb[`${url.searchParams.get('l')}:${url.searchParams.get('d')}`] ?? null }));
    }
    throw new Error(`unexpected fetch ${url}`);
  }));

  const res = await request(app).post('/api/auth/register').send({
    email: 'fan@test.com', handle: 'teamfan', displayName: 'Team Fan', password: 'password123',
  });
  token = res.body.accessToken;
});

afterEach(() => vi.unstubAllGlobals());

describe('team search', () => {
  it('matches nicknames, cities, leagues and city initials', () => {
    expect(searchTeams('bears').map((t) => t.name)).toEqual(['Chicago Bears']);
    expect(searchTeams('chi b').map((t) => t.name)).toEqual(['Chicago Bears', 'Chicago Blackhawks', 'Chicago Bulls']);
    expect(searchTeams('nfl giants').map((t) => t.name)).toEqual(['New York Giants']);
    expect(searchTeams('kc').map((t) => t.name)).toContain('Kansas City Chiefs');
    expect(searchTeams('la').map((t) => t.name)).toContain('Los Angeles Dodgers');
    expect(searchTeams('')).toEqual([]);
  });

  it('serves autocomplete with each team’s league and home venue', async () => {
    const res = await request(app).get('/api/sports/teams?q=cubs');
    expect(res.status).toBe(200);
    expect(res.body).toEqual([{ league: 'MLB', name: 'Chicago Cubs', venue: 'Wrigley Field', city: 'Chicago' }]);
  });
});

describe('find the game', () => {
  const find = (q: string) => request(app).get(`/api/sports/game?${q}`).set('Authorization', `Bearer ${token}`);

  it('needs sign-in', async () => {
    const res = await request(app).get('/api/sports/game?league=NFL&team=Chicago%20Bears&date=2024-10-06');
    expect(res.status).toBe(401);
  });

  it('finds a home game with its venue and final score', async () => {
    tsdb[`${NFL}:2024-10-06`] = [game({})];
    const res = await find('league=NFL&team=Chicago%20Bears&date=2024-10-06');
    expect(res.status).toBe(200);
    expect(res.body.game).toMatchObject({
      externalSource: 'thesportsdb', externalId: '9001', title: 'Chicago Bears vs Carolina Panthers',
      subtitle: 'NFL · 36–10', venue: { name: 'Soldier Field', city: 'Chicago, Illinois' }, time: '12:00',
      details: { homeTeam: 'Chicago Bears', awayTeam: 'Carolina Panthers', homeScore: 36, awayScore: 10 },
    });
    expect(res.body.game.fit).toBeUndefined();
  });

  it('finds an away game at the other team’s stadium', async () => {
    tsdb[`${NFL}:2024-10-06`] = [game({})];
    const res = await find('league=NFL&team=Carolina%20Panthers&date=2024-10-06');
    expect(res.body.game.venue.name).toBe('Soldier Field');
  });

  it('finds a late game TheSportsDB files under the next UTC day', async () => {
    tsdb[`${NFL}:2024-10-07`] = [game({
      idEvent: '9002', strEvent: 'Los Angeles Rams vs Chicago Bears', strHomeTeam: 'Los Angeles Rams', strAwayTeam: 'Chicago Bears',
      dateEvent: '2024-10-07', dateEventLocal: '2024-10-06', strVenue: 'SoFi Stadium',
    })];
    const res = await find('league=NFL&team=Chicago%20Bears&date=2024-10-06');
    expect(res.body.game).toMatchObject({ externalId: '9002', date: '2024-10-06', venue: { name: 'SoFi Stadium' } });
  });

  it('uses the listed venue for a neutral-site game', async () => {
    tsdb[`${NFL}:2024-10-13`] = [game({
      idEvent: '9003', strEvent: 'Jacksonville Jaguars vs Chicago Bears', strHomeTeam: 'Jacksonville Jaguars', strAwayTeam: 'Chicago Bears',
      dateEvent: '2024-10-13', dateEventLocal: '2024-10-13', strVenue: 'Tottenham Hotspur Stadium', strCity: 'London',
    })];
    const res = await find('league=NFL&team=Chicago%20Bears&date=2024-10-13');
    expect(res.body.game.venue).toEqual({ name: 'Tottenham Hotspur Stadium', city: 'London' });
  });

  it('returns null when the team didn’t play that day', async () => {
    tsdb[`${NFL}:2024-10-06`] = [game({})];
    const res = await find('league=NFL&team=Green%20Bay%20Packers&date=2024-10-06');
    expect(res.status).toBe(200);
    expect(res.body.game).toBeNull();
  });

  it('rejects teams not in the list and bad dates', async () => {
    expect((await find('league=NFL&team=Springfield%20Atoms&date=2024-10-06')).status).toBe(400);
    expect((await find('league=NFL&team=Chicago%20Bears&date=10/06/2024')).status).toBe(400);
  });

  it('says so when the schedule can’t be reached', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('down', { status: 500 })));
    const res = await find('league=NFL&team=Chicago%20Bears&date=2024-10-06');
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('SCHEDULE_UNAVAILABLE');
  });
});

describe('favourite teams', () => {
  const put = (teams: any[]) => request(app).put('/api/sports/favorites').set('Authorization', `Bearer ${token}`).send({ teams });

  it('starts empty, saves in order and reads back', async () => {
    const empty = await request(app).get('/api/sports/favorites').set('Authorization', `Bearer ${token}`);
    expect(empty.body).toEqual([]);
    const saved = await put([{ league: 'MLB', name: 'Chicago Cubs' }, { league: 'NFL', name: 'Chicago Bears' }, { league: 'MLB', name: 'Chicago Cubs' }]);
    expect(saved.status).toBe(200);
    expect(saved.body.map((t: any) => t.name)).toEqual(['Chicago Cubs', 'Chicago Bears']);
    const read = await request(app).get('/api/sports/favorites').set('Authorization', `Bearer ${token}`);
    expect(read.body).toEqual(saved.body);
  });

  it('rejects unknown teams and more than 10', async () => {
    expect((await put([{ league: 'NFL', name: 'Springfield Atoms' }])).status).toBe(400);
    const eleven = searchTeams('nfl', 11);
    expect((await put(eleven)).status).toBe(400);
  });

  it('needs sign-in', async () => {
    expect((await request(app).put('/api/sports/favorites').send({ teams: [] })).status).toBe(401);
  });

  it('shows each favourite’s record in the owner’s stats', async () => {
    await put([{ league: 'NFL', name: 'Chicago Bears' }, { league: 'MLB', name: 'Chicago Cubs' }]);
    const user = (await prisma.user.findUnique({ where: { handle: 'teamfan' } }))!;
    const addGame = async (title: string, date: string, metadata: any) => {
      const e = await prisma.event.create({ data: { tier: 3, type: 'sports', title, eventDate: new Date(date), metadata } as any });
      await prisma.stub.create({ data: { userId: user.id, eventId: e.id, personalData: {} } });
    };
    await addGame('Panthers at Bears', '2024-10-06', { league: 'NFL', homeTeam: 'Chicago Bears', awayTeam: 'Carolina Panthers', homeScore: 36, awayScore: 10 });
    await addGame('Packers at Bears', '2024-11-17', { league: 'NFL', homeTeam: 'Chicago Bears', awayTeam: 'Green Bay Packers', homeScore: 19, awayScore: 20 });
    await addGame('Bears at Lions', '2024-11-28', {});

    const res = await request(app).get('/api/users/teamfan/stats');
    expect(res.body.favoriteTeams).toEqual([
      { league: 'NFL', name: 'Chicago Bears', count: 3, record: { wins: 1, losses: 1, ties: 0 } },
      { league: 'MLB', name: 'Chicago Cubs', count: 0, record: { wins: 0, losses: 0, ties: 0 } },
    ]);
  });

  it('doesn’t count the other league’s Giants', () => {
    const stats = computeStats([{
      type: 'sports', title: 'Dodgers at Giants', venueName: null, venueCity: null, eventDate: new Date('2024-05-01'),
      metadata: { league: 'MLB', homeTeam: 'San Francisco Giants', awayTeam: 'Los Angeles Dodgers', homeScore: 3, awayScore: 1 },
    }], [{ league: 'NFL', name: 'New York Giants' }, { league: 'MLB', name: 'San Francisco Giants' }]);
    expect(stats.favoriteTeams.map((f) => f.count)).toEqual([0, 1]);
  });
});

describe('season schedule', () => {
  const season = (q: string) => request(app).get(`/api/sports/season?${q}`).set('Authorization', `Bearer ${token}`);
  const nflSeason: Record<string, any[]> = {};

  beforeEach(() => {
    for (const k of Object.keys(nflSeason)) delete nflSeason[k];
    vi.stubGlobal('fetch', vi.fn(async (input: any) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('eventsseason.php')) {
        return new Response(JSON.stringify({ events: nflSeason[`${url.searchParams.get('id')}:${url.searchParams.get('s')}`] ?? null }));
      }
      throw new Error(`unexpected fetch ${url}`);
    }));
  });

  it('lists the team’s home and away games in date order, with scores', async () => {
    nflSeason[`${NFL}:2024`] = [
      game({ idEvent: '2', dateEvent: '2024-11-17', dateEventLocal: '2024-11-17', strEvent: 'Chicago Bears vs Green Bay Packers', strAwayTeam: 'Green Bay Packers', intHomeScore: '19', intAwayScore: '20' }),
      game({ idEvent: '3', strEvent: 'Detroit Lions vs Green Bay Packers', strHomeTeam: 'Detroit Lions', strAwayTeam: 'Green Bay Packers', strVenue: 'Ford Field' }),
      game({ idEvent: '1' }),
      game({ idEvent: '4', dateEvent: '2024-11-28', dateEventLocal: '2024-11-28', strEvent: 'Detroit Lions vs Chicago Bears', strHomeTeam: 'Detroit Lions', strAwayTeam: 'Chicago Bears', strVenue: 'Ford Field', intHomeScore: null, intAwayScore: null }),
    ];
    const res = await season('league=NFL&team=Chicago%20Bears&year=2024');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ season: '2024', label: '2024', year: 2024, firstYear: 2000, complete: false });
    expect(res.body.games.map((g: any) => [g.externalId, g.date, g.subtitle, g.venue.name])).toEqual([
      ['1', '2024-10-06', 'NFL · 36–10', 'Soldier Field'],
      ['2', '2024-11-17', 'NFL · 19–20', 'Soldier Field'],
      ['4', '2024-11-28', 'NFL', 'Ford Field'],
    ]);
  });

  it('asks for two-year seasons in the NBA and NHL', async () => {
    const res = await season('league=NBA&team=Chicago%20Bulls&year=2024');
    expect(res.body).toMatchObject({ season: '2024-2025', label: '2024–25', games: [] });
    const fetched = String((fetch as any).mock.calls[0][0]);
    expect(fetched).toContain('id=4387&s=2024-2025');
  });

  it('defaults to the current season and rejects far-future or unknown ones', async () => {
    const res = await season('league=MLB&team=Chicago%20Cubs');
    expect(res.status).toBe(200);
    expect(res.body.year).toBe(res.body.currentYear);
    expect((await season(`league=MLB&team=Chicago%20Cubs&year=${res.body.currentYear + 5}`)).status).toBe(400);
    expect((await season('league=MLB&team=Chicago%20Cubs&year=1999')).status).toBe(400);
    expect((await season('league=MLB&team=Springfield%20Isotopes&year=2024')).status).toBe(400);
  });
});

describe('current season', () => {
  it('knows when each league’s season starts', async () => {
    const { currentSeason } = await import('../services/sports.service');
    expect(currentSeason('NFL', new Date('2025-01-15'))).toBe(2024);
    expect(currentSeason('NFL', new Date('2025-09-15'))).toBe(2025);
    expect(currentSeason('NBA', new Date('2025-05-01'))).toBe(2024);
    expect(currentSeason('NBA', new Date('2025-10-25'))).toBe(2025);
    expect(currentSeason('MLB', new Date('2025-07-01'))).toBe(2025);
  });
});
