import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { disconnectRedis, getRedis, pingRedis } from "@/server/cache/redis";
import { RateLimiter, RedisRateLimitStore } from "@/server/rate-limit";

const redisAvailable = await pingRedis();

describe.skipIf(!redisAvailable)("RedisRateLimitStore (live Redis)", () => {
  const prefix = `test:${randomUUID()}`;
  const keysToDelete: string[] = [];

  afterAll(async () => {
    if (redisAvailable) {
      const redis = getRedis();
      if (keysToDelete.length > 0) {
        await redis.del(...keysToDelete);
      }
      await disconnectRedis();
    }
  });

  it("increments counters atomically, sets a TTL, and enforces limits", async () => {
    const redis = getRedis();
    const limiter = new RateLimiter(new RedisRateLimitStore(redis));
    const key = `${prefix}:login`;
    const redisKey = `rl:${key}`;
    keysToDelete.push(redisKey);

    const first = await limiter.consume(key, 2, 5);
    expect(first).toMatchObject({ allowed: true, limit: 2, remaining: 1 });

    const second = await limiter.consume(key, 2, 5);
    expect(second).toMatchObject({ allowed: true, limit: 2, remaining: 0 });

    const third = await limiter.consume(key, 2, 5);
    expect(third).toMatchObject({ allowed: false, limit: 2, remaining: 0 });

    const rawValue = await redis.get(redisKey);
    expect(rawValue).toBe("3");
    const ttlMs = await redis.pttl(redisKey);
    expect(ttlMs).toBeGreaterThan(0);
    expect(ttlMs).toBeLessThanOrEqual(5_000);

    // Deleting the key resets the bucket.
    await redis.del(redisKey);
    const afterReset = await limiter.consume(key, 2, 5);
    expect(afterReset).toMatchObject({ allowed: true, limit: 2, remaining: 1 });
  });
});
