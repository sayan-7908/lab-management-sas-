import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  withStudentAction,
  withStudentActionParams,
  withStudentMutation,
  withStudentMutationParams,
  withStudentRead,
  withStudentReadParams,
} from "@/server/api/student-route";
import { apiSuccess } from "@/server/api/handler";

const loadCurrentUserMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/auth/session", () => ({
  loadCurrentUser: loadCurrentUserMock,
}));

const STUDENT_URL = "http://localhost:3000/api/v1/student/submissions";

function studentUser(overrides: Record<string, unknown> = {}) {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    name: "Student User",
    email: "student@example.com",
    role: "STUDENT",
    status: "ACTIVE",
    phone: null,
    avatarUrl: null,
    mustChangePassword: false,
    lastLoginAt: null,
    createdAt: new Date(),
    sessionVersion: 0,
    student: null,
    teacher: null,
    ...overrides,
  };
}

function request(
  method: string,
  headers: Record<string, string> = {},
  body?: string,
): NextRequest {
  return new NextRequest(STUDENT_URL, { method, headers, body });
}

async function expectError(
  response: Response,
  status: number,
  code: string,
): Promise<void> {
  expect(response.status).toBe(status);
  await expect(response.json()).resolves.toMatchObject({
    error: { code },
  });
}

describe("student route wrappers", () => {
  beforeEach(() => {
    loadCurrentUserMock.mockReset();
  });

  it("rejects unauthenticated requests", async () => {
    loadCurrentUserMock.mockResolvedValue(null);
    const response = await withStudentRead(async () => apiSuccess({ ok: true }))(
      request("GET"),
    );
    await expectError(response, 401, "UNAUTHORIZED");
  });

  it("rejects non-student roles before running the handler", async () => {
    for (const role of ["SUPER_ADMIN", "TEACHER"]) {
      loadCurrentUserMock.mockResolvedValue(studentUser({ role }));
      const inner = vi.fn(async () => apiSuccess({ ok: true }));
      const response = await withStudentRead(inner)(request("GET"));
      await expectError(response, 403, "FORBIDDEN");
      expect(inner).not.toHaveBeenCalled();
    }
  });

  it("blocks students who must change their password", async () => {
    loadCurrentUserMock.mockResolvedValue(
      studentUser({ mustChangePassword: true }),
    );
    const response = await withStudentRead(async () => apiSuccess({ ok: true }))(
      request("GET"),
    );
    await expectError(response, 403, "PASSWORD_CHANGE_REQUIRED");
  });

  it("allows student reads with no-store headers", async () => {
    loadCurrentUserMock.mockResolvedValue(studentUser());
    const handler = withStudentRead(async (_req, context) =>
      apiSuccess({ userId: context.user.id }),
    );
    const response = await handler(
      request("GET", { "x-request-id": "student_req-12345" }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("x-request-id")).toBe("student_req-12345");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.json()).toEqual({
      data: { userId: "11111111-1111-4111-8111-111111111111" },
    });
  });

  it("enforces same-origin and JSON checks on student mutations", async () => {
    loadCurrentUserMock.mockResolvedValue(studentUser());
    const inner = vi.fn(async () => apiSuccess({ ok: true }));
    const handler = withStudentMutation(inner);

    await expectError(
      await handler(
        request("POST", { "content-type": "application/json" }, "{}"),
      ),
      403,
      "CSRF_ORIGIN_MISSING",
    );
    await expectError(
      await handler(
        request(
          "POST",
          { origin: "https://evil.example", "content-type": "application/json" },
          "{}",
        ),
      ),
      403,
      "CSRF_ORIGIN_MISMATCH",
    );
    await expectError(
      await handler(
        request(
          "POST",
          { origin: "http://localhost:3000", "content-type": "text/plain" },
          "{}",
        ),
      ),
      415,
      "UNSUPPORTED_MEDIA_TYPE",
    );
    expect(inner).not.toHaveBeenCalled();

    const response = await handler(
      request(
        "POST",
        { origin: "http://localhost:3000", "content-type": "application/json" },
        "{}",
      ),
    );
    expect(response.status).toBe(200);
    expect(inner).toHaveBeenCalledTimes(1);
  });

  it("requires origin but not a JSON body for student actions", async () => {
    loadCurrentUserMock.mockResolvedValue(studentUser());
    const inner = vi.fn(async () => apiSuccess({ deleted: true }));
    const handler = withStudentAction(inner);

    await expectError(await handler(request("DELETE")), 403, "CSRF_ORIGIN_MISSING");
    const response = await handler(
      request("DELETE", { origin: "http://localhost:3000" }),
    );
    expect(response.status).toBe(200);
    expect(inner).toHaveBeenCalledTimes(1);
  });

  it("awaits async route params for student param wrappers", async () => {
    loadCurrentUserMock.mockResolvedValue(studentUser());
    const id = "22222222-2222-4222-8222-222222222222";

    const read = withStudentReadParams<{ id: string }>(
      async (_req, _ctx, params) => apiSuccess({ id: params.id }),
    );
    const readResponse = await read(request("GET"), {
      params: Promise.resolve({ id }),
    });
    expect(await readResponse.json()).toEqual({ data: { id } });

    let updatedBody: unknown;
    const write = withStudentMutationParams<{ id: string }>(
      async (req, _ctx, params) => {
        updatedBody = await req.json();
        return apiSuccess({ id: params.id, body: updatedBody });
      },
    );
    const writeResponse = await write(
      request(
        "POST",
        { origin: "http://localhost:3000", "content-type": "application/json" },
        JSON.stringify({ language: "PYTHON" }),
      ),
      { params: Promise.resolve({ id }) },
    );
    expect(updatedBody).toEqual({ language: "PYTHON" });
    expect(await writeResponse.json()).toEqual({
      data: { id, body: { language: "PYTHON" } },
    });

    const action = withStudentActionParams<{ id: string }>(
      async (_req, _ctx, params) => apiSuccess({ deleted: params.id }),
    );
    const actionResponse = await action(
      request("DELETE", { origin: "http://localhost:3000" }),
      { params: Promise.resolve({ id }) },
    );
    expect(await actionResponse.json()).toEqual({
      data: { deleted: id },
    });
  });
});
