import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  teacherServiceContext,
  withTeacherAction,
  withTeacherActionParams,
  withTeacherMutation,
  withTeacherMutationParams,
  withTeacherRead,
  withTeacherReadParams,
} from "@/server/api/teacher-route";
import { apiSuccess } from "@/server/api/handler";

const loadCurrentUserMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/auth/session", () => ({
  loadCurrentUser: loadCurrentUserMock,
}));

const TEACHER_URL = "http://localhost:3000/api/v1/teacher/assignments";

function teacherUser(overrides: Record<string, unknown> = {}) {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    name: "Teacher User",
    email: "teacher@example.com",
    role: "TEACHER",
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
  return new NextRequest(TEACHER_URL, { method, headers, body });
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

describe("teacher route wrappers", () => {
  beforeEach(() => {
    loadCurrentUserMock.mockReset();
  });

  it("rejects unauthenticated requests", async () => {
    loadCurrentUserMock.mockResolvedValue(null);
    const response = await withTeacherRead(async () => apiSuccess({ ok: true }))(
      request("GET"),
    );
    await expectError(response, 401, "UNAUTHORIZED");
  });

  it("rejects non-teacher roles before running the handler", async () => {
    for (const role of ["SUPER_ADMIN", "STUDENT"]) {
      loadCurrentUserMock.mockResolvedValue(teacherUser({ role }));
      const inner = vi.fn(async () => apiSuccess({ ok: true }));
      const response = await withTeacherRead(inner)(request("GET"));
      await expectError(response, 403, "FORBIDDEN");
      expect(inner).not.toHaveBeenCalled();
    }
  });

  it("blocks teachers who must change their password", async () => {
    loadCurrentUserMock.mockResolvedValue(
      teacherUser({ mustChangePassword: true }),
    );
    const response = await withTeacherRead(async () => apiSuccess({ ok: true }))(
      request("GET"),
    );
    await expectError(response, 403, "PASSWORD_CHANGE_REQUIRED");
  });

  it("allows teacher reads and builds the service audit context", async () => {
    loadCurrentUserMock.mockResolvedValue(teacherUser());
    let captured: ReturnType<typeof teacherServiceContext> | undefined;
    const handler = withTeacherRead(async (req, context) => {
      captured = teacherServiceContext(req, context);
      return apiSuccess({ ok: true });
    });
    const response = await handler(
      request("GET", {
        "x-request-id": "teacher_req-12345",
        "x-forwarded-for": "203.0.113.7, 10.0.0.1",
        "user-agent": "Vitest/1.0",
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: { ok: true } });
    expect(captured).toEqual({
      actorId: "11111111-1111-4111-8111-111111111111",
      actorRole: "TEACHER",
      ipAddress: "203.0.113.7",
      userAgent: "Vitest/1.0",
      requestId: "teacher_req-12345",
    });
  });

  it("enforces same-origin and JSON checks on teacher mutations", async () => {
    loadCurrentUserMock.mockResolvedValue(teacherUser());
    const inner = vi.fn(async () => apiSuccess({ ok: true }));
    const handler = withTeacherMutation(inner);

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

  it("requires origin but not a JSON body for teacher actions", async () => {
    loadCurrentUserMock.mockResolvedValue(teacherUser());
    const inner = vi.fn(async () => apiSuccess({ deleted: true }));
    const handler = withTeacherAction(inner);

    await expectError(await handler(request("DELETE")), 403, "CSRF_ORIGIN_MISSING");
    const response = await handler(
      request("DELETE", { origin: "http://localhost:3000" }),
    );
    expect(response.status).toBe(200);
    expect(inner).toHaveBeenCalledTimes(1);
  });

  it("awaits async route params for param wrappers", async () => {
    loadCurrentUserMock.mockResolvedValue(teacherUser());
    const id = "22222222-2222-4222-8222-222222222222";

    const read = withTeacherReadParams<{ id: string }>(
      async (_req, _ctx, params) => apiSuccess({ id: params.id }),
    );
    const readResponse = await read(request("GET"), {
      params: Promise.resolve({ id }),
    });
    expect(await readResponse.json()).toEqual({ data: { id } });

    let updatedBody: unknown;
    const write = withTeacherMutationParams<{ id: string }>(
      async (req, _ctx, params) => {
        updatedBody = await req.json();
        return apiSuccess({ id: params.id, body: updatedBody });
      },
    );
    const writeResponse = await write(
      request(
        "PATCH",
        { origin: "http://localhost:3000", "content-type": "application/json" },
        JSON.stringify({ name: "Updated" }),
      ),
      { params: Promise.resolve({ id }) },
    );
    expect(await writeResponse.json()).toEqual({
      data: { id, body: { name: "Updated" } },
    });

    const action = withTeacherActionParams<{ id: string }>(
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
