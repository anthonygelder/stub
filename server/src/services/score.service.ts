// Final scores for sports stubs.
//
// Games found by the photo or ticket scan arrive with scores in event.metadata.
// Others don't: a game scanned before it ended, or one added by hand. When a
// profile loads, we fill those in from TheSportsDB (by id when we have one,
// otherwise by the venue's home schedule for that date) and save them on the
// event, so each game is looked up once.

import type { Event } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { redis } from '../lib/redis';
import { logger } from '../lib/logger';
import { findGame, lookupGame, teamsMatch, venueByName } from './photo-scan.service';

export interface Score {
  league?: string;
  homeTeam: string;
  awayTeam: string;
  homeScore: number;
  awayScore: number;
}

const MAX_LOOKUPS = 10; // per request; the rest fill in on later loads
const WAIT_MS = 3_000; // don't hold a profile load longer than this
const MISS_TTL = 86_400; // retry games we couldn't score once a day

export function scoreOf(meta: any): Score | null {
  if (!meta || typeof meta !== 'object') return null;
  const { homeTeam, awayTeam, homeScore, awayScore } = meta;
  if (!homeTeam || !awayTeam || typeof homeScore !== 'number' || typeof awayScore !== 'number') return null;
  return { league: meta.league, homeTeam, awayTeam, homeScore, awayScore };
}

/** "Away at Home" / "Home vs Away" titles -> both team names. */
export function teamsInTitle(title: string): { home: string; away: string } | null {
  // "Game at Soldier Field" is the photo scan's placeholder, not a matchup.
  if (/^(game|show|event) at /i.test(title)) return null;
  const at = title.match(/^(.+?)\s+(?:at|@)\s+(.+)$/i);
  if (at) return { away: at[1].trim(), home: at[2].trim() };
  const vs = title.match(/^(.+?)\s+(?:vs\.?|v\.?)\s+(.+)$/i);
  if (vs) return { home: vs[1].trim(), away: vs[2].trim() };
  return null;
}

/** Finished, so worth asking for a score: any day before today (UTC). */
function isPast(event: Event): boolean {
  return event.eventDate.toISOString().slice(0, 10) < new Date().toISOString().slice(0, 10);
}

async function findScore(event: Event): Promise<Score | null> {
  if (event.externalSource === 'thesportsdb' && event.externalId) {
    const game = await lookupGame(event.externalId);
    return game ? scoreOf(game) : null;
  }
  const venue = event.venueName ? venueByName(event.venueName, event.venueCity) : null;
  if (!venue) return null;
  const game = await findGame(venue, event.eventDate.toISOString().slice(0, 10));
  if (!game) return null;
  // A hand-typed title must name one of the teams; "Game at Soldier Field" (from
  // the photo scan, when the game wasn't found) names none, so any home game fits.
  const named = teamsInTitle(event.title);
  if (named && ![named.home, named.away].some((t) => teamsMatch(t, game.details.homeTeam) || teamsMatch(t, game.details.awayTeam))) {
    return null;
  }
  if (!named && !/^(game|event) at /i.test(event.title)) {
    const lower = event.title.toLowerCase();
    const nick = (t: string) => t.split(' ').pop()!.toLowerCase();
    if (!lower.includes(nick(game.details.homeTeam)) && !lower.includes(nick(game.details.awayTeam))) return null;
  }
  return scoreOf(game.details);
}

async function fill(events: Event[]): Promise<void> {
  await Promise.all(events.map(async (event) => {
    const missKey = `score:miss:${event.id}`;
    try {
      if (await redis.get(missKey)) return;
    } catch { /* Redis optional */ }
    let score: Score | null = null;
    try {
      score = await findScore(event);
    } catch (err: any) {
      logger.warn('Score lookup failed', { eventId: event.id, error: err.message });
    }
    if (!score) {
      try { await redis.setex(missKey, MISS_TTL, '1'); } catch { /* Redis optional */ }
      return;
    }
    const metadata = { ...((event.metadata as any) || {}), ...score };
    const subtitle = event.subtitle || [score.league, `${score.homeScore}–${score.awayScore}`].filter(Boolean).join(' · ');
    await prisma.event.update({ where: { id: event.id }, data: { metadata, subtitle } });
    // Callers hold these objects; update them so this response has the score too.
    event.metadata = metadata;
    event.subtitle = subtitle;
  }));
}

/**
 * Adds missing final scores to the sports events among these stubs. Waits at
 * most a few seconds; lookups still running finish in the background and show
 * on the next load.
 */
export async function fillMissingScores(stubs: { event: Event }[]): Promise<void> {
  const seen = new Set<string>();
  const todo = stubs
    .map((s) => s.event)
    .filter((e) => e.type === 'sports' && !scoreOf(e.metadata) && isPast(e) && !seen.has(e.id) && seen.add(e.id))
    .slice(0, MAX_LOOKUPS);
  if (!todo.length) return;
  const work = fill(todo).catch((err) => logger.warn('Score fill failed', { error: err.message }));
  await Promise.race([work, new Promise((r) => setTimeout(r, WAIT_MS))]);
}
