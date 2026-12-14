import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/client';
import { useAuth } from '../store/auth';
import { shortScore, scoreOf } from '../lib/score';
import { TeamPicker, TeamChip, type Team } from './TeamPicker';

/** A game as GET /sports/game returns it. */
export interface FoundGame {
  externalSource: string;
  externalId: string;
  title: string;
  subtitle?: string;
  date: string;
  time?: string;
  venue: { name: string; city: string };
  details: Record<string, any>;
}

type Lookup =
  | { state: 'idle' }
  | { state: 'looking' }
  | { state: 'found'; game: FoundGame }
  | { state: 'none' }
  | { state: 'error'; message: string };

export const formatTime = (t?: string) => {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  if (Number.isNaN(h)) return '';
  return `${h % 12 || 12}:${String(m || 0).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};

export function useFavoriteTeams() {
  const { isAuthenticated } = useAuth();
  return useQuery<Team[]>({
    queryKey: ['favoriteTeams'],
    queryFn: async () => (await api.get('/sports/favorites')).data,
    enabled: isAuthenticated,
    staleTime: 5 * 60_000,
  });
}

/**
 * "Which game?" for a sports stub: pick a team (favourites are one tap) and
 * the date, and we look up the game, its stadium and final score.
 * `onFound` gets the game, or null when there's no match or the pick changes.
 */
export function GameFinder({ date, onDateChange, onFound }: {
  date: string;
  onDateChange: (date: string) => void;
  onFound: (game: FoundGame | null) => void;
}) {
  const [team, setTeam] = useState<Team | null>(null);
  const [mode, setMode] = useState<'season' | 'date'>('season');
  const [lookup, setLookup] = useState<Lookup>({ state: 'idle' });
  const { data: favorites = [] } = useFavoriteTeams();

  const chooseTeam = (t: Team | null) => {
    setTeam(t);
    setLookup({ state: 'idle' });
    onFound(null);
  };

  // Picked from the season list: the date comes from the game.
  const pickFromSeason = (game: FoundGame | null) => {
    setLookup(game ? { state: 'found', game } : { state: 'idle' });
    onFound(game);
    if (game) onDateChange(game.date);
  };

  useEffect(() => {
    if (mode !== 'date') return;
    if (!team || !date) { setLookup({ state: 'idle' }); onFound(null); return; }
    let cancelled = false;
    setLookup({ state: 'looking' });
    onFound(null);
    api.get<{ game: FoundGame | null }>('/sports/game', { params: { league: team.league, team: team.name, date } })
      .then(({ data }) => {
        if (cancelled) return;
        setLookup(data.game ? { state: 'found', game: data.game } : { state: 'none' });
        onFound(data.game);
      })
      .catch((err) => {
        if (cancelled) return;
        setLookup({ state: 'error', message: err.response?.data?.error || 'Couldn’t look up the game. You can still fill it in below.' });
      });
    return () => { cancelled = true; };
    // onFound is the parent's setter; re-running on its identity would loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [team?.league, team?.name, date, mode]);

  return (
    <section aria-labelledby="game-finder-heading" className="card space-y-3">
      <div>
        <h2 id="game-finder-heading" className="font-semibold">Find your game</h2>
        <p className="text-xs text-gray-500">Pick a team, then the game. We’ll fill in the matchup, stadium and final score.</p>
      </div>

      {favorites.length > 0 && !team && (
        <div>
          <p className="text-xs text-gray-400 mb-1.5">Your teams</p>
          <div className="flex flex-wrap gap-2">
            {favorites.map((f) => (
              <TeamChip key={`${f.league}-${f.name}`} team={f} onClick={() => chooseTeam(f)} />
            ))}
          </div>
        </div>
      )}

      {team ? (
        <div>
          <p className="block text-sm text-gray-400 mb-1">Team</p>
          <div className="flex items-center gap-2">
            <TeamChip team={team} selected onClick={() => chooseTeam(null)} />
            <button type="button" className="text-xs text-gray-400 underline" onClick={() => chooseTeam(null)}>Change</button>
          </div>
        </div>
      ) : (
        <TeamPicker onSelect={chooseTeam} label="Team" />
      )}

      <div role="group" aria-label="Find the game by" className="inline-flex rounded-lg border border-stub-border p-0.5 text-xs">
        {([['season', 'Pick from the season'], ['date', 'I know the date']] as const).map(([m, text]) => (
          <button key={m} type="button" aria-pressed={mode === m}
            onClick={() => { setMode(m); if (m === 'season') pickFromSeason(null); }}
            className={`px-3 py-1.5 rounded-md ${mode === m ? 'bg-white/10 text-white' : 'text-gray-400'}`}>
            {text}
          </button>
        ))}
      </div>

      {mode === 'date' ? (
        <div>
          <label htmlFor="game-date" className="block text-sm text-gray-400 mb-1">Date *</label>
          <input id="game-date" type="date" className="input-field" value={date}
            onChange={(e) => onDateChange(e.target.value)} required aria-label="Date" />
        </div>
      ) : team ? (
        <SeasonGames key={`${team.league}-${team.name}`} team={team}
          picked={lookup.state === 'found' ? lookup.game : null} onPick={pickFromSeason} />
      ) : (
        <p className="text-sm text-gray-500">Pick a team to see its schedule.</p>
      )}

      <div aria-live="polite">
        {lookup.state === 'looking' && <p className="text-sm text-gray-400">Looking up the {team?.name} schedule…</p>}
        {lookup.state === 'none' && (
          <p className="text-sm text-gray-400">
            No {team?.name} game on that date. Check the date, or fill in the details below.
          </p>
        )}
        {lookup.state === 'error' && <p className="text-sm text-stub-red">{lookup.message}</p>}
        {lookup.state === 'found' && (
          <>
            <GameSummary game={lookup.game} />
            {mode === 'season' && (
              <button type="button" className="text-xs text-gray-400 underline mt-2" onClick={() => pickFromSeason(null)}>
                Pick a different game
              </button>
            )}
          </>
        )}
      </div>
    </section>
  );
}

function GameSummary({ game }: { game: FoundGame }) {
  const score = scoreOf(game.details);
  const { homeTeam, awayTeam } = game.details;
  return (
    <div className="rounded-lg border border-stub-accent/40 bg-stub-accent/5 p-3">
      <p className="text-xs font-semibold text-stub-accent mb-1">✓ Found it</p>
      <p className="font-semibold text-white">{awayTeam && homeTeam ? `${awayTeam} at ${homeTeam}` : game.title}</p>
      <p className="text-sm text-gray-300">
        {score ? `Final: ${shortScore(score)}` : game.time ? `Start time ${formatTime(game.time)}` : ''}
      </p>
      {game.venue.name && (
        <p className="text-xs text-gray-400">{game.venue.name}{game.venue.city ? ` · ${game.venue.city.split(',')[0]}` : ''}</p>
      )}
    </div>
  );
}

interface Season {
  season: string;
  label: string;
  year: number;
  currentYear: number;
  firstYear: number;
  games: FoundGame[];
  complete: boolean;
}

const fmtGameDate = (d: string) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });

/** One team's season, as a list to pick from, with a season picker and an opponent filter. */
function SeasonGames({ team, picked, onPick }: {
  team: Team;
  picked: FoundGame | null;
  onPick: (game: FoundGame) => void;
}) {
  const [year, setYear] = useState<number | null>(null); // null: the current season
  const [filter, setFilter] = useState('');
  const { data, isLoading, error } = useQuery<Season>({
    queryKey: ['season', team.league, team.name, year],
    queryFn: async () => (await api.get('/sports/season', {
      params: { league: team.league, team: team.name, ...(year !== null && { year }) },
    })).data,
    staleTime: 10 * 60_000,
  });
  // Keep the season list once known, so the picker doesn't blink while loading.
  const [bounds, setBounds] = useState<{ first: number; current: number } | null>(null);
  useEffect(() => {
    if (data) setBounds({ first: data.firstYear, current: data.currentYear });
  }, [data]);

  if (picked) return null;

  const years = bounds ? Array.from({ length: bounds.current - bounds.first + 1 }, (_, i) => bounds.current - i) : [];
  const shown = year ?? data?.year ?? null;
  const seasonName = (y: number) => (['NBA', 'NHL'].includes(team.league) ? `${y}–${String(y + 1).slice(2)}` : String(y));
  const q = filter.trim().toLowerCase();
  const games = (data?.games ?? []).filter((g) => {
    if (!q) return true;
    const { homeTeam = '', awayTeam = '' } = g.details;
    const opponent = isHome(g, team) ? awayTeam : homeTeam;
    return opponent.toLowerCase().includes(q) || g.venue.name.toLowerCase().includes(q);
  });

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label htmlFor="season-year" className="block text-sm text-gray-400 mb-1">Season</label>
          <select id="season-year" className="input-field" value={shown ?? ''} disabled={!bounds}
            onChange={(e) => setYear(Number(e.target.value))}>
            {shown === null && <option value="">…</option>}
            {years.map((y) => <option key={y} value={y}>{seasonName(y)}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="season-filter" className="block text-sm text-gray-400 mb-1">Opponent</label>
          <input id="season-filter" type="search" className="input-field" value={filter}
            onChange={(e) => setFilter(e.target.value)} placeholder="Packers…" autoComplete="off" />
        </div>
      </div>

      {isLoading && <p className="text-sm text-gray-400">Loading the {team.name} schedule…</p>}
      {error && <p className="text-sm text-stub-red">{(error as any).response?.data?.error || 'Couldn’t load the schedule.'}</p>}
      {data && !data.complete && (
        <p className="text-xs text-gray-500">
          Only part of this schedule is available right now. If your game isn’t here, switch to “I know the date”.
        </p>
      )}
      {data && (games.length === 0 ? (
        <p className="text-sm text-gray-500">
          {q ? `No games against “${filter.trim()}” this season.` : `No ${team.name} games found for ${data.label}.`}
        </p>
      ) : (
        <ul aria-label={`${team.name} ${data.label} games`} className="max-h-80 overflow-auto rounded-lg border border-stub-border divide-y divide-stub-border">
          {games.map((g) => <SeasonGameRow key={g.externalId} game={g} team={team} onPick={() => onPick(g)} />)}
        </ul>
      ))}
    </div>
  );
}

const isHome = (g: FoundGame, team: Team) => {
  const home = String(g.details.homeTeam ?? '');
  return !!home && (home === team.name || home.includes(team.name) || team.name.includes(home));
};

function SeasonGameRow({ game, team, onPick }: { game: FoundGame; team: Team; onPick: () => void }) {
  const home = isHome(game, team);
  const { homeTeam, awayTeam } = game.details;
  const opponent = home ? awayTeam : homeTeam;
  const score = scoreOf(game.details);
  let result = '';
  if (score) {
    const mine = home ? score.homeScore : score.awayScore;
    const theirs = home ? score.awayScore : score.homeScore;
    result = `${mine > theirs ? 'W' : mine < theirs ? 'L' : 'T'} ${mine}–${theirs}`;
  }
  return (
    <li>
      <button type="button" onClick={onPick}
        className="w-full text-left px-3 py-2 hover:bg-white/5 focus:bg-white/10 focus:outline-none flex items-baseline gap-3">
        <span className="text-xs text-gray-400 w-24 shrink-0 tabular-nums">{fmtGameDate(game.date)}</span>
        <span className="text-sm text-white min-w-0 truncate">
          <span className="text-gray-500">{home ? 'vs' : '@'}</span> {opponent}
        </span>
        <span className={`ml-auto text-xs tabular-nums shrink-0 ${result.startsWith('W') ? 'text-white font-semibold' : 'text-gray-400'}`}>
          {result || (game.time ? formatTime(game.time) : '')}
        </span>
      </button>
    </li>
  );
}
