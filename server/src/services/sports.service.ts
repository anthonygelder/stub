// Team search, "which game was it?" and favourite teams.
//
// Teams come from the bundled venue list (every NFL, NBA, MLB, NHL and MLS
// home team), so autocomplete needs no network call. Finding the game asks
// TheSportsDB for the league's schedule that day.

import { prisma } from '../lib/prisma';
import { redis } from '../lib/redis';
import { config } from '../config';
import { logger } from '../lib/logger';
import {
  allVenues, fetchLeagueDay, toSportsMatch, teamsMatch, venueByName, venueFit, LEAGUE_IDS,
  type EventMatch, type Venue,
} from './photo-scan.service';

export interface Team {
  league: string;
  name: string;
  venue: string;
  city: string;
}

export const MAX_FAVORITES = 10;

export class SportsError extends Error {
  constructor(message: string, public statusCode: number, public code: string) { super(message); }
}

const norm = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

let teamCache: Team[] | null = null;

/** Every known team, by league then name. */
export function allTeams(): Team[] {
  if (!teamCache) {
    const seen = new Map<string, Team>();
    for (const v of allVenues()) {
      for (const t of v.teams) {
        const key = `${t.league}|${t.name}`;
        if (!seen.has(key)) seen.set(key, { league: t.league, name: t.name, venue: v.name, city: v.city.split(',')[0] });
      }
    }
    teamCache = [...seen.values()].sort((a, b) => a.league.localeCompare(b.league) || a.name.localeCompare(b.name));
  }
  return teamCache;
}

/** The known team with exactly this league and name, or null. */
export function findTeam(league: string, name: string): Team | null {
  return allTeams().find((t) => t.league === league && t.name === name) ?? null;
}

/**
 * Autocomplete. Every word typed must start a word of the team's name, city
 * or league ("chi b" finds the Chicago Bears and Chicago Blackhawks; "nfl
 * bears" works too). Nickname hits rank above city hits.
 */
export function searchTeams(query: string, limit = 8): Team[] {
  const words = norm(query).split(' ').filter(Boolean);
  if (!words.length) return [];
  const scored: { team: Team; score: number }[] = [];
  for (const team of allTeams()) {
    const nameWords = norm(team.name).split(' ');
    const cityWords = norm(team.city).split(' ');
    // "LA", "NY", "KC": initials of two-word cities (and team names) count as a word.
    const initials = [cityWords, nameWords.slice(0, -1)]
      .filter((ws) => ws.length === 2).map((ws) => ws.map((w) => w[0]).join(''));
    const hay = [...nameWords, ...cityWords, ...initials, team.league.toLowerCase()];
    if (!words.every((w) => hay.some((h) => h.startsWith(w)))) continue;
    const nickname = nameWords[nameWords.length - 1];
    let score = 0;
    const typed = words.join(' ');
    if (typed.length >= 3 && norm(team.name).startsWith(typed)) score += 3;
    if (words.some((w) => w.length >= 3 && nickname.startsWith(w))) score += 2;
    score += words.filter((w) => hay.includes(w)).length;
    scored.push({ team, score });
  }
  return scored
    .sort((a, b) => b.score - a.score || a.team.name.localeCompare(b.team.name))
    .slice(0, limit)
    .map((s) => s.team);
}

const venueOfTeam = (league: string, name: string): Venue | undefined =>
  allVenues().find((v) => v.teams.some((t) => t.league === league && teamsMatch(t.name, name)));

const nextDay = (date: string) => {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};

/**
 * The game this team played on this local date, home or away, with the
 * final score if it's been played. TheSportsDB files games by UTC date, so a
 * late West Coast game sits on the next day's list: check both.
 */
export async function findTeamGame(team: Team, date: string): Promise<EventMatch | null> {
  const leagueId = LEAGUE_IDS[team.league];
  if (!leagueId) return null;
  for (const d of [date, nextDay(date)]) {
    let events: any[];
    try {
      events = await fetchLeagueDay(leagueId, d);
    } catch (err: any) {
      logger.warn('Team game lookup failed', { league: team.league, date: d, error: err.message });
      throw new SportsError('Couldn’t reach the sports schedule. Try again in a minute.', 503, 'SCHEDULE_UNAVAILABLE');
    }
    const hit = events.find((e) =>
      (e.dateEventLocal || e.dateEvent) === date &&
      (teamsMatch(team.name, e.strHomeTeam || '') || teamsMatch(team.name, e.strAwayTeam || '')),
    );
    if (hit) return toTeamGame(hit, team.league);
  }
  return null;
}

/** A schedule entry as a game: usually at the home team's stadium; neutral sites use the listing. */
function toTeamGame(e: any, league: string): EventMatch {
  const home = venueOfTeam(league, e.strHomeTeam || '');
  let venue: Venue | undefined = home;
  if (e.strVenue && (!home || venueFit(e.strVenue, home) === 0)) {
    venue = venueByName(e.strVenue) ?? { name: e.strVenue, city: e.strCity || '', lat: 0, lng: 0, teams: [], tz: 'UTC' };
  }
  const match = toSportsMatch(e, league, venue ?? { name: '', city: '', lat: 0, lng: 0, teams: [], tz: 'UTC' });
  delete match.fit;
  return match;
}

