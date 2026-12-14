import Redis from 'ioredis';
import { config } from '../config';

export const redis = new Redis(config.redis.url, {
  maxRetriesPerRequest: 3,
  lazyConnect: true,
  // Railway's private network (*.railway.internal) is IPv6-only; ioredis defaults
  // to IPv4 lookups, which yields ENOTFOUND. family: 0 resolves both stacks.
  family: 0,
});

// Name the host and port (never the password) so a wrong REDIS_URL is easy to
// spot, and log a repeating error at most once a minute instead of every retry.
function describeTarget(url: string): string {
  try {
    const u = new URL(url);
    return `${u.hostname || '(no host)'}:${u.port || '6379'}`;
  } catch {
    return '(REDIS_URL could not be parsed)';
  }
}
const redisTarget = describeTarget(config.redis.url);
let lastErrorMessage = '';
let lastErrorAt = 0;

redis.on('error', (err) => {
  const now = Date.now();
  if (err.message === lastErrorMessage && now - lastErrorAt < 60_000) return;
  lastErrorMessage = err.message;
  lastErrorAt = now;
  console.warn(`Redis connection error (${redisTarget}):`, err.message);
});

export function redisReady(): boolean {
  return redis.status === 'ready';
}

// Optional caching. When Redis isn't connected, skip it at once: a command
// would otherwise wait through ioredis's retries (seconds) before failing.
export async function cacheGet(key: string): Promise<string | null> {
  if (!redisReady()) return null;
  try {
    return await redis.get(key);
  } catch {
    return null;
  }
}

export async function cacheSet(key: string, ttlSeconds: number, value: string): Promise<void> {
  if (!redisReady()) return;
  try {
    await redis.setex(key, ttlSeconds, value);
  } catch { /* cache is optional */ }
}

export async function connectRedis() {
  await redis.connect();
  await redis.ping();
}

export async function addToFeed(userId: string, stubId: string, timestamp: number) {
  const key = `feed:${userId}`;
  await redis.zadd(key, timestamp, stubId);
  await redis.zremrangebyrank(key, 0, -501);
}

export async function getFeed(userId: string, cursor?: number, limit = 20) {
  const key = `feed:${userId}`;
  if (cursor) {
    return redis.zrevrangebyscore(key, cursor - 1, '-inf', 'LIMIT', 0, limit);
  }
  return redis.zrevrange(key, 0, limit - 1);
}

export async function cacheEvent(eventId: string, data: any, ttl = 3600) {
  await redis.setex(`event:${eventId}`, ttl, JSON.stringify(data));
}

export async function getCachedEvent(eventId: string) {
  const raw = await redis.get(`event:${eventId}`);
  return raw ? JSON.parse(raw) : null;
}

// Single-use OAuth exchange codes — avoids putting tokens in the redirect URL.
// When Redis isn't reachable, codes are kept in this process's memory instead,
// so Google sign-in keeps working. That is safe with a single server instance;
// with several instances, Redis must be reachable.
const memoryCodes = new Map<string, { userId: string; expiresAt: number }>();

function pruneMemoryCodes(now = Date.now()) {
  for (const [code, entry] of memoryCodes) {
    if (entry.expiresAt <= now) memoryCodes.delete(code);
  }
}

export async function storeOAuthCode(code: string, userId: string, ttlSec = 60) {
  if (redisReady()) {
    try {
      await redis.setex(`oauth_code:${code}`, ttlSec, userId);
      return;
    } catch {
      // Fall through to the in-memory store.
    }
  }
  pruneMemoryCodes();
  memoryCodes.set(code, { userId, expiresAt: Date.now() + ttlSec * 1000 });
}

export async function consumeOAuthCode(code: string): Promise<string | null> {
  const local = memoryCodes.get(code);
  if (local) {
    memoryCodes.delete(code);
    return local.expiresAt > Date.now() ? local.userId : null;
  }
  if (!redisReady()) return null;
  // GETDEL is atomic, so a code can only be redeemed once.
  try {
    return await redis.getdel(`oauth_code:${code}`);
  } catch {
    return null;
  }
}

export async function incrementCorroborationCount(eventId: string) {
  return redis.incr(`corroboration:${eventId}`);
}

export async function getCorroborationCount(eventId: string) {
  const count = await redis.get(`corroboration:${eventId}`);
  return count ? parseInt(count) : 0;
}
