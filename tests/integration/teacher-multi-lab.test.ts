import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db/prisma";
import { resetDatabase } from "../helpers/db";
import {
  assignTeacherToLab,
  createAssignmentFixture,
  createLabRecord,
  createProblemFixture,
  expectAppError,
  setupTeachingWorld,
  teachingContext,
} from "../helpers/teaching";

const loadCurrentUserMock = vi.hoisted(() => vi.fn());
const cookieState = vi.hoisted(() => ({ value: null as string | null }));

vi.mock("@/server/auth/session", () => ({
  loadCurrentUser: loadCurrentUserMock,
}));

vi.mock("next/headers", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/headers")>();
  return {
    ...actual,
    cookies: vi.fn(async () => ({
      get: (name: string) =>
        name === "cch_teacher_lab" && cookieState.value
          ? { name, value: cookieState.value }
          : undefined,
    })),
  };
});

import {
  DELETE as clearTeacherLabRoute,
  GET as getTeacherLabRoute,
  POST as switchTeacherLabRoute,
} from "@/app/api/v1/teacher/lab-context/route";
import { exportPeopleQuerySchema } from "@/lib/validations/admin";
import { exportTeachersCsv } from "@/server/services/admin/exports";
import { getTeacherDashboardData } from "@/server/services/dashboard";
import {
  getTeacherAssignmentDetail,
  listTeacherAssignments,
} from "@/server/services/teaching/assignments";
import {
  createTeacherProblem,
  getTeacherProblemDetail,
  listTeacherProblems,
  updateTeacherProblem,
} from "@/server/services/teaching/problems";
import {
  getTeacherLabContext,
  requireTeacherLabAssignment,
  resolveTeacherLabScope,
  TEACHER_LAB_COOKIE,
} from "@/server/services/teaching/shared";
import {
  getTeacherLabOverview,
  getTeacherWorkspaceOverview,
} from "@/server/services/teaching/workspace";

const BASE = "http://localhost:3000";

function request(
  path: string,
  options: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  } = {},
): NextRequest {
  return new NextRequest(`${BASE}${path}`, options);
}

function jsonHeaders(overrides: Record<string, string> = {}) {
  return {
    origin: BASE,
    "content-type": "application/json",
    ...overrides,
  };
}

function sessionFor(account: {
  user: {
    id: string;
    name: string;
    email: string;
    role: string;
    status: string;
    mustChangePassword?: boolean;
  };
}) {
  return {
    ...account.user,
    mustChangePassword: false,
  };
}

async function expectError(
  response: Response,
  status: number,
  code: string,
): Promise<Record<string, unknown>> {
  expect(response.status).toBe(status);
  const body = (await response.json()) as {
    error: { code: string; message: string; details?: unknown };
  };
  expect(body.error.code).toBe(code);
  return body as unknown as Record<string, unknown>;
}

const validProblemInput = {
  title: "Selected Lab Problem",
  description: "Created while a specific lab is selected.",
  difficulty: "EASY" as const,
  inputFormat: "A single integer n.",
  outputFormat: "Sum of digits.",
  constraints: "0 <= n <= 10^9",
  timeLimitMs: 2000,
  memoryLimitKb: 262144,
  templates: [
    { language: "PYTHON" as const, starterCode: "def solve(n):\n    pass\n" },
  ],
  testCases: [
    {
      input: "123\n",
      expectedOutput: "6\n",
      explanation: "1+2+3",
      isHidden: false,
    },
    {
      input: "908\n",
      expectedOutput: "17\n",
      explanation: null,
      isHidden: true,
    },
  ],
};

