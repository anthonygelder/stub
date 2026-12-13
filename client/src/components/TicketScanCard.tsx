import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { prepareTicketImage } from '../lib/ticketImage';

export interface TicketDraft {
  type: string;
  title: string;
  subtitle?: string;
  venueName?: string;
  venueCity?: string;
  date?: string;
  eventTime?: string;
  seat?: string;
  externalSource?: string;
  externalId?: string;
  metadata: Record<string, any>;
}

interface ScanResult {
  isTicket: boolean;
  confirmed: boolean;
  draft: TicketDraft | null;
}

type Phase =
  | { kind: 'idle' }
  | { kind: 'reading'; image?: string }
  | { kind: 'review'; image: string; confirmed: boolean; draft: TicketDraft }
  | { kind: 'saving'; image: string };

const EVENT_TYPES = [
  { value: 'concert', label: '🎵 Concert' },
  { value: 'sports', label: '⚽ Sports' },
  { value: 'comedy', label: '🎤 Comedy' },
  { value: 'theater', label: '🎭 Theater' },
  { value: 'flight', label: '✈️ Flight' },
  { value: 'custom', label: '✨ Other' },
];

export function TicketScanCard() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();

  useEffect(() => {
    api.get('/import/ticket/status')
      .then((r) => setEnabled(Boolean(r.data?.enabled)))
      .catch(() => setEnabled(false));
  }, []);

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    setPhase({ kind: 'reading' });
    let image: string;
    try {
      image = await prepareTicketImage(file);
    } catch {
      setError('Could not open that image. Try a JPEG or PNG photo.');
      setPhase({ kind: 'idle' });
      return;
    }
    setPhase({ kind: 'reading', image });
    try {
      const { data } = await api.post<ScanResult>('/import/ticket/scan', { image });
      if (!data.isTicket || !data.draft) {
        setError('That doesn’t look like a ticket. Try a photo with the whole ticket in view.');
        setPhase({ kind: 'idle' });
        return;
      }
      setPhase({ kind: 'review', image, confirmed: data.confirmed, draft: data.draft });
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Could not read the ticket. Please try again.');
      setPhase({ kind: 'idle' });
    }
  };

  const save = async (draft: TicketDraft, image: string) => {
    setPhase({ kind: 'saving', image });
    setError('');
    try {
      const { data } = await api.post('/import/batch', {
        source: 'ticket',
        items: [{
          type: draft.type,
          title: draft.title.trim(),
          subtitle: draft.subtitle || undefined,
          venueName: draft.venueName?.trim() || undefined,
          venueCity: draft.venueCity?.trim() || undefined,
          eventDate: `${draft.date}T00:00:00.000Z`,
          eventTime: draft.eventTime || undefined,
          externalSource: draft.externalSource,
          externalId: draft.externalId,
          metadata: draft.metadata,
          personalData: draft.seat?.trim() ? { seat: draft.seat.trim() } : {},
        }],
      });
      // Keep the ticket photo as the stub's proof. Best effort: the draft is already saved.
      const stubId = data?.stubs?.[0]?.id;
      if (stubId) await api.post(`/upload/proof/${stubId}`, { image }).catch(() => {});
      navigate('/import/review');
    } catch {
      setError('Could not add it. Please try again.');
      setPhase({ kind: 'review', image, confirmed: false, draft });
    }
  };

  if (enabled === false) return null;

  return (
    <div className="card mb-6">
      <h2 className="font-semibold mb-1">Scan a ticket stub</h2>
      <p className="text-gray-400 text-sm mb-4">
        Take a photo of a paper ticket and Stub will work out the event. You can check the details before it’s added.
      </p>

      {error && <div className="bg-stub-red/10 border border-stub-red/30 text-stub-red rounded-lg p-3 text-sm mb-4">{error}</div>}

      <input ref={fileRef} type="file" accept="image/*" onChange={handleFile} className="hidden" data-testid="ticket-input" />

      {phase.kind === 'idle' && (
        <button onClick={() => fileRef.current?.click()} disabled={enabled === null} className="btn-primary w-full">
          Photograph a Ticket
        </button>
      )}

      {phase.kind === 'reading' && (
        <div className="flex items-center gap-3">
          {phase.image && <img src={phase.image} alt="Your ticket" className="w-16 h-16 object-cover rounded-lg" />}
          <p className="text-sm text-gray-300">Reading your ticket…</p>
        </div>
      )}

      {phase.kind === 'saving' && <p className="text-sm text-gray-300">Adding to your drafts…</p>}

      {phase.kind === 'review' && (
        <TicketReview
          key={phase.image}
          phase={phase}
          onSave={(d) => save(d, phase.image)}
          onRetake={() => fileRef.current?.click()}
        />
      )}
    </div>
  );
}

