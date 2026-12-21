import { describe, expect, it, vi } from "vitest";
import {
  HttpJudge0Client,
  Judge0Error,
  type Judge0Config,
} from "@/server/judge0/client";
import { getJudge0LanguageId } from "@/server/judge0/languages";
import {
  aggregateSubmissionVerdict,
  isTerminalSubmissionStatus,
  mapJudge0Status,
} from "@/server/judge0/verdicts";

const baseConfig: Judge0Config = {
  JUDGE0_URL: "http://judge0.local:2358/",
  JUDGE0_AUTH_TOKEN: "secret-token",
  JUDGE0_REQUEST_TIMEOUT_MS: 5_000,
  JUDGE0_POLL_INTERVAL_MS: 100,
  JUDGE0_POLL_MAX_ATTEMPTS: 10,
  JUDGE0_MAX_OUTPUT_CHARS: 10_000,
  JUDGE0_LANGUAGE_ID_PYTHON: 71,
  JUDGE0_LANGUAGE_ID_C: 50,
  JUDGE0_LANGUAGE_ID_CPP: 54,
  JUDGE0_LANGUAGE_ID_JAVA: 62,
  JUDGE0_LANGUAGE_ID_JAVASCRIPT: 63,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const baseRequest = {
  sourceCode: "print(1)",
  language: "PYTHON" as const,
  stdin: "1\n",
  expectedOutput: "1\n",
  timeLimitMs: 2_000,
  memoryLimitKb: 131_072,
  submissionId: "sub-1",
  order: 1,
};

describe("Judge0 verdict mapping", () => {
  it("maps terminal and non-terminal Judge0 status IDs", () => {
    expect(mapJudge0Status(1)).toBe("RUNNING");
    expect(mapJudge0Status(2)).toBe("RUNNING");
    expect(mapJudge0Status(3)).toBe("ACCEPTED");
    expect(mapJudge0Status(4)).toBe("WRONG_ANSWER");
    expect(mapJudge0Status(5, "Time Limit Exceeded")).toBe(
      "TIME_LIMIT_EXCEEDED",
    );
    expect(mapJudge0Status(5, "Memory Limit Exceeded")).toBe(
      "MEMORY_LIMIT_EXCEEDED",
    );
    expect(mapJudge0Status(6)).toBe("COMPILATION_ERROR");
    for (const statusId of [7, 8, 9, 10, 11, 12]) {
      expect(mapJudge0Status(statusId)).toBe("RUNTIME_ERROR");
    }
    expect(mapJudge0Status(13)).toBe("SYSTEM_ERROR");
    expect(mapJudge0Status(14)).toBe("SYSTEM_ERROR");
    expect(mapJudge0Status(99)).toBe("SYSTEM_ERROR");
  });

  it("aggregates per-test verdicts with infrastructure and compilation priority", () => {
    expect(aggregateSubmissionVerdict([])).toBe("SYSTEM_ERROR");
    expect(aggregateSubmissionVerdict(["ACCEPTED", "ACCEPTED"])).toBe(
      "ACCEPTED",
    );
    expect(
      aggregateSubmissionVerdict(["WRONG_ANSWER", "TIME_LIMIT_EXCEEDED"]),
    ).toBe("TIME_LIMIT_EXCEEDED");
    expect(
      aggregateSubmissionVerdict([
        "WRONG_ANSWER",
        "MEMORY_LIMIT_EXCEEDED",
        "TIME_LIMIT_EXCEEDED",
      ]),
    ).toBe("MEMORY_LIMIT_EXCEEDED");
    expect(
      aggregateSubmissionVerdict(["RUNTIME_ERROR", "COMPILATION_ERROR"]),
    ).toBe("COMPILATION_ERROR");
    expect(
      aggregateSubmissionVerdict(["COMPILATION_ERROR", "SYSTEM_ERROR"]),
    ).toBe("SYSTEM_ERROR");
    expect(aggregateSubmissionVerdict(["WRONG_ANSWER", "ACCEPTED"])).toBe(
      "WRONG_ANSWER",
    );
  });

  it("classifies pending and running as non-terminal", () => {
    expect(isTerminalSubmissionStatus("PENDING")).toBe(false);
    expect(isTerminalSubmissionStatus("RUNNING")).toBe(false);
    expect(isTerminalSubmissionStatus("ACCEPTED")).toBe(true);
    expect(isTerminalSubmissionStatus("SYSTEM_ERROR")).toBe(true);
  });
});

describe("Judge0 language mapping", () => {
  it("resolves server-side language IDs from configuration", () => {
    expect(getJudge0LanguageId("PYTHON", baseConfig)).toBe(71);
    expect(getJudge0LanguageId("C", baseConfig)).toBe(50);
    expect(getJudge0LanguageId("CPP", baseConfig)).toBe(54);
    expect(getJudge0LanguageId("JAVA", baseConfig)).toBe(62);
    expect(getJudge0LanguageId("JAVASCRIPT", baseConfig)).toBe(63);
  });

  it("rejects missing or invalid language IDs", () => {
    expect(() =>
      getJudge0LanguageId("PYTHON", {
        ...baseConfig,
        JUDGE0_LANGUAGE_ID_PYTHON: 0,
      }),
    ).toThrow(/Missing Judge0 language ID/);
    expect(() =>
      getJudge0LanguageId("CPP", {
        ...baseConfig,
        JUDGE0_LANGUAGE_ID_CPP: 1.5,
      }),
    ).toThrow(/Missing Judge0 language ID/);
  });
});

describe("HttpJudge0Client", () => {
  it("submits sandbox limits, polls until terminal, and maps outputs", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ token: "tok-123" }, 201))
      .mockResolvedValueOnce(
        jsonResponse({ status: { id: 1, description: "In Queue" } }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          token: "tok-123",
          status: { id: 3, description: "Accepted" },
          stdout: "1\n",
          stderr: null,
          compile_output: null,
          time: "0.123",
          memory: 2048,
        }),
      );
    const client = new HttpJudge0Client(
      { ...baseConfig, JUDGE0_POLL_INTERVAL_MS: 5 },
      fetchMock as unknown as typeof fetch,
    );

    const result = await client.execute(baseRequest);
    expect(result).toMatchObject({
      token: "tok-123",
      statusId: 3,
      statusDescription: "Accepted",
      verdict: "ACCEPTED",
      stdout: "1\n",
      stderr: null,
      compileOutput: null,
      executionTimeMs: 123,
      memoryKb: 2048,
    });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    const [submitUrl, submitInit] = fetchMock.mock.calls[0]!;
    expect(submitUrl).toBe(
      "http://judge0.local:2358/submissions?base64_encoded=false",
    );
    expect(submitInit.method).toBe("POST");
    expect(submitInit.headers).toMatchObject({
      "X-Auth-Token": "secret-token",
      "Content-Type": "application/json",
    });
    const body = JSON.parse(String(submitInit.body));
    expect(body).toMatchObject({
      source_code: "print(1)",
      language_id: 71,
      stdin: "1\n",
      expected_output: "1\n",
      cpu_time_limit: 2,
      wall_time_limit: 4,
      memory_limit: 131_072,
      max_processes_and_or_threads: 30,
      max_file_size: 1024,
      enable_network: false,
    });

    const [pollUrl, pollInit] = fetchMock.mock.calls[1]!;
    expect(pollUrl).toBe(
      "http://judge0.local:2358/submissions/tok-123?base64_encoded=false",
    );
    expect(pollInit.method).toBe("GET");
  });

  it("clamps sandbox limits to Judge0 CE minimum and maximum bounds", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ token: "tok-min" }, 201))
      .mockResolvedValueOnce(
        jsonResponse({
          status: { id: 3, description: "Accepted" },
          stdout: "",
          time: "0.001",
          memory: 2048,
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ token: "tok-max" }, 201))
      .mockResolvedValueOnce(
        jsonResponse({
          status: { id: 3, description: "Accepted" },
          stdout: "",
          time: "0.001",
          memory: 2048,
        }),
      );
    const client = new HttpJudge0Client(
      { ...baseConfig, JUDGE0_POLL_INTERVAL_MS: 5 },
      fetchMock as unknown as typeof fetch,
    );

    await client.execute({
      ...baseRequest,
      timeLimitMs: 100,
      memoryLimitKb: 1024,
    });
    const minBody = JSON.parse(String(fetchMock.mock.calls[0]![1].body));
    expect(minBody).toMatchObject({
      cpu_time_limit: 0.1,
      wall_time_limit: 1.1,
      memory_limit: 2048,
    });

    await client.execute({
      ...baseRequest,
      timeLimitMs: 30_000,
      memoryLimitKb: 1_048_576,
    });
    const maxBody = JSON.parse(String(fetchMock.mock.calls[2]![1].body));
    expect(maxBody).toMatchObject({
      cpu_time_limit: 30,
      wall_time_limit: 60,
      memory_limit: 1_048_576,
    });
  });

  it("omits expected output for custom-input runs and auth when unconfigured", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ token: "t" }, 201))
      .mockResolvedValueOnce(
        jsonResponse({
          status: { id: 3, description: "Accepted" },
          stdout: "ok",
          time: "0.001",
          memory: 512,
        }),
      );
    const client = new HttpJudge0Client(
      { ...baseConfig, JUDGE0_AUTH_TOKEN: undefined },
      fetchMock as unknown as typeof fetch,
    );
    await client.execute({ ...baseRequest, expectedOutput: null });
    const [, submitInit] = fetchMock.mock.calls[0]!;
    expect(submitInit.headers).not.toHaveProperty("X-Auth-Token");
    const body = JSON.parse(String(submitInit.body));
    expect(body).not.toHaveProperty("expected_output");
    expect(client).toBeTruthy();
  });

  it("truncates oversized outputs", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ token: "t" }, 201))
      .mockResolvedValueOnce(
        jsonResponse({
          status: { id: 4, description: "Wrong Answer" },
          stdout: "abcdefghij",
          stderr: "error-message",
          compile_output: "compiler-message",
          time: "0.5",
          memory: "64",
        }),
      );
    const client = new HttpJudge0Client(
      { ...baseConfig, JUDGE0_MAX_OUTPUT_CHARS: 5 },
      fetchMock as unknown as typeof fetch,
    );
    const result = await client.execute(baseRequest);
    expect(result.stdout).toBe("abcde\n...[output truncated]");
    expect(result.stderr).toBe("error\n...[output truncated]");
    expect(result.compileOutput).toBe("compi\n...[output truncated]");
    expect(result.executionTimeMs).toBe(500);
    expect(result.memoryKb).toBe(64);
    expect(result.verdict).toBe("WRONG_ANSWER");
  });

  it("throws transient errors for network, retryable HTTP, and missing token", async () => {
    const network = new HttpJudge0Client(baseConfig, (async () => {
      throw new Error("ECONNREFUSED");
    }) as unknown as typeof fetch);
    await expect(network.execute(baseRequest)).rejects.toMatchObject({
      name: "Judge0Error",
      transient: true,
      statusCode: null,
    });

    for (const status of [408, 429, 500, 503]) {
      const client = new HttpJudge0Client(baseConfig, (async () =>
        jsonResponse({ error: "fail" }, status)) as unknown as typeof fetch);
      await expect(client.execute(baseRequest)).rejects.toMatchObject({
        transient: true,
        statusCode: status,
      });
    }

    const noToken = new HttpJudge0Client(baseConfig, (async () =>
      jsonResponse({}, 201)) as unknown as typeof fetch);
    await expect(noToken.execute(baseRequest)).rejects.toMatchObject({
      transient: true,
    });
  });

  it("marks client HTTP errors as non-transient", async () => {
    const client = new HttpJudge0Client(baseConfig, (async () =>
      jsonResponse({ error: "bad request" }, 400)) as unknown as typeof fetch);
    await expect(client.execute(baseRequest)).rejects.toMatchObject({
      transient: false,
      statusCode: 400,
    });
  });

  it("times out polling with a transient error", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ token: "t" }, 201))
      .mockResolvedValueOnce(
        jsonResponse({ status: { id: 1, description: "In Queue" } }),
      );
    const client = new HttpJudge0Client(
      { ...baseConfig, JUDGE0_POLL_MAX_ATTEMPTS: 1 },
      fetchMock as unknown as typeof fetch,
    );
    const failure = client.execute(baseRequest);
    await expect(failure).rejects.toBeInstanceOf(Judge0Error);
    await expect(failure).rejects.toMatchObject({ transient: true });
  });

  it("rejects invalid Judge0 responses and missing status", async () => {
    const invalid = new HttpJudge0Client(baseConfig, (async () =>
      new Response("not-json", { status: 200 })) as unknown as typeof fetch);
    await expect(invalid.execute(baseRequest)).rejects.toMatchObject({
      transient: true,
    });

    const noStatus = new HttpJudge0Client(
      baseConfig,
      vi
        .fn()
        .mockResolvedValueOnce(jsonResponse({ token: "t" }, 201))
        .mockResolvedValueOnce(
          jsonResponse({ stdout: "x" }),
        ) as unknown as typeof fetch,
    );
    await expect(noStatus.execute(baseRequest)).rejects.toMatchObject({
      transient: true,
    });
  });
});
