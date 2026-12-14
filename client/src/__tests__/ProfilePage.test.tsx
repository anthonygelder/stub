import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ProfilePage } from '../pages/ProfilePage';

vi.mock('../api/client', () => ({
  api: {
    get: vi.fn(),
  },
}));

import { api } from '../api/client';

function renderWithProviders(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <BrowserRouter>{ui}</BrowserRouter>
    </QueryClientProvider>,
  );
}

describe('ProfilePage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows loading state initially', () => {
    (api.get as any).mockReturnValue(new Promise(() => {}));
    renderWithProviders(<ProfilePage />);
    expect(screen.getByText(/loading/i)).toBeDefined();
  });

  it('shows demo stubs when API is unreachable', async () => {
    (api.get as any).mockRejectedValue(new Error('Network Error'));
    renderWithProviders(<ProfilePage />);
    await waitFor(() => {
      expect(screen.getByText(/static preview/i)).toBeDefined();
    }, { timeout: 3000 });
  });

  it('shows empty state when API returns empty array', async () => {
    (api.get as any).mockResolvedValue({ data: [] });
    renderWithProviders(<ProfilePage />);
    await waitFor(() => {
      expect(screen.getByText(/no stubs yet/i)).toBeDefined();
    });
  });
});

describe('ProfilePage grid view', () => {
  const stubs = [
    { id: 's1', personalData: { seat: 'Section 104' }, createdAt: '2024-10-07T00:00:00Z',
      event: { id: 'e1', type: 'sports', title: 'Chicago Bears vs Carolina Panthers', venueName: 'Soldier Field', venueCity: 'Chicago', eventDate: '2024-10-06T00:00:00.000Z' } },
    { id: 's2', personalData: {}, createdAt: '2024-08-11T00:00:00Z', photoUrl: '/media/p.jpg',
      event: { id: 'e2', type: 'concert', title: 'Big Headliner', venueName: 'Red Rocks Amphitheatre', eventDate: '2024-08-10T00:00:00.000Z' } },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    (api.get as any).mockImplementation(async (url: string) => (url.includes('reactions') ? { data: {} } : { data: stubs }));
  });

  it('switches to tiles, remembers the choice, and opens a stub', async () => {
    const { unmount } = renderWithProviders(<ProfilePage />);
    await screen.findByText('Big Headliner');
    expect(screen.getByRole('button', { name: /list/i }).getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: /grid/i }));
    const tile = screen.getByRole('button', { name: 'Chicago Bears vs Carolina Panthers, Oct 6, 2024' });
    expect(screen.getByRole('button', { name: 'Big Headliner, Aug 10, 2024' })).toBeDefined();
    expect(localStorage.getItem('stub:collectionView')).toBe('grid');

    fireEvent.click(tile);
    const dialog = screen.getByRole('dialog', { name: 'Chicago Bears vs Carolina Panthers' });
    expect(dialog.textContent).toContain('Section 104');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();

    unmount();
    renderWithProviders(<ProfilePage />);
    expect(await screen.findByRole('button', { name: 'Big Headliner, Aug 10, 2024' })).toBeDefined();
  });
});

