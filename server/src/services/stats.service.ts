// Profile stats: venues and visit counts, plus the fun numbers.
// Computed from published stubs on each request (a profile has at most a few
// hundred); others see only public stubs.

import { prisma } from '../lib/prisma';
import { allVenues, venueByName, teamsMatch, LEAGUE_IDS } from './photo-scan.service';
import { scoreOf, teamsInTitle } from './score.service';
import { cleanFavorites, type FavoriteTeam } from './sports.service';

interface Visit {
  title: string;
  type: string;
  date: string; // YYYY-MM-DD
}

export interface VenueStat {
  name: string;
  city: string | null;
  visits: number;
  firstVisit: string;
  lastVisit: string;
  types: Record<string, number>;
  /** Map position, for venues we know. */
  lat?: number;
  lng?: number;
}

export interface Record3 { wins: number; losses: number; ties: number }

export interface ProfileStats {
  totals: { events: number; venues: number; cities: number; years: number; byType: Record<string, number> };
  venues: VenueStat[];
  byYear: { year: number; count: number }[];
  topArtists: { name: string; count: number }[];
  topTeams: { name: string; count: number; record: Record3 }[];
  /** The owner's favourite teams, each with games seen and the record in them. */
  favoriteTeams: { league: string; name: string; count: number; record: Record3 }[];
  homeTeamRecord: Record3 | null;
  pointsSeen: number;
  gamesWithScores: number;
  songsHeard: number;
  leagueProgress: { league: string; visited: number; total: number }[];
  firstEvent: (Visit & { venue: string | null }) | null;
  latestEvent: (Visit & { venue: string | null }) | null;
  busiestMonth: { month: string; count: number } | null; // month: YYYY-MM
}

const day = (d: Date) => d.toISOString().slice(0, 10);

function top<T extends { count: number }>(items: T[], n: number): T[] {
  return items.sort((a, b) => b.count - a.count).slice(0, n);
}

