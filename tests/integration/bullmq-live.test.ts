import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import type { SubmissionStatus } from "@prisma/client";
import { Worker } from "bullmq";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetEnvCacheForTests } from "@/env";
import { prisma } from "@/server/db/prisma";
import {
  Judge0Error,
  type Judge0Client,
  type Judge0ExecutionRequest,
  type Judge0ExecutionResult,
} from "@/server/judge0/client";
import {
  createQueueConnection,
  enqueueJudgeSubmission,
  getSubmissionQueue,
  resetSubmissionQueueForTests,
} from "@/server/queue/submissions";
import { getStudentSubmissionDetail } from "@/server/services/student/submissions";
import { processJudgeSubmission } from "@/worker/jobs/judge-submission";
import { resetDatabase } from "../helpers/db";
import {
  createAssignmentFixture,
  createProblemFixture,
  createStudentAccount,
  enrollStudentInLab,
  setupTeachingWorld,
} from "../helpers/teaching";

/**
 * Opt-in live Redis 5+ / BullMQ suite. Regular integration runs skip this file
 * because the default local Redis may be older than BullMQ's minimum (5.0.0).
 * Run with:
 *   LIVE_BULLMQ_REDIS_URL=redis://127.0.0.1:6380/15 \
 *   REDIS_URL=redis://127.0.0.1:6380/15 npm run test:integration -- bullmq-live
 *
 * This verifies the real Redis/BullMQ queue, retries, worker entrypoint, and
 * HTTP Judge0 client contract. It uses a local mock HTTP Judge0 contract server
 * in the worker-entrypoint test; it is NOT a real Judge0 CE execution test.
 */

const liveRedisUrl = process.env.LIVE_BULLMQ_REDIS_URL;
const runSuffix = randomUUID().replace(/-/g, "").slice(0, 12);
const queueName = `live-submissions-${runSuffix}`;
const queuePrefix = `live-test-${runSuffix}`;

if (liveRedisUrl) {
  process.env.REDIS_URL = liveRedisUrl;
  process.env.SUBMISSION_QUEUE_NAME = queueName;
  process.env.SUBMISSION_QUEUE_PREFIX = queuePrefix;
  process.env.SUBMISSION_JOB_ATTEMPTS = "3";
  process.env.SUBMISSION_JOB_BACKOFF_MS = "100";
  resetEnvCacheForTests();
}

const describeLive = liveRedisUrl ? describe : describe.skip;

const OPEN_START = new Date("2026-12-01T00:00:00.000Z");
const OPEN_DUE = new Date("2027-01-15T18:00:00.000Z");

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function judgeResult(
  overrides: Partial<Judge0ExecutionResult> = {},
): Judge0ExecutionResult {
  return {
    token: "tok-live-1",
    statusId: 3,
    statusDescription: "Accepted",
    verdict: "ACCEPTED",
    stdout: "visible-out\n",
    stderr: null,
    compileOutput: null,
    executionTimeMs: 12,
    memoryKb: 2048,
    ...overrides,
  };
}

async function setupWorkerWorld() {
  const world = await setupTeachingWorld();
  const student = await createStudentAccount({
    email: "live-worker-student@test.local",
    name: "Live Worker Student",
    departmentId: world.department.id,
    semesterId: world.semester.id,
    batchId: world.batch.id,
    studentCode: "STU-4101",
  });
  await enrollStudentInLab({
    labId: world.lab.id,
    studentId: student.student.id,
    batchId: world.batch.id,
    academicSessionId: world.session.id,
  });
  const problem = await createProblemFixture({
    labId: world.lab.id,
    createdById: world.teacher.user.id,
    title: "Live Worker Problem",
    slug: "live-worker-problem",
    status: "PUBLISHED",
    visibility: "LAB",
    timeLimitMs: 1500,
    memoryLimitKb: 131_072,
    templates: [{ language: "PYTHON", starterCode: "print(input())" }],
    testCases: [
      {
        input: "visible-in\n",
        expectedOutput: "visible-out\n",
        isHidden: false,
        order: 1,
      },
      {
        input: "hidden-in\n",
        expectedOutput: "hidden-out\n",
        isHidden: true,
        order: 2,
      },
    ],
  });
  const assignment = await createAssignmentFixture({
    labId: world.lab.id,
    createdById: world.teacher.user.id,
    title: "Live Worker Assignment",
    status: "PUBLISHED",
    startAt: OPEN_START,
    dueAt: OPEN_DUE,
    batchIds: [world.batch.id],
    questions: [{ problemId: problem.id, points: 25, order: 1 }],
  });
  return { world, student, problem, assignment };
}

