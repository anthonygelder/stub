export interface Score {
  league?: string;
  homeTeam: string;
  awayTeam: string;
  homeScore: number;
  awayScore: number;
}

/** The final score saved on a sports event, if it has one. */
export function scoreOf(meta: any): Score | null {
  if (!meta || typeof meta !== 'object') return null;
  const { homeTeam, awayTeam, homeScore, awayScore } = meta;
  if (!homeTeam || !awayTeam || typeof homeScore !== 'number' || typeof awayScore !== 'number') return null;
  return { league: meta.league, homeTeam, awayTeam, homeScore, awayScore };
}

/** "Bears 36–10" style line, winner first. */
export function shortScore(s: Score): string {
  const nick = (t: string) => t.split(' ').pop();
  const [w, l, ws, ls] = s.homeScore >= s.awayScore
    ? [s.homeTeam, s.awayTeam, s.homeScore, s.awayScore]
    : [s.awayTeam, s.homeTeam, s.awayScore, s.homeScore];
  return s.homeScore === s.awayScore
    ? `${nick(s.awayTeam)} ${s.awayScore}–${s.homeScore} ${nick(s.homeTeam)}`
    : `${nick(w)} ${ws}–${ls} ${nick(l)}`;
}
