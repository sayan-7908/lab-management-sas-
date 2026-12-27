/**
 * Local development code runner with a Judge0-compatible HTTP surface.
 *
 * It implements the small subset of the Judge0 CE API used by the worker
 * (`POST /submissions` and `GET /submissions/:token`) and executes source code
 * with the language toolchains installed on this machine. It exists so Run and
 * Submit can be exercised locally without Docker or Judge0 CE.
 *
 * SECURITY: this runner executes code directly on the host without a sandbox.
 * It refuses to start in production and only listens on loopback. Never expose
 * it to a network or use it for untrusted input outside local development.
 */
import "dotenv/config";
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";

if (process.env.NODE_ENV === "production") {
  throw new Error("The local code runner must not be started in production.");
}

const port = Number(process.env.LOCAL_JUDGE0_PORT ?? 2358);
const host = "127.0.0.1";
const requiredToken = process.env.JUDGE0_AUTH_TOKEN?.trim() || null;
const MAX_OUTPUT_CHARS = 100_000;
const COMPILE_TIMEOUT_MS = 30_000;

type LocalLanguage = "PYTHON" | "C" | "CPP" | "JAVA" | "JAVASCRIPT";

const languageIds = new Map<number, LocalLanguage>([
  [Number(process.env.JUDGE0_LANGUAGE_ID_PYTHON ?? 71), "PYTHON"],
  [Number(process.env.JUDGE0_LANGUAGE_ID_C ?? 50), "C"],
  [Number(process.env.JUDGE0_LANGUAGE_ID_CPP ?? 54), "CPP"],
  [Number(process.env.JUDGE0_LANGUAGE_ID_JAVA ?? 62), "JAVA"],
  [Number(process.env.JUDGE0_LANGUAGE_ID_JAVASCRIPT ?? 63), "JAVASCRIPT"],
]);

interface Judge0Request {
  sourceCode: string;
  languageId: number;
  stdin: string;
  expectedOutput: string | null;
  cpuTimeLimit: number;
  wallTimeLimit: number;
}

interface Judge0ResponseBody {
  token: string;
  status: { id: number; description: string };
  stdout: string | null;
  stderr: string | null;
  compile_output: string | null;
  time: string | null;
  memory: number | null;
  message: string | null;
}

interface ProcessResult {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  spawnError: Error | null;
  durationMs: number;
}

interface StoredSubmission {
  token: string;
  response: Judge0ResponseBody;
  done: boolean;
}

const submissions = new Map<string, StoredSubmission>();

function sendJson(
  response: ServerResponse,
  statusCode: number,
  payload: unknown,
): void {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(payload));
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buffer.length;
    if (total > 2_000_000) return null;
    chunks.push(buffer);
  }
  if (chunks.length === 0) return null;
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    return null;
  }
}

function authorize(request: IncomingMessage): boolean {
  if (!requiredToken) return true;
  return request.headers["x-auth-token"] === requiredToken;
}

function truncateOutput(value: string): string {
  if (value.length <= MAX_OUTPUT_CHARS) return value;
  return `${value.slice(0, MAX_OUTPUT_CHARS)}\n...[output truncated]`;
}

function normalizeNewlines(value: string): string {
  return value.replace(/\r\n/g, "\n");
}

function nullableOutput(value: string): string | null {
  const normalized = normalizeNewlines(value);
  return normalized.length > 0 ? truncateOutput(normalized) : null;
}

function killProcessTree(child: ChildProcess): void {
  if (!child.pid) return;
  if (process.platform === "win32") {
    spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
      stdio: "ignore",
      windowsHide: true,
      shell: false,
    }).on("error", () => {
      child.kill();
    });
    return;
  }
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    child.kill("SIGKILL");
  }
}

function runProcess(
  command: string,
  args: string[],
  options: {
    cwd: string;
    stdin: string;
    timeoutMs: number;
    env?: NodeJS.ProcessEnv;
  },
): Promise<ProcessResult> {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;

    let child: ChildProcess;
    try {
      child = spawn(command, args, {
        cwd: options.cwd,
        env: options.env ?? process.env,
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
        detached: process.platform !== "win32",
        shell: false,
      });
    } catch (error) {
      resolve({
        exitCode: null,
        signal: null,
        stdout: "",
        stderr: "",
        timedOut: false,
        spawnError: error instanceof Error ? error : new Error(String(error)),
        durationMs: Date.now() - startedAt,
      });
      return;
    }

    const appendOutput = (chunk: Buffer, stream: "stdout" | "stderr") => {
      const text = chunk.toString("utf8");
      const next = (stream === "stdout" ? stdout : stderr) + text;
      const bounded =
        next.length > MAX_OUTPUT_CHARS
          ? next.slice(0, MAX_OUTPUT_CHARS)
          : next;
      if (stream === "stdout") stdout = bounded;
      else stderr = bounded;
    };

    child.stdout?.on("data", (chunk: Buffer) => appendOutput(chunk, "stdout"));
    child.stderr?.on("data", (chunk: Buffer) => appendOutput(chunk, "stderr"));
    child.stdin?.on("error", () => {
      // Ignore EPIPE when a program exits without reading all of stdin.
    });
    child.stdin?.end(options.stdin);

    const timeout = setTimeout(() => {
      timedOut = true;
      killProcessTree(child);
    }, options.timeoutMs);

    const finish = (exitCode: number | null, signal: NodeJS.Signals | null, spawnError: Error | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve({
        exitCode,
        signal,
        stdout: normalizeNewlines(stdout),
        stderr: normalizeNewlines(stderr),
        timedOut,
        spawnError,
        durationMs: Date.now() - startedAt,
      });
    };

    child.once("error", (error) => finish(null, null, error));
    child.once("close", (code, signal) => finish(code, signal, null));
  });
}