async function createSubmission(options: {
  studentId: string;
  problemId: string;
  assignmentQuestionId?: string | null;
  labId?: string | null;
  isRunOnly?: boolean;
  customInput?: string | null;
  sourceCode?: string;
  status?: SubmissionStatus;
  startedAt?: Date | null;
  submittedAt?: Date;
}) {
  return prisma.submission.create({
    data: {
      studentId: options.studentId,
      problemId: options.problemId,
      assignmentQuestionId: options.assignmentQuestionId ?? null,
      labId: options.labId ?? null,
      language: "PYTHON",
      sourceCode: options.sourceCode ?? "print(input())",
      customInput: options.customInput ?? null,
      isRunOnly: options.isRunOnly ?? false,
      status: options.status ?? "PENDING",
      startedAt: options.startedAt ?? null,
      submittedAt: options.submittedAt ?? options.startedAt ?? new Date(),
    },
  });
}

async function waitForSubmissionStatus(
  submissionId: string,
  expectedStatus: SubmissionStatus,
  timeoutMs: number,
  context: () => string = () => "",
) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const row = await prisma.submission.findUnique({
      where: { id: submissionId },
      include: { results: { orderBy: { order: "asc" } } },
    });
    if (row?.status === expectedStatus) return row;
    await sleep(100);
  }
  const current = await prisma.submission.findUnique({
    where: { id: submissionId },
    select: { status: true },
  });
  throw new Error(
    `Timed out waiting for submission ${submissionId} to become ${expectedStatus} ` +
      `(current: ${current?.status ?? "missing"}). ${context()}`,
  );
}

async function cleanupLiveQueue(): Promise<void> {
  try {
    const queue = getSubmissionQueue();
    await queue.obliterate({ force: true });
  } catch {
    // Best effort cleanup; connection may already be closed.
  }
  await resetSubmissionQueueForTests();
}

interface MockJudge0Request {
  method: string;
  path: string;
  auth: string | undefined;
  status: number;
  body?: Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readJsonBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  const text = Buffer.concat(chunks).toString("utf8");
  if (text.length === 0) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function sendJson(
  response: ServerResponse,
  status: number,
  payload: unknown,
): void {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(payload));
}

