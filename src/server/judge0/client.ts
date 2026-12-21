import type { Language, SubmissionStatus } from "@prisma/client";
import { getEnv, type AppEnv } from "@/env";
import { getJudge0LanguageId } from "@/server/judge0/languages";
import { mapJudge0Status } from "@/server/judge0/verdicts";

export type Judge0Config = Pick<
  AppEnv,
  | "JUDGE0_URL"
  | "JUDGE0_AUTH_TOKEN"
  | "JUDGE0_REQUEST_TIMEOUT_MS"
  | "JUDGE0_POLL_INTERVAL_MS"
  | "JUDGE0_POLL_MAX_ATTEMPTS"
  | "JUDGE0_MAX_OUTPUT_CHARS"
  | "JUDGE0_LANGUAGE_ID_PYTHON"
  | "JUDGE0_LANGUAGE_ID_C"
  | "JUDGE0_LANGUAGE_ID_CPP"
  | "JUDGE0_LANGUAGE_ID_JAVA"
  | "JUDGE0_LANGUAGE_ID_JAVASCRIPT"
>;

export interface Judge0ExecutionRequest {
  sourceCode: string;
  language: Language;
  stdin: string;
  expectedOutput: string | null;
  timeLimitMs: number;
  memoryLimitKb: number;
  submissionId: string;
  order: number;
}

export interface Judge0ExecutionResult {
  token: string | null;
  statusId: number;
  statusDescription: string;
  verdict: SubmissionStatus;
  stdout: string | null;
  stderr: string | null;
  compileOutput: string | null;
  executionTimeMs: number | null;
  memoryKb: number | null;
}

export class Judge0Error extends Error {
  readonly transient: boolean;
  readonly statusCode: number | null;

  constructor(
    message: string,
    options: { transient: boolean; statusCode?: number | null; cause?: unknown },
  ) {
    super(message, options.cause ? { cause: options.cause } : undefined);
    this.name = "Judge0Error";
    this.transient = options.transient;
    this.statusCode = options.statusCode ?? null;
  }
}

export interface Judge0Client {
  execute(request: Judge0ExecutionRequest): Promise<Judge0ExecutionResult>;
}

interface Judge0Response {
  token?: string | null;
  status?: { id?: unknown; description?: unknown } | null;
  stdout?: unknown;
  stderr?: unknown;
  compile_output?: unknown;
  time?: unknown;
  memory?: unknown;
}

interface Judge0SubmissionPayload {
  source_code: string;
  language_id: number;
  stdin: string;
  cpu_time_limit: number;
  wall_time_limit: number;
  memory_limit: number;
  max_processes_and_or_threads: number;
  max_file_size: number;
  enable_network: boolean;
  expected_output?: string;
}

function asNullableString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function truncateOutput(value: string | null, maxChars: number): string | null {
  if (value === null) return null;
  if (value.length <= maxChars) return value;
  return `${value.slice(0, maxChars)}\n...[output truncated]`;
}

