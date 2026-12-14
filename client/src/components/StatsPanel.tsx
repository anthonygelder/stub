import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/client';
import { TYPE_CONFIG } from './StubCard';

interface Record3 { wins: number; losses: number; ties: number }
interface Visit { title: string; type: string; date: string; venue: string | null }

export interface ProfileStats {
  totals: { events: number; venues: number; cities: number; years: number; byType: Record<string, number> };
  venues: { name: string; city: string | null; visits: number; firstVisit: string; lastVisit: string }[];
  byYear: { year: number; count: number }[];
  topArtists: { name: string; count: number }[];
  topTeams: { name: string; count: number; record: Record3 }[];
  favoriteTeams?: { league: string; name: string; count: number; record: Record3 }[];
  homeTeamRecord: Record3 | null;
  pointsSeen: number;
  gamesWithScores: number;
  songsHeard: number;
  leagueProgress: { league: string; visited: number; total: number }[];
  firstEvent: Visit | null;
  latestEvent: Visit | null;
  busiestMonth: { month: string; count: number } | null;
}

const VENUES_SHOWN = 8;
const TYPE_WORDS: Record<string, [string, string]> = {
  concert: ['concert', 'concerts'], sports: ['game', 'games'], comedy: ['comedy show', 'comedy shows'],
  theater: ['play or musical', 'plays and musicals'], flight: ['flight', 'flights'], custom: ['other', 'other'],
};
const ACCENT = '#f5a623';