describeLive("live Redis 7 BullMQ queue and worker", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  afterEach(async () => {
    await cleanupLiveQueue();
  });

  it("deduplicates enqueue calls and processes real BullMQ retries with backoff", async () => {
    const probe = createQueueConnection("live-test-probe");
    try {
      const info = await probe.info("server");
      const version = /redis_version:([0-9]+)\.([0-9]+)/.exec(info);
      expect(version, `Expected Redis INFO server output, got: ${info}`).not.toBeNull();
      expect(Number(version![1])).toBeGreaterThanOrEqual(5);
    } finally {
      await probe.quit();
    }

    const { student, problem, assignment } = await setupWorkerWorld();
    const submission = await createSubmission({
      studentId: student.student.id,
      problemId: problem.id,
      assignmentQuestionId: assignment.questions[0]!.id,
      labId: assignment.labId,
      submittedAt: new Date("2026-12-20T10:00:00.000Z"),
    });

    await enqueueJudgeSubmission(submission.id);
    await enqueueJudgeSubmission(submission.id);

    const queue = getSubmissionQueue();
    const queued = await queue.getJobs(["waiting", "delayed", "active", "prioritized"]);
    expect(queued).toHaveLength(1);
    expect(queued[0]?.id).toBe(submission.id);
    expect(queued[0]?.data).toEqual({ submissionId: submission.id });
    expect(JSON.stringify(queued[0]?.data)).not.toContain("visible-in");
    expect(JSON.stringify(queued[0]?.data)).not.toContain("print(input())");

    let calls = 0;
    const execute = vi.fn(
      async (request: Judge0ExecutionRequest): Promise<Judge0ExecutionResult> => {
        calls += 1;
        if (calls === 1) {
          throw new Judge0Error("mock transient Judge0 failure", {
            transient: true,
          });
        }
        return judgeResult({
          token: `tok-${request.order}`,
          stdout: request.order === 1 ? "visible-out\n" : "hidden-output",
        });
      },
    );
    const judge0: Judge0Client = { execute };

    const connection = createQueueConnection("live-test-worker");
    const workerErrors: Error[] = [];
    const worker = new Worker(
      queueName,
      async (job) => {
        if (
          job.name !== "judge-submission" ||
          typeof job.data?.submissionId !== "string"
        ) {
          throw new Error("Invalid judge submission job payload.");
        }
        return processJudgeSubmission(job.data.submissionId, {
          judge0,
          attempt: job.attemptsMade + 1,
          maxAttempts: job.opts.attempts ?? 3,
        });
      },
      { connection, prefix: queuePrefix, concurrency: 1 },
    );
    worker.on("error", (error) => {
      workerErrors.push(error);
    });
    worker.on("failed", () => {
      // Expected on the first simulated transient failure.
    });

    try {
      const row = await waitForSubmissionStatus(
        submission.id,
        "ACCEPTED",
        20_000,
        () => `worker errors: ${workerErrors.map((error) => error.message).join("; ")}`,
      );

      // Attempt 1 threw transiently; attempt 2 processed both test cases.
      expect(calls).toBe(3);
      expect(workerErrors).toEqual([]);
      expect(row).toMatchObject({
        status: "ACCEPTED",
        passedTests: 2,
        totalTests: 2,
        judgeToken: "tok-1",
      });
      expect(row.results).toHaveLength(2);
      expect(row.results[0]).toMatchObject({
        order: 1,
        verdict: "ACCEPTED",
        stdout: "visible-out\n",
      });
      expect(row.results[1]).toMatchObject({
        order: 2,
        verdict: "ACCEPTED",
        stdout: null,
        isHiddenSnapshot: true,
      });

      // The DB row is committed inside the processor before BullMQ records the
      // job as completed, so poll briefly for the terminal queue state.
      const job = await queue.getJob(submission.id);
      expect(job).toBeTruthy();
      let jobState = await job!.getState();
      const stateDeadline = Date.now() + 5_000;
      while (jobState !== "completed" && Date.now() < stateDeadline) {
        await sleep(50);
        jobState = await job!.getState();
      }
      expect(jobState).toBe("completed");
      // Re-fetch the job so attemptsMade reflects the completed attempt.
      const finishedJob = await queue.getJob(submission.id);
      expect(finishedJob).toBeTruthy();
      expect(finishedJob!.attemptsMade).toBe(2);

      const progress = await prisma.studentProgress.findUniqueOrThrow({
        where: {
          studentId_problemId: {
            studentId: student.student.id,
            problemId: problem.id,
          },
        },
      });
      expect(progress).toMatchObject({
        status: "SOLVED",
        attempts: 1,
        acceptedCount: 1,
        bestSubmissionId: submission.id,
      });
    } finally {
      await worker.close();
      await connection.quit().catch(() => connection.disconnect());
    }
  });

  it("runs the actual worker entrypoint against a mock Judge0 HTTP contract server", async () => {
    const { student, problem, assignment } = await setupWorkerWorld();
    const submit = await createSubmission({
      studentId: student.student.id,
      problemId: problem.id,
      assignmentQuestionId: assignment.questions[0]!.id,
      labId: assignment.labId,
      submittedAt: new Date("2026-12-20T10:00:00.000Z"),
    });
    const run = await createSubmission({
      studentId: student.student.id,
      problemId: problem.id,
      isRunOnly: true,
      customInput: "custom-in\n",
      sourceCode: "print('custom')",
      submittedAt: new Date("2026-12-20T10:01:00.000Z"),
    });
    const staleStartedAt = new Date(Date.now() - 120_000);
    const stale = await createSubmission({
      studentId: student.student.id,
      problemId: problem.id,
      status: "RUNNING",
      startedAt: staleStartedAt,
      submittedAt: staleStartedAt,
    });

    const secretToken = "live-mock-judge0-token";
    const requests: MockJudge0Request[] = [];
    const createdSubmissions = new Map<
      string,
      { payload: Record<string, unknown>; polls: number }
    >();
    let tokenCounter = 0;
    let failedOnce = false;

    const server = createServer(async (request, response) => {
      try {
        const method = request.method ?? "GET";
        const url = new URL(request.url ?? "/", "http://127.0.0.1");
        const requestPath = `${url.pathname}${url.search}`;
        const auth =
          typeof request.headers["x-auth-token"] === "string"
            ? request.headers["x-auth-token"]
            : undefined;
        if (auth !== secretToken) {
          requests.push({ method, path: requestPath, auth, status: 401 });
          sendJson(response, 401, { error: "Unauthorized" });
          return;
        }

        if (method === "POST" && url.pathname === "/submissions") {
          const body = await readJsonBody(request);
          const payload = isRecord(body) ? body : {};
          requests.push({ method, path: requestPath, auth, status: 0, body: payload });

          // Simulate one transient upstream failure to exercise BullMQ backoff
          // and the worker's reset-from-RUNNING retry path.
          if (!failedOnce) {
            failedOnce = true;
            requests[requests.length - 1]!.status = 503;
            sendJson(response, 503, { error: "Temporary unavailable" });
            return;
          }

          tokenCounter += 1;
          const token = `mock-token-${tokenCounter}`;
          createdSubmissions.set(token, { payload, polls: 0 });
          requests[requests.length - 1]!.status = 201;
          sendJson(response, 201, { token });
          return;
        }

        if (method === "GET" && url.pathname.startsWith("/submissions/")) {
          const token = decodeURIComponent(
            url.pathname.slice("/submissions/".length),
          );
          const record = createdSubmissions.get(token);
          if (!record) {
            requests.push({ method, path: requestPath, auth, status: 404 });
            sendJson(response, 404, { error: "Not found" });
            return;
          }
          record.polls += 1;
          if (record.polls === 1) {
            requests.push({ method, path: requestPath, auth, status: 200 });
            sendJson(response, 200, {
              token,
              status: { id: 2, description: "Processing" },
            });
            return;
          }

          const stdin = String(record.payload.stdin ?? "");
          const stdout =
            stdin === "visible-in\n"
              ? "visible-out\n"
              : stdin === "hidden-in\n"
                ? "HIDDEN-LIVE-STDOUT"
                : stdin === "custom-in\n"
                  ? "custom-out\n"
                  : "unexpected-output";
          requests.push({ method, path: requestPath, auth, status: 200 });
          sendJson(response, 200, {
            token,
            status: { id: 3, description: "Accepted" },
            stdout,
            stderr: null,
            compile_output: null,
            time: "0.012",
            memory: 2048,
          });
          return;
        }

        requests.push({ method, path: requestPath, auth, status: 404 });
        sendJson(response, 404, { error: "Not found" });
      } catch (error) {
        sendJson(response, 500, {
          error: error instanceof Error ? error.message : "Mock server error",
        });
      }
    });

    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const address = server.address();
    if (!address || typeof address === "string") {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      throw new Error("Mock Judge0 server failed to bind a TCP port.");
    }
    const mockJudge0Url = `http://127.0.0.1:${address.port}`;

    await enqueueJudgeSubmission(submit.id);
    await enqueueJudgeSubmission(run.id);

    const tsxCli = path.resolve(process.cwd(), "node_modules", "tsx", "dist", "cli.mjs");
    const child = spawn(process.execPath, [tsxCli, "src/worker/index.ts"], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        NODE_ENV: "test",
        DATABASE_URL: process.env.DATABASE_URL,
        REDIS_URL: liveRedisUrl,
        NEXTAUTH_URL: process.env.NEXTAUTH_URL ?? "http://localhost:3000",
        NEXTAUTH_SECRET:
          process.env.NEXTAUTH_SECRET ??
          "integration-test-secret-value-that-is-at-least-32-chars",
        JUDGE0_URL: mockJudge0Url,
        JUDGE0_AUTH_TOKEN: secretToken,
        JUDGE0_REQUEST_TIMEOUT_MS: "2000",
        JUDGE0_POLL_INTERVAL_MS: "100",
        JUDGE0_POLL_MAX_ATTEMPTS: "20",
        SUBMISSION_QUEUE_NAME: queueName,
        SUBMISSION_QUEUE_PREFIX: queuePrefix,
        SUBMISSION_JOB_ATTEMPTS: "3",
        SUBMISSION_JOB_BACKOFF_MS: "100",
        SUBMISSION_WORKER_CONCURRENCY: "1",
        SUBMISSION_STUCK_TIMEOUT_MS: "30000",
        SUBMISSION_SWEEP_INTERVAL_MS: "5000",
        LOG_LEVEL: "info",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let childLogs = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      childLogs += chunk.toString("utf8");
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      childLogs += chunk.toString("utf8");
    });
    let childExit: { code: number | null; signal: NodeJS.Signals | null } | null = null;
    child.once("exit", (code, signal) => {
      childExit = { code, signal };
    });

    try {
      const submitRow = await waitForSubmissionStatus(
        submit.id,
        "ACCEPTED",
        25_000,
        () =>
          `child exit: ${JSON.stringify(childExit)}; logs: ${childLogs.slice(-1_500)}`,
      );
      const runRow = await waitForSubmissionStatus(
        run.id,
        "ACCEPTED",
        10_000,
        () => `child logs: ${childLogs.slice(-1_500)}`,
      );
      const staleRow = await waitForSubmissionStatus(
        stale.id,
        "SYSTEM_ERROR",
        10_000,
        () => `child logs: ${childLogs.slice(-1_500)}`,
      );

      expect(submitRow).toMatchObject({
        status: "ACCEPTED",
        passedTests: 2,
        totalTests: 2,
        stdout: null,
        stderr: null,
      });
      expect(submitRow.results).toHaveLength(2);
      expect(submitRow.results[0]).toMatchObject({
        order: 1,
        verdict: "ACCEPTED",
        isHiddenSnapshot: false,
        stdout: "visible-out\n",
      });
      expect(submitRow.results[1]).toMatchObject({
        order: 2,
        verdict: "ACCEPTED",
        isHiddenSnapshot: true,
        stdout: null,
        stderr: null,
      });

      expect(runRow).toMatchObject({
        status: "ACCEPTED",
        isRunOnly: true,
        customInput: "custom-in\n",
        stdout: "custom-out\n",
        passedTests: 1,
        totalTests: 1,
      });
      expect(runRow.results).toHaveLength(1);

      expect(staleRow).toMatchObject({
        status: "SYSTEM_ERROR",
        passedTests: 0,
        compileOutput: null,
        stdout: null,
        stderr: null,
        completedAt: expect.any(Date),
      });
      expect(staleRow.completedAt!.getTime()).toBeGreaterThan(Date.now() - 60_000);

      const progressRows = await prisma.studentProgress.findMany({
        where: { studentId: student.student.id },
      });
      expect(progressRows).toHaveLength(1);
      expect(progressRows[0]).toMatchObject({
        status: "SOLVED",
        attempts: 1,
        acceptedCount: 1,
        bestSubmissionId: submit.id,
      });

      const detail = await getStudentSubmissionDetail(student.user.id, submit.id);
      const detailJson = JSON.stringify(detail);
      expect(detailJson).not.toContain("hidden-in");
      expect(detailJson).not.toContain("hidden-out");
      expect(detailJson).not.toContain("HIDDEN-LIVE-STDOUT");
      expect(detail.results[1]).toEqual({
        order: 2,
        verdict: "ACCEPTED",
        executionTimeMs: 12,
        memoryKb: 2048,
      });

      expect(requests.every((entry) => entry.auth === secretToken)).toBe(true);
      const failedRequests = requests.filter((entry) => entry.status === 503);
      expect(failedRequests).toHaveLength(1);
      expect(
        requests
          .filter((entry) => entry.method === "POST")
          .every((entry) => entry.path === "/submissions?base64_encoded=false"),
      ).toBe(true);

      const successfulPosts = requests.filter(
        (entry) => entry.method === "POST" && entry.status === 201,
      );
      expect(successfulPosts).toHaveLength(3);
      for (const post of successfulPosts) {
        expect(post.body).toMatchObject({
          language_id: 71,
          cpu_time_limit: 1.5,
          wall_time_limit: 3,
          memory_limit: 131_072,
          max_processes_and_or_threads: 30,
          max_file_size: 1024,
          enable_network: false,
        });
      }

      const visiblePayload = successfulPosts.find(
        (entry) => entry.body?.stdin === "visible-in\n",
      );
      expect(visiblePayload?.body).toMatchObject({
        source_code: "print(input())",
        expected_output: "visible-out\n",
      });
      const hiddenPayload = successfulPosts.find(
        (entry) => entry.body?.stdin === "hidden-in\n",
      );
      expect(hiddenPayload?.body).toMatchObject({
        expected_output: "hidden-out\n",
      });
      const runPayload = successfulPosts.find(
        (entry) => entry.body?.stdin === "custom-in\n",
      );
      expect(runPayload?.body).toMatchObject({
        source_code: "print('custom')",
      });
      expect(runPayload?.body).not.toHaveProperty("expected_output");

      const pollRequests = requests.filter((entry) => entry.method === "GET");
      expect(pollRequests.length).toBeGreaterThanOrEqual(6);
      expect(
        pollRequests.every((entry) =>
          /^\/submissions\/mock-token-\d+\?base64_encoded=false$/.test(entry.path),
        ),
      ).toBe(true);
    } finally {
      if (child.exitCode === null && childExit === null) {
        child.kill();
        const exited = await Promise.race([
          new Promise<boolean>((resolve) => {
            child.once("exit", () => resolve(true));
          }),
          sleep(3_000).then(() => false),
        ]);
        if (!exited) {
          child.kill("SIGKILL");
        }
      }
      await new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      });
      await sleep(50);
    }
  }, 60_000);
});
