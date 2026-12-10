import { useState } from 'react';
import { isNativeApp, WEB_ORIGIN } from '../lib/platform';

interface ShareButtonProps {
  stubId: string;
  label?: string;
}

export function ShareButton({ stubId, label = 'Share' }: ShareButtonProps) {
  const [copied, setCopied] = useState(false);

  const handleShare = async () => {
    const url = `${WEB_ORIGIN}/${stubId}`;
    if (isNativeApp) {
      // Native iOS share sheet.
      try {
        const { Share } = await import('@capacitor/share');
        await Share.share({ title: 'Stub', url });
      } catch { /* user cancelled share */ }
      return;
    }
    if (navigator.share) {
      try { await navigator.share({ title: 'Stub', url }); } catch { /* user cancelled share */ }
    } else {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <button onClick={handleShare} className="btn-secondary text-xs px-3 py-1.5">
      {copied ? 'Copied!' : label}
    </button>
  );
}
