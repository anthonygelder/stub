import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NewStubPage } from '../pages/NewStubPage';
import { FavoriteTeamsCard } from '../components/FavoriteTeamsCard';
import { useAuth } from '../store/auth';

vi.mock('../api/client', () => ({ api: { get: vi.fn(), post: vi.fn(), put: vi.fn() } }));
import { api } from '../api/client';

const BEARS = { league: 'NFL', name: 'Chicago Bears', venue: 'Soldier Field', city: 'Chicago' };
const BULLS = { league: 'NBA', name: 'Chicago Bulls', venue: 'United Center', city: 'Chicago' };
const GAME = {
  externalSource: 'thesportsdb', externalId: '9001', title: 'Chicago Bears vs Carolina Panthers',
  subtitle: 'NFL · 36–10', date: '2024-10-06', time: '12:00',
  venue: { name: 'Soldier Field', city: 'Chicago, Illinois' },
  details: { league: 'NFL', homeTeam: 'Chicago Bears', awayTeam: 'Carolina Panthers', homeScore: 36, awayScore: 10 },
};

let favorites: any[] = [];
let game: any = GAME;
let seasons: Record<number, any[]> = {};
const PACKERS = {
  ...GAME, externalId: '9002', title: 'Chicago Bears vs Green Bay Packers', date: '2024-11-17', subtitle: 'NFL · 19–20',
  details: { league: 'NFL', homeTeam: 'Chicago Bears', awayTeam: 'Green Bay Packers', homeScore: 19, awayScore: 20 },
};
const AT_LIONS = {
  ...GAME, externalId: '9003', title: 'Detroit Lions vs Chicago Bears', date: '2024-11-28', subtitle: 'NFL',
  venue: { name: 'Ford Field', city: 'Detroit, Michigan' },
  details: { league: 'NFL', homeTeam: 'Detroit Lions', awayTeam: 'Chicago Bears', homeScore: null, awayScore: null },
};

function renderUi(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><BrowserRouter>{ui}</BrowserRouter></QueryClientProvider>);
}

beforeEach(() => {
  vi.clearAllMocks();
  favorites = [];
  game = GAME;
  seasons = { 2024: [GAME, PACKERS, AT_LIONS] };
  useAuth.setState({ isAuthenticated: true, user: { id: 'u1', handle: 'fan', displayName: 'Fan', email: 'f@x.com' } as any });
  (api.get as any).mockImplementation(async (url: string, opts?: any) => {
    if (url === '/sports/favorites') return { data: favorites };
    if (url === '/sports/teams') {
      const q = String(opts.params.q).toLowerCase();
      return { data: [BEARS, BULLS].filter((t) => t.name.toLowerCase().includes(q)) };
    }
    if (url === '/sports/game') return { data: { game } };
    if (url === '/sports/season') {
      const year = opts.params.year ?? 2026;
      return { data: { season: String(year), label: String(year), year, currentYear: 2026, firstYear: 2000, complete: true, games: seasons[year] ?? [] } };
    }
    throw new Error(url);
  });
  (api.post as any).mockResolvedValue({ data: {} });
  (api.put as any).mockImplementation(async (_url: string, body: any) => ({ data: body.teams }));
});

const chooseSports = () => fireEvent.change(screen.getByLabelText('Event Type'), { target: { value: 'sports' } });
const byDate = () => fireEvent.click(screen.getByRole('button', { name: 'I know the date' }));

