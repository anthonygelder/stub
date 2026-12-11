import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../app';
import { prisma } from '../lib/prisma';
import { redis } from '../lib/redis';
import { config } from '../config';
import { venueByName } from '../services/photo-scan.service';
import { seatLabel } from '../services/ticket-scan.service';
import type { TicketReading } from '../lib/ticket-reader';

// Claude is mocked: these tests cover what we do with a reading, not the model.
const readTicket = vi.fn();
vi.mock('../lib/ticket-reader', async (orig) => ({
  ...(await orig<typeof import('../lib/ticket-reader')>()),
  readTicket: (...args: any[]) => readTicket(...args),
}));

const app = createApp();
let token: string;

// Smallest valid JPEG header bytes; the route checks magic bytes only.
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46]).toString('base64');

const tsdbDays: Record<string, any[]> = {};
const setlistDays: Record<string, any[]> = {};

function reading(over: Partial<TicketReading>): TicketReading {
  return {
    isTicket: true, type: 'custom', title: null, performer: null, tourName: null,
    homeTeam: null, awayTeam: null, venueName: null, venueCity: null,
    date: null, dateCertain: true, time: null, section: null, row: null, seat: null,
    ...over,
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

  vi.stubGlobal('fetch', vi.fn(async (input: any) => {
    const url = new URL(String(input));
    if (url.hostname.includes('thesportsdb')) {
      return new Response(JSON.stringify({ events: tsdbDays[`${url.searchParams.get('l')}:${url.searchParams.get('d')}`] ?? null }));
    }
    if (url.hostname.includes('setlist.fm')) {
      const list = setlistDays[`${url.searchParams.get('cityName')}:${url.searchParams.get('date')}`];
      if (!list?.length) return new Response('{}', { status: 404 });
      return new Response(JSON.stringify({ setlist: list, total: list.length, itemsPerPage: 20 }));
    }
    throw new Error(`unexpected fetch ${url}`);
  }));
  readTicket.mockReset();
  config.ticketScan.anthropicApiKey = 'test-key';
  config.setlistFm.apiKey = 'test-setlist-key';

  const res = await request(app).post('/api/auth/register').send({
    email: 'tickets@test.com', handle: 'ticketfan', displayName: 'Ticket Fan', password: 'password123',
  });
  token = res.body.accessToken;
});

afterEach(() => {
  vi.unstubAllGlobals();
  config.ticketScan.anthropicApiKey = '';
  config.setlistFm.apiKey = '';
});

const scan = (image: unknown = JPEG) =>
  request(app).post('/api/import/ticket/scan').set('Authorization', `Bearer ${token}`).send({ image });

describe('venueByName', () => {
  it('finds venues by printed name, alias, or distinctive word plus city', () => {
    expect(venueByName('SOLDIER FIELD')?.name).toBe('Soldier Field');
    expect(venueByName('Red Rocks Amphitheatre', 'Morrison, CO')?.name).toBe('Red Rocks Amphitheatre');
    expect(venueByName('Fenway Park', 'Boston')?.name).toBe('Fenway Park');
  });

  it('needs the city to agree when only a word matches', () => {
    expect(venueByName('Soldier Field Lot C', 'Springfield')).toBeNull();
    expect(venueByName('Somewhere Unknown Hall')).toBeNull();
  });
});

describe('seatLabel', () => {
  it('joins printed seat parts', () => {
    expect(seatLabel({ section: '104', row: 'J', seat: '7' })).toBe('Section 104, Row J, Seat 7');
    expect(seatLabel({ section: 'GA', row: null, seat: ' ' })).toBe('Section GA');
    expect(seatLabel({ section: null, row: null, seat: null })).toBeUndefined();
  });
});

