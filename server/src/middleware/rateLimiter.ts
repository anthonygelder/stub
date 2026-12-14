import rateLimit, { ipKeyGenerator, Store } from 'express-rate-limit';
import { config } from '../config';
import { RedisStore } from 'rate-limit-redis';
import { redis } from '../lib/redis';

// Default to express-rate-limit's in-memory store, which always works (per
// instance) and never blocks requests if Redis is down. Opt in to a shared
// Redis store only with RATE_LIMIT_REDIS=true (for multi-instance deployments
// with a confirmed-reachable Redis).
function makeStore(): Store | undefined {
  if (process.env.RATE_LIMIT_REDIS !== 'true') return undefined;
  try {
    return new RedisStore({
      // ioredis: redis.call(cmd, ...args)
      sendCommand: (...args: string[]) => redis.call(args[0], ...args.slice(1)) as Promise<any>,
      prefix: 'rl:',
    });
  } catch {
    return undefined;
  }
}

export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 20, // 20 requests per window
  standardHeaders: true,
  legacyHeaders: false,
  store: makeStore(),
  message: { error: 'Too many requests, please try again later.' },
});

export const strictAuthLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5, // 5 attempts per 15 min for login specifically
  standardHeaders: true,
  legacyHeaders: false,
  store: makeStore(),
  message: { error: 'Too many login attempts, please try again later.' },
});

export const uploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30, // 30 uploads per 15 min
  standardHeaders: true,
  legacyHeaders: false,
  store: makeStore(),
  message: { error: 'Too many uploads, please try again later.' },
});

// Photo scans call TheSportsDB and setlist.fm, so cap them per signed-in user.
// Mount after `authenticate` so req.userId is set.
export const photoScanLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  limit: () => config.photoScan.hourlyLimit,
  keyGenerator: (req) => (req as any).userId ?? ipKeyGenerator(req.ip ?? ''),
  standardHeaders: true,
  legacyHeaders: false,
  store: makeStore(),
  message: { error: 'Too many photo scans. Please try again in an hour.' },
});

// Ticket scans call Claude, so cap them per signed-in user.
export const ticketScanLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  limit: () => config.ticketScan.hourlyLimit,
  keyGenerator: (req) => (req as any).userId ?? ipKeyGenerator(req.ip ?? ''),
  standardHeaders: true,
  legacyHeaders: false,
  store: makeStore(),
  message: { error: 'Too many ticket scans. Please try again in an hour.' },
});

// "Find my game" calls TheSportsDB; generous, but per signed-in user.
export const gameLookupLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  limit: 120,
  keyGenerator: (req) => (req as any).userId ?? ipKeyGenerator(req.ip ?? ''),
  standardHeaders: true,
  legacyHeaders: false,
  store: makeStore(),
  message: { error: 'Too many game lookups. Please try again later.' },
});
