import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import { useAuth } from '../store/auth';

const REASONS: { value: string; label: string }[] = [
  { value: 'spam', label: 'Spam or fake' },
  { value: 'harassment', label: 'Harassment or bullying' },
  { value: 'hate', label: 'Hate speech' },
  { value: 'sexual', label: 'Sexual content' },
  { value: 'violence', label: 'Violence or threats' },
  { value: 'impersonation', label: 'Impersonation' },
  { value: 'other', label: 'Something else' },
];

interface ReportMenuProps {
  /** What is being reported: a stub (by id) or a user (by id). */
  target: { type: 'stub' | 'user'; id: string };
  /** Handle of the person who owns the content, for the Block option. */
  ownerHandle?: string;
  ownerId?: string;
}

/**
 * "•••" menu to report content or block its owner (App Review Guideline 1.2).
 * Hidden for signed-out visitors and on your own content.
 */
export function ReportMenu({ target, ownerHandle, ownerId }: ReportMenuProps) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState('spam');
  const [details, setDetails] = useState('');
  const [message, setMessage] = useState('');

  if (!user) return null;
  // Only offer this on content whose owner we know isn't the viewer.
  if (!ownerHandle && !ownerId) return null;
  if (ownerId && ownerId === user.id) return null;
  if (ownerHandle && ownerHandle === user.handle) return null;

  const submitReport = async () => {
    try {
      await api.post('/moderation/reports', {
        targetType: target.type,
        targetId: target.id,
        reason,
        details: details || undefined,
      });
      setMessage('Thanks. We review reports within 24 hours.');
      setReporting(false);
    } catch {
      setMessage('Could not send the report. Please try again.');
    }
  };

  const block = async () => {
    if (!ownerHandle) return;
    if (!window.confirm(`Block @${ownerHandle}? You won't see each other's stubs or profiles.`)) return;
    try {
      await api.post('/moderation/blocks', { handle: ownerHandle });
      setMessage(`@${ownerHandle} is blocked.`);
      setOpen(false);
      queryClient.invalidateQueries();
    } catch {
      setMessage('Could not block. Please try again.');
    }
  };

  return (
    <div className="relative inline-block text-left" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        aria-label="More options"
        onClick={() => { setOpen((o) => !o); setMessage(''); }}
        className="text-gray-400 hover:text-white px-2 py-1 text-lg leading-none"
      >
        •••
      </button>

      {open && (
        <div className="absolute right-0 z-20 mt-1 w-64 rounded-xl border border-stub-border bg-stub-card p-2 shadow-xl text-sm">
          {!reporting ? (
            <>
              <button type="button" className="block w-full text-left px-3 py-2 rounded-lg hover:bg-white/5"
                onClick={() => setReporting(true)}>
                Report {target.type === 'stub' ? 'this stub' : 'this profile'}
              </button>
              {ownerHandle && (
                <button type="button" className="block w-full text-left px-3 py-2 rounded-lg hover:bg-white/5 text-stub-red"
                  onClick={block}>
                  Block @{ownerHandle}
                </button>
              )}
            </>
          ) : (
            <div className="space-y-2 p-1">
              <label className="block text-gray-400 text-xs" htmlFor="report-reason">Why are you reporting this?</label>
              <select id="report-reason" className="input-field text-sm" value={reason} onChange={(e) => setReason(e.target.value)}>
                {REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
              </select>
              <textarea className="input-field text-sm" rows={2} maxLength={1000} placeholder="Anything else? (optional)"
                value={details} onChange={(e) => setDetails(e.target.value)} />
              <div className="flex gap-2">
                <button type="button" className="btn-secondary text-xs flex-1" onClick={() => setReporting(false)}>Cancel</button>
                <button type="button" className="btn-primary text-xs flex-1" onClick={submitReport}>Send report</button>
              </div>
            </div>
          )}
          {message && <p className="px-3 py-2 text-xs text-gray-400">{message}</p>}
        </div>
      )}
      {!open && message && <span className="ml-2 text-xs text-gray-400">{message}</span>}
    </div>
  );
}
