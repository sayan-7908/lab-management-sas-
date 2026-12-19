import Redis from "ioredis";
import { getEnv } from "@/env";
import { logger } from "@/server/observability/logger";

const globalForRedis = globalThis as unknown as {
  redis: Redis | undefined;
};

export function getRedis(): Redis {
  if (globalForRedis.redis) return globalForRedis.redis;

  const env = getEnv();
  const client = new Redis(env.REDIS_URL, {
    lazyConnect: true,
    enableReadyCheck: true,
    connectTimeout: 2_000,
    commandTimeout: 2_000,
    maxRetriesPerRequest: 1,
    retryStrategy(times) {
      return Math.min(times * 250, 2_000);
    },
  });

  // ioredis emits connection errors on the client; log them without crashing
  // the web process. Callers decide whether to fall back.
  client.on("error", (error: Error) => {
    logger.warn("redis.connection_error", { error: error.message });
  });

  globalForRedis.redis = client;
  return client;
}

export async function pingRedis(): Promise<boolean> {
  try {
    const response = await getRedis().ping();
    return response === "PONG";
  } catch (error) {
    logger.warn("redis.ping_failed", {
      error: error instanceof Error ? error.message : "unknown",
    });
    return false;
  }
}

export async function disconnectRedis(): Promise<void> {
  const client = globalForRedis.redis;
  if (!client) return;
  globalForRedis.redis = undefined;
  try {
    await client.quit();
  } catch {
    client.disconnect();
  }
}
