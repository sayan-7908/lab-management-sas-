import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { z, ZodError } from "zod";
import {
  AppError,
  BadRequestError,
  RateLimitError,
  ValidationError,
} from "@/server/api/errors";
import {
  apiSuccess,
  errorResponse,
  parseJsonBody,
  readJsonBody,
  resolveRequestId,
  withApi,
} from "@/server/api/handler";
import {
  assertJsonContentType,
  assertSameOrigin,
  getClientIp,
  getUserAgent,
  normalizeHeaders,
} from "@/server/api/request";

function postRequest(
  url: string,
  headers: Record<string, string> = {},
  body?: string,
): Request {
  return new Request(url, { method: "POST", headers, body });
}

function expectAppError(
  fn: () => void,
  expected: { statusCode: number; code: string },
): void {
  try {
    fn();
    throw new Error("Expected function to throw an AppError");
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    const appError = error as AppError;
    expect(appError.statusCode).toBe(expected.statusCode);
    expect(appError.code).toBe(expected.code);
  }
}

describe("request helpers", () => {
  it("normalizes headers from different sources", () => {
    const headers = normalizeHeaders({
      "x-forwarded-for": "203.0.113.9, 10.0.0.1",
      "user-agent": ["Agent/1.0", "Extra"],
    });
    expect(headers.get("x-forwarded-for")).toBe("203.0.113.9, 10.0.0.1");
    expect(headers.get("user-agent")).toBe("Agent/1.0,Extra");
  });

  it("resolves client IP and user agent", () => {
    // The last X-Forwarded-For entry is the address appended by the nearest
    // trusted proxy; the first entry can be client-spoofed.
    expect(getClientIp({ "x-forwarded-for": "203.0.113.9, 10.0.0.1" })).toBe(
      "10.0.0.1",
    );
    expect(
      getClientIp({
        "x-real-ip": "198.51.100.4",
        "x-forwarded-for": "203.0.113.9",
      }),
    ).toBe("198.51.100.4");
    expect(getClientIp({ "x-forwarded-for": "spoofed, 198.51.100.9" })).toBe(
      "198.51.100.9",
    );
    expect(getClientIp(undefined)).toBe("unknown");
    expect(getUserAgent({ "user-agent": "  Vitest  " })).toBe("Vitest");
    expect(getUserAgent({ "user-agent": "x".repeat(600) })).toHaveLength(500);
    expect(getUserAgent({})).toBeUndefined();
  });
});

describe("assertSameOrigin", () => {
  const url = "http://localhost:3000/api/v1/me/password";

  it("allows safe methods without an origin", () => {
    expect(() => assertSameOrigin(new Request(url, { method: "GET" }))).not.toThrow();
    expect(() => assertSameOrigin(new Request(url, { method: "HEAD" }))).not.toThrow();
  });

  it("allows same-origin requests via Origin or Referer", () => {
    expect(() =>
      assertSameOrigin(postRequest(url, { origin: "http://localhost:3000" })),
    ).not.toThrow();
    expect(() =>
      assertSameOrigin(
        postRequest(url, { referer: "http://localhost:3000/change-password" }),
      ),
    ).not.toThrow();
  });

  it("accepts the configured NEXTAUTH_URL origin behind a proxy", () => {
    expect(() =>
      assertSameOrigin(
        postRequest("http://internal-host:3000/api/v1/me/password", {
          origin: "http://localhost:3000",
        }),
      ),
    ).not.toThrow();
  });

  it("rejects missing origins", () => {
    expectAppError(() => assertSameOrigin(postRequest(url)), {
      statusCode: 403,
      code: "CSRF_ORIGIN_MISSING",
    });
    expectAppError(
      () => assertSameOrigin(postRequest(url, { referer: "not-a-url" })),
      { statusCode: 403, code: "CSRF_ORIGIN_MISSING" },
    );
  });

  it("rejects cross-site origins and referers", () => {
    expectAppError(
      () => assertSameOrigin(postRequest(url, { origin: "https://evil.example" })),
      { statusCode: 403, code: "CSRF_ORIGIN_MISMATCH" },
    );
    expectAppError(
      () =>
        assertSameOrigin(
          postRequest(url, { referer: "https://evil.example/attack" }),
        ),
      { statusCode: 403, code: "CSRF_ORIGIN_MISMATCH" },
    );
  });
});

describe("assertJsonContentType", () => {
  const url = "http://localhost:3000/api/v1/me/password";

  it("ignores safe methods", () => {
    expect(() => assertJsonContentType(new Request(url))).not.toThrow();
  });

  it("accepts application/json with optional parameters", () => {
    expect(() =>
      assertJsonContentType(
        postRequest(url, { "content-type": "application/json" }, "{}"),
      ),
    ).not.toThrow();
    expect(() =>
      assertJsonContentType(
        postRequest(
          url,
          { "content-type": "application/json; charset=utf-8" },
          "{}",
        ),
      ),
    ).not.toThrow();
  });

  it.each(["text/plain", "application/x-www-form-urlencoded", ""])(
    "rejects content type %j",
    (contentType) => {
      expectAppError(
        () =>
          assertJsonContentType(
            postRequest(url, contentType ? { "content-type": contentType } : {}, "{}"),
          ),
        { statusCode: 415, code: "UNSUPPORTED_MEDIA_TYPE" },
      );
    },
  );
});

