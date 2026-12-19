import type Redis from "ioredis";
import { getRedis } from "@/server/cache/redis";
import { logger } from "@/server/observability/logger";

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: Date;
}

export interface RateLimitStore {
  increment(
    key: string,
    windowMs: number,
  ): Promise<{ count: number; ttlMs: number }>;
}

interface Bucket {
  count: number;
  resetAt: number;
}

/** In-process store used for tests and as a last-resort Redis fallback. */
export class MemoryRateLimitStore implements RateLimitStore {
  private readonly buckets = new Map<string, Bucket>();

  async increment(
    key: string,
    windowMs: number,
  ): Promise<{ count: number; ttlMs: number }> {
    const now = Date.now();
    const current = this.buckets.get(key);

    if (!current || current.resetAt <= now) {
      const resetAt = now + windowMs;
      this.buckets.set(key, { count: 1, resetAt });
      this.cleanup(now);
      return { count: 1, ttlMs: windowMs };
    }

    current.count += 1;
    return { count: current.count, ttlMs: current.resetAt - now };
  }

  clear(): void {
    this.buckets.clear();
  }

  private cleanup(now: number): void {
    if (this.buckets.size < 500) return;
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) this.buckets.delete(key);
    }
  }
}

const INCREMENT_WITH_TTL_SCRIPT = `
local current = redis.call("INCR", KEYS[1])
if current == 1 then
  redis.call("PEXPIRE", KEYS[1], ARGV[1])
end
local ttl = redis.call("PTTL", KEYS[1])
return { current, ttl }
`;

export class RedisRateLimitStore implements RateLimitStore {
  constructor(private readonly redis: Redis) {}

  async increment(
    key: string,
    windowMs: number,
  ): Promise<{ count: number; ttlMs: number }> {
    const result = (await this.redis.eval(
      INCREMENT_WITH_TTL_SCRIPT,
      1,
      key,
      String(windowMs),
    )) as [number, number];

    const count = Number(result[0]);
    const ttl = Number(result[1]);
    return { count, ttlMs: ttl > 0 ? ttl : windowMs };
  }
}

export class RateLimiter {
  private readonly fallback: RateLimitStore;

  constructor(
    private readonly primary: RateLimitStore,
    fallback?: RateLimitStore,
  ) {
    this.fallback = fallback ?? new MemoryRateLimitStore();
  }

  async consume(
    key: string,
    limit: number,
    windowSeconds: number,
  ): Promise<RateLimitResult> {
    const windowMs = Math.max(1, windowSeconds) * 1_000;
    let result: { count: number; ttlMs: number };

    try {
      result = await this.primary.increment(`rl:${key}`, windowMs);
    } catch (error) {
      logger.warn("rate_limit.primary_failed_using_fallback", {
        key,
        error: error instanceof Error ? error.message : "unknown",
      });
      result = await this.fallback.increment(`rl:${key}`, windowMs);
    }

    const resetAt = new Date(Date.now() + result.ttlMs);
    const remaining = Math.max(0, limit - result.count);
    return {
      allowed: result.count <= limit,
      limit,
      remaining,
      resetAt,
    };
  }
}

const globalForRateLimiter = globalThis as unknown as {
  rateLimiter: RateLimiter | undefined;
};

export function getRateLimiter(): RateLimiter {
  if (!globalForRateLimiter.rateLimiter) {
    globalForRateLimiter.rateLimiter = new RateLimiter(
      new RedisRateLimitStore(getRedis()),
    );
  }
  return globalForRateLimiter.rateLimiter;
}

/** Creates an isolated limiter for unit/integration tests. */
export function createMemoryRateLimiter(): RateLimiter {
  return new RateLimiter(new MemoryRateLimitStore());
}

export function resetRateLimiterForTests(): void {
  globalForRateLimiter.rateLimiter = undefined;
}
