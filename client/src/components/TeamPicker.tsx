import { useEffect, useId, useRef, useState } from 'react';
import { api } from '../api/client';

export interface Team {
  league: string;
  name: string;
  venue: string;
  city: string;
}

export const sameTeam = (a: Pick<Team, 'league' | 'name'>, b: Pick<Team, 'league' | 'name'>) =>
  a.league === b.league && a.name === b.name;

/**
 * Type-ahead for NFL, NBA, MLB, NHL and MLS teams. Arrow keys move through
 * the list, Enter picks, Escape closes. `exclude` hides teams already chosen.
 */
export function TeamPicker({ onSelect, exclude = [], label = 'Team', placeholder = 'Bears, Cubs, Chicago…', autoFocus }: {
  onSelect: (team: Team) => void;
  exclude?: Pick<Team, 'league' | 'name'>[];
  label?: string;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Team[]>([]);
  // The query `results` answer; the list waits for it so "no match" never flashes.
  const [resultsFor, setResultsFor] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const id = useId();
  const listId = `${id}-list`;
  const latest = useRef('');

  useEffect(() => {
    const q = query.trim();
    latest.current = q;
    if (!q) { setResults([]); return; }
    const timer = setTimeout(async () => {
      try {
        const { data } = await api.get<Team[]>('/sports/teams', { params: { q } });
        if (latest.current !== q) return; // a newer query is on its way
        setResults(data.filter((t) => !exclude.some((x) => sameTeam(x, t))));
        setResultsFor(q);
        setActive(0);
        setOpen(true);
      } catch { /* leave the last results */ }
    }, 120);
    return () => clearTimeout(timer);
    // `exclude` is a fresh array each render; filtering on the query is enough.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const pick = (team: Team) => {
    onSelect(team);
    setQuery('');
    setResults([]);
    setOpen(false);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' && results.length) {
      e.preventDefault();
      setOpen(true);
      setActive((i) => (i + 1) % results.length);
    } else if (e.key === 'ArrowUp' && results.length) {
      e.preventDefault();
      setActive((i) => (i - 1 + results.length) % results.length);
    } else if (e.key === 'Enter' && open && results[active]) {
      e.preventDefault();
      pick(results[active]);
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  const showList = open && query.trim().length > 0 && resultsFor === query.trim();

  return (
    <div className="relative">
      <label htmlFor={`${id}-input`} className="block text-sm text-gray-400 mb-1">{label}</label>
      <input
        id={`${id}-input`}
        type="text"
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showList && results[active] ? `${id}-opt-${active}` : undefined}
        className="input-field"
        value={query}
        placeholder={placeholder}
        autoComplete="off"
        autoFocus={autoFocus}
        onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
        onKeyDown={onKeyDown}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
      />
      {showList && (
        <ul id={listId} role="listbox" aria-label={`${label} suggestions`}
          className="absolute z-20 left-0 right-0 mt-1 max-h-72 overflow-auto rounded-lg border border-stub-border bg-stub-card shadow-xl">
          {results.length === 0 ? (
            <li className="px-3 py-2 text-sm text-gray-500" role="option" aria-selected={false} aria-disabled="true">
              No NFL, NBA, MLB, NHL or MLS team matches
            </li>
          ) : results.map((t, i) => (
            <li key={`${t.league}-${t.name}`} id={`${id}-opt-${i}`} role="option" aria-selected={i === active}
              onMouseDown={(e) => { e.preventDefault(); pick(t); }}
              onMouseEnter={() => setActive(i)}
              className={`px-3 py-2 cursor-pointer flex items-baseline gap-2 ${i === active ? 'bg-white/10' : ''}`}>
              <span className="text-[10px] font-semibold tracking-wide text-gray-400 w-8 shrink-0">{t.league}</span>
              <span className="text-sm text-white">{t.name}</span>
              <span className="text-xs text-gray-500 ml-auto truncate">{t.venue}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A favourite team as a tappable chip. */
export function TeamChip({ team, onClick, onRemove, selected }: {
  team: Pick<Team, 'league' | 'name'>;
  onClick?: () => void;
  onRemove?: () => void;
  selected?: boolean;
}) {
  const base = `inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs ${
    selected ? 'border-stub-accent bg-stub-accent/10 text-stub-accent' : 'border-stub-border text-gray-300'
  }`;
  const body = (
    <>
      <span className="text-[10px] text-gray-500">{team.league}</span>
      <span>{team.name}</span>
    </>
  );
  if (onRemove) {
    return (
      <span className={base}>
        {body}
        <button type="button" onClick={onRemove} aria-label={`Remove ${team.name}`}
          className="ml-1 -mr-1 text-gray-500 hover:text-white px-1">×</button>
      </span>
    );
  }
  return (
    <button type="button" onClick={onClick} aria-pressed={selected} className={`${base} hover:border-gray-500`}>
      {body}
    </button>
  );
}
