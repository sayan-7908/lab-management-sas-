import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiSuccess } from "@/server/api/handler";
import {
  withUserAction,
  withUserActionParams,
  withUserMutation,
  withUserMutationParams,
  withUserRead,
  withUserReadParams,
} from "@/server/api/user-route";

const loadCurrentUserMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/auth/session", () => ({
  loadCurrentUser: loadCurrentUserMock,
}));

const URL_BASE = "http://localhost:3000/api/v1/notifications";

function user(overrides: Record<string, unknown> = {}) {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    name: "Test Student",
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
  return new NextRequest(URL_BASE, { method, headers, body });
}

async function expectError(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  await expect(response.json()).resolves.toMatchObject({ error: { code } });
}

describe("shared authenticated user route wrappers", () => {
  beforeEach(() => {
    loadCurrentUserMock.mockReset();
  });

  it("rejects unauthenticated requests and password-change-pending users", async () => {
    loadCurrentUserMock.mockResolvedValue(null);
    const read = withUserRead(async () => apiSuccess({ ok: true }));
    await expectError(await read(request("GET")), 401, "UNAUTHORIZED");

    loadCurrentUserMock.mockResolvedValue(user({ mustChangePassword: true }));
    await expectError(
      await withUserMutation(async () => apiSuccess({ ok: true }))(
        request("POST", {
          origin: "http://localhost:3000",
          "content-type": "application/json",
        }, "{}"),
      ),
      403,
      "PASSWORD_CHANGE_REQUIRED",
    );
  });

  it("allows any authenticated role for reads", async () => {
    for (const role of ["SUPER_ADMIN", "TEACHER", "STUDENT"]) {
      loadCurrentUserMock.mockResolvedValue(user({ role }));
      const response = await withUserRead(async (_req, context) =>
        apiSuccess({ id: context.user.id, role: context.user.role }),
      )(request("GET"));
      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({
        data: { id: "11111111-1111-4111-8111-111111111111", role },
      });
    }
  });

  it("enforces same-origin on actions and mutations, and JSON on mutations", async () => {
    loadCurrentUserMock.mockResolvedValue(user({ role: "TEACHER" }));
    const actionInner = vi.fn(async () => apiSuccess({ read: true }));
    const action = withUserAction(actionInner);
    await expectError(
      await action(request("POST")),
      403,
      "CSRF_ORIGIN_MISSING",
    );
    await expectError(
      await action(request("POST", { origin: "https://evil.example" })),
      403,
      "CSRF_ORIGIN_MISMATCH",
    );
    expect(actionInner).not.toHaveBeenCalled();
    const actionResponse = await action(
      request("POST", { origin: "http://localhost:3000" }),
    );
    expect(actionResponse.status).toBe(200);
    expect(actionInner).toHaveBeenCalledTimes(1);

    const mutationInner = vi.fn(async () => apiSuccess({ saved: true }));
    const mutation = withUserMutation(mutationInner);
    await expectError(
      await mutation(request("PUT")),
      403,
      "CSRF_ORIGIN_MISSING",
    );
    await expectError(
      await mutation(
        request("PUT", {
          origin: "http://localhost:3000",
          "content-type": "text/plain",
        }, "{}"),
      ),
      415,
      "UNSUPPORTED_MEDIA_TYPE",
    );
    expect(mutationInner).not.toHaveBeenCalled();
    const mutationResponse = await mutation(
      request("PUT", {
        origin: "http://localhost:3000",
        "content-type": "application/json; charset=utf-8",
      }, "{}"),
    );
    expect(mutationResponse.status).toBe(200);
    expect(mutationInner).toHaveBeenCalledTimes(1);
  });

  it("awaits async route params for param wrappers", async () => {
    loadCurrentUserMock.mockResolvedValue(user({ role: "SUPER_ADMIN" }));
    const id = "22222222-2222-4222-8222-222222222222";

    const read = withUserReadParams<{ id: string }>(
      async (_req, _ctx, params) => apiSuccess({ id: params.id }),
    );
    const readResponse = await read(request("GET"), {
      params: Promise.resolve({ id }),
    });
    await expect(readResponse.json()).resolves.toEqual({ data: { id } });

    const action = withUserActionParams<{ id: string }>(
      async (_req, _ctx, params) => apiSuccess({ readNotification: params.id }),
    );
    const actionResponse = await action(
      request("POST", { origin: "http://localhost:3000" }),
      { params: Promise.resolve({ id }) },
    );
    await expect(actionResponse.json()).resolves.toEqual({
      data: { readNotification: id },
    });

    const mutation = withUserMutationParams<{ id: string }>(
      async (req, _ctx, params) => apiSuccess({ id: params.id, body: await req.json() }),
    );
    const mutationResponse = await mutation(
      request("PUT", {
        origin: "http://localhost:3000",
        "content-type": "application/json",
      }, JSON.stringify({ ok: true })),
      { params: Promise.resolve({ id }) },
    );
    await expect(mutationResponse.json()).resolves.toEqual({
      data: { id, body: { ok: true } },
    });
  });
});
