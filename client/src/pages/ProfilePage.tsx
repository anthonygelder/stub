import { useState } from 'react';
import { useParams, Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { api } from '../api/client';
import { StubCard } from '../components/StubCard';
import { StubGrid } from '../components/StubGrid';
import { StatsPanel } from '../components/StatsPanel';
import { MapPanel } from '../components/VenueMap';
import { StubFilters, filterStubs, type StubFilter } from '../components/StubFilters';
import { FollowButton } from '../components/FollowButton';
import { ReportMenu } from '../components/ReportMenu';
import { useAuth } from '../store/auth';

const DEMO_STUBS = [
  {
    id: 'demo-1',
    personalData: { seat: 'Section 104, Row J, Seat 7', companions: 'with Sarah & Mike' },
    createdAt: '2024-09-20T00:00:00Z',
    event: {
      id: 'demo-event-1',
      type: 'concert',
      title: 'Radiohead — A Moon Shaped Pool Tour',
      venueName: 'Madison Square Garden',
      venueCity: 'New York',
      eventDate: '2024-09-20T00:00:00Z',
    },
  },
  {
    id: 'demo-2',
    personalData: { companions: 'family trip' },
    createdAt: '2024-07-04T00:00:00Z',
    event: {
      id: 'demo-event-2',
      type: 'flight',
      title: 'JFK → LHR',
      venueName: 'Delta Air Lines',
      venueCity: 'London',
      eventDate: '2024-07-04T00:00:00Z',
    },
  },
  {
    id: 'demo-3',
    personalData: { seat: 'Behind home plate' },
    createdAt: '2024-05-12T00:00:00Z',
    event: {
      id: 'demo-event-3',
      type: 'sports',
      title: 'Yankees vs Red Sox',
      venueName: 'Yankee Stadium',
      venueCity: 'Bronx, NY',
      eventDate: '2024-05-12T00:00:00Z',
    },
  },
];

type View = 'list' | 'grid';
const VIEW_KEY = 'stub:collectionView';

function useCollectionView(): [View, (v: View) => void] {
  const [view, setView] = useState<View>(() => {
    try { return localStorage.getItem(VIEW_KEY) === 'grid' ? 'grid' : 'list'; } catch { return 'list'; }
  });
  const choose = (v: View) => {
    setView(v);
    try { localStorage.setItem(VIEW_KEY, v); } catch { /* private mode */ }
  };
  return [view, choose];
}

type Tab = 'stubs' | 'map' | 'stats';

function Tabs({ tab, onChange }: { tab: Tab; onChange: (t: Tab) => void }) {
  const option = (t: Tab, label: string) => (
    <button
      type="button"
      role="tab"
      aria-selected={tab === t}
      onClick={() => onChange(t)}
      className={`px-1 pb-2 text-sm font-semibold border-b-2 transition-colors ${
        tab === t ? 'border-stub-accent text-white' : 'border-transparent text-gray-500 hover:text-gray-300'
      }`}
    >
      {label}
    </button>
  );
  return (
    <div className="flex gap-6 border-b border-stub-border mb-4" role="tablist">
      {option('stubs', 'Stubs')}
      {option('map', 'Map')}
      {option('stats', 'Stats')}
    </div>
  );
}

function ViewToggle({ view, onChange }: { view: View; onChange: (v: View) => void }) {
  const option = (v: View, label: string, icon: string) => (
    <button
      type="button"
      onClick={() => onChange(v)}
      aria-pressed={view === v}
      className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
        view === v ? 'bg-stub-border text-white' : 'text-gray-500 hover:text-gray-300'
      }`}
    >
      <span aria-hidden>{icon}</span> {label}
    </button>
  );
  return (
    <div className="inline-flex gap-1 p-1 rounded-xl bg-stub-card border border-stub-border" role="group" aria-label="Collection view">
      {option('list', 'List', '☰')}
      {option('grid', 'Grid', '▦')}
    </div>
  );
}

function StubList({ stubs, ownerHandle }: { stubs: any[]; ownerHandle?: string }) {
  return (
    <div className="grid gap-4">
      {stubs.map((stub: any, i: number) => (
        <motion.div
          key={stub.id}
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: i * 0.05, duration: 0.3 }}
        >
          <StubCard stub={stub} ownerHandle={ownerHandle} />
        </motion.div>
      ))}
    </div>
  );
}

export function ProfilePage() {
  const { handle } = useParams<{ handle: string }>();
  const { user } = useAuth();
  const [view, setView] = useCollectionView();
  // The tab lives in the URL (?tab=map), so a map or stats page can be linked to.
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('tab') === 'map' || params.get('tab') === 'stats' ? params.get('tab') as Tab : 'stubs';
  const setTab = (t: Tab) => setParams(t === 'stubs' ? {} : { tab: t }, { replace: true });
  const [filter, setFilter] = useState<StubFilter>({ year: null, type: null });

  const { data: stubs, isLoading, error } = useQuery({
    queryKey: ['stubs', handle],
    queryFn: async () => {
      const endpoint = handle ? `/users/${handle}/stubs` : '/stubs';
      const { data } = await api.get(endpoint);
      return data;
    },
    retry: 0,
  });

  const { data: followStats } = useQuery({
    queryKey: ['followStats', handle],
    queryFn: async () => { const { data } = await api.get(`/social/${handle}/follow-stats`); return data; },
    enabled: !!handle,
  });

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <p className="text-gray-400">Loading...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen max-w-2xl mx-auto p-4">
        <div className="flex items-center justify-between mb-8">
          <div>
            <h1 className="text-2xl font-bold">{handle || 'Stub'}</h1>
            <p className="text-gray-500 text-sm">preview</p>
          </div>
          <Link to="/new" className="btn-primary text-sm px-4 py-2 opacity-50 pointer-events-none">
            + New Stub
          </Link>
        </div>

        <div className="bg-stub-card border border-stub-border rounded-xl p-4 mb-6">
          <p className="text-sm text-gray-400">
            This is a static preview. Run the app locally to log your own experiences.
          </p>
        </div>

        <div className="flex justify-end mb-4"><ViewToggle view={view} onChange={setView} /></div>
        {view === 'grid' ? <StubGrid stubs={DEMO_STUBS} /> : <StubList stubs={DEMO_STUBS} />}
      </div>
    );
  }

  return (
    <div className="min-h-screen max-w-2xl mx-auto p-4">
      <div className="flex items-center justify-between mb-8">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold">{handle || user?.displayName || 'Profile'}</h1>
            {handle && user && handle !== user.handle && (
              <>
                <FollowButton handle={handle} isFollowing={false} />
                <ReportMenu target={{ type: 'user', id: handle }} ownerHandle={handle} />
              </>
            )}
          </div>
          <p className="text-gray-500 text-sm">{stubs?.length || 0} stubs</p>
          {followStats && (
            <p className="text-gray-500 text-sm mt-1">
              <span className="font-semibold text-white">{followStats.followers}</span> followers ·{' '}
              <span className="font-semibold text-white">{followStats.following}</span> following
            </p>
          )}
        </div>
        {user && (
          <Link to="/new" className="btn-primary text-sm px-4 py-2">
            + New Stub
          </Link>
        )}
      </div>

      {!stubs || stubs.length === 0 ? (
        <div className="text-center py-20">
          <div className="text-6xl mb-4">🎟️</div>
          <h2 className="text-xl font-semibold text-gray-300 mb-2">No stubs yet</h2>
          <p className="text-gray-500 mb-6">Start your collection by logging your first experience.</p>
          {user && (
            <Link to="/new" className="btn-primary">
              Log Your First Stub
            </Link>
          )}
        </div>
      ) : (
        <>
          {handle && <Tabs tab={tab} onChange={setTab} />}
          {tab === 'stats' && handle ? (
            <StatsPanel handle={handle} />
          ) : tab === 'map' && handle ? (
            <MapPanel handle={handle} />
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <StubFilters stubs={stubs} filter={filter} onChange={setFilter} />
                <div className="ml-auto"><ViewToggle view={view} onChange={setView} /></div>
              </div>
              {(() => {
                const shown = filterStubs<any>(stubs, filter);
                if (!shown.length) {
                  return (
                    <div className="text-center py-12 text-gray-500 text-sm">
                      No stubs match.{' '}
                      <button type="button" className="underline text-gray-300" onClick={() => setFilter({ year: null, type: null })}>
                        Show all
                      </button>
                    </div>
                  );
                }
                return view === 'grid'
                  ? <StubGrid stubs={shown} ownerHandle={handle} />
                  : <StubList stubs={shown} ownerHandle={handle} />;
              })()}
            </>
          )}
        </>
      )}
    </div>
  );
}
