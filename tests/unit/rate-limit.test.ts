import type Redis from "ioredis";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MemoryRateLimitStore,
  RateLimiter,
  RedisRateLimitStore,
  type RateLimitStore,
} from "@/server/rate-limit";

describe("MemoryRateLimitStore", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-19T10:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("counts within a window and resets afterwards", async () => {
    const store = new MemoryRateLimitStore();

    await expect(store.increment("key", 10_000)).resolves.toEqual({
      count: 1,
      ttlMs: 10_000,
    });
    vi.advanceTimersByTime(4_000);
    await expect(store.increment("key", 10_000)).resolves.toEqual({
      count: 2,
      ttlMs: 6_000,
    });

    vi.advanceTimersByTime(6_000);
    await expect(store.increment("key", 10_000)).resolves.toEqual({
      count: 1,
      ttlMs: 10_000,
    });
  });

  it("tracks separate keys independently", async () => {
    const store = new MemoryRateLimitStore();
    await store.increment("a", 1_000);
    await store.increment("a", 1_000);
    await expect(store.increment("b", 1_000)).resolves.toEqual({
      count: 1,
      ttlMs: 1_000,
    });
  });
});

describe("RateLimiter", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-19T10:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("allows requests up to the limit and blocks the next one", async () => {
    const limiter = new RateLimiter(new MemoryRateLimitStore());

    const first = await limiter.consume("login:ip:1.2.3.4", 2, 60);
    expect(first).toMatchObject({ allowed: true, limit: 2, remaining: 1 });
    expect(first.resetAt.toISOString()).toBe("2026-12-19T10:01:00.000Z");

    const second = await limiter.consume("login:ip:1.2.3.4", 2, 60);
    expect(second).toMatchObject({ allowed: true, limit: 2, remaining: 0 });

    const third = await limiter.consume("login:ip:1.2.3.4", 2, 60);
    expect(third).toMatchObject({ allowed: false, limit: 2, remaining: 0 });
  });

  it("recovers after the window expires", async () => {
    const limiter = new RateLimiter(new MemoryRateLimitStore());
    await limiter.consume("key", 1, 30);
    expect((await limiter.consume("key", 1, 30)).allowed).toBe(false);

    vi.advanceTimersByTime(30_000);
    expect((await limiter.consume("key", 1, 30)).allowed).toBe(true);
  });

  it("falls back to the in-memory store when the primary store fails", async () => {
    const failingPrimary: RateLimitStore = {
      increment: vi.fn().mockRejectedValue(new Error("redis down")),
    };
    const fallback = new MemoryRateLimitStore();
    const limiter = new RateLimiter(failingPrimary, fallback);

    const result = await limiter.consume("key", 1, 60);
    expect(result.allowed).toBe(true);
    expect(failingPrimary.increment).toHaveBeenCalledWith("rl:key", 60_000);

    const second = await limiter.consume("key", 1, 60);
    expect(second.allowed).toBe(false);
  });

  it("clamps windowSeconds to at least one second", async () => {
    const increment = vi
      .fn()
      .mockResolvedValue({ count: 1, ttlMs: 1_000 });
    const limiter = new RateLimiter({ increment });

    await limiter.consume("key", 5, 0);
    expect(increment).toHaveBeenCalledWith("rl:key", 1_000);
  });
});

describe("RedisRateLimitStore", () => {
  it("uses the Lua increment script and parses the result", async () => {
    const evalMock = vi.fn().mockResolvedValue([3, 4_500]);
    const store = new RedisRateLimitStore({
      eval: evalMock,
    } as unknown as Redis);

    await expect(store.increment("rl:test", 60_000)).resolves.toEqual({
      count: 3,
      ttlMs: 4_500,
    });

    expect(evalMock).toHaveBeenCalledWith(
      expect.stringContaining('redis.call("INCR", KEYS[1])'),
      1,
      "rl:test",
      "60000",
    );
  });

  it("falls back to the window duration when Redis returns no TTL", async () => {
    const store = new RedisRateLimitStore({
      eval: vi.fn().mockResolvedValue([1, -1]),
    } as unknown as Redis);

    await expect(store.increment("rl:test", 90_000)).resolves.toEqual({
      count: 1,
      ttlMs: 90_000,
    });
  });
});
