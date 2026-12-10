import { useEffect } from 'react';
import { Routes, Route, useNavigate } from 'react-router-dom';
import { NavBar } from './components/NavBar';
import { HomePage } from './pages/HomePage';
import { LoginPage } from './pages/LoginPage';
import { RegisterPage } from './pages/RegisterPage';
import { ProfilePage } from './pages/ProfilePage';
import { NewStubPage } from './pages/NewStubPage';
import { FeedPage } from './pages/FeedPage';
import { ImportPage } from './pages/ImportPage';
import { ImportReviewPage } from './pages/ImportReviewPage';
import { SettingsPage } from './pages/SettingsPage';
import { OAuthCallbackPage } from './pages/OAuthCallbackPage';
import { PrivacyPage } from './pages/PrivacyPage';
import { TermsPage } from './pages/TermsPage';
import { isNativeApp, IOS_URL_SCHEME } from './lib/platform';

// In the iPhone app, Google sign-in runs in the system browser and comes back
// through the custom URL scheme (stubapp://oauth?code=...). Route it to /oauth.
function useNativeDeepLinks() {
  const navigate = useNavigate();
  useEffect(() => {
    if (!isNativeApp) return;
    let remove: (() => void) | undefined;
    (async () => {
      const { App: CapApp } = await import('@capacitor/app');
      const { Browser } = await import('@capacitor/browser');
      const handle = await CapApp.addListener('appUrlOpen', ({ url }) => {
        if (!url.startsWith(`${IOS_URL_SCHEME}://`)) return;
        const parsed = new URL(url.replace(`${IOS_URL_SCHEME}://`, 'https://app/'));
        if (parsed.pathname === '/oauth') {
          Browser.close().catch(() => {});
          navigate(`/oauth${parsed.search}`, { replace: true });
        }
      });
      remove = () => handle.remove();
    })();
    return () => remove?.();
  }, [navigate]);
}

export default function App() {
  useNativeDeepLinks();
  return (
    <>
      <NavBar />
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/oauth" element={<OAuthCallbackPage />} />
        <Route path="/new" element={<NewStubPage />} />
        <Route path="/feed" element={<FeedPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/privacy" element={<PrivacyPage />} />
        <Route path="/terms" element={<TermsPage />} />
        <Route path="/import" element={<ImportPage />} />
        <Route path="/import/review" element={<ImportReviewPage />} />
        <Route path="/:handle" element={<ProfilePage />} />
      </Routes>
    </>
  );
}