function parseNumeric(value: unknown, multiplier: number): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.max(0, Math.round(value * multiplier));
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return Math.max(0, Math.round(parsed * multiplier));
  }
  return null;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class HttpJudge0Client implements Judge0Client {
  private readonly config: Judge0Config;
  private readonly fetchImpl: typeof fetch;

  constructor(config: Judge0Config = getEnv(), fetchImpl: typeof fetch = fetch) {
    this.config = config;
    this.fetchImpl = fetchImpl;
  }

  private headers(): HeadersInit {
    const headers: Record<string, string> = {
      Accept: "application/json",
      "Content-Type": "application/json",
    };
    if (this.config.JUDGE0_AUTH_TOKEN) {
      headers["X-Auth-Token"] = this.config.JUDGE0_AUTH_TOKEN;
    }
    return headers;
  }

  private async requestJson(
    path: string,
    init: RequestInit,
  ): Promise<{ response: Response; payload: unknown }> {
    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      this.config.JUDGE0_REQUEST_TIMEOUT_MS,
    );
    let response: Response;
    try {
      response = await this.fetchImpl(
        `${this.config.JUDGE0_URL.replace(/\/+$/, "")}${path}`,
        { ...init, signal: controller.signal },
      );
    } catch (error) {
      throw new Judge0Error("Judge0 request failed.", {
        transient: true,
        cause: error,
      });
    } finally {
      clearTimeout(timeout);
    }

    const text = await response.text();
    let payload: unknown = null;
    if (text.length > 0) {
      try {
        payload = JSON.parse(text) as unknown;
      } catch {
        payload = null;
      }
    }

    if (!response.ok) {
      const transient =
        response.status === 408 ||
        response.status === 429 ||
        response.status >= 500;
      throw new Judge0Error(
        `Judge0 returned HTTP ${response.status}.`,
        { transient, statusCode: response.status },
      );
    }
    return { response, payload };
  }

  private async createSubmission(
    body: Judge0SubmissionPayload,
  ): Promise<string> {
    const { payload } = await this.requestJson(
      "/submissions?base64_encoded=false",
      {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify(body),
      },
    );
    const record = payload as Judge0Response | null;
    const token = typeof record?.token === "string" ? record.token : null;
    if (!token) {
      throw new Judge0Error("Judge0 did not return a submission token.", {
        transient: true,
      });
    }
    return token;
  }

  private async fetchSubmission(token: string): Promise<Judge0Response> {
    const { payload } = await this.requestJson(
      `/submissions/${encodeURIComponent(token)}?base64_encoded=false`,
      {
        method: "GET",
        headers: this.headers(),
      },
    );
    if (!payload || typeof payload !== "object") {
      throw new Judge0Error("Judge0 returned an invalid submission response.", {
        transient: true,
      });
    }
    return payload as Judge0Response;
  }

  async execute(request: Judge0ExecutionRequest): Promise<Judge0ExecutionResult> {
    const languageId = getJudge0LanguageId(request.language, this.config);
    const cpuTimeLimit = Math.max(0.1, request.timeLimitMs / 1000);
    const payload: Judge0SubmissionPayload = {
      source_code: request.sourceCode,
      language_id: languageId,
      stdin: request.stdin,
      cpu_time_limit: Number(cpuTimeLimit.toFixed(3)),
      wall_time_limit: Number(Math.max(cpuTimeLimit + 1, cpuTimeLimit * 2).toFixed(3)),
      // Judge0 CE rejects memory limits below 2048 KB (> 2048 validation).
      memory_limit: Math.max(2048, request.memoryLimitKb),
      max_processes_and_or_threads: 30,
      max_file_size: 1024,
      enable_network: false,
      ...(request.expectedOutput !== null
        ? { expected_output: request.expectedOutput }
        : {}),
    };

    const token = await this.createSubmission(payload);
    let response: Judge0Response | null = null;

    for (let attempt = 0; attempt < this.config.JUDGE0_POLL_MAX_ATTEMPTS; attempt += 1) {
      response = await this.fetchSubmission(token);
      const statusId =
        typeof response.status?.id === "number" ? response.status.id : null;
      if (statusId === null) {
        throw new Judge0Error("Judge0 response is missing a status.", {
          transient: true,
        });
      }
      if (statusId !== 1 && statusId !== 2) {
        const description =
          asNullableString(response.status?.description) ?? "";
        return {
          token,
          statusId,
          statusDescription: description,
          verdict: mapJudge0Status(statusId, description),
          stdout: truncateOutput(
            asNullableString(response.stdout),
            this.config.JUDGE0_MAX_OUTPUT_CHARS,
          ),
          stderr: truncateOutput(
            asNullableString(response.stderr),
            this.config.JUDGE0_MAX_OUTPUT_CHARS,
          ),
          compileOutput: truncateOutput(
            asNullableString(response.compile_output),
            this.config.JUDGE0_MAX_OUTPUT_CHARS,
          ),
          executionTimeMs: parseNumeric(response.time, 1000),
          memoryKb: parseNumeric(response.memory, 1),
        };
      }
      if (attempt < this.config.JUDGE0_POLL_MAX_ATTEMPTS - 1) {
        await wait(this.config.JUDGE0_POLL_INTERVAL_MS);
      }
    }

    throw new Judge0Error("Timed out waiting for Judge0 to finish a submission.", {
      transient: true,
    });
  }
}

let cachedJudge0Client: Judge0Client | null = null;

export function getJudge0Client(): Judge0Client {
  if (!cachedJudge0Client) {
    cachedJudge0Client = new HttpJudge0Client();
  }
  return cachedJudge0Client;
}

/** Test helper for resetting the cached Judge0 client. */
export function resetJudge0ClientForTests(): void {
  cachedJudge0Client = null;
}
