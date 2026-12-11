import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';

vi.mock('../lib/platform', () => ({ isNativeApp: true, API_BASE: '/api' }));
vi.mock('../api/client', () => ({ api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }));
vi.mock('../lib/nativePhotos', () => ({
  PhotoLocations: { scanLibrary: vi.fn(), chooseMorePhotos: vi.fn(), checkAccess: vi.fn() },
}));

import { PhotoScanCard } from '../components/PhotoScanCard';
import { api } from '../api/client';
import { PhotoLocations } from '../lib/nativePhotos';

const SOLDIER = { lat: 41.86234, lng: -87.61765 };
const DODGER = { lat: 34.07363, lng: -118.23985 };

const noResults = { data: { detections: [], stats: { photos: 0, atVenues: 0, games: 0, concerts: 0, concertsEnabled: true } } };

describe('PhotoScanCard in the iPhone app', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (api.get as any).mockResolvedValue({ data: { venues: [
      { name: 'Soldier Field', ...SOLDIER, radiusM: 600, tz: 'America/Chicago' },
      { name: 'Dodger Stadium', ...DODGER, radiusM: 600, tz: 'America/Los_Angeles' },
    ] } });
    (api.post as any).mockResolvedValue(noResults);
  });

  it('scans the library, keeps only venue photos and uses each venue’s local time', async () => {
    (PhotoLocations.scanLibrary as any).mockResolvedValue({
      access: 'full',
      scanned: 5400,
      points: [
        { ...SOLDIER, timestamp: Date.parse('2024-10-07T02:30:00Z') }, // 9:30 pm Chicago, Oct 6
        { ...DODGER, timestamp: Date.parse('2024-10-12T03:10:00Z') }, // 8:10 pm LA, Oct 11
        { lat: 41.95, lng: -87.9, timestamp: Date.parse('2024-10-07T15:00:00Z') }, // O'Hare: stays on the phone
      ],
    });
    render(<BrowserRouter><PhotoScanCard /></BrowserRouter>);
    fireEvent.click(screen.getByText('Scan My Photo Library'));

    await waitFor(() => expect(screen.getByText(/Checked 5400 photos/)).toBeDefined());
    expect(screen.queryByTestId('photo-input')).toBeNull();
    const [url, body] = (api.post as any).mock.calls[0];
    expect(url).toBe('/import/photos/scan');
    expect(body.points).toEqual([
      { ...SOLDIER, localDate: '2024-10-06', localTime: '21:30' },
      { ...DODGER, localDate: '2024-10-11', localTime: '20:10' },
    ]);
  });

  it('offers to share more photos when access is limited', async () => {
    (PhotoLocations.scanLibrary as any).mockResolvedValue({ access: 'limited', scanned: 12, points: [] });
    (PhotoLocations.chooseMorePhotos as any).mockResolvedValue(undefined);
    render(<BrowserRouter><PhotoScanCard /></BrowserRouter>);
    fireEvent.click(screen.getByText('Scan My Photo Library'));

    await waitFor(() => screen.getByText('Choose more photos'));
    expect(screen.getByText(/can only see the photos you chose/)).toBeDefined();
    fireEvent.click(screen.getByText('Choose more photos'));
    await waitFor(() => expect(PhotoLocations.scanLibrary).toHaveBeenCalledTimes(2));
    expect(PhotoLocations.chooseMorePhotos).toHaveBeenCalled();
    expect(api.post).not.toHaveBeenCalled();
  });

  it('explains how to turn access back on when it was denied', async () => {
    (PhotoLocations.scanLibrary as any).mockResolvedValue({ access: 'denied', scanned: 0, points: [] });
    render(<BrowserRouter><PhotoScanCard /></BrowserRouter>);
    fireEvent.click(screen.getByText('Scan My Photo Library'));
    await waitFor(() => expect(screen.getByText(/Settings › Stub › Photos/)).toBeDefined());
    expect(screen.getByText('Scan My Photo Library')).toBeDefined();
  });
});
