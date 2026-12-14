import { useMemo } from 'react';

export interface StubFilter {
  year: number | null;
  type: string | null;
}

const TYPE_NAMES: Record<string, string> = {
  concert: 'Concerts', sports: 'Games', comedy: 'Comedy', theater: 'Theater', flight: 'Flights', custom: 'Other',
};

const yearOf = (stub: any) => new Date(stub.event?.eventDate).getUTCFullYear();

export function filterStubs<T>(stubs: T[], f: StubFilter): T[] {
  return stubs.filter((s: any) =>
    (f.year === null || yearOf(s) === f.year) && (f.type === null || s.event?.type === f.type));
}

/** Year and type pickers for a collection; only offers years and types it has. */
export function StubFilters({ stubs, filter, onChange }: {
  stubs: any[];
  filter: StubFilter;
  onChange: (f: StubFilter) => void;
}) {
  const { years, types } = useMemo(() => {
    const y = new Map<number, number>();
    const t = new Map<string, number>();
    for (const s of stubs) {
      const year = yearOf(s);
      if (!Number.isNaN(year)) y.set(year, (y.get(year) || 0) + 1);
      if (s.event?.type) t.set(s.event.type, (t.get(s.event.type) || 0) + 1);
    }
    return {
      years: [...y.entries()].sort((a, b) => b[0] - a[0]),
      types: [...t.entries()].sort((a, b) => b[1] - a[1]),
    };
  }, [stubs]);

  if (years.length < 2 && types.length < 2) return null;

  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Filter stubs">
      {years.length > 1 && (
        <select aria-label="Year" value={filter.year ?? ''}
          onChange={(e) => onChange({ ...filter, year: e.target.value ? Number(e.target.value) : null })}
          className="bg-stub-card border border-stub-border rounded-lg px-2 py-1.5 text-xs text-gray-200">
          <option value="">All years</option>
          {years.map(([y, n]) => <option key={y} value={y}>{y} ({n})</option>)}
        </select>
      )}
      {types.length > 1 && (
        <select aria-label="Type" value={filter.type ?? ''}
          onChange={(e) => onChange({ ...filter, type: e.target.value || null })}
          className="bg-stub-card border border-stub-border rounded-lg px-2 py-1.5 text-xs text-gray-200">
          <option value="">All types</option>
          {types.map(([t, n]) => <option key={t} value={t}>{TYPE_NAMES[t] ?? t} ({n})</option>)}
        </select>
      )}
    </div>
  );
}
