import { Capacitor } from '@capacitor/core';

/** True inside the iOS app (Capacitor), false on the web. */
export const isNativeApp = Capacitor.isNativePlatform();

/**
 * Where the API lives. On the web the client is served by the API server, so this is
 * empty (same origin). The iOS app loads from capacitor://localhost, so its build sets
 * VITE_API_URL to the production server, e.g. https://stub.up.railway.app
 */
export const API_ORIGIN = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');
export const API_BASE = `${API_ORIGIN}/api`;

/** Public web address used for share links (the app's own origin isn't shareable). */
export const WEB_ORIGIN = isNativeApp ? API_ORIGIN : window.location.origin;

/** Server-relative media URLs (/media/...) need the API origin inside the iOS app. */
export function assetUrl(url?: string | null): string | undefined {
  if (!url) return undefined;
  return url.startsWith('/') ? `${API_ORIGIN}${url}` : url;
}

/** Contact address shown in the app and policies (App Review 1.2 requires published contact info). */
export const SUPPORT_EMAIL = import.meta.env.VITE_SUPPORT_EMAIL || 'support@example.com';

/** Custom URL scheme the iOS app registers (must match IOS_URL_SCHEME on the server). */
export const IOS_URL_SCHEME = import.meta.env.VITE_IOS_URL_SCHEME || 'stubapp';
