import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildWorkerHealthPayload,
  createWorkerHealthServer,
} from "@/worker/health";

const servers: ReturnType<typeof createWorkerHealthServer>[] = [];

afterEach(async () => {
  while (servers.length > 0) {
    const server = servers.pop()!;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

async function startServer(isShuttingDown: () => boolean) {
  const server = createWorkerHealthServer({
    startedAt: Date.now() - 5_000,
    queueName: "code-submissions",
    queuePrefix: "college-code-hub",
    concurrency: 4,
    isShuttingDown,
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  return `http://127.0.0.1:${address.port}`;
}

describe("worker health endpoint", () => {
  it("reports liveness and queue configuration without secrets", () => {
    const payload = buildWorkerHealthPayload(
      {
        startedAt: 1_000,
        queueName: "code-submissions",
        queuePrefix: "college-code-hub",
        concurrency: 4,
        isShuttingDown: () => false,
      },
      new Date(11_000),
    );
    expect(payload).toEqual({
      status: "ok",
      timestamp: "1970-01-01T00:00:11.000Z",
      uptimeSeconds: 10,
      queue: {
        name: "code-submissions",
        prefix: "college-code-hub",
        concurrency: 4,
      },
    });
    expect(JSON.stringify(payload)).not.toMatch(/token|secret|password/i);
  });

  it("serves 200 while healthy and 503 while shutting down", async () => {
    let shuttingDown = false;
    const baseUrl = await startServer(() => shuttingDown);

    const healthy = await fetch(`${baseUrl}/health`);
    expect(healthy.status).toBe(200);
    expect(healthy.headers.get("content-type")).toContain("application/json");
    expect(healthy.headers.get("cache-control")).toBe("no-store");
    const body = (await healthy.json()) as { status: string };
    expect(body.status).toBe("ok");

    shuttingDown = true;
    const draining = await fetch(`${baseUrl}/health`);
    expect(draining.status).toBe(503);
    expect(((await draining.json()) as { status: string }).status).toBe(
      "shutting_down",
    );
  });

  it("rejects unknown paths and non-GET methods", async () => {
    const baseUrl = await startServer(() => false);
    expect((await fetch(`${baseUrl}/unknown`)).status).toBe(404);
    expect((await fetch(`${baseUrl}/health`, { method: "POST" })).status).toBe(
      405,
    );
  });
});