describe("teacher multi-lab scoping and switching", () => {
  beforeEach(async () => {
    await resetDatabase();
    cookieState.value = null;
    loadCurrentUserMock.mockReset();
  });

  it("lists all active assigned labs deterministically and validates selected-lab cookies", async () => {
    const world = await setupTeachingWorld();
    const extraLab = await createLabRecord({
      code: "LAB-C",
      name: "Gamma Lab",
      roomNumber: "C-101",
    });
    const tieLab = await createLabRecord({
      code: "LAB-AA",
      name: "Alpha Annex",
      roomNumber: "A-001",
    });
    const sameAssignedAt = new Date("2026-12-05T09:00:00.000Z");
    await assignTeacherToLab({
      labId: extraLab.id,
      teacherId: world.teacher.teacher.id,
      adminId: world.admin.user.id,
      assignedAt: sameAssignedAt,
    });
    await assignTeacherToLab({
      labId: tieLab.id,
      teacherId: world.teacher.teacher.id,
      adminId: world.admin.user.id,
      assignedAt: sameAssignedAt,
    });

    // Ended and unrelated-lab assignments are never listed.
    await prisma.teacherLabAssignment.create({
      data: {
        labId: world.secondLab.id,
        teacherId: world.teacher.teacher.id,
        assignedById: world.admin.user.id,
        assignedAt: new Date("2026-11-01T09:00:00.000Z"),
        unassignedAt: new Date("2026-11-15T09:00:00.000Z"),
        reason: "Past rotation",
      },
    });

    const context = await getTeacherLabContext(world.teacher.user.id);
    expect(context.labs.map((lab) => lab.id)).toEqual([
      tieLab.id,
      extraLab.id,
      world.lab.id,
    ]);
    expect(context.currentLabId).toBe(tieLab.id);

    // Same assignedAt falls back to lab code ascending; assignment metadata is loaded.
    const defaultScope = await resolveTeacherLabScope(world.teacher.user.id);
    expect(defaultScope).toMatchObject({
      teacherId: world.teacher.teacher.id,
      teacherCode: "TCH-0001",
      userId: world.teacher.user.id,
      assignedByName: "Test Admin",
      assignedAt: sameAssignedAt,
      lab: { id: tieLab.id, code: "LAB-AA", status: "ACTIVE" },
    });
    expect(defaultScope?.assignmentId).toBeTruthy();

    // A valid selected-lab cookie moves the active scope.
    cookieState.value = world.lab.id;
    expect((await resolveTeacherLabScope(world.teacher.user.id))?.lab.id).toBe(
      world.lab.id,
    );
    expect(
      (await getTeacherLabContext(world.teacher.user.id)).currentLabId,
    ).toBe(world.lab.id);

    // A stale, cross-lab, or malformed cookie falls back deterministically.
    for (const staleValue of [
      world.secondLab.id,
      "00000000-0000-4000-8000-000000000000",
      "not-a-lab",
    ]) {
      cookieState.value = staleValue;
      expect(
        (await resolveTeacherLabScope(world.teacher.user.id))?.lab.id,
      ).toBe(tieLab.id);
      expect(
        (await getTeacherLabContext(world.teacher.user.id)).currentLabId,
      ).toBe(tieLab.id);
    }

    // Explicit selection supplied by the switcher endpoint is also validated.
    expect(
      (
        await getTeacherLabContext(world.teacher.user.id, undefined, {
          selectedLabId: extraLab.id,
        })
      ).currentLabId,
    ).toBe(extraLab.id);
    expect(
      (
        await getTeacherLabContext(world.teacher.user.id, undefined, {
          selectedLabId: world.secondLab.id,
        })
      ).currentLabId,
    ).toBe(tieLab.id);
    expect(
      (
        await getTeacherLabContext(world.teacher.user.id, undefined, {
          selectedLabId: null,
        })
      ).currentLabId,
    ).toBe(tieLab.id);

    expect(
      await getTeacherLabContext(world.teacherWithoutLab.user.id),
    ).toEqual({ labs: [], currentLabId: null });
    expect(
      await resolveTeacherLabScope(world.teacherWithoutLab.user.id),
    ).toBeNull();

    await expect(
      requireTeacherLabAssignment(world.teacher.user.id, extraLab.id),
    ).resolves.toMatchObject({ labId: extraLab.id });
    await expectAppError(
      requireTeacherLabAssignment(world.teacher.user.id, world.secondLab.id),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    await expectAppError(
      requireTeacherLabAssignment(
        world.teacherWithoutLab.user.id,
        world.lab.id,
      ),
      { statusCode: 404, code: "NOT_FOUND" },
    );
  });

  it("serves the lab-context API with teacher auth, CSRF checks, and validated cookie switching", async () => {
    const world = await setupTeachingWorld();
    const extraLab = await createLabRecord({
      code: "LAB-C",
      name: "Gamma Lab",
      roomNumber: "C-101",
    });
    await assignTeacherToLab({
      labId: extraLab.id,
      teacherId: world.teacher.teacher.id,
      adminId: world.admin.user.id,
      assignedAt: new Date("2026-12-05T09:00:00.000Z"),
    });

    // Unauthenticated callers are rejected.
    loadCurrentUserMock.mockResolvedValue(null);
    await expectError(
      await getTeacherLabRoute(request("/api/v1/teacher/lab-context")),
      401,
      "UNAUTHORIZED",
    );

    loadCurrentUserMock.mockResolvedValue(sessionFor(world.teacher));

    // GET honors a valid cookie and falls back when it is stale.
    cookieState.value = world.lab.id;
    const initialResponse = await getTeacherLabRoute(
      request("/api/v1/teacher/lab-context"),
    );
    expect(initialResponse.status).toBe(200);
    const initialBody = (await initialResponse.json()) as {
      data: {
        labs: Array<{ id: string }>;
        currentLabId: string | null;
      };
    };
    expect(initialBody.data.labs.map((lab) => lab.id)).toEqual([
      extraLab.id,
      world.lab.id,
    ]);
    expect(initialBody.data.currentLabId).toBe(world.lab.id);

    cookieState.value = world.secondLab.id;
    const staleResponse = await getTeacherLabRoute(
      request("/api/v1/teacher/lab-context"),
    );
    expect(await staleResponse.json()).toMatchObject({
      data: { currentLabId: extraLab.id },
    });

    // POST switches only to an actively assigned lab and sets the cookie.
    const switchResponse = await switchTeacherLabRoute(
      request("/api/v1/teacher/lab-context", {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ labId: world.lab.id }),
      }),
    );
    expect(switchResponse.status).toBe(200);
    expect(await switchResponse.json()).toMatchObject({
      data: { currentLabId: world.lab.id },
    });
    const setCookie = switchResponse.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain(`${TEACHER_LAB_COOKIE}=${world.lab.id}`);
    expect(setCookie.toLowerCase()).toContain("httponly");
    expect(setCookie.toLowerCase()).toContain("samesite=lax");
    expect(setCookie.toLowerCase()).toContain("path=/");
    expect(setCookie.toLowerCase()).toContain("max-age=2592000");

    // Cross-lab and unknown labs collapse to 404 without setting a cookie.
    for (const targetLabId of [
      world.secondLab.id,
      "00000000-0000-4000-8000-000000000000",
    ]) {
      const denied = await switchTeacherLabRoute(
        request("/api/v1/teacher/lab-context", {
          method: "POST",
          headers: jsonHeaders(),
          body: JSON.stringify({ labId: targetLabId }),
        }),
      );
      await expectError(denied, 404, "NOT_FOUND");
      expect(denied.headers.get("set-cookie")).toBeNull();
    }

    await expectError(
      await switchTeacherLabRoute(
        request("/api/v1/teacher/lab-context", {
          method: "POST",
          headers: jsonHeaders(),
          body: JSON.stringify({ labId: "not-a-uuid" }),
        }),
      ),
      422,
      "VALIDATION_ERROR",
    );
    await expectError(
      await switchTeacherLabRoute(
        request("/api/v1/teacher/lab-context", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ labId: world.lab.id }),
        }),
      ),
      403,
      "CSRF_ORIGIN_MISSING",
    );
    await expectError(
      await switchTeacherLabRoute(
        request("/api/v1/teacher/lab-context", {
          method: "POST",
          headers: jsonHeaders({ origin: "https://evil.example" }),
          body: JSON.stringify({ labId: world.lab.id }),
        }),
      ),
      403,
      "CSRF_ORIGIN_MISMATCH",
    );

    // DELETE clears the cookie and reports the default scope.
    const clearResponse = await clearTeacherLabRoute(
      request("/api/v1/teacher/lab-context", {
        method: "DELETE",
        headers: { origin: BASE },
      }),
    );
    expect(clearResponse.status).toBe(200);
    expect(await clearResponse.json()).toMatchObject({
      data: { currentLabId: extraLab.id },
    });
    const clearCookie = clearResponse.headers.get("set-cookie") ?? "";
    expect(clearCookie).toContain(`${TEACHER_LAB_COOKIE}=;`);
    expect(clearCookie.toLowerCase()).toContain("max-age=0");

    // A teacher with no lab gets an empty context and cannot switch anywhere.
    loadCurrentUserMock.mockResolvedValue(sessionFor(world.teacherWithoutLab));
    const emptyResponse = await getTeacherLabRoute(
      request("/api/v1/teacher/lab-context"),
    );
    expect(await emptyResponse.json()).toEqual({
      data: { labs: [], currentLabId: null },
    });
    await expectError(
      await switchTeacherLabRoute(
        request("/api/v1/teacher/lab-context", {
          method: "POST",
          headers: jsonHeaders(),
          body: JSON.stringify({ labId: world.lab.id }),
        }),
      ),
      404,
      "NOT_FOUND",
    );

    // Non-teacher roles cannot use the endpoint.
    loadCurrentUserMock.mockResolvedValue(sessionFor(world.admin));
    await expectError(
      await getTeacherLabRoute(request("/api/v1/teacher/lab-context")),
      403,
      "FORBIDDEN",
    );
    await expectError(
      await switchTeacherLabRoute(
        request("/api/v1/teacher/lab-context", {
          method: "POST",
          headers: jsonHeaders(),
          body: JSON.stringify({ labId: world.lab.id }),
        }),
      ),
      403,
      "FORBIDDEN",
    );
    await expectError(
      await clearTeacherLabRoute(
        request("/api/v1/teacher/lab-context", {
          method: "DELETE",
          headers: { origin: BASE },
        }),
      ),
      403,
      "FORBIDDEN",
    );
  });

  it("scopes dashboard, workspace, and resource access to the selected lab without cross-lab leakage", async () => {
    const world = await setupTeachingWorld();
    const extraLab = await createLabRecord({
      code: "LAB-C",
      name: "Gamma Lab",
      roomNumber: "C-101",
    });
    await assignTeacherToLab({
      labId: extraLab.id,
      teacherId: world.teacher.teacher.id,
      adminId: world.admin.user.id,
      assignedAt: new Date("2026-12-05T09:00:00.000Z"),
    });

    const problemA = await createProblemFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Alpha Problem",
    });
    const problemC = await createProblemFixture({
      labId: extraLab.id,
      createdById: world.teacher.user.id,
      title: "Gamma Problem",
    });
    const assignmentA = await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Alpha Assignment",
    });
    const assignmentC = await createAssignmentFixture({
      labId: extraLab.id,
      createdById: world.teacher.user.id,
      title: "Gamma Assignment",
    });
    const context = teachingContext(world.teacher.user.id);

    // Default scope is the most recently assigned lab (Gamma).
    expect(
      (await getTeacherDashboardData(world.teacher.user.id)).assignment?.lab.id,
    ).toBe(extraLab.id);
    const overviewC = await getTeacherWorkspaceOverview(world.teacher.user.id);
    expect(overviewC.labId).toBe(extraLab.id);
    expect(overviewC.assignment?.lab.id).toBe(extraLab.id);
    expect(overviewC.recentAssignments.map((entry) => entry.id)).toContain(
      assignmentC.id,
    );
    expect(overviewC.recentAssignments.some((entry) => entry.id === assignmentA.id)).toBe(
      false,
    );
    expect(
      (await getTeacherLabOverview(world.teacher.user.id))?.scope.lab.id,
    ).toBe(extraLab.id);

    const problemsC = await listTeacherProblems(world.teacher.user.id, {
      page: 1,
      pageSize: 20,
    });
    expect(problemsC.items.map((entry) => entry.id)).toEqual([problemC.id]);
    expect(
      await getTeacherProblemDetail(world.teacher.user.id, problemC.id),
    ).toMatchObject({ id: problemC.id });
    await expectAppError(
      getTeacherProblemDetail(world.teacher.user.id, problemA.id),
      { statusCode: 404, code: "NOT_FOUND" },
    );

    const assignmentsC = await listTeacherAssignments(world.teacher.user.id, {
      page: 1,
      pageSize: 20,
    });
    expect(assignmentsC.items.map((entry) => entry.id)).toEqual([
      assignmentC.id,
    ]);
    expect(
      await getTeacherAssignmentDetail(world.teacher.user.id, assignmentC.id),
    ).toMatchObject({ id: assignmentC.id });
    await expectAppError(
      getTeacherAssignmentDetail(world.teacher.user.id, assignmentA.id),
      { statusCode: 404, code: "NOT_FOUND" },
    );

    // Switching the selected lab cookie flips every scoped view and resource gate.
    cookieState.value = world.lab.id;
    expect(
      (await getTeacherDashboardData(world.teacher.user.id)).assignment?.lab.id,
    ).toBe(world.lab.id);
    const overviewA = await getTeacherWorkspaceOverview(world.teacher.user.id);
    expect(overviewA.labId).toBe(world.lab.id);
    expect(overviewA.assignment?.lab.id).toBe(world.lab.id);
    expect(overviewA.recentAssignments.map((entry) => entry.id)).toContain(
      assignmentA.id,
    );
    expect(overviewA.recentAssignments.some((entry) => entry.id === assignmentC.id)).toBe(
      false,
    );
    expect(
      (await getTeacherLabOverview(world.teacher.user.id))?.scope.lab.id,
    ).toBe(world.lab.id);

    const problemsA = await listTeacherProblems(world.teacher.user.id, {
      page: 1,
      pageSize: 20,
    });
    expect(problemsA.items.map((entry) => entry.id)).toEqual([problemA.id]);
    expect(
      await getTeacherProblemDetail(world.teacher.user.id, problemA.id),
    ).toMatchObject({ id: problemA.id });
    await expectAppError(
      getTeacherProblemDetail(world.teacher.user.id, problemC.id),
      { statusCode: 404, code: "NOT_FOUND" },
    );

    const assignmentsA = await listTeacherAssignments(world.teacher.user.id, {
      page: 1,
      pageSize: 20,
    });
    expect(assignmentsA.items.map((entry) => entry.id)).toEqual([
      assignmentA.id,
    ]);
    await expectAppError(
      getTeacherAssignmentDetail(world.teacher.user.id, assignmentC.id),
      { statusCode: 404, code: "NOT_FOUND" },
    );

    // Cross-lab mutations are hidden behind 404 while the selected lab is active.
    await expectAppError(
      updateTeacherProblem(
        world.teacher.user.id,
        problemC.id,
        { title: "Cross-lab rename" },
        context,
      ),
      { statusCode: 404, code: "NOT_FOUND" },
    );

    // Client-supplied lab IDs cannot override the selected-lab scope on create.
    const created = await createTeacherProblem(
      world.teacher.user.id,
      {
        ...validProblemInput,
        labId: extraLab.id,
      } as never,
      context,
    );
    expect(created.labId).toBe(world.lab.id);
    expect(created.visibility).toBe("LAB");

    // A cookie pointing at an unassigned lab falls back without leaking access.
    cookieState.value = world.secondLab.id;
    expect(
      (await resolveTeacherLabScope(world.teacher.user.id))?.lab.id,
    ).toBe(extraLab.id);
    await expectAppError(
      getTeacherProblemDetail(world.teacher.user.id, problemA.id),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    expect(
      await getTeacherProblemDetail(world.teacher.user.id, problemC.id),
    ).toMatchObject({ id: problemC.id });
  });

  it("exports every active lab for a teacher in the admin CSV export", async () => {
    const world = await setupTeachingWorld();
    const extraLab = await createLabRecord({
      code: "LAB-C",
      name: "Gamma Lab",
      roomNumber: "C-101",
    });
    await assignTeacherToLab({
      labId: extraLab.id,
      teacherId: world.teacher.teacher.id,
      adminId: world.admin.user.id,
      assignedAt: new Date("2026-12-05T09:00:00.000Z"),
    });
    await prisma.teacherLabAssignment.create({
      data: {
        labId: world.secondLab.id,
        teacherId: world.teacher.teacher.id,
        assignedById: world.admin.user.id,
        assignedAt: new Date("2026-11-01T09:00:00.000Z"),
        unassignedAt: new Date("2026-11-15T09:00:00.000Z"),
        reason: "Past rotation",
      },
    });

    const result = await exportTeachersCsv(
      exportPeopleQuerySchema.parse({ q: "Primary Teacher" }),
      {
        actorId: world.admin.user.id,
        actorRole: "SUPER_ADMIN",
        ipAddress: "203.0.113.10",
        userAgent: "Vitest/MultiLab",
        requestId: "multi-lab-csv-test",
      },
    );

    expect(result.rowCount).toBe(1);
    expect(result.csv).toContain(
      "Active Lab Codes,Active Labs,Active Lab Statuses",
    );
    expect(result.csv).toContain("LAB-A; LAB-C");
    expect(result.csv).toContain("Alpha Lab; Gamma Lab");
    expect(result.csv).toContain("ACTIVE; ACTIVE");
    expect(result.csv).not.toContain("LAB-B");
  });
});
