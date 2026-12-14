import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { VenueMap, type MapVenue } from '../components/VenueMap';

const loadBasemap = vi.fn(async (_withStates: boolean) => ({
  countries: { type: 'FeatureCollection' as const, features: [] },
}));
vi.mock('../lib/basemap', () => ({ loadBasemap: (w: boolean) => loadBasemap(w) }));

const v = (name: string, city: string, visits: number, lat?: number, lng?: number): MapVenue =>
  ({ name, city, visits, firstVisit: '2023-06-03', lastVisit: '2024-11-17', lat, lng });

const CHICAGO = [v('Soldier Field', 'Chicago', 3, 41.862, -87.617), v('Wrigley Field', 'Chicago', 1, 41.948, -87.655)];
const MSG = v('Madison Square Garden', 'New York', 1, 40.750, -73.993);

describe('VenueMap', () => {
  it('pins each placed venue, with its visits, and lists the ones it can’t place', async () => {
    render(<VenueMap venues={[CHICAGO[0], MSG, v('The Tiny Room', 'Austin', 2)]} />);
    expect(screen.getByRole('group', { name: 'Map of 2 venues' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Soldier Field, Chicago: 3 visits' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Madison Square Garden, New York: 1 visit' })).toBeDefined();
    expect(screen.getByText('1 venue isn’t on the map')).toBeDefined();
    expect(screen.getByText('The Tiny Room')).toBeDefined();
    // North America: the US state lines are asked for.
    await waitFor(() => expect(loadBasemap).toHaveBeenCalledWith(true));
  });

  it('shares one pin between venues that would overlap, and lists them when tapped', () => {
    render(<VenueMap venues={[...CHICAGO, v('Wembley Stadium', 'London', 1, 51.556, -0.28)]} />);
    const pin = screen.getByRole('button', { name: '2 venues near Chicago: 4 visits' });
    fireEvent.click(pin);
    const picked = screen.getByRole('list', { name: 'Selected venues' });
    expect(within(picked).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Soldier Field · ChicagoJun 2023 – Nov 20243 visits',
      'Wrigley Field · ChicagoJun 2023 – Nov 20241 visit',
    ]);
    // Keyboard works too: Enter on the pin closes it again.
    fireEvent.keyDown(pin, { key: 'Enter' });
    expect(screen.queryByRole('list', { name: 'Selected venues' })).toBeNull();
  });

  it('keeps venues in different cities apart', () => {
    render(<VenueMap venues={[...CHICAGO, MSG]} />);
    expect(screen.getByRole('button', { name: '2 venues near Chicago: 4 visits' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Madison Square Garden, New York: 1 visit' })).toBeDefined();
  });

  it('asks for the world map when a venue is outside North America', async () => {
    loadBasemap.mockClear();
    render(<VenueMap venues={[MSG, v('Wembley Stadium', 'London', 1, 51.556, -0.28)]} />);
    await waitFor(() => expect(loadBasemap).toHaveBeenCalledWith(false));
  });

  it('says how to start when there are no venues', () => {
    render(<VenueMap venues={[]} />);
    expect(screen.getByText(/Add a stub with a venue/)).toBeDefined();
  });
});