describe('POST /api/import/ticket/scan', () => {
  it('requires auth and a real image', async () => {
    expect((await request(app).post('/api/import/ticket/scan').send({ image: JPEG })).status).toBe(401);
    expect((await scan('')).status).toBe(400);
    expect((await scan(Buffer.from('not an image').toString('base64'))).status).toBe(400);
    expect(readTicket).not.toHaveBeenCalled();
  });

  it('says so when the server has no Anthropic key', async () => {
    config.ticketScan.anthropicApiKey = '';
    const status = await request(app).get('/api/import/ticket/status').set('Authorization', `Bearer ${token}`);
    expect(status.body).toEqual({ enabled: false });
  });

  it('confirms a game against the schedule and keeps the seat', async () => {
    tsdbDays['4391:2024-10-06'] = [
      { idEvent: '222', strEvent: 'Chicago Bears vs Carolina Panthers', strLeague: 'NFL', strHomeTeam: 'Chicago Bears', strAwayTeam: 'Carolina Panthers', intHomeScore: '36', intAwayScore: '10', dateEvent: '2024-10-06', dateEventLocal: '2024-10-06', strTimeLocal: '12:00:00', strVenue: 'Soldier Field' },
    ];
    readTicket.mockResolvedValue(reading({
      type: 'sports', title: 'Panthers at Bears', homeTeam: 'Chicago Bears', awayTeam: 'Carolina Panthers',
      venueName: 'Soldier Field', venueCity: 'Chicago, IL', date: '2024-10-06', time: '12:00',
      section: '122', row: '8', seat: '14',
    }));

    const res = await scan();
    expect(res.status).toBe(200);
    expect(res.body.confirmed).toBe(true);
    expect(res.body.draft).toMatchObject({
      type: 'sports', title: 'Chicago Bears vs Carolina Panthers', subtitle: 'NFL · 36–10',
      venueName: 'Soldier Field', venueCity: 'Chicago', date: '2024-10-06', eventTime: '12:00',
      seat: 'Section 122, Row 8, Seat 14', externalSource: 'thesportsdb', externalId: '222',
    });
    expect(readTicket.mock.calls[0][0].contentType).toBe('image/jpeg');
  });

  it('does not take the schedule game when the printed teams disagree', async () => {
    tsdbDays['4391:2024-10-06'] = [
      { idEvent: '222', strEvent: 'Chicago Bears vs Carolina Panthers', strLeague: 'NFL', strHomeTeam: 'Chicago Bears', strAwayTeam: 'Carolina Panthers', dateEvent: '2024-10-06', dateEventLocal: '2024-10-06', strVenue: 'Soldier Field' },
    ];
    readTicket.mockResolvedValue(reading({
      type: 'sports', title: 'Chicago Fire vs Inter Miami', homeTeam: 'Chicago Fire', awayTeam: 'Inter Miami',
      venueName: 'Soldier Field', date: '2024-10-06',
    }));
    const res = await scan();
    expect(res.body.confirmed).toBe(false);
    expect(res.body.draft.title).toBe('Chicago Fire vs Inter Miami');
    expect(res.body.draft.externalId).toBeUndefined();
  });

  it('confirms a concert by the printed performer', async () => {
    const set = (id: string, artist: string, songs: number) => ({
      id, url: `https://setlist.fm/${id}`, artist: { name: artist }, tour: { name: `${artist} Tour` },
      venue: { name: 'Red Rocks Amphitheatre', city: { name: 'Morrison' } },
      sets: { set: [{ song: Array.from({ length: songs }, () => ({ name: 's' })) }] },
    });
    setlistDays['Morrison:10-08-2024'] = [set('a1', 'Big Headliner', 20), set('b2', 'The Opener', 8)];
    readTicket.mockResolvedValue(reading({
      type: 'concert', performer: 'THE OPENER', venueName: 'Red Rocks', venueCity: 'Morrison, CO', date: '2024-08-10',
    }));
    const res = await scan();
    expect(res.body.confirmed).toBe(true);
    expect(res.body.draft).toMatchObject({ title: 'The Opener', externalSource: 'setlist_fm', externalId: 'b2' });
  });

  it('skips the lookup when the date was guessed, and flags it', async () => {
    readTicket.mockResolvedValue(reading({
      type: 'concert', performer: 'Someone', venueName: 'Red Rocks Amphitheatre', date: '2019-06-01', dateCertain: false,
    }));
    const res = await scan();
    expect(fetch).not.toHaveBeenCalled();
    expect(res.body.confirmed).toBe(false);
    expect(res.body.draft).toMatchObject({ title: 'Someone', date: '2019-06-01', metadata: { dateGuessed: true } });
  });

  it('keeps unknown venues as printed and drops malformed dates', async () => {
    readTicket.mockResolvedValue(reading({
      type: 'comedy', performer: 'A Comic', venueName: 'The Tiny Room', venueCity: 'Austin, TX', date: 'June 1',
    }));
    const res = await scan();
    expect(res.body.draft).toMatchObject({ type: 'comedy', title: 'A Comic', venueName: 'The Tiny Room', venueCity: 'Austin' });
    expect(res.body.draft.date).toBeUndefined();
  });

  it('returns no draft for photos that are not tickets', async () => {
    readTicket.mockResolvedValue(reading({ isTicket: false }));
    const res = await scan();
    expect(res.body).toMatchObject({ isTicket: false, draft: null });
  });

  it('imports the draft through the batch endpoint with source "ticket"', async () => {
    const res = await request(app).post('/api/import/batch').set('Authorization', `Bearer ${token}`).send({
      source: 'ticket',
      items: [{ type: 'comedy', title: 'A Comic', venueName: 'The Tiny Room', eventDate: '2024-06-01T00:00:00.000Z', personalData: { seat: 'Row B' } }],
    });
    expect(res.status).toBe(201);
    expect(res.body.stubs[0]).toMatchObject({ importSource: 'ticket', isDraft: true, personalData: { seat: 'Row B' } });
  });
});
