// Reads a photo of a physical ticket with Claude (vision + structured output).
// Only the image goes to Anthropic; nothing about the user is sent.

import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import * as z from 'zod/v4';
import { config } from '../config';
import { logger } from './logger';

export const EVENT_TYPES = ['concert', 'sports', 'comedy', 'theater', 'flight', 'custom'] as const;

const TicketSchema = z.object({
  isTicket: z.boolean().describe('False if the photo is not a ticket, stub, wristband or boarding pass'),
  type: z.enum(EVENT_TYPES),
  title: z.string().nullable().describe('The event as people would name it, e.g. "Taylor Swift" or "Panthers at Bears"'),
  performer: z.string().nullable().describe('Headlining artist or comedian'),
  tourName: z.string().nullable(),
  homeTeam: z.string().nullable(),
  awayTeam: z.string().nullable(),
  venueName: z.string().nullable(),
  venueCity: z.string().nullable().describe('City, with state or province if known, e.g. "Chicago, IL"'),
  date: z.string().nullable().describe('YYYY-MM-DD'),
  dateCertain: z.boolean().describe('False if any part of the date (often the year) was guessed'),
  time: z.string().nullable().describe('24-hour HH:MM event or doors time'),
  section: z.string().nullable(),
  row: z.string().nullable(),
  seat: z.string().nullable(),
});

export type TicketReading = z.infer<typeof TicketSchema>;

const SYSTEM = `You read photos of physical event tickets and ticket stubs (concerts, games, comedy, theater, boarding passes) and pull out what event it was.

Read only what is printed. Tickets are often worn, faded, torn, rotated or partly covered; use what is legible and leave a field null rather than invent it. Sports tickets usually print "Away at Home" or "Away vs Home"; the venue's team is the home team. If the year is missing, use the printed weekday to pick the year when you can and set dateCertain to false. Ignore barcodes, prices, terms and ads.`;

// Carries its own HTTP status so the central error handler reports it.
export class TicketScanError extends Error {
  constructor(message: string, public statusCode: number, public code: string) {
    super(message);
  }
}

let client: Anthropic | null = null;

export function ticketScanEnabled(): boolean {
  return Boolean(config.ticketScan.anthropicApiKey);
}

export async function readTicket(image: { buffer: Buffer; contentType: string }): Promise<TicketReading> {
  if (!ticketScanEnabled()) {
    throw new TicketScanError('Ticket scanning is not set up on this server.', 503, 'TICKET_SCAN_DISABLED');
  }
  client ??= new Anthropic({ apiKey: config.ticketScan.anthropicApiKey, timeout: 60_000 });

  let response;
  try {
    response = await client.beta.messages.parse({
      model: config.ticketScan.model,
      max_tokens: 4096,
      // A short extraction: low effort keeps it fast and cheap.
      output_config: { effort: 'low', format: betaZodOutputFormat(TicketSchema) },
      // If the model declines, retry on Anthropic's default fallback model.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: SYSTEM,
      messages: [{
        role: 'user',
        content: [
          {
            type: 'image',
            source: {
              type: 'base64',
              media_type: image.contentType as 'image/jpeg' | 'image/png' | 'image/webp',
              data: image.buffer.toString('base64'),
            },
          },
          { type: 'text', text: 'What event is this ticket for?' },
        ],
      }],
    });
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) {
      throw new TicketScanError('Ticket scanning is busy. Please try again in a minute.', 503, 'TICKET_SCAN_BUSY');
    }
    if (err instanceof Anthropic.APIError) {
      logger.error('Ticket scan: Claude request failed', { status: err.status, message: err.message });
      throw new TicketScanError('Could not read the ticket. Please try again.', 502, 'TICKET_SCAN_FAILED');
    }
    throw err;
  }

  if (response.stop_reason === 'refusal' || !response.parsed_output) {
    logger.warn('Ticket scan: no reading', { stopReason: response.stop_reason });
    throw new TicketScanError('Could not read the ticket. Try a clearer photo.', 422, 'TICKET_UNREADABLE');
  }
  return response.parsed_output;
}
