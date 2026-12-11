import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import { PhotoScanCard } from '../components/PhotoScanCard';

vi.mock('../api/client', () => ({ api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }));
vi.mock('exifr', () => ({ default: { parse: vi.fn() } }));
const navigate = vi.fn();
vi.mock('react-router-dom', async (orig) => ({ ...(await orig<any>()), useNavigate: () => navigate }));

import { api } from '../api/client';
import exifr from 'exifr';

const venue = (name: string, city: string) => ({ name, city });

const scanResponse = {
  detections: [
    {
      venue: venue('Red Rocks Amphitheatre', 'Morrison, Colorado'), date: '2024-06-14', photoCount: 3, firstPhotoTime: '21:30',
      matches: [{
        kind: 'concert', venue: venue('Red Rocks Amphitheatre', 'Morrison, Colorado'), externalSource: 'setlist_fm', externalId: 's2',
        title: 'Headliner', subtitle: 'Headliner Tour', date: '2024-06-14', details: { artist: 'Headliner' },
      }],
    },
    {
      venue: venue('Soldier Field', 'Chicago, Illinois'), date: '2024-10-06', photoCount: 2, firstPhotoTime: '12:40',
      matches: [{
        kind: 'sports', venue: venue('Soldier Field', 'Chicago, Illinois'), externalSource: 'thesportsdb', externalId: '222',
        title: 'Chicago Bears vs Carolina Panthers', subtitle: 'NFL · 36–10', date: '2024-10-06', time: '12:00', details: { league: 'NFL' },
      }],
    },
    { venue: venue('Wrigley Field', 'Chicago, Illinois'), date: '2023-07-01', photoCount: 1, matches: [] },
  ],
  stats: { photos: 6, atVenues: 6, games: 1, concerts: 1, concertsEnabled: true },
};

function pickPhotos(n: number) {
  const files = Array.from({ length: n }, (_, i) => new File(['x'], `IMG_${i}.jpg`, { type: 'image/jpeg' }));
  fireEvent.change(screen.getByTestId('photo-input'), { target: { files } });
}

