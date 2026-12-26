import { execFileSync } from "node:child_process";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { Redis } from "ioredis";
import {
  getE2eAccounts,
  getE2eDatabaseUrl,
  getE2eRedisUrl,
  getE2eServerEnv,
} from "./env";

const APP_TABLES = [
  "AuditLog",
  "SystemSetting",
  "Notification",
  "Leaderboard",
  "Announcement",
  "MarksAdjustment",
  "QuestionGrade",
  "AssignmentGrade",
  "SubmissionResult",
  "Submission",
  "StudentProgress",
  "TestCase",
  "ProblemTemplate",
  "AssignmentQuestion",
  "AssignmentBatch",
  "Assignment",
  "Problem",
  "LabSchedule",
  "LabEnrollment",
  "LabBatch",
  "TeacherLabAssignment",
  "Student",
  "Teacher",
  "Lab",
  "Course",
  "Batch",
  "Department",
  "Semester",
  "AcademicSession",
  "User",
] as const;

function runNodeScript(script: string, env: Record<string, string>): void {
  const tsxCli = path.resolve(
    process.cwd(),
    "node_modules",
    "tsx",
    "dist",
    "cli.mjs",
  );
  try {
    execFileSync(process.execPath, [tsxCli, script], {
      cwd: process.cwd(),
      env: { ...process.env, ...env },
      stdio: "pipe",
    });
  } catch (error) {
    const failure = error as {
      stdout?: Buffer | string;
      stderr?: Buffer | string;
      message?: string;
    };
    const output = `${String(failure.stdout ?? "")}\n${String(failure.stderr ?? "")}`.trim();
    throw new Error(
      `E2E setup command "${script}" failed.\n${output || failure.message || ""}`,
    );
  }
}

export default async function globalSetup(): Promise<void> {
  const serverEnv = getE2eServerEnv();
  const databaseUrl = getE2eDatabaseUrl();
  const accounts = getE2eAccounts();

  if (!accounts.adminPassword || !accounts.demoEmailPassword) {
    throw new Error(
      "E2E requires SEED_ADMIN_PASSWORD and SEED_DEMO_PASSWORD in the environment or .env.",
    );
  }

  // Ensure the dedicated test database schema is up to date.
  const prismaCli = path.resolve(
    process.cwd(),
    "node_modules",
    "prisma",
    "build",
    "index.js",
  );
  execFileSync(process.execPath, [prismaCli, "migrate", "deploy"], {
    cwd: process.cwd(),
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: "pipe",
  });

  // Reset every application table so E2E state is deterministic.
  const prisma = new PrismaClient({
    datasources: { db: { url: databaseUrl } },
  });
  try {
    const tableList = APP_TABLES.map((table) => `"${table}"`).join(", ");
    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE ${tableList} RESTART IDENTITY CASCADE`,
    );
  } finally {
    await prisma.$disconnect();
  }

  // Seed demo accounts and Phase 1-4 demo data (idempotent; dev seed mode).
  runNodeScript("prisma/seed.ts", {
    ...serverEnv,
    NODE_ENV: "development",
    DATABASE_URL: databaseUrl,
  });

  // Flush the local test Redis database (queue + rate-limit + leaderboard keys).
  const redis = new Redis(getE2eRedisUrl(), {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    connectTimeout: 3_000,
    enableReadyCheck: false,
  });
  try {
    await redis.connect();
    await redis.flushdb();
  } catch (error) {
    throw new Error(
      `E2E requires a reachable local Redis instance for BullMQ (${getE2eRedisUrl()}): ${
        error instanceof Error ? error.message : "connection failed"
      }`,
    );
  } finally {
    redis.disconnect();
  }
}
