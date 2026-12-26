import { createServer, type Server } from "node:http";

/**
 * Loopback-only liveness endpoint for the submission worker.
 *
 * Container orchestrators (Docker Compose health checks, Kubernetes probes)
 * can poll `/health` without exposing the worker to the public network. The
 * endpoint only reports process liveness and queue configuration; it never
 * returns credentials, job payloads, or student data.
 */
export interface WorkerHealthState {
  startedAt: number;
  queueName: string;
  queuePrefix: string;
  concurrency: number;
  isShuttingDown: () => boolean;
}

export interface WorkerHealthPayload {
  status: "ok" | "shutting_down";
  timestamp: string;
  uptimeSeconds: number;
  queue: {
    name: string;
    prefix: string;
    concurrency: number;
  };
}

export function buildWorkerHealthPayload(
  state: WorkerHealthState,
  now: Date = new Date(),
): WorkerHealthPayload {
  return {
    status: state.isShuttingDown() ? "shutting_down" : "ok",
    timestamp: now.toISOString(),
    uptimeSeconds: Math.round((now.getTime() - state.startedAt) / 1000),
    queue: {
      name: state.queueName,
      prefix: state.queuePrefix,
      concurrency: state.concurrency,
    },
  };
}

export function createWorkerHealthServer(state: WorkerHealthState): Server {
  return createServer((request, response) => {
    const method = request.method ?? "GET";
    const pathname = new URL(request.url ?? "/", "http://127.0.0.1").pathname;

    if (method !== "GET" && method !== "HEAD") {
      response.writeHead(405, {
        Allow: "GET, HEAD",
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      });
      response.end(JSON.stringify({ error: "Method not allowed." }));
      return;
    }

    if (pathname !== "/health" && pathname !== "/live") {
      response.writeHead(404, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      });
      response.end(JSON.stringify({ error: "Not found." }));
      return;
    }

    const payload = buildWorkerHealthPayload(state);
    const statusCode = payload.status === "ok" ? 200 : 503;
    response.writeHead(statusCode, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    response.end(method === "HEAD" ? undefined : JSON.stringify(payload));
  });
}