function normalizeOutput(value: string): string {
  return value
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n+$/, "");
}

function executableName(base: string): string {
  return process.platform === "win32" ? `${base}.exe` : base;
}

function responseFor(
  token: string,
  statusId: number,
  description: string,
  fields: Partial<Judge0ResponseBody> = {},
): Judge0ResponseBody {
  return {
    token,
    status: { id: statusId, description },
    stdout: fields.stdout ?? null,
    stderr: fields.stderr ?? null,
    compile_output: fields.compile_output ?? null,
    time: fields.time ?? null,
    memory: fields.memory ?? null,
    message: fields.message ?? null,
  };
}

async function executeSubmission(
  stored: StoredSubmission,
  request: Judge0Request,
): Promise<void> {
  const language = languageIds.get(request.languageId);
  if (!language) {
    stored.response = responseFor(stored.token, 13, "Internal Error", {
      message: "Unsupported language id.",
    });
    stored.done = true;
    return;
  }

  const directory = await mkdtemp(path.join(os.tmpdir(), "local-judge0-"));
  try {
    const baseEnv: NodeJS.ProcessEnv = {
      ...process.env,
      PYTHONIOENCODING: "utf-8",
      PYTHONDONTWRITEBYTECODE: "1",
    };
    const timeoutMs = Math.min(
      60_000,
      Math.max(
        1_000,
        Math.ceil(
          (Number.isFinite(request.wallTimeLimit) && request.wallTimeLimit > 0
            ? request.wallTimeLimit
            : request.cpuTimeLimit + 1) * 1000,
        ),
      ),
    );

    let compileCommand: { command: string; args: string[] } | null = null;
    let runCommand: { command: string; args: string[] };

    switch (language) {
      case "PYTHON":
        await writeFile(path.join(directory, "main.py"), request.sourceCode, "utf8");
        runCommand = {
          command: process.platform === "win32" ? "python" : "python3",
          args: ["-I", "main.py"],
        };
        break;
      case "C":
        await writeFile(path.join(directory, "main.c"), request.sourceCode, "utf8");
        compileCommand = {
          command: "gcc",
          args: [
            "main.c",
            "-O2",
            "-std=c11",
            "-o",
            executableName("main"),
          ],
        };
        runCommand = { command: path.join(directory, executableName("main")), args: [] };
        break;
      case "CPP":
        await writeFile(path.join(directory, "main.cpp"), request.sourceCode, "utf8");
        compileCommand = {
          command: "g++",
          args: [
            "main.cpp",
            "-O2",
            "-std=c++17",
            "-o",
            executableName("main"),
          ],
        };
        runCommand = { command: path.join(directory, executableName("main")), args: [] };
        break;
      case "JAVA":
        await writeFile(path.join(directory, "Main.java"), request.sourceCode, "utf8");
        compileCommand = {
          command: "javac",
          args: ["-encoding", "UTF-8", "Main.java"],
        };
        runCommand = { command: "java", args: ["-cp", directory, "Main"] };
        break;
      case "JAVASCRIPT":
        await writeFile(path.join(directory, "main.js"), request.sourceCode, "utf8");
        runCommand = { command: process.execPath, args: ["main.js"] };
        break;
    }

    if (compileCommand) {
      const compiled = await runProcess(compileCommand.command, compileCommand.args, {
        cwd: directory,
        stdin: "",
        timeoutMs: COMPILE_TIMEOUT_MS,
        env: baseEnv,
      });
      if (compiled.spawnError) {
        stored.response = responseFor(stored.token, 13, "Internal Error", {
          message: `Compiler unavailable: ${compiled.spawnError.message}`,
        });
        stored.done = true;
        return;
      }
      if (compiled.timedOut) {
        stored.response = responseFor(stored.token, 5, "Time Limit Exceeded", {
          time: (COMPILE_TIMEOUT_MS / 1000).toFixed(3),
        });
        stored.done = true;
        return;
      }
      if (compiled.exitCode !== 0) {
        const output = [compiled.stdout, compiled.stderr]
          .filter((part) => part.trim().length > 0)
          .join("\n")
          .trim();
        stored.response = responseFor(
          stored.token,
          6,
          "Compilation Error",
          { compile_output: output || "Compilation failed." },
        );
        stored.done = true;
        return;
      }
    }

    const executed = await runProcess(runCommand.command, runCommand.args, {
      cwd: directory,
      stdin: request.stdin,
      timeoutMs,
      env: baseEnv,
    });
    const timeSeconds = (executed.durationMs / 1000).toFixed(3);

    if (executed.spawnError) {
      stored.response = responseFor(stored.token, 13, "Internal Error", {
        message: `Runtime unavailable: ${executed.spawnError.message}`,
      });
      stored.done = true;
      return;
    }
    if (executed.timedOut) {
      stored.response = responseFor(stored.token, 5, "Time Limit Exceeded", {
        time: (timeoutMs / 1000).toFixed(3),
        stderr: nullableOutput(executed.stderr),
      });
      stored.done = true;
      return;
    }
    if (executed.exitCode !== 0 || executed.signal !== null) {
      stored.response = responseFor(
        stored.token,
        11,
        "Runtime Error (NZEC)",
        {
          stdout: nullableOutput(executed.stdout),
          stderr: nullableOutput(
            executed.stderr ||
              (executed.exitCode !== null
                ? `Process exited with code ${executed.exitCode}.`
                : "Process terminated."),
          ),
          time: timeSeconds,
        },
      );
      stored.done = true;
      return;
    }

    const accepted =
      request.expectedOutput === null ||
      normalizeOutput(executed.stdout) ===
        normalizeOutput(request.expectedOutput);
    stored.response = responseFor(
      stored.token,
      accepted ? 3 : 4,
      accepted ? "Accepted" : "Wrong Answer",
      {
        stdout: nullableOutput(executed.stdout),
        stderr: nullableOutput(executed.stderr),
        time: timeSeconds,
      },
    );
    stored.done = true;
  } catch (error) {
    stored.response = responseFor(stored.token, 13, "Internal Error", {
      message: error instanceof Error ? error.message : "Local runner failed.",
    });
    stored.done = true;
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
}

function parsePositiveNumber(value: unknown, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value;
  }
  return fallback;
}

