import { apiSuccess, withApi } from "@/server/api/handler";
import { pingRedis } from "@/server/cache/redis";
import { prisma } from "@/server/db/prisma";
import { logger } from "@/server/observability/logger";

export const dynamic = "force-dynamic";

export const GET = withApi(async () => {
  let databaseUp = false;
  try {
    await prisma.$queryRaw`SELECT 1`;
    databaseUp = true;
  } catch (error) {
    logger.warn("health.database_check_failed", {
      error: error instanceof Error ? error.message : "unknown",
    });
  }

  const redisUp = await pingRedis();
  const healthy = databaseUp && redisUp;

  return apiSuccess(
    {
      status: healthy ? "ok" : "degraded",
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
      services: {
        database: databaseUp ? "up" : "down",
        redis: redisUp ? "up" : "down",
      },
    },
    { status: healthy ? 200 : 503 },
  );
});
