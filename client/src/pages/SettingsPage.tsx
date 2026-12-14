import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { isNativeApp, SUPPORT_EMAIL } from '../lib/platform';
import { api } from '../api/client';
import { useAuth } from '../store/auth';
import { FavoriteTeamsCard } from '../components/FavoriteTeamsCard';

export function SettingsPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [message, setMessage] = useState('');
  const [blocked, setBlocked] = useState<{ handle: string; displayName: string }[]>([]);
  const [confirmText, setConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!user) return;
    api.get('/moderation/blocks').then(({ data }) => setBlocked(data)).catch(() => {});
  }, [user]);

  const unblock = async (handle: string) => {
    try {
      await api.delete(`/moderation/blocks/${handle}`);
      setBlocked((b) => b.filter((x) => x.handle !== handle));
    } catch { setMessage('Could not unblock. Please try again.'); }
  };

  // Permanent account deletion, offered in the app (App Review Guideline 5.1.1(v)).
  const deleteAccount = async () => {
    if (confirmText !== 'DELETE') return;
    setDeleting(true);
    try {
      await api.delete('/users/me', { data: { confirm: 'DELETE' } });
      localStorage.removeItem('accessToken');
      localStorage.removeItem('refreshToken');
      useAuth.getState().setUser(null);
      navigate('/', { replace: true });
    } catch {
      setMessage('Could not delete your account. Please try again or contact support.');
      setDeleting(false);
    }
  };

  const handleUpgrade = async () => {
    try {
      const { data } = await api.post('/billing/create-checkout');
      window.location.href = data.url;
    } catch { setMessage('Upgrade not available'); }
  };

  return (
    <div className="min-h-screen max-w-lg mx-auto p-4">
      <h1 className="text-2xl font-bold mb-6">Settings</h1>

      {message && <div className="bg-stub-accent/10 border border-stub-accent/30 text-stub-accent rounded-lg p-3 text-sm mb-4">{message}</div>}

      <div className="card mb-4">
        <h2 className="font-semibold mb-3">Account</h2>
        <div className="space-y-2 text-sm">
          <p><span className="text-gray-400">Handle:</span> @{user?.handle}</p>
          <p><span className="text-gray-400">Email:</span> {user?.email}</p>
          <p><span className="text-gray-400">Plan:</span> <span className="text-stub-accent font-semibold">Stub {user?.planTier === 'plus' ? '+' : 'Free'}</span></p>
        </div>
      </div>

      <FavoriteTeamsCard />

      {!isNativeApp && user?.planTier !== 'plus' && (
        <div className="card mb-4">
          <h2 className="font-semibold mb-3">Upgrade to Stub+</h2>
          <p className="text-gray-400 text-sm mb-3">Premium templates, wallet sync, Year in Review without watermark, and more.</p>
          <button onClick={handleUpgrade} className="btn-primary w-full text-sm">Upgrade — $4/month</button>
        </div>
      )}

      <div className="card mb-4">
        <h2 className="font-semibold mb-3">Year in Review</h2>
        <p className="text-gray-400 text-sm mb-3">See your {new Date().getFullYear()} stats.</p>
        <button onClick={async () => {
          try {
            const { data } = await api.get(`/year-in-review/${new Date().getFullYear()}`, { responseType: 'blob' });
            const url = URL.createObjectURL(data);
            window.open(url);
          } catch { setMessage('Failed to generate'); }
        }} className="btn-secondary w-full text-sm">Generate {new Date().getFullYear()} Review</button>
      </div>

      <div className="card mb-4">
        <h2 className="font-semibold mb-3">Blocked accounts</h2>
        {blocked.length === 0 ? (
          <p className="text-gray-400 text-sm">You haven't blocked anyone.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {blocked.map((b) => (
              <li key={b.handle} className="flex items-center justify-between">
                <span>@{b.handle}</span>
                <button onClick={() => unblock(b.handle)} className="btn-secondary text-xs px-3 py-1">Unblock</button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="card mb-4">
        <h2 className="font-semibold mb-3">Help and legal</h2>
        <div className="space-y-2 text-sm">
          <p><Link to="/privacy" className="text-stub-accent hover:underline">Privacy Policy</Link></p>
          <p><Link to="/terms" className="text-stub-accent hover:underline">Terms of Use</Link></p>
          <p className="text-gray-400">Contact: <a href={`mailto:${SUPPORT_EMAIL}`} className="text-stub-accent hover:underline">{SUPPORT_EMAIL}</a></p>
        </div>
      </div>

      <button onClick={() => { logout(); navigate('/'); }} className="btn-secondary w-full text-sm text-stub-red border-stub-red/30 mb-8">
        Log Out
      </button>

      <div className="card mb-8 border-stub-red/30">
        <h2 className="font-semibold mb-2 text-stub-red">Delete account</h2>
        <p className="text-gray-400 text-sm mb-3">
          This permanently deletes your profile, stubs, photos, collections, follows and reactions. It can't be undone.
        </p>
        <label htmlFor="confirm-delete" className="block text-xs text-gray-400 mb-1">Type DELETE to confirm</label>
        <input
          id="confirm-delete"
          className="input-field text-sm mb-3"
          value={confirmText}
          onChange={(e) => setConfirmText(e.target.value)}
          autoCapitalize="characters"
          autoComplete="off"
        />
        <button
          onClick={deleteAccount}
          disabled={confirmText !== 'DELETE' || deleting}
          className="btn-secondary w-full text-sm text-stub-red border-stub-red/30 disabled:opacity-40"
        >
          {deleting ? 'Deleting...' : 'Delete my account'}
        </button>
      </div>
    </div>
  );
}
