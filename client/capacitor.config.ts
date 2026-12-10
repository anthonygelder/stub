import type { CapacitorConfig } from '@capacitor/cli';

// Bundle ID must match the App ID registered in the Apple Developer account
// and APPLE_BUNDLE_ID on the server (used to check Sign in with Apple tokens).
const config: CapacitorConfig = {
  appId: 'com.anthonygelder.stub',
  appName: 'Stub',
  webDir: 'dist',
  ios: {
    contentInset: 'automatic',
  },
};

export default config;
