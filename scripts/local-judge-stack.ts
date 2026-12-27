/**
 * Starts the development-only local code execution stack:
 *   1. the Judge0-compatible local runner (`scripts/local-judge0.ts`)
 *   2. the BullMQ judge worker (`src/worker/index.ts`) pointed at that runner
 *
 * Usage:
 *   npm run judge:local
 *
 * Keep it running alongside `npm run dev` (or `npm start`) so Run/Submit can be
 * judged without Docker or Judge0 CE. It requires a Redis 5+ server configured
 * through `REDIS_URL` (Redis 7+ recommended for BullMQ).
 *
 * SECURITY: the local runner executes code directly on the host without a
 * sandbox. This stack refuses to start in production and must never be exposed
 * to a network.
 */
import "dotenv/config";
import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import Redis from "ioredis";

if (process.env.NODE_ENV === "production") {
  throw new Error("The local judge stack must not be started in production.");
}

const projectRoot = process.cwd();
const runnerPort = Number(process.env.LOCAL_JUDGE0_PORT ?? 2358);
const runnerHost = "127.0.0.1";
const runnerUrl = `http://${runnerHost}:${runnerPort}`;
const tsxCli = path.join(projectRoot, "node_modules", "tsx", "dist", "cli.mjs");

const childEnv: NodeJS.ProcessEnv = {
  ...process.env,
  NODE_ENV: process.env.NODE_ENV ?? "development",
  LOCAL_JUDGE0_PORT: String(runnerPort),
  JUDGE0_URL: runnerUrl,
};

let runner: ChildProcess | null = null;
let worker: ChildProcess | null = null;
let shuttingDown = false;

function safeRedisUrl(value: string): string {
  try {
    const url = new URL(value);
    return `${url.protocol}//${url.host}${url.pathname}`;
  } catch {
    return "<invalid REDIS_URL>";
  }
}

async function assertRedisCompatible(): Promise<void> {
  const redisUrl = process.env.REDIS_URL ?? "redis://localhost:6379";
  const client = new Redis(redisUrl, {
    lazyConnect: true,
    connectTimeout: 3_000,
    maxRetriesPerRequest: 1,
    retryStrategy: () => null,
  });
  client.on("error", () => {
    // Connection errors are reported below with a clearer message.
  });
  try {
    await client.connect();
    const info = await client.info("server");
    const match = /redis_version:(\d+)\.(\d+)/.exec(info);
    if (!match) {
      throw new Error("Could not determine the Redis server version.");
    }
    const major = Number(match[1]);
    if (major < 5) {
      throw new Error(
        `Redis ${match[1]}.${match[2]} is too old for BullMQ; Redis 5+ (Redis 7+ recommended) is required.`,
      );
    }
  } catch (error) {
    const detail = error instanceof Error ? ` ${error.message}` : "";
    throw new Error(
      `Could not use Redis at ${safeRedisUrl(redisUrl)}. Start a Redis 5+ server and set REDIS_URL before running the local judge stack.${detail}`,
    );
  } finally {
    client.disconnect();
  }
}

async function waitForRunner(timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${runnerUrl}/health`);
      if (response.ok) return;
    } catch {
      // Runner is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`Local code runner did not become ready at ${runnerUrl}.`);
}

function killChildTree(child: ChildProcess): void {
  if (!child.pid || child.exitCode !== null) return;
  if (process.platform === "win32") {
    spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
      stdio: "ignore",
      windowsHide: true,
    }).on("error", () => {
      child.kill();
    });
    return;
  }
  try {
    process.kill(-child.pid, "SIGTERM");
  } catch {
    child.kill();
  }
}

function stopChildren(): void {
  for (const child of [runner, worker]) {
    if (child) killChildTree(child);
  }
}

function shutdown(exitCode: number): void {
  if (shuttingDown) return;
  shuttingDown = true;
  stopChildren();
  process.exitCode = exitCode;
  const forceExit = setTimeout(() => process.exit(exitCode), 3_000);
  forceExit.unref();
}

function startChild(label: string, script: string): ChildProcess {
  const child = spawn(process.execPath, [tsxCli, script], {
    cwd: projectRoot,
    env: childEnv,
    stdio: "inherit",
    windowsHide: false,
    detached: process.platform !== "win32",
  });
  child.once("error", (error) => {
    console.error(`[${label}] failed to start: ${error.message}`);
    shutdown(1);
  });
  child.once("exit", (code, signal) => {
    if (shuttingDown) return;
    console.error(
      `[${label}] exited unexpectedly (${signal ?? code ?? "unknown"}).`,
    );
    shutdown(code && code > 0 ? code : 1);
  });
  return child;
}

async function main(): Promise<void> {
  await assertRedisCompatible();
  runner = startChild("judge0-local", "scripts/local-judge0.ts");
  await waitForRunner();
  if (shuttingDown) return;
  worker = startChild("worker", "src/worker/index.ts");
  console.log(
    `Local judge stack ready: runner ${runnerUrl}, worker queue ${process.env.SUBMISSION_QUEUE_NAME ?? "code-submissions"}. Press Ctrl+C to stop.`,
  );
}

process.once("SIGINT", () => shutdown(0));
process.once("SIGTERM", () => shutdown(0));

main().catch((error: unknown) => {
  console.error(
    `[judge-local] ${error instanceof Error ? error.message : String(error)}`,
  );
  shutdown(1);
});