function TicketReview({ phase, onSave, onRetake }: {
  phase: Extract<Phase, { kind: 'review' }>;
  onSave: (draft: TicketDraft) => void;
  onRetake: () => void;
}) {
  const [draft, setDraft] = useState<TicketDraft>(phase.draft);
  const set = (field: keyof TicketDraft) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setDraft((d) => ({ ...d, [field]: e.target.value }));

  // Edited title or date no longer matches the looked-up event, so drop the link.
  const edited = draft.title !== phase.draft.title || draft.date !== phase.draft.date || draft.type !== phase.draft.type;
  const ready = draft.title.trim() && draft.date;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    onSave(edited ? { ...draft, externalSource: undefined, externalId: undefined, subtitle: undefined } : draft);
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="flex items-start gap-3">
        <img src={phase.image} alt="Your ticket" className="w-20 h-20 object-cover rounded-lg shrink-0" />
        <p className="text-sm text-gray-300">
          {phase.confirmed && !edited
            ? `✓ Found it: ${phase.draft.title}${phase.draft.subtitle ? ` (${phase.draft.subtitle})` : ''}.`
            : 'Here’s what we read. Check it and fill in anything missing.'}
          {draft.metadata?.dateGuessed && draft.date === phase.draft.date && (
            <span className="block text-xs text-stub-accent mt-1">The year wasn’t printed, so check the date.</span>
          )}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="ticket-type" className="block text-xs text-gray-400 mb-1">Type</label>
          <select id="ticket-type" className="input-field" value={draft.type} onChange={set('type')}>
            {EVENT_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="ticket-date" className="block text-xs text-gray-400 mb-1">Date *</label>
          <input id="ticket-date" type="date" className="input-field" value={draft.date ?? ''} onChange={set('date')} required />
        </div>
      </div>
      <div>
        <label htmlFor="ticket-title" className="block text-xs text-gray-400 mb-1">Event *</label>
        <input id="ticket-title" type="text" className="input-field" value={draft.title} onChange={set('title')} required />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="ticket-venue" className="block text-xs text-gray-400 mb-1">Venue</label>
          <input id="ticket-venue" type="text" className="input-field" value={draft.venueName ?? ''} onChange={set('venueName')} />
        </div>
        <div>
          <label htmlFor="ticket-city" className="block text-xs text-gray-400 mb-1">City</label>
          <input id="ticket-city" type="text" className="input-field" value={draft.venueCity ?? ''} onChange={set('venueCity')} />
        </div>
      </div>
      <div>
        <label htmlFor="ticket-seat" className="block text-xs text-gray-400 mb-1">Seat</label>
        <input id="ticket-seat" type="text" className="input-field" value={draft.seat ?? ''} onChange={set('seat')} />
      </div>

      <div className="flex gap-2 pt-1">
        <button type="submit" disabled={!ready} className="btn-primary flex-1">Add to my stubs</button>
        <button type="button" onClick={onRetake} className="btn-secondary">Retake</button>
      </div>
    </form>
  );
}
