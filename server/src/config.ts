import dotenv from 'dotenv';
dotenv.config();

function requireEnv(key: string, fallback?: string): string {
  const value = process.env[key] || fallback;
  if (!value) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
}

const isProduction = process.env.NODE_ENV === 'production';

// Normalize: a trailing slash on CLIENT_URL would produce `//api/...` callback
// URLs (breaking Google's redirect_uri match) and break CORS origin comparison.
const clientUrl = (process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/+$/, '');

// The iOS app (Capacitor) loads the client from capacitor://localhost, so the API must
// accept that origin too. Extra origins can be added with CORS_EXTRA_ORIGINS (comma-separated).
const allowedOrigins = [
  clientUrl,
  'capacitor://localhost',
  ...(process.env.CORS_EXTRA_ORIGINS || '').split(',').map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean),
];

export const config = {
  port: parseInt(process.env.PORT || '3001', 10),
  jwtSecret: isProduction ? requireEnv('JWT_SECRET') : (process.env.JWT_SECRET || 'dev-secret'),
  jwtRefreshSecret: isProduction ? requireEnv('JWT_REFRESH_SECRET') : (process.env.JWT_REFRESH_SECRET || 'dev-refresh-secret'),
  clientUrl,
  allowedOrigins,
  // Custom URL scheme the iOS app registers, used to hand OAuth codes back to the app.
  iosUrlScheme: process.env.IOS_URL_SCHEME || 'stubapp',
  nodeEnv: process.env.NODE_ENV || 'development',
  databaseUrl: requireEnv('DATABASE_URL', isProduction ? undefined : 'postgresql://stub:stub@localhost:5432/stub_dev'),
  redis: {
    url: process.env.REDIS_URL || 'redis://localhost:6379',
  },
  oauth: {
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID || '',
      clientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
      callbackUrl: `${clientUrl}/api/auth/google/callback`,
    },
    apple: {
      clientId: process.env.APPLE_CLIENT_ID || '',
      teamId: process.env.APPLE_TEAM_ID || '',
      keyId: process.env.APPLE_KEY_ID || '',
      privateKey: process.env.APPLE_PRIVATE_KEY || '',
      // Bundle ID of the iOS app; the audience of identity tokens from native Sign in with Apple.
      bundleId: process.env.APPLE_BUNDLE_ID || '',
      callbackUrl: `${clientUrl}/api/auth/apple/callback`,
    },
  },
  sportsDb: {
    // TheSportsDB v1. The public test key '123' caps results (3 games per day per
    // query), so photo scans miss most games; set a premium key in production.
    apiKey: process.env.THESPORTSDB_API_KEY || '123',
    baseUrl: process.env.THESPORTSDB_BASE_URL || 'https://www.thesportsdb.com/api/v1/json',
  },
  photoScan: {
    // Each scan request looks up at most this many venue visits (venue + day),
    // most recent first, so one big photo library can't run for minutes or
    // burn the sports/setlist API quotas.
    maxVisits: Number(process.env.PHOTO_SCAN_MAX_VISITS) || 30,
    // Scan requests allowed per user per hour.
    hourlyLimit: Number(process.env.PHOTO_SCAN_HOURLY_LIMIT) || 10,
  },
  setlistFm: {
    // Concert history for photo scans. Free key: https://www.setlist.fm/settings/api
    // Without one, photo scans only find sports games.
    apiKey: process.env.SETLISTFM_API_KEY || '',
    baseUrl: process.env.SETLISTFM_BASE_URL || 'https://api.setlist.fm/rest/1.0',
  },
  ticketScan: {
    // Reading ticket photos uses Claude (vision). Without a key the feature is off.
    anthropicApiKey: process.env.ANTHROPIC_API_KEY || '',
    model: process.env.TICKET_SCAN_MODEL || 'claude-opus-5-5',
    // Scans allowed per user per hour (each one is a paid API call).
    hourlyLimit: Number(process.env.TICKET_SCAN_HOURLY_LIMIT) || 20,
  },
  storage: {
    driver: process.env.STORAGE_DRIVER || 'local', // 'local' | 's3'
    s3: {
      bucket: process.env.S3_BUCKET || '',
      region: process.env.S3_REGION || 'auto',
      endpoint: process.env.S3_ENDPOINT || '', // set for S3-compatible (e.g. Cloudflare R2)
      accessKeyId: process.env.S3_ACCESS_KEY_ID || '',
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY || '',
      publicBaseUrl: process.env.S3_PUBLIC_BASE_URL || '', // public bucket/CDN base URL
      // Virtual-hosted addresses (bucket.endpoint) by default, as Railway buckets,
      // AWS S3 and Cloudflare R2 expect. Set to 'true' for endpoints that need path style.
      forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
    },
  },
};