const fmtDate = (d: string) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const fmtMonth = (m: string) =>
  new Date(`${m}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const plural = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
const record = (r: Record3) => `${r.wins}–${r.losses}${r.ties ? `–${r.ties}` : ''}`;

export function StatsPanel({ handle }: { handle: string }) {
  const { data: stats, isLoading, error } = useQuery<ProfileStats>({
    queryKey: ['stats', handle],
    queryFn: async () => (await api.get(`/users/${handle}/stats`)).data,
  });

  if (isLoading) return <p className="text-gray-400 text-center py-12">Loading stats…</p>;
  if (error || !stats) return <p className="text-gray-400 text-center py-12">Couldn’t load stats.</p>;
  if (stats.totals.events === 0) {
    return <p className="text-gray-400 text-center py-12">Stats show up once there are stubs here.</p>;
  }

  const { totals } = stats;
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <StatTile value={totals.events} label="Events" />
        <StatTile value={totals.venues} label="Venues" />
        <StatTile value={totals.cities} label="Cities" />
        <StatTile value={totals.years} label="Years" />
      </div>

      <div className="flex flex-wrap gap-2">
        {Object.entries(totals.byType).sort((a, b) => b[1] - a[1]).map(([type, n]) => {
          const t = TYPE_CONFIG[type] || TYPE_CONFIG.custom;
          return (
            <span key={type} className="text-xs px-3 py-1.5 rounded-full border border-stub-border text-gray-300">
              <span aria-hidden>{t.emoji}</span> {n} {(TYPE_WORDS[type] ?? TYPE_WORDS.custom)[n === 1 ? 0 : 1]}
            </span>
          );
        })}
      </div>

      <VenueList venues={stats.venues} />

      {stats.leagueProgress.length > 0 && (
        <Section title="Stadium chase" note="Home venues you’ve been to, per league">
          <div className="space-y-3">
            {stats.leagueProgress.map((l) => (
              <Meter key={l.league} label={l.league} value={l.visited} max={l.total} text={`${l.visited} of ${l.total}`} />
            ))}
          </div>
        </Section>
      )}

      {(stats.topTeams.length > 0 || stats.gamesWithScores > 0 || !!stats.favoriteTeams?.length) && (
        <Section title="Games">
          {!!stats.favoriteTeams?.length && (
            <div className="mb-4">
              <RankList
                ranked={false}
                heading="Favorite teams"
                rows={stats.favoriteTeams.map((t) => ({
                  name: t.name,
                  value: t.count ? plural(t.count, 'game') : 'Not seen yet',
                  detail: t.record.wins + t.record.losses + t.record.ties > 0 ? `${record(t.record)} when you’re there` : undefined,
                }))}
              />
            </div>
          )}
          <div className="grid grid-cols-2 gap-3 mb-4">
            {stats.homeTeamRecord && (
              <Fact value={record(stats.homeTeamRecord)} label="Home teams’ record when you’re there" />
            )}
            {stats.gamesWithScores > 0 && (
              <Fact value={stats.pointsSeen.toLocaleString()} label={`Points seen in ${plural(stats.gamesWithScores, 'game')}`} />
            )}
          </div>
          {stats.topTeams.length > 0 && (
            <RankList
              heading="Teams you’ve seen most"
              rows={stats.topTeams.map((t) => ({
                name: t.name,
                value: plural(t.count, 'game'),
                detail: t.record.wins + t.record.losses + t.record.ties > 0 ? `${record(t.record)} when you’re there` : undefined,
              }))}
            />
          )}
        </Section>
      )}

      {stats.topArtists.length > 0 && (
        <Section title="Music">
          {stats.songsHeard > 0 && (
            <div className="grid grid-cols-2 gap-3 mb-4">
              <Fact value={stats.songsHeard.toLocaleString()} label="Songs heard live" />
            </div>
          )}
          <RankList
            heading="Artists you’ve seen most"
            rows={stats.topArtists.map((a) => ({ name: a.name, value: plural(a.count, 'show') }))}
          />
        </Section>
      )}

      <Section title="Over the years">
        {stats.byYear.length > 1 && (
          <div className="space-y-2 mb-4">
            {stats.byYear.map((y) => (
              <Meter key={y.year} label={String(y.year)} value={y.count} max={Math.max(...stats.byYear.map((b) => b.count))} text={String(y.count)} />
            ))}
          </div>
        )}
        <dl className="grid gap-3 text-sm">
          {stats.firstEvent && <Milestone label="First" visit={stats.firstEvent} />}
          {stats.latestEvent && stats.latestEvent !== stats.firstEvent && <Milestone label="Latest" visit={stats.latestEvent} />}
          {stats.busiestMonth && (
            <div>
              <dt className="text-xs text-gray-500 uppercase tracking-wider">Busiest month</dt>
              <dd className="text-gray-200">{fmtMonth(stats.busiestMonth.month)} · {plural(stats.busiestMonth.count, 'event')}</dd>
            </div>
          )}
        </dl>
      </Section>
    </div>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="card">
      <h2 className="font-semibold">{title}</h2>
      {note && <p className="text-xs text-gray-500 mt-0.5">{note}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

function StatTile({ value, label }: { value: number; label: string }) {
  return (
    <div className="rounded-xl bg-stub-card border border-stub-border p-4">
      <p className="text-3xl font-black tabular-nums text-white leading-none">{value.toLocaleString()}</p>
      <p className="text-xs text-gray-500 uppercase tracking-wider mt-2">{label}</p>
    </div>
  );
}

function Fact({ value, label }: { value: string; label: string }) {
  return (
    <div className="rounded-lg bg-stub-black/40 border border-stub-border p-3">
      <p className="text-xl font-black tabular-nums text-white">{value}</p>
      <p className="text-xs text-gray-500 mt-1 leading-snug">{label}</p>
    </div>
  );
}

/** A labelled bar: thin, rounded, on a recessive track; the value is printed beside it. */
function Meter({ label, value, max, text }: { label: string; value: number; max: number; text: string }) {
  const pct = max > 0 ? Math.max(2, (value / max) * 100) : 0;
  return (
    <div className="flex items-center gap-3" title={`${label}: ${text}`}>
      <span className="w-12 shrink-0 text-xs text-gray-400 tabular-nums">{label}</span>
      <div
        className="flex-1 h-2 rounded-full bg-stub-border overflow-hidden"
        role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} aria-valuetext={text}
      >
        <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: ACCENT }} />
      </div>
      <span className="w-16 shrink-0 text-right text-xs text-gray-300 tabular-nums">{text}</span>
    </div>
  );
}

function VenueList({ venues }: { venues: ProfileStats['venues'] }) {
  const [showAll, setShowAll] = useState(false);
  if (!venues.length) return null;
  const shown = showAll ? venues : venues.slice(0, VENUES_SHOWN);
  const most = venues[0].visits;

  return (
    <Section title="Venues" note={`${plural(venues.length, 'venue')}, most visited first`}>
      <ol className="space-y-3">
        {shown.map((v, i) => (
          <li key={`${v.name}|${v.city}`} title={`${v.name}: ${plural(v.visits, 'visit')}`}>
            <div className="flex items-baseline justify-between gap-3">
              <p className="min-w-0 truncate text-sm">
                <span className="text-gray-500 tabular-nums mr-2">{i + 1}</span>
                <span className="text-gray-100 font-medium">{v.name}</span>
                {v.city && <span className="text-gray-500"> · {v.city}</span>}
              </p>
              <p className="shrink-0 text-sm font-bold tabular-nums text-white">{v.visits}×</p>
            </div>
            <div className="mt-1.5 h-1.5 rounded-full bg-stub-border overflow-hidden" aria-hidden>
              <div className="h-full rounded-full" style={{ width: `${Math.max(3, (v.visits / most) * 100)}%`, backgroundColor: ACCENT }} />
            </div>
            <p className="text-[11px] text-gray-500 mt-1">
              {v.visits > 1 ? `${fmtDate(v.firstVisit)} – ${fmtDate(v.lastVisit)}` : fmtDate(v.firstVisit)}
            </p>
          </li>
        ))}
      </ol>
      {venues.length > VENUES_SHOWN && (
        <button type="button" onClick={() => setShowAll((s) => !s)} className="mt-4 text-sm text-stub-accent">
          {showAll ? 'Show fewer' : `Show all ${venues.length} venues`}
        </button>
      )}
    </Section>
  );
}

function RankList({ heading, rows, ranked = true }: {
  heading: string; rows: { name: string; value: string; detail?: string }[]; ranked?: boolean;
}) {
  const List = ranked ? 'ol' : 'ul';
  return (
    <div>
      <h3 className="text-xs text-gray-500 uppercase tracking-wider mb-2">{heading}</h3>
      <List className="space-y-2">
        {rows.map((r, i) => (
          <li key={r.name} className="flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 truncate">
              {ranked && <span className="text-gray-500 tabular-nums mr-2">{i + 1}</span>}
              <span className="text-gray-100">{r.name}</span>
              {r.detail && <span className={`block text-xs text-gray-500 ${ranked ? 'ml-5' : ''}`}>{r.detail}</span>}
            </span>
            <span className="shrink-0 text-gray-300 tabular-nums">{r.value}</span>
          </li>
        ))}
      </List>
    </div>
  );
}

function Milestone({ label, visit }: { label: string; visit: Visit }) {
  return (
    <div>
      <dt className="text-xs text-gray-500 uppercase tracking-wider">{label}</dt>
      <dd className="text-gray-200">
        {visit.title}
        <span className="text-gray-500"> · {fmtDate(visit.date)}{visit.venue ? ` · ${visit.venue}` : ''}</span>
      </dd>
    </div>
  );
}
