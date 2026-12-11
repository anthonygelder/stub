// Ticket scan: a photo of a physical ticket stub -> a draft stub to confirm.
//
// Claude reads what's printed on the ticket (lib/ticket-reader). When the venue
// is one we know and the date is certain, we confirm the event against the same
// schedules the photo scan uses (TheSportsDB / setlist.fm), which fixes up
// titles and links the event to its external record. Nothing is saved here; the
// client imports the result through /api/import/batch.

import { readTicket, type TicketReading } from '../lib/ticket-reader';
import {
  venueByName, findGame, findConcerts, teamsMatch, type EventMatch, type Venue,
} from './photo-scan.service';

export interface TicketDraft {
  type: TicketReading['type'];
  title: string;
  subtitle?: string;
  venueName?: string;
  venueCity?: string;
  date?: string; // YYYY-MM-DD
  eventTime?: string;
  seat?: string;
  externalSource?: string;
  externalId?: string;
  metadata: Record<string, any>;
}

export interface TicketScanResult {
  isTicket: boolean;
  reading: TicketReading;
  /** True when the event was found in a schedule for that venue and date. */
  confirmed: boolean;
  draft: TicketDraft | null;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;

const clean = (s: string | null | undefined) => (s ?? '').trim() || undefined;

/** "Sec 104, Row J, Seat 7" from whatever parts were printed. */
export function seatLabel(r: Pick<TicketReading, 'section' | 'row' | 'seat'>): string | undefined {
  const parts = [
    clean(r.section) && `Section ${clean(r.section)}`,
    clean(r.row) && `Row ${clean(r.row)}`,
    clean(r.seat) && `Seat ${clean(r.seat)}`,
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : undefined;
}

function fallbackTitle(r: TicketReading): string {
  if (clean(r.title)) return clean(r.title)!;
  if (clean(r.performer)) return clean(r.performer)!;
  if (clean(r.homeTeam) && clean(r.awayTeam)) return `${clean(r.awayTeam)} at ${clean(r.homeTeam)}`;
  return clean(r.venueName) ? `Event at ${clean(r.venueName)}` : 'Event';
}

async function confirm(r: TicketReading, venue: Venue, date: string): Promise<EventMatch | null> {
  if (r.type === 'sports') {
    const game = await findGame(venue, date);
    if (!game) return null;
    // Trust the schedule only if it agrees with a team printed on the ticket.
    const printed = [r.homeTeam, r.awayTeam, r.title].map(clean).filter(Boolean) as string[];
    const scheduled = [game.details.homeTeam, game.details.awayTeam].filter(Boolean) as string[];
    const agrees = !printed.length || printed.some((p) => scheduled.some((s) => teamsMatch(p, s) || p.includes(s)));
    return agrees ? game : null;
  }
  if (r.type === 'concert') {
    const shows = await findConcerts(venue, date);
    const name = clean(r.performer) ?? clean(r.title);
    if (name) return shows.find((s) => teamsMatch(name, s.title)) ?? null;
    return shows.length === 1 ? shows[0] : null;
  }
  return null;
}

export async function scanTicket(image: { buffer: Buffer; contentType: string }): Promise<TicketScanResult> {
  const reading = await readTicket(image);
  if (!reading.isTicket) return { isTicket: false, reading, confirmed: false, draft: null };

  const date = reading.date && DATE_RE.test(reading.date) ? reading.date : undefined;
  const time = reading.time && TIME_RE.test(reading.time) ? reading.time : undefined;
  const venue = reading.venueName ? venueByName(reading.venueName, reading.venueCity) : null;
  const match = venue && date && reading.dateCertain ? await confirm(reading, venue, date) : null;

  const draft: TicketDraft = {
    type: reading.type,
    title: match?.title ?? fallbackTitle(reading),
    subtitle: match?.subtitle ?? clean(reading.tourName),
    venueName: venue?.name ?? clean(reading.venueName),
    venueCity: (venue?.city ?? clean(reading.venueCity))?.split(',')[0].trim(),
    date,
    eventTime: match?.time ?? time,
    seat: seatLabel(reading),
    externalSource: match?.externalSource,
    externalId: match?.externalId,
    metadata: {
      detectedFrom: 'ticket',
      ...(match ? match.details : {}),
      ...(!reading.dateCertain && { dateGuessed: true }),
    },
  };
  return { isTicket: true, reading, confirmed: Boolean(match), draft };
}