describe('Find your game', () => {
  it('suggests teams as you type; arrow keys and Enter pick one', async () => {
    renderUi(<NewStubPage />);
    chooseSports();
    const box = screen.getByRole('combobox', { name: 'Team' });
    fireEvent.change(box, { target: { value: 'chicago' } });
    const list = await screen.findByRole('listbox');
    expect(within(list).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'NFLChicago BearsSoldier Field', 'NBAChicago BullsUnited Center',
    ]);
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(within(list).getByRole('option', { selected: true }).textContent).toContain('Bulls');
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(await screen.findByRole('button', { name: /Chicago Bulls/, pressed: true })).toBeDefined();
  });

  it('fills the form from a favourite team and the date, and links the stub to the game', async () => {
    favorites = [BEARS];
    renderUi(<NewStubPage />);
    chooseSports();
    fireEvent.click(await screen.findByRole('button', { name: /Chicago Bears/ }));
    byDate();
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2024-10-06' } });

    expect(await screen.findByText('Final: Bears 36–10 Panthers')).toBeDefined();
    expect(api.get).toHaveBeenCalledWith('/sports/game', { params: { league: 'NFL', team: 'Chicago Bears', date: '2024-10-06' } });
    expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Carolina Panthers at Chicago Bears');
    expect((screen.getByLabelText('Venue Name') as HTMLInputElement).value).toBe('Soldier Field');
    expect((screen.getByLabelText('Venue City') as HTMLInputElement).value).toBe('Chicago');

    fireEvent.click(screen.getByRole('button', { name: 'Add to Collection' }));
    await waitFor(() => expect(api.post).toHaveBeenCalled());
    expect((api.post as any).mock.calls[0][1]).toMatchObject({
      type: 'sports', title: 'Carolina Panthers at Chicago Bears', externalSource: 'thesportsdb', externalId: '9001',
      subtitle: 'NFL · 36–10', eventTime: '12:00',
      metadata: { homeScore: 36, awayScore: 10, detectedFrom: 'team-search' },
    });
  });

  it('says when the team didn’t play that day, and saves without a link', async () => {
    favorites = [BEARS];
    game = null;
    renderUi(<NewStubPage />);
    chooseSports();
    fireEvent.click(await screen.findByRole('button', { name: /Chicago Bears/ }));
    byDate();
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2024-10-07' } });
    expect(await screen.findByText(/No Chicago Bears game on that date/)).toBeDefined();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Bears practice' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add to Collection' }));
    await waitFor(() => expect(api.post).toHaveBeenCalled());
    expect((api.post as any).mock.calls[0][1].externalId).toBeUndefined();
  });
});

describe('Pick from the season', () => {
  it('lists a season’s games with results, filters by opponent, and fills the form from the pick', async () => {
    favorites = [BEARS];
    renderUi(<NewStubPage />);
    chooseSports();
    fireEvent.click(await screen.findByRole('button', { name: /Chicago Bears/ }));

    // Current season first; this one has no games yet.
    expect(await screen.findByText('No Chicago Bears games found for 2026.')).toBeDefined();
    fireEvent.change(screen.getByLabelText('Season'), { target: { value: '2024' } });
    const list = await screen.findByRole('list', { name: 'Chicago Bears 2024 games' });
    expect(within(list).getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Sun, Oct 6vs Carolina PanthersW 36–10',
      'Sun, Nov 17vs Green Bay PackersL 19–20',
      'Thu, Nov 28@ Detroit Lions12:00 PM',
    ]);

    fireEvent.change(screen.getByLabelText('Opponent'), { target: { value: 'pack' } });
    expect(within(list).getAllByRole('button')).toHaveLength(1);
    fireEvent.click(within(list).getByRole('button'));

    expect(await screen.findByText('Final: Packers 20–19 Bears')).toBeDefined();
    expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Green Bay Packers at Chicago Bears');
    // Picking from the list doesn't look the game up again by date.
    expect((api.get as any).mock.calls.filter((c: any[]) => c[0] === '/sports/game')).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Add to Collection' }));
    await waitFor(() => expect(api.post).toHaveBeenCalled());
    expect((api.post as any).mock.calls[0][1]).toMatchObject({ externalId: '9002', eventDate: '2024-11-17T00:00:00.000Z' });
  });

  it('asks for a game before saving when none is picked', async () => {
    renderUi(<NewStubPage />);
    chooseSports();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Some game' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add to Collection' }));
    expect(await screen.findByText(/Pick your game/)).toBeDefined();
    expect(api.post).not.toHaveBeenCalled();
  });
});

describe('Favorite teams in Settings', () => {
  it('adds and removes teams', async () => {
    favorites = [BULLS];
    renderUi(<FavoriteTeamsCard />);
    expect(await screen.findByRole('button', { name: 'Remove Chicago Bulls' })).toBeDefined();

    const box = screen.getByRole('combobox', { name: 'Add a team' });
    fireEvent.change(box, { target: { value: 'chicago' } });
    // Bulls is already a favourite, so only the Bears are offered.
    const option = await screen.findByRole('option', { name: /Chicago Bears/ });
    expect(screen.queryByRole('option', { name: /Chicago Bulls/ })).toBeNull();
    fireEvent.mouseDown(option);
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/sports/favorites', {
      teams: [{ league: 'NBA', name: 'Chicago Bulls' }, { league: 'NFL', name: 'Chicago Bears' }],
    }));

    fireEvent.click(await screen.findByRole('button', { name: 'Remove Chicago Bulls' }));
    await waitFor(() => expect(api.put).toHaveBeenLastCalledWith('/sports/favorites', {
      teams: [{ league: 'NFL', name: 'Chicago Bears' }],
    }));
  });
});
