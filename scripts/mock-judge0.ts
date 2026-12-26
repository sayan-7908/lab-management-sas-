/**
 * Deterministic Judge0 CE HTTP contract stub for automated tests.
 *
 * It implements the small subset of the Judge0 CE API used by the worker
 * (`POST /submissions` and `GET /submissions/:token`) so E2E and queue load
 * tests can exercise the real web -> BullMQ -> worker -> PostgreSQL flow
 * without a network download or privileged sandbox host. It NEVER executes
 * untrusted source code and must never be used in production.
 *
 * The real sandbox/resource-limit verification remains a deployment check on a
 * native Linux Docker host (see docs/docker-verification.md).
 */
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

if (process.env.NODE_ENV === "production") {
  throw new Error("The mock Judge0 server must not be started in production.");
}

const port = Number(process.env.MOCK_JUDGE0_PORT ?? 2359);
const host = "127.0.0.1";
const requiredToken = process.env.JUDGE0_AUTH_TOKEN?.trim() || null;

interface MockSubmission {
  token: string;
  sourceCode: string;
  expectedOutput: string | null;
  polls: number;
}

const submissions = new Map<string, MockSubmission>();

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
    if (total > 1_048_576) return null;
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

function resultFor(submission: MockSubmission) {
  const source = submission.sourceCode;
  const expected = submission.expectedOutput ?? "";
  const base = {
    token: submission.token,
    stdout: "",
    stderr: "",
    compile_output: "",
    message: null as string | null,
    time: "0.012",
    memory: 1024,
  };

  if (source.includes("MOCK_COMPILE_ERROR")) {
    return {
      ...base,
      status: { id: 6, description: "Compilation Error" },
      compile_output: "mock compile error\n",
      time: null,
      memory: null,
    };
  }
  if (source.includes("MOCK_RUNTIME_ERROR")) {
    return {
      ...base,
      status: { id: 11, description: "Runtime Error (NZEC)" },
      stderr: "mock runtime error\n",
    };
  }
  if (source.includes("MOCK_TIME_LIMIT_EXCEEDED")) {
    return {
      ...base,
      status: { id: 5, description: "Time Limit Exceeded" },
      time: "1.000",
    };
  }
  if (source.includes("MOCK_INTERNAL_ERROR")) {
    return {
      ...base,
      status: { id: 13, description: "Internal Error" },
    };
  }
  if (source.includes("MOCK_WRONG_ANSWER")) {
    return {
      ...base,
      status: { id: 4, description: "Wrong Answer" },
      stdout: "wrong answer\n",
    };
  }
  return {
    ...base,
    status: { id: 3, description: "Accepted" },
    stdout: expected,
  };
}

const server = createServer((request, response) => {
  void (async () => {
    const method = request.method ?? "GET";
    const url = new URL(request.url ?? "/", `http://${host}:${port}`);
    const pathname = url.pathname;

    if (method === "GET" && pathname === "/health") {
      sendJson(response, 200, { status: "ok", mode: "mock" });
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
            expected_output?: unknown;
            enable_network?: unknown;
            language_id?: unknown;
          }
        | null;
      if (!body || typeof body.source_code !== "string") {
        sendJson(response, 422, { error: "Invalid submission payload" });
        return;
      }
      if (body.enable_network === true) {
        sendJson(response, 422, { error: "Network access is disabled" });
        return;
      }
      if (typeof body.language_id !== "number") {
        sendJson(response, 422, { error: "language_id is required" });
        return;
      }
      const token = randomUUID();
      submissions.set(token, {
        token,
        sourceCode: body.source_code,
        expectedOutput:
          typeof body.expected_output === "string" ? body.expected_output : null,
        polls: 0,
      });
      // Bound memory in long-running E2E/load runs.
      if (submissions.size > 5_000) {
        const oldest = submissions.keys().next().value;
        if (oldest) submissions.delete(oldest);
      }
      sendJson(response, 201, { token });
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
      submission.polls += 1;
      // First poll briefly reports "In Queue" to exercise worker polling.
      if (submission.polls === 1) {
        sendJson(response, 200, {
          token,
          status: { id: 1, description: "In Queue" },
          stdout: null,
          stderr: null,
          compile_output: null,
          time: null,
          memory: null,
        });
        return;
      }
      sendJson(response, 200, resultFor(submission));
      return;
    }

    sendJson(response, 404, { error: "Not found" });
  })().catch((error: unknown) => {
    sendJson(response, 500, {
      error: error instanceof Error ? error.message : "Mock Judge0 error",
    });
  });
});

server.listen(port, host, () => {
  console.log(`Mock Judge0 server listening on http://${host}:${port}`);
});

function shutdown(): void {
  server.close(() => process.exit(0));
  server.closeAllConnections?.();
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
