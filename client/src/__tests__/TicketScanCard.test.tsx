import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import { TicketScanCard } from '../components/TicketScanCard';

vi.mock('../api/client', () => ({ api: { get: vi.fn(), post: vi.fn() } }));
vi.mock('../lib/ticketImage', () => ({ prepareTicketImage: vi.fn(async () => 'data:image/jpeg;base64,AAAA') }));
const navigate = vi.fn();
vi.mock('react-router-dom', async (orig) => ({ ...(await orig<any>()), useNavigate: () => navigate }));

import { api } from '../api/client';

const gameDraft = {
  type: 'sports', title: 'Chicago Bears vs Carolina Panthers', subtitle: 'NFL · 36–10',
  venueName: 'Soldier Field', venueCity: 'Chicago', date: '2024-10-06', eventTime: '12:00',
  seat: 'Section 122, Row 8, Seat 14', externalSource: 'thesportsdb', externalId: '222',
  metadata: { detectedFrom: 'ticket' },
};

const renderCard = () => render(<BrowserRouter><TicketScanCard /></BrowserRouter>);
const pickTicket = () => fireEvent.change(screen.getByTestId('ticket-input'), {
  target: { files: [new File(['x'], 'ticket.jpg', { type: 'image/jpeg' })] },
});

describe('TicketScanCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (api.get as any).mockResolvedValue({ data: { enabled: true } });
  });

  it('hides itself when the server has no ticket scanning', async () => {
    (api.get as any).mockResolvedValue({ data: { enabled: false } });
    const { container } = renderCard();
    await waitFor(() => expect(container.textContent).toBe(''));
  });

  it('reads a ticket, then imports the confirmed event with the seat and keeps the photo', async () => {
    (api.post as any).mockImplementation(async (url: string) => {
      if (url === '/import/ticket/scan') return { data: { isTicket: true, confirmed: true, draft: gameDraft } };
      if (url === '/import/batch') return { data: { stubs: [{ id: 'stub-1' }] } };
      return { data: {} };
    });
    renderCard();
    await waitFor(() => expect((screen.getByRole('button', { name: /photograph a ticket/i }) as HTMLButtonElement).disabled).toBe(false));
    pickTicket();

    await screen.findByText(/found it: chicago bears vs carolina panthers/i);
    expect((screen.getByLabelText('Seat') as HTMLInputElement).value).toBe('Section 122, Row 8, Seat 14');
    expect(api.post).toHaveBeenCalledWith('/import/ticket/scan', { image: 'data:image/jpeg;base64,AAAA' });

    fireEvent.click(screen.getByRole('button', { name: /add to my stubs/i }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/import/review'));
    const batch = (api.post as any).mock.calls.find((c: any[]) => c[0] === '/import/batch')[1];
    expect(batch.source).toBe('ticket');
    expect(batch.items[0]).toMatchObject({
      type: 'sports', title: 'Chicago Bears vs Carolina Panthers', eventDate: '2024-10-06T00:00:00.000Z',
      externalSource: 'thesportsdb', externalId: '222', personalData: { seat: 'Section 122, Row 8, Seat 14' },
    });
    // The ticket photo is only read, never uploaded or kept.
    expect((api.post as any).mock.calls.some((c: any[]) => String(c[0]).startsWith('/upload/'))).toBe(false);
  });

  it('lets the user fill in a missing date and drops the event link after edits', async () => {
    (api.post as any).mockImplementation(async (url: string) => {
      if (url === '/import/ticket/scan') return { data: { isTicket: true, confirmed: true, draft: { ...gameDraft, date: undefined } } };
      return { data: { stubs: [{ id: 'stub-2' }] } };
    });
    renderCard();
    await waitFor(() => expect((screen.getByRole('button', { name: /photograph a ticket/i }) as HTMLButtonElement).disabled).toBe(false));
    pickTicket();

    const add = await screen.findByRole('button', { name: /add to my stubs/i });
    expect((add as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Date *'), { target: { value: '2024-10-13' } });
    fireEvent.click(add);

    await waitFor(() => expect(navigate).toHaveBeenCalled());
    const item = (api.post as any).mock.calls.find((c: any[]) => c[0] === '/import/batch')[1].items[0];
    expect(item.eventDate).toBe('2024-10-13T00:00:00.000Z');
    expect(item.externalId).toBeUndefined();
  });

  it('explains when the photo is not a ticket or the server refuses', async () => {
    (api.post as any).mockResolvedValueOnce({ data: { isTicket: false, confirmed: false, draft: null } });
    renderCard();
    await waitFor(() => expect((screen.getByRole('button', { name: /photograph a ticket/i }) as HTMLButtonElement).disabled).toBe(false));
    pickTicket();
    await screen.findByText(/doesn’t look like a ticket/i);

    (api.post as any).mockRejectedValueOnce({ response: { status: 429, data: { error: 'Too many ticket scans. Please try again in an hour.' } } });
    pickTicket();
    await screen.findByText(/too many ticket scans/i);
  });
});