describe('PhotoScanCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (api.get as any).mockResolvedValue({ data: { venues: [{ lat: 39.6654, lng: -105.2057, radiusM: 600 }] } });
    let i = 0;
    (exifr.parse as any).mockImplementation(async () => ({
      latitude: 39.6654, longitude: -105.2057 + (i++) * 0.001,
      DateTimeOriginal: new Date(2024, 5, 14, 21, 30),
    }));
  });

  it('reads EXIF on-device, sends only points, and pre-selects confident matches', async () => {
    (api.post as any).mockResolvedValue({ data: scanResponse });
    render(<BrowserRouter><PhotoScanCard /></BrowserRouter>);
    pickPhotos(6);

    await waitFor(() => expect(screen.getByText(/Chicago Bears vs Carolina Panthers/)).toBeDefined());
    const [url, body] = (api.post as any).mock.calls[0];
    expect(url).toBe('/import/photos/scan');
    expect(body.points).toHaveLength(6);
    expect(body.points[0]).toEqual({ lat: 39.6654, lng: -105.2057, localDate: '2024-06-14', localTime: '21:30' });

    expect(screen.getByText(/Headliner$/)).toBeDefined();
    expect(screen.getByText(/couldn't find the event/i)).toBeDefined();
    // Game + single concert pre-ticked; the unidentified visit is not.
    expect(screen.getByText('Add 2 to my stubs')).toBeDefined();
  });

  it('imports the selected matches as photo drafts', async () => {
    (api.post as any).mockResolvedValueOnce({ data: scanResponse }).mockResolvedValueOnce({ data: { stubs: [] } });
    render(<BrowserRouter><PhotoScanCard /></BrowserRouter>);
    pickPhotos(2);
    await waitFor(() => screen.getByText('Add 2 to my stubs'));

    fireEvent.click(screen.getByText(/Headliner$/)); // untick the concert
    fireEvent.click(screen.getByText('Add 1 to my stubs'));

    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/import/review'));
    const [url, body] = (api.post as any).mock.calls[1];
    expect(url).toBe('/import/batch');
    expect(body.source).toBe('photos');
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({
      type: 'sports', title: 'Chicago Bears vs Carolina Panthers', venueName: 'Soldier Field', venueCity: 'Chicago',
      eventDate: '2024-10-06T00:00:00.000Z', externalSource: 'thesportsdb', externalId: '222',
    });
  });

  it('pre-ticks a clear headliner but not openers or co-headliners', async () => {
    const c = (id: string, title: string, songCount: number) => ({
      kind: 'concert', venue: venue('Soldier Field', 'Chicago, Illinois'), externalSource: 'setlist_fm', externalId: id,
      title, date: '2023-06-03', details: { songCount },
    });
    (api.post as any).mockResolvedValue({ data: {
      detections: [
        { venue: venue('Soldier Field', 'Chicago, Illinois'), date: '2023-06-03', photoCount: 4,
          matches: [c('ts', 'Taylor Swift', 44), c('gir', 'girl in red', 9), c('ow', 'Owenn', 6)] },
        { venue: venue('Madison Square Garden', 'New York, New York'), date: '2024-07-24', photoCount: 2,
          matches: [c('a', 'Act A', 8), c('b', 'Act B', 7)] },
      ],
      stats: { photos: 6, atVenues: 6, games: 0, concerts: 5, concertsEnabled: true },
    } });
    render(<BrowserRouter><PhotoScanCard /></BrowserRouter>);
    pickPhotos(6);
    await waitFor(() => screen.getByText('Add 1 to my stubs'));
    const box = (name: RegExp) => screen.getByText(name).closest('label')!.querySelector('input') as HTMLInputElement;
    expect(box(/Taylor Swift/).checked).toBe(true);
    expect(box(/girl in red/).checked).toBe(false);
    expect(box(/Act A/).checked).toBe(false);
  });

  it('never sends the location of photos taken away from a known venue', async () => {
    let i = 0;
    (exifr.parse as any).mockImplementation(async () => (i++ === 0
      ? { latitude: 39.6654, longitude: -105.2057, DateTimeOriginal: new Date(2024, 5, 14, 21, 30) } // at the venue
      : { latitude: 40.7178, longitude: -74.0431, DateTimeOriginal: new Date(2024, 5, 15, 9, 0) })); // somewhere else
    (api.post as any).mockResolvedValue({ data: { detections: [], stats: { photos: 1, atVenues: 1, games: 0, concerts: 0, concertsEnabled: true } } });
    render(<BrowserRouter><PhotoScanCard /></BrowserRouter>);
    pickPhotos(3);
    await waitFor(() => expect(api.post).toHaveBeenCalled());
    const [, body] = (api.post as any).mock.calls[0];
    expect(body.points).toEqual([{ lat: 39.6654, lng: -105.2057, localDate: '2024-06-14', localTime: '21:30' }]);
  });

  it('sends nothing when no photo was taken near a venue', async () => {
    (exifr.parse as any).mockResolvedValue({ latitude: 40.7178, longitude: -74.0431, DateTimeOriginal: new Date(2024, 5, 15, 9, 0) });
    render(<BrowserRouter><PhotoScanCard /></BrowserRouter>);
    pickPhotos(2);
    await waitFor(() => expect(screen.getByText(/no photos were taken at a venue we know yet/i)).toBeDefined());
    expect(api.post).not.toHaveBeenCalled();
  });

  it('explains when photos have no location', async () => {
    (exifr.parse as any).mockResolvedValue({ DateTimeOriginal: new Date(2024, 5, 14) });
    render(<BrowserRouter><PhotoScanCard /></BrowserRouter>);
    pickPhotos(3);
    await waitFor(() => expect(screen.getByText(/none of these photos had location data/i)).toBeDefined());
    expect(api.post).not.toHaveBeenCalled();
  });
});