describe("API response envelopes", () => {
  it("wraps success data with no-store headers", async () => {
    const response = apiSuccess({ ok: true }, { status: 201, meta: { page: 2 } });
    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    await expect(response.json()).resolves.toEqual({
      data: { ok: true },
      meta: { page: 2 },
    });
  });

  it("maps AppError, ZodError, rate limits, and unknown errors", async () => {
    const appResponse = errorResponse(
      new ValidationError("Validation failed.", [{ path: "email", message: "Bad" }]),
      "req-12345678",
    );
    expect(appResponse.status).toBe(422);
    await expect(appResponse.json()).resolves.toEqual({
      error: {
        code: "VALIDATION_ERROR",
        message: "Validation failed.",
        details: [{ path: "email", message: "Bad" }],
      },
      requestId: "req-12345678",
    });

    const zodError = new ZodError([
      {
        code: "custom",
        message: "Invalid value",
        path: ["name"],
      },
    ]);
    const zodResponse = errorResponse(zodError, "req-12345678");
    expect(zodResponse.status).toBe(422);
    await expect(zodResponse.json()).resolves.toEqual({
      error: {
        code: "VALIDATION_ERROR",
        message: "Validation failed.",
        details: [{ path: "name", message: "Invalid value" }],
      },
      requestId: "req-12345678",
    });

    const rateResponse = errorResponse(
      new RateLimitError(30.2, "Slow down."),
      "req-12345678",
    );
    expect(rateResponse.status).toBe(429);
    expect(rateResponse.headers.get("retry-after")).toBe("31");
    await expect(rateResponse.json()).resolves.toMatchObject({
      error: { code: "RATE_LIMITED", message: "Slow down." },
    });

    const unknownResponse = errorResponse(
      new Error("database password leaked here"),
      "req-12345678",
    );
    expect(unknownResponse.status).toBe(500);
    const unknownBody = (await unknownResponse.json()) as {
      error: { code: string; message: string };
      requestId: string;
    };
    expect(unknownBody.error.code).toBe("INTERNAL_ERROR");
    expect(unknownBody.error.message).not.toContain("password");
    expect(unknownBody.requestId).toBe("req-12345678");
  });
});

describe("request IDs and body parsing", () => {
  it("keeps valid incoming request IDs and generates new ones otherwise", () => {
    const valid = new NextRequest("http://localhost:3000/api/v1/health", {
      headers: { "x-request-id": "client_req-12345" },
    });
    const invalid = new NextRequest("http://localhost:3000/api/v1/health", {
      headers: { "x-request-id": "bad id!" },
    });
    expect(resolveRequestId(valid)).toBe("client_req-12345");
    expect(resolveRequestId(invalid)).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("parses JSON bodies and rejects malformed JSON", async () => {
    await expect(
      readJsonBody(
        new Request("http://localhost:3000/api/v1/test", {
          method: "POST",
          body: JSON.stringify({ hello: "world" }),
        }),
      ),
    ).resolves.toEqual({ hello: "world" });

    await expect(
      readJsonBody(
        new Request("http://localhost:3000/api/v1/test", {
          method: "POST",
          body: "{not json",
        }),
      ),
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  it("validates parsed bodies with Zod schemas", () => {
    const schema = z.object({ id: z.string().uuid() });
    const id = "3f1c9a0e-1f6b-4a2e-9a8d-2b6f7c8e9d10";
    expect(parseJsonBody(schema, { id })).toEqual({ id });
    expect(() => parseJsonBody(schema, { id: "nope" })).toThrow(ValidationError);
  });

  it("wraps handlers with request IDs, no-store, and error envelopes", async () => {
    const handler = withApi(async (_request, { requestId }) => {
      if (requestId === "client_req-12345") throw new BadRequestError("Bad input.");
      return apiSuccess({ requestId });
    });

    const okRequest = new NextRequest("http://localhost:3000/api/v1/test", {
      headers: { "x-request-id": "client_req-99999" },
    });
    const okResponse = await handler(okRequest);
    expect(okResponse.status).toBe(200);
    expect(okResponse.headers.get("x-request-id")).toBe("client_req-99999");
    expect(okResponse.headers.get("cache-control")).toBe("private, no-store, max-age=0");

    const failingRequest = new NextRequest("http://localhost:3000/api/v1/test", {
      headers: { "x-request-id": "client_req-12345" },
    });
    const failingResponse = await handler(failingRequest);
    expect(failingResponse.status).toBe(400);
    expect(failingResponse.headers.get("x-request-id")).toBe("client_req-12345");
    await expect(failingResponse.json()).resolves.toEqual({
      error: { code: "BAD_REQUEST", message: "Bad input." },
      requestId: "client_req-12345",
    });
  });
});