/** Group names that differ only in case/punctuation ("TAYLOR SWIFT", "Taylor Swift"). */
function nameKey(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/** "Bears vs Lions" names the Chicago Bears; "Fire vs Galaxy" doesn't. */
function titleNamesTeam(title: string, team: string): boolean {
  const pair = teamsInTitle(title);
  if (pair) return teamsMatch(pair.home, team) || teamsMatch(pair.away, team);
  const nickname = team.split(' ').pop()!.toLowerCase();
  return nickname.length > 3 && title.toLowerCase().includes(nickname);
}

export async function getProfileStats(handle: string, viewerId?: string): Promise<ProfileStats> {
  const owner = await prisma.user.findUnique({ where: { handle }, select: { id: true, favoriteTeams: true } });
  if (!owner) throw new Error('USER_NOT_FOUND');
  const stubs = await prisma.stub.findMany({
    where: { userId: owner.id, isDraft: false, ...(viewerId !== owner.id && { visibility: 'public' }) },
    include: { event: true },
    orderBy: { event: { eventDate: 'asc' } },
  });
  return computeStats(stubs.map((s) => s.event), cleanFavorites(owner.favoriteTeams));
}

/**
 * Is this side of a game the favourite? Stricter than teamsMatch, which pairs
 * any two "Giants": the names must agree, and so must the league if known.
 */
function isFavorite(fav: FavoriteTeam, side: string, league: unknown): boolean {
  if (typeof league === 'string' && league in LEAGUE_IDS && league !== fav.league) return false;
  const a = nameKey(fav.name);
  const b = nameKey(side);
  return a === b || (b.length > 3 && a.endsWith(` ${b}`));
}

export function computeStats(events: {
  type: string; title: string; venueName: string | null; venueCity: string | null; eventDate: Date; metadata: any;
}[], favorites: FavoriteTeam[] = []): ProfileStats {
  const byType: Record<string, number> = {};
  const venues = new Map<string, VenueStat>();
  const cities = new Set<string>();
  const years = new Map<number, number>();
  const months = new Map<string, number>();
  const artists = new Map<string, { name: string; count: number }>();
  const teams = new Map<string, { name: string; count: number; record: Record3 }>();
  const home: Record3 = { wins: 0, losses: 0, ties: 0 };
  const favStats = favorites.map((f) => ({ league: f.league, name: f.name, count: 0, record: { wins: 0, losses: 0, ties: 0 } }));
  // League -> venues where you saw a game in that league (for the stadium chase).
  const leagueVisits = new Map<string, Set<string>>();
  let pointsSeen = 0;
  let gamesWithScores = 0;
  let songsHeard = 0;

  const sorted = [...events].sort((a, b) => a.eventDate.getTime() - b.eventDate.getTime());

  for (const e of sorted) {
    const date = day(e.eventDate);
    byType[e.type] = (byType[e.type] || 0) + 1;
    const year = e.eventDate.getUTCFullYear();
    years.set(year, (years.get(year) || 0) + 1);
    months.set(date.slice(0, 7), (months.get(date.slice(0, 7)) || 0) + 1);

    // Venues: printed names vary, so known venues count under their current name.
    if (e.venueName && e.type !== 'flight') {
      const known = venueByName(e.venueName, e.venueCity);
      const name = known?.name ?? e.venueName.trim();
      const city = known ? known.city.split(',')[0] : e.venueCity?.trim() || null;
      // Only games count toward the stadium chase, not a concert in the same arena.
      if (known && e.type === 'sports') {
        // The game's league if we know it (from its score), else the league of a
        // home team named in the title, else every league that plays here.
        const saved = typeof e.metadata?.league === 'string' && e.metadata.league in LEAGUE_IDS ? [e.metadata.league] : [];
        const named = known.teams.filter((t) => titleNamesTeam(e.title, t.name)).map((t) => t.league);
        const leagues = saved.length ? saved : named.length ? named : known.teams.map((t) => t.league);
        for (const l of new Set(leagues)) {
          if (!leagueVisits.has(l)) leagueVisits.set(l, new Set());
          leagueVisits.get(l)!.add(known.name);
        }
      }
      const key = known ? `known:${known.name}` : `${nameKey(name)}|${nameKey(city ?? '')}`;
      const v: VenueStat = venues.get(key) ?? {
        name, city, visits: 0, firstVisit: date, lastVisit: date, types: {},
        ...(known && { lat: known.lat, lng: known.lng }),
      };
      v.visits++;
      v.lastVisit = date;
      v.types[e.type] = (v.types[e.type] || 0) + 1;
      venues.set(key, v);
    }
    const city = e.venueCity?.split(',')[0].trim();
    if (city && e.type !== 'flight') cities.add(nameKey(city));

    const meta = e.metadata && typeof e.metadata === 'object' ? e.metadata : {};
    if (e.type === 'concert') {
      const name = (meta.artist as string) || e.title;
      const a = artists.get(nameKey(name)) ?? { name, count: 0 };
      a.count++;
      artists.set(nameKey(name), a);
      if (typeof meta.songCount === 'number') songsHeard += meta.songCount;
    }

    if (e.type === 'sports') {
      const score = scoreOf(meta);
      const pair = score ? { home: score.homeTeam, away: score.awayTeam } : teamsInTitle(e.title);
      if (!pair) continue;
      for (const side of ['home', 'away'] as const) {
        const name = pair[side];
        const fav = favStats.find((f) => isFavorite(f, name, meta.league));
        if (fav) {
          fav.count++;
          if (score) {
            const mine = side === 'home' ? score.homeScore : score.awayScore;
            const theirs = side === 'home' ? score.awayScore : score.homeScore;
            fav.record[mine > theirs ? 'wins' : mine < theirs ? 'losses' : 'ties']++;
          }
        }
        const existing = [...teams.values()].find((t) => teamsMatch(t.name, name));
        const t = existing ?? { name, count: 0, record: { wins: 0, losses: 0, ties: 0 } };
        t.count++;
        if (!existing) teams.set(nameKey(name), t);
        if (score) {
          const mine = side === 'home' ? score.homeScore : score.awayScore;
          const theirs = side === 'home' ? score.awayScore : score.homeScore;
          if (mine > theirs) t.record.wins++;
          else if (mine < theirs) t.record.losses++;
          else t.record.ties++;
        }
      }
      if (score) {
        gamesWithScores++;
        pointsSeen += score.homeScore + score.awayScore;
        if (score.homeScore > score.awayScore) home.wins++;
        else if (score.homeScore < score.awayScore) home.losses++;
        else home.ties++;
      }
    }
  }

  // "Ballpark chasing": how many of each league's home venues you've been to.
  const leagueProgress = Object.keys(LEAGUE_IDS).map((league) => {
    const leagueVenues = allVenues().filter((v) => v.teams.some((t) => t.league === league));
    return { league, visited: leagueVenues.filter((v) => leagueVisits.get(league)?.has(v.name)).length, total: leagueVenues.length };
  }).filter((l) => l.visited > 0);

  const asVisit = (e?: typeof events[number]) => e ? {
    title: e.title, type: e.type, date: day(e.eventDate), venue: e.venueName,
  } : null;
  const [busiest] = [...months.entries()].sort((a, b) => b[1] - a[1] || b[0].localeCompare(a[0]));

  return {
    totals: { events: events.length, venues: venues.size, cities: cities.size, years: years.size, byType },
    venues: [...venues.values()].sort((a, b) => b.visits - a.visits || b.lastVisit.localeCompare(a.lastVisit)),
    byYear: [...years.entries()].sort((a, b) => a[0] - b[0]).map(([year, count]) => ({ year, count })),
    topArtists: top([...artists.values()], 5),
    topTeams: top([...teams.values()], 5),
    favoriteTeams: favStats,
    homeTeamRecord: gamesWithScores ? home : null,
    pointsSeen,
    gamesWithScores,
    songsHeard,
    leagueProgress,
    firstEvent: asVisit(sorted[0]),
    latestEvent: asVisit(sorted[sorted.length - 1]),
    busiestMonth: busiest && busiest[1] > 1 ? { month: busiest[0], count: busiest[1] } : null,
  };
}
