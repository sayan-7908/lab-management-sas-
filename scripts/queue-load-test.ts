/**
 * Submission queue load test for Phase 7.
 *
 * Creates a batch of PENDING submissions in an isolated test/perf database,
 * enqueues them on a dedicated BullMQ queue, starts the real worker entrypoint
 * against the local mock Judge0 HTTP contract server, and measures end-to-end
 * queue throughput and completion latency. This validates application/queue
 * plumbing only; it is NOT a real Judge0 CE sandbox or resource-limit test.
 *
 * Usage:
 *   QUEUE_LOAD_DATABASE_URL=postgresql://.../college_code_hub_test \
 *   QUEUE_LOAD_REDIS_URL=redis://127.0.0.1:6380/14 \
 *   QUEUE_LOAD_JOBS=100 QUEUE_LOAD_CONCURRENCY=8 \
 *   npm run perf:queue
 */
import "dotenv/config";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { Queue } from "bullmq";
import Redis from "ioredis";
import { PrismaClient } from "@prisma/client";

function positiveInt(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}.`);
  }
  return parsed;
}

const jobCount = positiveInt("QUEUE_LOAD_JOBS", 100, 1, 5_000);
const workerConcurrency = positiveInt("QUEUE_LOAD_CONCURRENCY", 8, 1, 50);
const timeoutSeconds = positiveInt("QUEUE_LOAD_TIMEOUT_SECONDS", 180, 10, 1_800);
const judge0Port = positiveInt("QUEUE_LOAD_JUDGE0_PORT", 2369, 1024, 65_535);
const workerHealthPort = positiveInt("QUEUE_LOAD_WORKER_HEALTH_PORT", 3011, 1024, 65_535);
const queueName = process.env.QUEUE_LOAD_QUEUE_NAME ?? "code-submissions-load";
const queuePrefix = process.env.QUEUE_LOAD_QUEUE_PREFIX ?? "college-code-hub-load";
const judge0Token = process.env.QUEUE_LOAD_JUDGE0_TOKEN ?? "queue-load-judge0-token-value";
const keepRows = process.env.QUEUE_LOAD_KEEP === "1";
const jsonOut = process.env.QUEUE_LOAD_JSON_OUT?.trim();

const databaseUrl =
  process.env.QUEUE_LOAD_DATABASE_URL?.trim() ||
  process.env.PERF_DATABASE_URL?.trim() ||
  process.env.TEST_DATABASE_URL?.trim() ||
  "";
const redisUrl =
  process.env.QUEUE_LOAD_REDIS_URL?.trim() ||
  process.env.LIVE_BULLMQ_REDIS_URL?.trim() ||
  process.env.REDIS_URL?.trim() ||
  "";

if (!databaseUrl) {
  throw new Error("Set QUEUE_LOAD_DATABASE_URL, PERF_DATABASE_URL, or TEST_DATABASE_URL.");
}
if (!redisUrl) {
  throw new Error("Set QUEUE_LOAD_REDIS_URL, LIVE_BULLMQ_REDIS_URL, or REDIS_URL.");
}

const databaseName = decodeURIComponent(new URL(databaseUrl).pathname.replace(/^\//, ""));
if (!/(test|perf)/i.test(databaseName)) {
  throw new Error(
    `Refusing to run against database "${databaseName}" because its name does not contain "test" or "perf".`,
  );
}

const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });

const IDS = {
  department: "00000003-0000-4000-8000-000000000001",
  session: "00000005-0000-4000-8000-000000000001",
  semester: "00000004-0000-4000-8000-000000000001",
  batch: "00000006-0000-4000-8000-000000000001",
  teacherUser: "00000011-0000-4000-8000-000000000001",
  studentUser: "00000012-0000-4000-8000-000000000001",
  student: "00000021-0000-4000-8000-000000000001",
  lab: "00000030-0000-4000-8000-000000000001",
  problem: "00000040-0000-4000-8000-000000000001",
  testCase: (order: number) =>
    `00000041-0000-4000-8000-${order.toString(16).padStart(12, "0")}`,
};

async function ensureDataset(): Promise<void> {
  await prisma.$executeRawUnsafe(`
    INSERT INTO "Department" (id, code, name, "shortName", "isActive", "createdAt", "updatedAt")
    VALUES ('${IDS.department}', 'QLDEPT', 'Queue Load Department', 'QLD', true, now(), now())
    ON CONFLICT (id) DO NOTHING
  `);
  await prisma.$executeRawUnsafe(`
    INSERT INTO "AcademicSession" (id, name, "startDate", "endDate", "isActive", "createdAt", "updatedAt")
    VALUES ('${IDS.session}', 'Queue Load Session', DATE '2025-01-01', DATE '2027-12-31', true, now(), now())
    ON CONFLICT (id) DO NOTHING
  `);
  await prisma.$executeRawUnsafe(`
    INSERT INTO "Semester" (id, number, label, "createdAt", "updatedAt")
    VALUES ('${IDS.semester}', 1, 'Semester 1', now(), now())
    ON CONFLICT (id) DO NOTHING
  `);
  await prisma.$executeRawUnsafe(`
    INSERT INTO "Batch" (id, code, name, "departmentId", "admissionYear", "createdAt", "updatedAt")
    VALUES ('${IDS.batch}', 'QLBATCH001', 'Queue Load Batch', '${IDS.department}', 2024, now(), now())
    ON CONFLICT (id) DO NOTHING
  `);
  await prisma.$executeRawUnsafe(`
    INSERT INTO "User" (id, name, email, "passwordHash", role, status, "createdAt", "updatedAt")
    VALUES ('${IDS.teacherUser}', 'Queue Load Teacher', 'queue-load-teacher@perf.local', 'not-a-login', 'TEACHER', 'ACTIVE', now(), now())
    ON CONFLICT (id) DO NOTHING
  `);
  await prisma.$executeRawUnsafe(`
    INSERT INTO "User" (id, name, email, "passwordHash", role, status, "createdAt", "updatedAt")
    VALUES ('${IDS.studentUser}', 'Queue Load Student', 'queue-load-student@perf.local', 'not-a-login', 'STUDENT', 'ACTIVE', now(), now())
    ON CONFLICT (id) DO NOTHING
  `);
  await prisma.$executeRawUnsafe(`
    INSERT INTO "Student" (id, "userId", "studentId", "departmentId", "currentSemesterId", "batchId", "rollNumber", "admissionYear", "createdAt", "updatedAt")
    VALUES ('${IDS.student}', '${IDS.studentUser}', 'QL-00001', '${IDS.department}', '${IDS.semester}', '${IDS.batch}', 'QLROLL1', 2024, now(), now())
    ON CONFLICT (id) DO NOTHING
  `);
  await prisma.$executeRawUnsafe(`
    INSERT INTO "Lab" (id, code, name, "roomNumber", capacity, status, "createdAt", "updatedAt")
    VALUES ('${IDS.lab}', 'QLLAB01', 'Queue Load Lab', 'QL1', 60, 'ACTIVE', now(), now())
    ON CONFLICT (id) DO NOTHING
  `);
  await prisma.$executeRawUnsafe(`
    INSERT INTO "Problem" (id, slug, title, description, difficulty, visibility, status, "labId", "createdById", "timeLimitMs", "memoryLimitKb", "createdAt", "updatedAt")
    VALUES ('${IDS.problem}', 'queue-load-problem', 'Queue Load Problem', 'Synthetic problem for queue load test.', 'EASY', 'LAB', 'PUBLISHED', '${IDS.lab}', '${IDS.teacherUser}', 2000, 262144, now(), now())
    ON CONFLICT (id) DO NOTHING
  `);
  for (let order = 1; order <= 4; order += 1) {
    await prisma.$executeRawUnsafe(`
      INSERT INTO "TestCase" (id, "problemId", input, "expectedOutput", explanation, "isHidden", "order")
      VALUES ('${IDS.testCase(order)}', '${IDS.problem}', 'queue-in-${order}', 'queue-out-${order}', 'queue load test case', ${order > 2}, ${order})
      ON CONFLICT (id) DO NOTHING
    `);
  }
}

async function waitForHttp(url: string, label: string, timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError = "no response";
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : "request failed";
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
  }
  throw new Error(`${label} did not become healthy: ${lastError}`);
}

function stopChild(child: ChildProcess | null, label: string): Promise<void> {
  if (!child || child.exitCode !== null) return Promise.resolve();
  return new Promise((resolveStop) => {
    const timer = setTimeout(() => {
      if (process.platform === "win32" && child.pid) {
        spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
      } else {
        child.kill("SIGKILL");
      }
      resolveStop();
    }, 5_000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolveStop();
    });
    child.kill();
    if (process.platform === "win32" && child.pid) {
      // Ensure the tsx/node child tree is terminated on Windows.
      setTimeout(() => {
        if (child.exitCode === null) {
          spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
        }
      }, 1_500);
    }
    void label;
  });
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index]!;
}

function round(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

async function main(): Promise<void> {
  console.log(
    `Queue load test: jobs=${jobCount} concurrency=${workerConcurrency} database="${databaseName}" queue=${queuePrefix}:${queueName}`,
  );

  await ensureDataset();

  const mockProcess = spawn(
    process.execPath,
    ["--import", "tsx", "scripts/mock-judge0.ts"],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        NODE_ENV: "test",
        MOCK_JUDGE0_PORT: String(judge0Port),
        JUDGE0_AUTH_TOKEN: judge0Token,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let mockOutput = "";
  mockProcess.stdout?.on("data", (chunk: Buffer) => {
    mockOutput += chunk.toString();
  });
  mockProcess.stderr?.on("data", (chunk: Buffer) => {
    mockOutput += chunk.toString();
  });

  const workerProcess = spawn(
    process.execPath,
    ["--import", "tsx", "src/worker/index.ts"],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        NODE_ENV: "test",
        DATABASE_URL: databaseUrl,
        REDIS_URL: redisUrl,
        NEXTAUTH_URL: process.env.NEXTAUTH_URL ?? "http://localhost:3000",
        NEXTAUTH_SECRET:
          process.env.NEXTAUTH_SECRET ??
          "queue-load-test-secret-value-at-least-32-characters",
        JUDGE0_URL: `http://127.0.0.1:${judge0Port}`,
        JUDGE0_AUTH_TOKEN: judge0Token,
        JUDGE0_POLL_INTERVAL_MS: "100",
        JUDGE0_POLL_MAX_ATTEMPTS: "50",
        SUBMISSION_QUEUE_NAME: queueName,
        SUBMISSION_QUEUE_PREFIX: queuePrefix,
        SUBMISSION_WORKER_CONCURRENCY: String(workerConcurrency),
        SUBMISSION_JOB_ATTEMPTS: "3",
        SUBMISSION_JOB_BACKOFF_MS: "500",
        SUBMISSION_SWEEP_INTERVAL_MS: "3600000",
        LEADERBOARD_REBUILD_INTERVAL_MS: "3600000",
        NOTIFICATION_JOB_INTERVAL_MS: "3600000",
        WORKER_HEALTH_PORT: String(workerHealthPort),
        LOG_LEVEL: "error",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let workerOutput = "";
  workerProcess.stdout?.on("data", (chunk: Buffer) => {
    workerOutput += chunk.toString();
  });
  workerProcess.stderr?.on("data", (chunk: Buffer) => {
    workerOutput += chunk.toString();
  });

  const queueConnection = new Redis(redisUrl, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    connectionName: "college-code-hub-queue-load",
  });
  const queue = new Queue(queueName, { connection: queueConnection, prefix: queuePrefix });

  const createdIds: string[] = [];
  let exitCode = 0;

  try {
    await waitForHttp(`http://127.0.0.1:${judge0Port}/health`, "mock Judge0");
    await waitForHttp(`http://127.0.0.1:${workerHealthPort}/health`, "submission worker");
    console.log("Mock Judge0 and submission worker are healthy.");

    const now = new Date();
    const rows = Array.from({ length: jobCount }, () => ({
      id: randomUUID(),
      studentId: IDS.student,
      problemId: IDS.problem,
      labId: IDS.lab,
      language: "PYTHON" as const,
      sourceCode: 'print("queue-load")',
      isRunOnly: false,
      status: "PENDING" as const,
      submittedAt: now,
    }));
    await prisma.submission.createMany({ data: rows });
    createdIds.push(...rows.map((row) => row.id));

    const enqueuedAt = new Map<string, number>();
    const enqueueStarted = performance.now();
    for (const row of rows) {
      enqueuedAt.set(row.id, Date.now());
      await queue.add(
        "judge-submission",
        { submissionId: row.id },
        {
          jobId: row.id,
          attempts: 3,
          backoff: { type: "exponential", delay: 500 },
          removeOnComplete: { age: 3_600, count: 1_000 },
          removeOnFail: { age: 86_400, count: 1_000 },
        },
      );
    }
    const enqueueMs = performance.now() - enqueueStarted;
    console.log(`Enqueued ${jobCount} jobs in ${round(enqueueMs)} ms.`);

    const deadline = Date.now() + timeoutSeconds * 1000;
    let terminal: Array<{
      id: string;
      status: string;
      completedAt: Date | null;
      passedTests: number | null;
      totalTests: number | null;
    }> = [];
    while (Date.now() < deadline) {
      terminal = await prisma.submission.findMany({
        where: {
          id: { in: createdIds },
          status: { notIn: ["PENDING", "RUNNING"] },
        },
        select: {
          id: true,
          status: true,
          completedAt: true,
          passedTests: true,
          totalTests: true,
        },
      });
      if (terminal.length === createdIds.length) break;
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
    }

    if (terminal.length !== createdIds.length) {
      const pending = await prisma.submission.groupBy({
        by: ["status"],
        where: { id: { in: createdIds } },
        _count: { _all: true },
      });
      throw new Error(
        `Timed out after ${timeoutSeconds}s with ${terminal.length}/${createdIds.length} terminal submissions (${JSON.stringify(pending)}).`,
      );
    }

    const wallMs = Math.max(...terminal.map((row) => row.completedAt?.getTime() ?? Date.now())) -
      Math.min(...enqueuedAt.values());
    const latencies = terminal
      .map((row) => (row.completedAt?.getTime() ?? Date.now()) - (enqueuedAt.get(row.id) ?? 0))
      .sort((a, b) => a - b);
    const statusCounts: Record<string, number> = {};
    for (const row of terminal) {
      statusCounts[row.status] = (statusCounts[row.status] ?? 0) + 1;
    }
    const acceptedWithAllTests = terminal.filter(
      (row) => row.status === "ACCEPTED" && row.passedTests === row.totalTests && row.totalTests === 4,
    ).length;
    const jobCounts = await queue.getJobCounts("completed", "failed", "waiting", "active", "delayed");
    const workerHealth = (await (
      await fetch(`http://127.0.0.1:${workerHealthPort}/health`)
    ).json()) as { status?: string };

    const summary = {
      generatedAt: new Date().toISOString(),
      database: databaseName,
      jobs: jobCount,
      workerConcurrency,
      enqueueMs: round(enqueueMs),
      wallMs: round(wallMs),
      throughputJobsPerSecond: round(jobCount / (wallMs / 1000)),
      latencyMs: {
        min: round(latencies[0] ?? 0),
        mean: round(latencies.reduce((acc, value) => acc + value, 0) / Math.max(1, latencies.length)),
        p50: round(percentile(latencies, 50)),
        p95: round(percentile(latencies, 95)),
        p99: round(percentile(latencies, 99)),
        max: round(latencies[latencies.length - 1] ?? 0),
      },
      statusCounts,
      acceptedWithAllTests,
      jobCounts,
      workerHealthStatus: workerHealth.status ?? null,
    };

    console.log("\nQueue load test summary:");
    console.log(
      `  jobs=${summary.jobs} wall=${summary.wallMs}ms throughput=${summary.throughputJobsPerSecond} jobs/s`,
    );
    console.log(
      `  latency ms: min=${summary.latencyMs.min} mean=${summary.latencyMs.mean} p50=${summary.latencyMs.p50} p95=${summary.latencyMs.p95} p99=${summary.latencyMs.p99} max=${summary.latencyMs.max}`,
    );
    console.log(`  statuses=${JSON.stringify(statusCounts)} acceptedWithAllTests=${acceptedWithAllTests}/${jobCount}`);
    console.log(`  queue counts=${JSON.stringify(jobCounts)} workerHealth=${summary.workerHealthStatus}`);

    if (jsonOut) {
      const target = resolve(jsonOut);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, JSON.stringify(summary, null, 2));
      console.log(`Wrote JSON results to ${target}`);
    }

    if (statusCounts.ACCEPTED !== jobCount || acceptedWithAllTests !== jobCount) {
      throw new Error(
        `Expected all ${jobCount} submissions to be ACCEPTED with 4/4 tests; got ${JSON.stringify(statusCounts)} (${acceptedWithAllTests} complete).`,
      );
    }
    if (workerHealth.status !== "ok") {
      throw new Error(`Worker health status was ${workerHealth.status ?? "missing"}.`);
    }
  } catch (error) {
    exitCode = 1;
    console.error(error instanceof Error ? error.message : error);
    if (workerOutput.trim()) console.error(`Worker output:\n${workerOutput.slice(-2_000)}`);
    if (mockOutput.trim()) console.error(`Mock Judge0 output:\n${mockOutput.slice(-1_000)}`);
  } finally {
    await queue.close().catch(() => undefined);
    await queueConnection.quit().catch(() => queueConnection.disconnect());
    await stopChild(workerProcess, "worker");
    await stopChild(mockProcess, "mock Judge0");
    if (!keepRows && createdIds.length > 0) {
      await prisma.submissionResult
        .deleteMany({ where: { submissionId: { in: createdIds } } })
        .catch(() => undefined);
      await prisma.submission
        .deleteMany({ where: { id: { in: createdIds } } })
        .catch(() => undefined);
    }
    await prisma.$disconnect();
  }

  if (exitCode !== 0) process.exitCode = exitCode;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