// ── Seasons ──────────────────────────────────────────────────────────

/** Leagues whose season spans two calendar years ("2024-2025"). */
const SPLIT_SEASON = new Set(['NBA', 'NHL']);
export const FIRST_SEASON = 2000;

/** TheSportsDB's name for the season that starts in `year`. */
export function seasonKey(league: string, year: number): string {
  return SPLIT_SEASON.has(league) ? `${year}-${year + 1}` : String(year);
}

/** "2024" or "2024–25", for people. */
export function seasonLabel(league: string, year: number): string {
  return SPLIT_SEASON.has(league) ? `${year}–${String(year + 1).slice(2)}` : String(year);
}

/**
 * The season in progress (or the last one, in the off-season), as its start
 * year: NFL seasons run Sep–Feb, NBA/NHL Oct–Jun, MLB and MLS within a year.
 */
export function currentSeason(league: string, today = new Date()): number {
  const y = today.getUTCFullYear();
  const m = today.getUTCMonth() + 1;
  if (league === 'NFL') return m < 3 ? y - 1 : y;
  if (SPLIT_SEASON.has(league)) return m < 10 ? y - 1 : y;
  return m < 3 ? y - 1 : y;
}

/** TheSportsDB's public test key returns only a handful of games per season. */
export const fullSchedules = () => config.sportsDb.apiKey !== '123';

async function fetchSeason(leagueId: string, season: string, finished: boolean): Promise<any[]> {
  const key = `tsdb:season:${leagueId}:${season}`;
  try {
    const hit = await redis.get(key);
    if (hit) return JSON.parse(hit);
  } catch { /* Redis optional */ }
  const url = `${config.sportsDb.baseUrl}/${config.sportsDb.apiKey}/eventsseason.php?id=${leagueId}&s=${encodeURIComponent(season)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`TheSportsDB HTTP ${res.status}`);
  const body: any = await res.json();
  // A full MLB season is ~2,500 games: keep only what a game needs.
  const events = (body?.events ?? []).map((e: any) => ({
    idEvent: e.idEvent, strEvent: e.strEvent, strLeague: e.strLeague,
    strHomeTeam: e.strHomeTeam, strAwayTeam: e.strAwayTeam,
    intHomeScore: e.intHomeScore, intAwayScore: e.intAwayScore,
    dateEvent: e.dateEvent, dateEventLocal: e.dateEventLocal, strTime: e.strTime, strTimeLocal: e.strTimeLocal,
    strVenue: e.strVenue, strCity: e.strCity,
    strHomeTeamBadge: e.strHomeTeamBadge, strAwayTeamBadge: e.strAwayTeamBadge,
  }));
  try { await redis.setex(key, finished ? 7 * 86400 : 3600, JSON.stringify(events)); } catch { /* Redis optional */ }
  return events;
}

/** Every game the team played (or will play) in the season starting in `year`, by date. */
export async function teamSeason(team: Team, year: number): Promise<{
  season: string; label: string; games: EventMatch[]; complete: boolean;
}> {
  const leagueId = LEAGUE_IDS[team.league];
  const season = seasonKey(team.league, year);
  let events: any[];
  try {
    events = await fetchSeason(leagueId, season, year < currentSeason(team.league));
  } catch (err: any) {
    logger.warn('Season lookup failed', { league: team.league, season, error: err.message });
    throw new SportsError('Couldn’t reach the sports schedule. Try again in a minute.', 503, 'SCHEDULE_UNAVAILABLE');
  }
  const games = events
    .filter((e) => teamsMatch(team.name, e.strHomeTeam || '') || teamsMatch(team.name, e.strAwayTeam || ''))
    .map((e) => toTeamGame(e, team.league))
    .sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? ''));
  return { season, label: seasonLabel(team.league, year), games, complete: fullSchedules() };
}

// ── Favourites ───────────────────────────────────────────────────────

export type FavoriteTeam = Pick<Team, 'league' | 'name'>;

/** Saved favourites that are still known teams, in the user's order. */
export function cleanFavorites(raw: unknown): Team[] {
  if (!Array.isArray(raw)) return [];
  const out: Team[] = [];
  for (const f of raw) {
    const t = f && typeof f === 'object' ? findTeam((f as any).league, (f as any).name) : null;
    if (t && !out.includes(t)) out.push(t);
  }
  return out.slice(0, MAX_FAVORITES);
}

export async function getFavorites(userId: string): Promise<Team[]> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { favoriteTeams: true } });
  return cleanFavorites(user?.favoriteTeams);
}

export async function setFavorites(userId: string, teams: FavoriteTeam[]): Promise<Team[]> {
  const unknown = teams.filter((t) => !findTeam(t.league, t.name));
  if (unknown.length) throw new SportsError(`Unknown team: ${unknown.map((t) => t.name).join(', ')}`, 400, 'UNKNOWN_TEAM');
  const clean = cleanFavorites(teams);
  await prisma.user.update({
    where: { id: userId },
    data: { favoriteTeams: clean.map(({ league, name }) => ({ league, name })) },
  });
  return clean;
}
