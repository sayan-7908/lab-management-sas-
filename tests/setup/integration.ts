import { afterAll } from "vitest";
import { disconnectRedis } from "@/server/cache/redis";
import { prisma } from "@/server/db/prisma";

afterAll(async () => {
  await prisma.$disconnect();
  await disconnectRedis();
});
