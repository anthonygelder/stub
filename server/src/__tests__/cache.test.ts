import { describe, it, expect, vi, afterEach } from 'vitest';
import { redis, cacheGet, cacheSet } from '../lib/redis';

describe('optional Redis cache', () => {
  afterEach(() => vi.restoreAllMocks());

  it('skips Redis at once when it isn’t connected, instead of waiting for retries', async () => {
    const get = vi.spyOn(redis, 'get');
    const setex = vi.spyOn(redis, 'setex');
    const realStatus = redis.status;
    (redis as any).status = 'reconnecting';
    try {
      const started = Date.now();
      expect(await cacheGet('anything')).toBeNull();
      await cacheSet('anything', 60, '1');
      expect(Date.now() - started).toBeLessThan(100);
      expect(get).not.toHaveBeenCalled();
      expect(setex).not.toHaveBeenCalled();
    } finally {
      (redis as any).status = realStatus;
    }
  });
});
