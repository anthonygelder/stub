import { describe, it, expect } from 'vitest';
import { areaFor, localDateTime, libraryPointsAtVenues } from '../lib/photoScan';

const FENWAY = { lat: 42.34646, lng: -71.0971, radiusM: 600, tz: 'America/New_York' };
const MGM = { lat: 42.3463, lng: -71.0952, radiusM: 600, tz: 'America/New_York' }; // MGM Music Hall, ~130 m away
const POLO = { lat: 33.67598, lng: -116.23723, radiusM: 1500, tz: 'America/Los_Angeles' }; // Empire Polo Club
const areas = [FENWAY, MGM, POLO];

describe('photo scan helpers', () => {
  it('converts instants to wall-clock time in the venue’s zone, across DST and midnight', () => {
    expect(localDateTime(Date.parse('2024-07-04T23:30:00Z'), 'America/New_York')).toEqual({ localDate: '2024-07-04', localTime: '19:30' });
    expect(localDateTime(Date.parse('2024-01-15T04:30:00Z'), 'America/New_York')).toEqual({ localDate: '2024-01-14', localTime: '23:30' });
    expect(localDateTime(Date.parse('2024-04-14T07:05:00Z'), 'America/Los_Angeles')).toEqual({ localDate: '2024-04-14', localTime: '00:05' });
  });

  it('picks the nearest venue relative to its radius, and nothing outside', () => {
    expect(areaFor(42.3463, -71.0953, areas)).toBe(MGM);
    expect(areaFor(42.3465, -71.0972, areas)).toBe(FENWAY);
    expect(areaFor(33.6700, -116.2450, areas)).toBe(POLO); // ~1 km from centre, inside 1.5 km
    expect(areaFor(42.36, -71.06, areas)).toBeNull(); // downtown Boston
  });

  it('drops points away from venues', () => {
    const lib = libraryPointsAtVenues([
      { lat: 42.3465, lng: -71.0972, timestamp: Date.parse('2024-09-20T23:05:00Z') },
      { lat: 42.36, lng: -71.06, timestamp: Date.parse('2024-09-20T20:00:00Z') },
    ], areas);
    expect(lib).toEqual([{ lat: 42.3465, lng: -71.0972, localDate: '2024-09-20', localTime: '19:05' }]);
  });
});