describe('ProfilePage scores and stats', () => {
  const game = {
    id: 'g1', personalData: {}, createdAt: '2024-10-07T00:00:00Z',
    event: {
      id: 'e1', type: 'sports', title: 'Chicago Bears vs Carolina Panthers', venueName: 'Soldier Field',
      eventDate: '2024-10-06T00:00:00.000Z', eventTime: '12:00',
      metadata: { league: 'NFL', homeTeam: 'Chicago Bears', awayTeam: 'Carolina Panthers', homeScore: 36, awayScore: 10 },
    },
  };
  const stats = {
    totals: { events: 3, venues: 2, cities: 2, years: 2, byType: { sports: 2, concert: 1 } },
    venues: [
      { name: 'Soldier Field', city: 'Chicago', visits: 2, firstVisit: '2023-09-10', lastVisit: '2024-10-06' },
      { name: 'Red Rocks Amphitheatre', city: 'Morrison', visits: 1, firstVisit: '2024-06-01', lastVisit: '2024-06-01' },
    ],
    byYear: [{ year: 2023, count: 1 }, { year: 2024, count: 2 }],
    topArtists: [{ name: 'Big Headliner', count: 1 }],
    topTeams: [{ name: 'Chicago Bears', count: 2, record: { wins: 1, losses: 1, ties: 0 } }],
    homeTeamRecord: { wins: 1, losses: 1, ties: 0 },
    pointsSeen: 87, gamesWithScores: 2, songsHeard: 20,
    leagueProgress: [{ league: 'NFL', visited: 1, total: 32 }],
    firstEvent: { title: 'Bears vs Packers', type: 'sports', date: '2023-09-10', venue: 'Soldier Field' },
    latestEvent: { title: 'Chicago Bears vs Carolina Panthers', type: 'sports', date: '2024-10-06', venue: 'Soldier Field' },
    busiestMonth: null,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    (api.get as any).mockImplementation(async (url: string) => {
      if (url.includes('reactions')) return { data: {} };
      if (url.endsWith('/stats')) return { data: stats };
      return { data: [game] };
    });
  });

  function renderAt(path: string) {
    window.history.pushState({}, '', path);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={qc}>
        <BrowserRouter><Routes><Route path="/:handle" element={<ProfilePage />} /></Routes></BrowserRouter>
      </QueryClientProvider>,
    );
  }

  it('shows the final score on the card and the tile, and the right day and time', async () => {
    renderAt('/statsfan');
    const board = await screen.findByLabelText('Final score: Carolina Panthers 10, Chicago Bears 36');
    expect(board.textContent).toContain('NFL');
    expect(screen.getByText('06')).toBeDefined(); // not the 5th in US time zones
    expect(screen.getByText('12:00 PM')).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: /grid/i }));
    expect(screen.getByText('Bears 36–10 Panthers')).toBeDefined();
  });

  it('shows venue visit counts and other stats on the Stats tab', async () => {
    renderAt('/statsfan');
    fireEvent.click(await screen.findByRole('tab', { name: 'Stats' }));

    expect(await screen.findByRole('heading', { name: 'Venues' })).toBeDefined();
    expect(screen.getByText('2×')).toBeDefined();
    expect(screen.getByText('Red Rocks Amphitheatre')).toBeDefined();
    expect(screen.getByRole('meter', { name: 'NFL' }).getAttribute('aria-valuetext')).toBe('1 of 32');
    expect(screen.getByText('1–1 when you’re there')).toBeDefined();
    expect(screen.getByText('87')).toBeDefined();
    expect(screen.getByText('Points seen in 2 games')).toBeDefined();
    expect(api.get).toHaveBeenCalledWith('/users/statsfan/stats');
  });
});

describe('ProfilePage filters', () => {
  const stub = (id: string, type: string, title: string, date: string) =>
    ({ id, personalData: {}, createdAt: date, event: { id: `e${id}`, type, title, eventDate: `${date}T00:00:00.000Z` } });
  const stubs = [
    stub('1', 'sports', 'Bears Game 2024', '2024-10-06'),
    stub('2', 'concert', 'Show 2024', '2024-01-01'),
    stub('3', 'sports', 'Cubs Game 2023', '2023-12-31'),
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    (api.get as any).mockImplementation(async (url: string) => (url.endsWith('/stubs') ? { data: stubs } : { data: {} }));
  });

  it('filters by year (in UTC, so Dec 31 stays in its year) and by type', async () => {
    renderWithProviders(<ProfilePage />);
    const year = await screen.findByLabelText('Year');
    expect([...(year as HTMLSelectElement).options].map((o) => o.textContent)).toEqual(['All years', '2024 (2)', '2023 (1)']);

    fireEvent.change(year, { target: { value: '2023' } });
    expect(screen.getByText('Cubs Game 2023')).toBeDefined();
    expect(screen.queryByText('Bears Game 2024')).toBeNull();

    fireEvent.change(year, { target: { value: '2024' } });
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'concert' } });
    expect(screen.getByText('Show 2024')).toBeDefined();
    expect(screen.queryByText('Bears Game 2024')).toBeNull();

    fireEvent.change(year, { target: { value: '2023' } });
    expect(screen.getByText(/No stubs match/)).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(screen.getByText('Bears Game 2024')).toBeDefined();
    expect(screen.getByText('Cubs Game 2023')).toBeDefined();
  });
});
