import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { useAuth } from '../store/auth';
import { API_BASE, isNativeApp } from '../lib/platform';

/**
 * Google and Apple sign-in buttons.
 * - Web: Google redirects through the server as before.
 * - iOS app: Google opens in the system browser (Google blocks embedded web views) and
 *   returns via the app's URL scheme (handled in App.tsx). Sign in with Apple uses the
 *   native sheet (required by App Review 4.8 because Google sign-in is offered).
 */
export function SocialSignIn() {
  const { setUser } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState('');

  const googleUrl = `${API_BASE}/auth/google${isNativeApp ? '?platform=ios' : ''}`;

  const signInWithGoogle = async (e: React.MouseEvent) => {
    if (!isNativeApp) return; // plain link on the web
    e.preventDefault();
    const { Browser } = await import('@capacitor/browser');
    await Browser.open({ url: googleUrl, presentationStyle: 'popover' });
  };

  const signInWithApple = async () => {
    setError('');
    try {
      const { SignInWithApple } = await import('@capacitor-community/apple-sign-in');
      const { response } = await SignInWithApple.authorize({
        clientId: '', // unused on iOS; the bundle ID is the audience
        redirectURI: '',
        scopes: 'email name',
      });
      const { data } = await api.post('/auth/apple', {
        identityToken: response.identityToken,
        givenName: response.givenName,
        familyName: response.familyName,
      });
      localStorage.setItem('accessToken', data.accessToken);
      localStorage.setItem('refreshToken', data.refreshToken);
      setUser(data.user);
      navigate(`/${data.user.handle}`);
    } catch (err: any) {
      // Closing Apple's sheet is not an error worth showing.
      if (String(err?.message || '').includes('1001')) return;
      setError(err?.response?.data?.error || 'Sign in with Apple failed');
    }
  };

  return (
    <div className="space-y-3">
      {error && (
        <div className="bg-stub-red/10 border border-stub-red/30 text-stub-red rounded-lg p-3 text-sm">{error}</div>
      )}

      {isNativeApp && (
        <button
          type="button"
          onClick={signInWithApple}
          className="w-full flex items-center justify-center gap-2 rounded-lg bg-white text-black font-semibold py-2.5"
        >
          <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M16.37 12.53c-.02-2.3 1.88-3.41 1.97-3.46-1.07-1.57-2.74-1.79-3.34-1.81-1.42-.14-2.77.84-3.49.84-.72 0-1.83-.82-3.01-.8-1.55.02-2.98.9-3.78 2.29-1.61 2.8-.41 6.94 1.16 9.21.77 1.11 1.68 2.36 2.88 2.31 1.16-.05 1.59-.75 2.99-.75 1.39 0 1.79.75 3.01.72 1.24-.02 2.03-1.13 2.79-2.25.88-1.29 1.24-2.54 1.26-2.6-.03-.01-2.41-.93-2.44-3.7zM14.08 5.77c.64-.78 1.07-1.85.95-2.92-.92.04-2.04.61-2.7 1.38-.59.68-1.11 1.78-.97 2.83 1.03.08 2.08-.52 2.72-1.29z" />
          </svg>
          Sign in with Apple
        </button>
      )}

      <a
        href={googleUrl}
        onClick={signInWithGoogle}
        className="btn-secondary w-full flex items-center justify-center gap-2"
      >
        <svg className="w-5 h-5" viewBox="0 0 24 24" aria-hidden="true">
          <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"/>
          <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
          <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
          <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
        </svg>
        Sign in with Google
      </a>
    </div>
  );
}