const server = createServer((request, response) => {
  void (async () => {
    const method = request.method ?? "GET";
    const url = new URL(request.url ?? "/", `http://${host}:${port}`);
    const pathname = url.pathname;

    if (method === "GET" && pathname === "/health") {
      sendJson(response, 200, { status: "ok", mode: "local" });
      return;
    }

    if (!authorize(request)) {
      sendJson(response, 401, { error: "Unauthorized" });
      return;
    }

    if (method === "POST" && pathname === "/submissions") {
      const body = (await readJson(request)) as
        | {
            source_code?: unknown;
            language_id?: unknown;
            stdin?: unknown;
            expected_output?: unknown;
            cpu_time_limit?: unknown;
            wall_time_limit?: unknown;
          }
        | null;
      if (!body || typeof body.source_code !== "string") {
        sendJson(response, 422, { error: "Invalid submission payload" });
        return;
      }
      if (typeof body.language_id !== "number") {
        sendJson(response, 422, { error: "language_id is required" });
        return;
      }
      if (
        body.expected_output !== undefined &&
        body.expected_output !== null &&
        typeof body.expected_output !== "string"
      ) {
        sendJson(response, 422, { error: "expected_output must be a string" });
        return;
      }
      if (
        body.stdin !== undefined &&
        body.stdin !== null &&
        typeof body.stdin !== "string"
      ) {
        sendJson(response, 422, { error: "stdin must be a string" });
        return;
      }

      const token = randomUUID();
      const requestPayload: Judge0Request = {
        sourceCode: body.source_code,
        languageId: body.language_id,
        stdin: typeof body.stdin === "string" ? body.stdin : "",
        expectedOutput:
          typeof body.expected_output === "string" ? body.expected_output : null,
        cpuTimeLimit: parsePositiveNumber(body.cpu_time_limit, 2),
        wallTimeLimit: parsePositiveNumber(body.wall_time_limit, 5),
      };
      const stored: StoredSubmission = {
        token,
        response: responseFor(token, 1, "In Queue"),
        done: false,
      };
      submissions.set(token, stored);
      if (submissions.size > 2_000) {
        for (const [key, value] of submissions) {
          if (value.done) {
            submissions.delete(key);
            if (submissions.size <= 1_500) break;
          }
        }
      }

      sendJson(response, 201, { token });
      // Give the caller a brief queued window so polling is exercised.
      setTimeout(() => {
        void executeSubmission(stored, requestPayload);
      }, 50);
      return;
    }

    const submissionMatch = /^\/submissions\/([^/]+)$/.exec(pathname);
    if (method === "GET" && submissionMatch) {
      const token = decodeURIComponent(submissionMatch[1]!);
      const submission = submissions.get(token);
      if (!submission) {
        sendJson(response, 404, { error: "Submission not found" });
        return;
      }
      sendJson(response, 200, submission.response);
      return;
    }

    sendJson(response, 404, { error: "Not found" });
  })().catch((error: unknown) => {
    sendJson(response, 500, {
      error: error instanceof Error ? error.message : "Local runner error",
    });
  });
});

server.listen(port, host, () => {
  console.log(
    `Local code runner listening on http://${host}:${port} (unsandboxed, development only)`,
  );
});

function shutdown(): void {
  server.close(() => process.exit(0));
  server.closeAllConnections?.();
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
