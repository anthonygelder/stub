import { useEffect, useState } from 'react';
import { StubCard, TYPE_CONFIG } from './StubCard';
import { assetUrl } from '../lib/platform';
import { scoreOf, shortScore } from '../lib/score';

type GridStub = Parameters<typeof StubCard>[0]['stub'] & { photoUrl?: string | null };

interface StubGridProps {
  stubs: GridStub[];
  ownerHandle?: string;
}

/** Compact tiles, several per row. Tapping one opens the full stub. */
export function StubGrid({ stubs, ownerHandle }: StubGridProps) {
  const [openId, setOpenId] = useState<string | null>(null);
  const open = stubs.find((s) => s.id === openId);

  return (
    <>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        {stubs.map((stub) => (
          <StubTile key={stub.id} stub={stub} onOpen={() => setOpenId(stub.id)} />
        ))}
      </div>
      {open && <StubModal stub={open} ownerHandle={ownerHandle} onClose={() => setOpenId(null)} />}
    </>
  );
}

function StubTile({ stub, onOpen }: { stub: GridStub; onOpen: () => void }) {
  const { event } = stub;
  const type = TYPE_CONFIG[event.type] || TYPE_CONFIG.custom;
  const date = new Date(event.eventDate).toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
  });
  const photo = assetUrl(stub.photoUrl);
  const score = event.type === 'sports' ? scoreOf(event.metadata) : null;

  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`${event.title}, ${date}`}
      className="relative aspect-[3/4] rounded-xl overflow-hidden border text-left transition-transform duration-200 hover:scale-[1.02] active:scale-[0.98] focus:outline-none focus-visible:ring-2 focus-visible:ring-stub-accent"
      style={{ backgroundColor: '#161616', borderColor: 'rgba(255,255,255,0.06)' }}
    >
      {photo ? (
        <>
          <img src={photo} alt="" loading="lazy" className="absolute inset-0 w-full h-full object-cover" />
          <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/40 to-transparent" />
        </>
      ) : (
        <>
          <div className={`absolute inset-0 bg-gradient-to-b ${type.gradient}`} />
          <div className="absolute top-1/4 inset-x-0 text-center text-5xl opacity-80 select-none" aria-hidden>
            {type.emoji}
          </div>
        </>
      )}

      <div className="absolute inset-x-0 bottom-0 p-3">
        <p className="text-[10px] font-semibold tracking-wider" style={{ color: type.accent }}>{date.toUpperCase()}</p>
        <p className="font-bold leading-tight line-clamp-2 text-white">{event.title}</p>
        {score && <p className="text-xs font-bold tabular-nums mt-0.5" style={{ color: type.accent }}>{shortScore(score)}</p>}
        {event.venueName && <p className="text-xs text-gray-400 truncate mt-0.5">{event.venueName}</p>}
      </div>
    </button>
  );
}

function StubModal({ stub, ownerHandle, onClose }: { stub: GridStub; ownerHandle?: string; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={stub.event.title}
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm overflow-y-auto p-4 flex items-start sm:items-center justify-center"
      onClick={onClose}
    >
      <div className="w-full max-w-md my-8" onClick={(e) => e.stopPropagation()}>
        <div className="flex justify-end mb-2">
          <button type="button" onClick={onClose} className="text-gray-400 hover:text-white text-sm px-2 py-1">
            Close ✕
          </button>
        </div>
        <StubCard stub={stub} ownerHandle={ownerHandle} />
      </div>
    </div>
  );
}
