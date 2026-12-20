import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db/prisma";
import {
  createAdminProblem,
  createAdminTestCase,
  createTeacherProblem,
  createTeacherTestCase,
  deleteAdminProblem,
  deleteAdminTestCase,
  deleteTeacherProblem,
  deleteTeacherTestCase,
  getAdminProblemDetail,
  getTeacherProblemDetail,
  listAdminProblems,
  listTeacherProblems,
  reorderAdminTestCases,
  reorderTeacherTestCases,
  setAdminProblemStatus,
  setTeacherProblemStatus,
  updateAdminProblem,
  updateAdminTestCase,
  updateTeacherProblem,
  updateTeacherTestCase,
} from "@/server/services/teaching/problems";
import {
  requireTeacherLabScope,
  resolveTeacherLabScope,
} from "@/server/services/teaching/shared";
import { resetDatabase } from "../helpers/db";
import {
  createProblemFixture,
  expectAppError,
  setupTeachingWorld,
  teachingContext,
} from "../helpers/teaching";

const validProblemInput = {
  title: "Sum of Digits",
  description: "Compute the sum of decimal digits of a non-negative integer.",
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

describe("teacher problem bank services", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("resolves teacher scope from the active lab assignment and ignores client lab ownership", async () => {
    const world = await setupTeachingWorld();
    const scope = await resolveTeacherLabScope(world.teacher.user.id);
    expect(scope?.lab.id).toBe(world.lab.id);
    expect(scope?.teacherId).toBe(world.teacher.teacher.id);

    const noLabScope = await resolveTeacherLabScope(world.teacherWithoutLab.user.id);
    expect(noLabScope).toBeNull();
    await expectAppError(
      requireTeacherLabScope(world.teacherWithoutLab.user.id),
      { statusCode: 403, code: "NO_ACTIVE_LAB" },
    );
    await expectAppError(
      createTeacherProblem(
        world.teacherWithoutLab.user.id,
        { ...validProblemInput, timeLimitMs: 2000, memoryLimitKb: 262144 },
        teachingContext(world.teacherWithoutLab.user.id),
      ),
      { statusCode: 403, code: "NO_ACTIVE_LAB" },
    );

    // A client attempting to pass another lab id cannot escape the derived scope.
    const created = await createTeacherProblem(
      world.teacher.user.id,
      {
        ...validProblemInput,
        timeLimitMs: 2000,
        memoryLimitKb: 262144,
        labId: world.secondLab.id,
        visibility: "PUBLIC",
      } as never,
      teachingContext(world.teacher.user.id),
    );
    expect(created.labId).toBe(world.lab.id);
    expect(created.visibility).toBe("LAB");
    expect(created.status).toBe("DRAFT");
    expect(created.slug).toBe("sum-of-digits");
    expect(created.templates).toHaveLength(1);
    expect(created.testCases).toHaveLength(2);
    expect(created.isLocked).toBe(false);

    // A second problem with the same title receives a unique slug.
    const duplicate = await createTeacherProblem(
      world.teacher.user.id,
      {
        ...validProblemInput,
        timeLimitMs: 1000,
        memoryLimitKb: 65536,
      },
      teachingContext(world.teacher.user.id),
    );
    expect(duplicate.slug).toBe("sum-of-digits-2");

    const audit = await prisma.auditLog.findFirst({
      where: { action: "PROBLEM_CREATED", entityId: created.id },
    });
    expect(audit).toMatchObject({
      actorId: world.teacher.user.id,
      actorRole: "TEACHER",
      entityType: "Problem",
    });

    // Teachers without an active assignment cannot manage an active lab's problems.
    await expectAppError(
      createTeacherProblem(
        world.teacherWithoutLab.user.id,
        validProblemInput,
        teachingContext(world.teacherWithoutLab.user.id),
      ),
      { statusCode: 403, code: "NO_ACTIVE_LAB" },
    );

    // Non-teacher roles cannot invoke teacher services.
    await expectAppError(
      createTeacherProblem(
        world.admin.user.id,
        validProblemInput,
        teachingContext(world.admin.user.id, "SUPER_ADMIN"),
      ),
      { statusCode: 403, code: "FORBIDDEN" },
    );
  });

  it("rejects problem creation when the assigned lab is not active and validates limits", async () => {
    const world = await setupTeachingWorld();
    await prisma.lab.update({
      where: { id: world.lab.id },
      data: { status: "DRAFT" },
    });
    await expectAppError(
      createTeacherProblem(
        world.teacher.user.id,
        { ...validProblemInput, timeLimitMs: 2000, memoryLimitKb: 262144 },
        teachingContext(world.teacher.user.id),
      ),
      { statusCode: 403, code: "LAB_NOT_ACTIVE" },
    );

    await prisma.lab.update({
      where: { id: world.lab.id },
      data: { status: "ACTIVE" },
    });
    const invalidLimits = await expectAppError(
      createTeacherProblem(
        world.teacher.user.id,
        { ...validProblemInput, timeLimitMs: 50, memoryLimitKb: 512 },
        teachingContext(world.teacher.user.id),
      ),
      { statusCode: 422, code: "VALIDATION_ERROR" },
    );
    expect(
      (invalidLimits.details as Array<{ path: string }>).map((issue) => issue.path),
    ).toEqual(expect.arrayContaining(["timeLimitMs", "memoryLimitKb"]));
  });

  it("lists, updates, filters, and deletes draft problems within the teacher's lab", async () => {
    const world = await setupTeachingWorld();
    const context = teachingContext(world.teacher.user.id);
    const created = await createTeacherProblem(
      world.teacher.user.id,
      { ...validProblemInput, timeLimitMs: 2000, memoryLimitKb: 262144 },
      context,
    );
    const harder = await createTeacherProblem(
      world.teacher.user.id,
      {
        ...validProblemInput,
        title: "Longest Increasing Subsequence",
        difficulty: "HARD",
        timeLimitMs: 2000,
        memoryLimitKb: 262144,
      },
      context,
    );
    const otherLabProblem = await createProblemFixture({
      labId: world.secondLab.id,
      createdById: world.secondTeacher.user.id,
      title: "Other Lab Problem",
      status: "DRAFT",
    });
    await prisma.problem.create({
      data: {
        slug: "global-problem",
        title: "Global Public Problem",
        description: "Public problem should not appear in teacher list.",
        difficulty: "EASY",
        visibility: "PUBLIC",
        status: "DRAFT",
        createdById: world.admin.user.id,
      },
    });

    const all = await listTeacherProblems(world.teacher.user.id, {
      page: 1,
      pageSize: 20,
    });
    expect(all.meta.total).toBe(2);
    expect(all.items.map((item) => item.id).sort()).toEqual(
      [created.id, harder.id].sort(),
    );
    expect(all.items.some((item) => item.id === otherLabProblem.id)).toBe(false);
    const createdListItem = all.items.find((item) => item.id === created.id)!;
    expect(createdListItem).toMatchObject({
      templateCount: 1,
      testCaseCount: 2,
      visibleTestCount: 1,
      hiddenTestCount: 1,
      isLocked: false,
    });

    const filtered = await listTeacherProblems(world.teacher.user.id, {
      page: 1,
      pageSize: 20,
      q: "longest",
      difficulty: "HARD",
      status: "DRAFT",
    });
    expect(filtered.meta.total).toBe(1);
    expect(filtered.items[0]?.id).toBe(harder.id);

    const updated = await updateTeacherProblem(
      world.teacher.user.id,
      created.id,
      {
        title: "Digit Sum",
        constraints: "0 <= n <= 10^18",
        difficulty: "MEDIUM",
        timeLimitMs: 1500,
        memoryLimitKb: 131072,
        templates: [
          { language: "CPP", starterCode: "int main() { return 0; }" },
          { language: "PYTHON", starterCode: "def solve(n):\n    pass" },
        ],
      },
      context,
    );
    expect(updated.title).toBe("Digit Sum");
    expect(updated.difficulty).toBe("MEDIUM");
    expect(updated.timeLimitMs).toBe(1500);
    expect(updated.memoryLimitKb).toBe(131072);
    expect(updated.templates.map((template) => template.language)).toEqual([
      "PYTHON",
      "CPP",
    ]);
    const updateAudit = await prisma.auditLog.findFirst({
      where: { action: "PROBLEM_UPDATED", entityId: created.id },
    });
    expect(updateAudit).not.toBeNull();

    await updateTeacherProblem(
      world.teacher.user.id,
      created.id,
      { templates: [] },
      context,
    );
    const cleared = await getTeacherProblemDetail(
      world.teacher.user.id,
      created.id,
    );
    expect(cleared.templates).toEqual([]);

    // Updating only limits still validates against the allowed range.
    await expectAppError(
      updateTeacherProblem(
        world.teacher.user.id,
        created.id,
        { timeLimitMs: 60_000 },
        context,
      ),
      { statusCode: 422, code: "VALIDATION_ERROR" },
    );

    const deleted = await deleteTeacherProblem(
      world.teacher.user.id,
      created.id,
      context,
    );
    expect(deleted).toEqual({ id: created.id });
    expect(await prisma.problem.findUnique({ where: { id: created.id } })).toBeNull();
    const deleteAudit = await prisma.auditLog.findFirst({
      where: { action: "PROBLEM_DELETED", entityId: created.id },
    });
    expect(deleteAudit).not.toBeNull();
  });

  it("hides problems from another lab behind not-found responses", async () => {
    const world = await setupTeachingWorld();
    const context = teachingContext(world.teacher.user.id);
    const foreign = await createProblemFixture({
      labId: world.secondLab.id,
      createdById: world.secondTeacher.user.id,
      title: "Foreign Problem",
      status: "DRAFT",
      templates: [{ language: "PYTHON", starterCode: "print(1)" }],
      testCases: [
        { input: "1", expectedOutput: "1", isHidden: false },
        { input: "2", expectedOutput: "2", isHidden: true },
      ],
    });

    await expectAppError(
      getTeacherProblemDetail(world.teacher.user.id, foreign.id),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    await expectAppError(
      updateTeacherProblem(
        world.teacher.user.id,
        foreign.id,
        { title: "Hijacked" },
        context,
      ),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    await expectAppError(
      deleteTeacherProblem(world.teacher.user.id, foreign.id, context),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    await expectAppError(
      setTeacherProblemStatus(
        world.teacher.user.id,
        foreign.id,
        { status: "PUBLISHED" },
        context,
      ),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    await expectAppError(
      createTeacherTestCase(
        world.teacher.user.id,
        foreign.id,
        { input: "3", expectedOutput: "3", explanation: null, isHidden: false },
        context,
      ),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    const foreignCaseId = foreign.testCases[0]!.id;
    await expectAppError(
      updateTeacherTestCase(
        world.teacher.user.id,
        foreign.id,
        foreignCaseId,
        { input: "changed" },
        context,
      ),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    await expectAppError(
      deleteTeacherTestCase(
        world.teacher.user.id,
        foreign.id,
        foreignCaseId,
        context,
      ),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    await expectAppError(
      reorderTeacherTestCases(
        world.teacher.user.id,
        foreign.id,
        { testCaseIds: [foreignCaseId] },
        context,
      ),
      { statusCode: 404, code: "NOT_FOUND" },
    );
  });

  it("manages test case ordering, updates, deletion, and validation", async () => {
    const world = await setupTeachingWorld();
    const context = teachingContext(world.teacher.user.id);
    const problem = await createProblemFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Ordering Practice",
      templates: [{ language: "PYTHON", starterCode: "print(1)" }],
      testCases: [
        { input: "a", expectedOutput: "A", isHidden: false },
        { input: "b", expectedOutput: "B", isHidden: true },
      ],
    });

    // Inserting at order 1 shifts existing cases down cleanly.
    const inserted = await createTeacherTestCase(
      world.teacher.user.id,
      problem.id,
      {
        input: "first",
        expectedOutput: "FIRST",
        explanation: "Inserted first",
        isHidden: false,
        order: 1,
      },
      context,
    );
    expect(inserted.order).toBe(1);

    let detail = await getTeacherProblemDetail(world.teacher.user.id, problem.id);
    expect(detail.testCases.map((testCase) => testCase.input)).toEqual([
      "first",
      "a",
      "b",
    ]);
    expect(detail.testCases.map((testCase) => testCase.order)).toEqual([1, 2, 3]);

    const insertedCase = detail.testCases[0]!;
    const updated = await updateTeacherTestCase(
      world.teacher.user.id,
      problem.id,
      insertedCase.id,
      {
        input: "first-updated",
        explanation: null,
        isHidden: true,
        order: 3,
      },
      context,
    );
    expect(updated).toMatchObject({
      input: "first-updated",
      explanation: null,
      isHidden: true,
      order: 3,
    });
    detail = await getTeacherProblemDetail(world.teacher.user.id, problem.id);
    expect(detail.testCases.map((testCase) => testCase.input)).toEqual([
      "a",
      "b",
      "first-updated",
    ]);

    const ids = detail.testCases.map((testCase) => testCase.id);
    const reordered = await reorderTeacherTestCases(
      world.teacher.user.id,
      problem.id,
      { testCaseIds: [ids[2]!, ids[0]!, ids[1]!] },
      context,
    );
    expect(reordered.testCases.map((testCase) => testCase.input)).toEqual([
      "first-updated",
      "a",
      "b",
    ]);
    expect(reordered.testCases.map((testCase) => testCase.order)).toEqual([1, 2, 3]);

    await expectAppError(
      reorderTeacherTestCases(
        world.teacher.user.id,
        problem.id,
        { testCaseIds: [ids[0]!, ids[0]!, ids[1]!] },
        context,
      ),
      { statusCode: 422, code: "VALIDATION_ERROR" },
    );
    await expectAppError(
      reorderTeacherTestCases(
        world.teacher.user.id,
        problem.id,
        { testCaseIds: [ids[0]!] },
        context,
      ),
      { statusCode: 422, code: "VALIDATION_ERROR" },
    );

    // A test case belonging to another problem cannot be mutated through this problem.
    const otherProblem = await createProblemFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Unrelated Problem",
      testCases: [{ input: "x", expectedOutput: "X", isHidden: false }],
    });
    const foreignCase = otherProblem.testCases[0]!;
    await expectAppError(
      updateTeacherTestCase(
        world.teacher.user.id,
        problem.id,
        foreignCase.id,
        { input: "hijack" },
        context,
      ),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    await expectAppError(
      deleteTeacherTestCase(
        world.teacher.user.id,
        problem.id,
        foreignCase.id,
        context,
      ),
      { statusCode: 404, code: "NOT_FOUND" },
    );

    const deleted = await deleteTeacherTestCase(
      world.teacher.user.id,
      problem.id,
      ids[1]!,
      context,
    );
    expect(deleted).toEqual({ id: ids[1]! });
    detail = await getTeacherProblemDetail(world.teacher.user.id, problem.id);
    expect(detail.testCases.map((testCase) => testCase.order)).toEqual([1, 2]);
    expect(detail.testCases.map((testCase) => testCase.input)).toEqual([
      "first-updated",
      "a",
    ]);

    const auditActions = (
      await prisma.auditLog.findMany({
        where: {
          action: {
            in: [
              "TEST_CASE_CREATED",
              "TEST_CASE_UPDATED",
              "TEST_CASE_DELETED",
              "TEST_CASES_REORDERED",
            ],
          },
        },
      })
    ).map((entry) => entry.action);
    expect(auditActions).toEqual(
      expect.arrayContaining([
        "TEST_CASE_CREATED",
        "TEST_CASE_UPDATED",
        "TEST_CASE_DELETED",
        "TEST_CASES_REORDERED",
      ]),
    );
  });

  it("enforces publish readiness, status transitions, and locks for teachers", async () => {
    const world = await setupTeachingWorld();
    const context = teachingContext(world.teacher.user.id);

    // Missing hidden test case is not ready to publish.
    const unready = await createTeacherProblem(
      world.teacher.user.id,
      {
        ...validProblemInput,
        title: "Unready Problem",
        templates: [],
        testCases: [
          { input: "1", expectedOutput: "1", explanation: null, isHidden: false },
        ],
        timeLimitMs: 2000,
        memoryLimitKb: 262144,
      },
      context,
    );
    const readinessError = await expectAppError(
      setTeacherProblemStatus(
        world.teacher.user.id,
        unready.id,
        { status: "PUBLISHED" },
        context,
      ),
      { statusCode: 422, code: "PROBLEM_NOT_READY" },
    );
    expect(
      (readinessError.details as Array<{ path: string }>).map((issue) => issue.path),
    ).toEqual(
      expect.arrayContaining([
        "problem.starterCode",
        "problem.hiddenTests",
      ]),
    );

    // Ready problem publishes, then is locked for teacher edits and deletes.
    const ready = await createTeacherProblem(
      world.teacher.user.id,
      { ...validProblemInput, timeLimitMs: 2000, memoryLimitKb: 262144 },
      context,
    );
    const published = await setTeacherProblemStatus(
      world.teacher.user.id,
      ready.id,
      { status: "PUBLISHED" },
      context,
    );
    expect(published.status).toBe("PUBLISHED");
    expect(published.lockReasons).toEqual(["Problem is published"]);
    expect(published.isLocked).toBe(true);

    const publishAudit = await prisma.auditLog.findFirst({
      where: { action: "PROBLEM_PUBLISHED", entityId: ready.id },
    });
    expect(publishAudit).not.toBeNull();

    await expectAppError(
      updateTeacherProblem(
        world.teacher.user.id,
        ready.id,
        { title: "Edited While Published" },
        context,
      ),
      { statusCode: 409, code: "PROBLEM_LOCKED" },
    );
    await expectAppError(
      updateTeacherProblem(
        world.teacher.user.id,
        ready.id,
        {
          title: "Override Attempt",
          overrideReason: "Teacher cannot override",
        },
        context,
      ),
      { statusCode: 403, code: "OVERRIDE_FORBIDDEN" },
    );
    await expectAppError(
      createTeacherTestCase(
        world.teacher.user.id,
        ready.id,
        {
          input: "3",
          expectedOutput: "3",
          explanation: null,
          isHidden: true,
        },
        context,
      ),
      { statusCode: 409, code: "PROBLEM_LOCKED" },
    );
    const readyCaseId = ready.testCases[0]!.id;
    await expectAppError(
      updateTeacherTestCase(
        world.teacher.user.id,
        ready.id,
        readyCaseId,
        { input: "changed" },
        context,
      ),
      { statusCode: 409, code: "PROBLEM_LOCKED" },
    );
    await expectAppError(
      deleteTeacherTestCase(
        world.teacher.user.id,
        ready.id,
        readyCaseId,
        context,
      ),
      { statusCode: 409, code: "PROBLEM_LOCKED" },
    );
    await expectAppError(
      reorderTeacherTestCases(
        world.teacher.user.id,
        ready.id,
        { testCaseIds: [readyCaseId] },
        context,
      ),
      { statusCode: 409, code: "PROBLEM_LOCKED" },
    );
    await expectAppError(
      deleteTeacherProblem(world.teacher.user.id, ready.id, context),
      { statusCode: 409, code: "PROBLEM_LOCKED" },
    );

    // Teachers cannot revert a published problem to draft.
    await expectAppError(
      setTeacherProblemStatus(
        world.teacher.user.id,
        ready.id,
        { status: "DRAFT" },
        context,
      ),
      { statusCode: 403, code: "OVERRIDE_REQUIRED" },
    );

    // Archiving is allowed for an unused published problem, and archived
    // problems are completely locked.
    const archived = await setTeacherProblemStatus(
      world.teacher.user.id,
      ready.id,
      { status: "ARCHIVED" },
      context,
    );
    expect(archived.status).toBe("ARCHIVED");
    await expectAppError(
      updateTeacherProblem(
        world.teacher.user.id,
        ready.id,
        { title: "Archived Edit" },
        context,
      ),
      { statusCode: 409, code: "PROBLEM_LOCKED" },
    );
    await expectAppError(
      setTeacherProblemStatus(
        world.teacher.user.id,
        ready.id,
        { status: "PUBLISHED" },
        context,
      ),
      { statusCode: 409, code: "PROBLEM_ARCHIVED" },
    );

    // Draft problem used by a draft assignment cannot be deleted or archived.
    const draftUsed = await createProblemFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Draft Used Problem",
      status: "DRAFT",
      templates: [{ language: "PYTHON", starterCode: "print(1)" }],
      testCases: [
        { input: "1", expectedOutput: "1", isHidden: false },
        { input: "2", expectedOutput: "2", isHidden: true },
      ],
    });
    const draftAssignment = await prisma.assignment.create({
      data: {
        labId: world.lab.id,
        createdById: world.teacher.user.id,
        title: "Draft Assignment Using Problem",
        description: "Used for lock tests.",
        startAt: new Date("2027-01-01T09:00:00.000Z"),
        dueAt: new Date("2027-01-15T18:00:00.000Z"),
        status: "DRAFT",
        questions: {
          create: [{ problemId: draftUsed.id, order: 1, points: 10 }],
        },
      },
    });
    await expectAppError(
      deleteTeacherProblem(world.teacher.user.id, draftUsed.id, context),
      { statusCode: 409, code: "PROBLEM_IN_USE" },
    );
    await expectAppError(
      setTeacherProblemStatus(
        world.teacher.user.id,
        draftUsed.id,
        { status: "ARCHIVED" },
        context,
      ),
      { statusCode: 409, code: "PROBLEM_IN_USE" },
    );

    // A draft problem attached to a published assignment is locked by usage.
    await prisma.assignment.update({
      where: { id: draftAssignment.id },
      data: { status: "PUBLISHED", publishedAt: new Date() },
    });
    await expectAppError(
      updateTeacherProblem(
        world.teacher.user.id,
        draftUsed.id,
        { title: "Should Be Locked" },
        context,
      ),
      { statusCode: 409, code: "PROBLEM_LOCKED" },
    );
  });
});

describe("admin problem bank override services", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("validates admin visibility and lab ownership rules", async () => {
    const world = await setupTeachingWorld();
    const adminContext = teachingContext(world.admin.user.id, "SUPER_ADMIN");

    await expectAppError(
      createAdminProblem(
        {
          ...validProblemInput,
          visibility: "PUBLIC",
          labId: world.lab.id,
          timeLimitMs: 2000,
          memoryLimitKb: 262144,
        },
        adminContext,
      ),
      { statusCode: 422, code: "VALIDATION_ERROR" },
    );
    await expectAppError(
      createAdminProblem(
        {
          ...validProblemInput,
          visibility: "LAB",
          labId: null,
          timeLimitMs: 2000,
          memoryLimitKb: 262144,
        },
        adminContext,
      ),
      { statusCode: 422, code: "VALIDATION_ERROR" },
    );
    await expectAppError(
      createAdminProblem(
        {
          ...validProblemInput,
          visibility: "LAB",
          labId: "00000000-0000-4000-8000-000000000000",
          timeLimitMs: 2000,
          memoryLimitKb: 262144,
        },
        adminContext,
      ),
      { statusCode: 422, code: "VALIDATION_ERROR" },
    );

    const publicProblem = await createAdminProblem(
      {
        ...validProblemInput,
        title: "Global Public Problem",
        visibility: "PUBLIC",
        labId: null,
        timeLimitMs: 2000,
        memoryLimitKb: 262144,
      },
      adminContext,
    );
    expect(publicProblem.visibility).toBe("PUBLIC");
    expect(publicProblem.labId).toBeNull();

    const labProblem = await createAdminProblem(
      {
        ...validProblemInput,
        title: "Lab Scoped Problem",
        visibility: "LAB",
        labId: world.lab.id,
        timeLimitMs: 2000,
        memoryLimitKb: 262144,
      },
      adminContext,
    );
    expect(labProblem.labId).toBe(world.lab.id);

    // Non-admin contexts cannot call admin services.
    await expectAppError(
      createAdminProblem(
        {
          ...validProblemInput,
          visibility: "PUBLIC",
          labId: null,
          timeLimitMs: 2000,
          memoryLimitKb: 262144,
        },
        teachingContext(world.teacher.user.id, "TEACHER"),
      ),
      { statusCode: 403, code: "FORBIDDEN" },
    );

    const listed = await listAdminProblems({
      page: 1,
      pageSize: 20,
      visibility: "PUBLIC",
    });
    expect(listed.meta.total).toBe(1);
    expect(listed.items[0]?.id).toBe(publicProblem.id);

    const detail = await getAdminProblemDetail(labProblem.id);
    expect(detail.lab?.id).toBe(world.lab.id);
    const deleted = await deleteAdminProblem(publicProblem.id, adminContext);
    expect(deleted).toEqual({ id: publicProblem.id });
  });

  it("requires and audits override reasons for locked admin problem changes", async () => {
    const world = await setupTeachingWorld();
    const adminContext = teachingContext(world.admin.user.id, "SUPER_ADMIN");
    const teacherContext = teachingContext(world.teacher.user.id);

    const problem = await createAdminProblem(
      {
        ...validProblemInput,
        visibility: "LAB",
        labId: world.lab.id,
        timeLimitMs: 2000,
        memoryLimitKb: 262144,
      },
      adminContext,
    );
    const published = await setAdminProblemStatus(
      problem.id,
      { status: "PUBLISHED" },
      adminContext,
    );
    expect(published.status).toBe("PUBLISHED");

    await expectAppError(
      updateAdminProblem(
        problem.id,
        { title: "Admin Edit Without Reason" },
        adminContext,
      ),
      { statusCode: 422, code: "OVERRIDE_REASON_REQUIRED" },
    );
    const overridden = await updateAdminProblem(
      problem.id,
      {
        title: "Admin Override Edit",
        overrideReason: "Typo correction requested by teacher",
      },
      adminContext,
    );
    expect(overridden.title).toBe("Admin Override Edit");
    const overrideAudit = await prisma.auditLog.findFirst({
      where: { action: "PROBLEM_OVERRIDE_UPDATED", entityId: problem.id },
    });
    expect(overrideAudit).not.toBeNull();
    expect(overrideAudit?.metadata).toMatchObject({
      overrideReason: "Typo correction requested by teacher",
    });

    const publishedCaseId = problem.testCases[0]!.id;
    await expectAppError(
      updateAdminTestCase(
        problem.id,
        publishedCaseId,
        { input: "changed" },
        adminContext,
      ),
      { statusCode: 422, code: "OVERRIDE_REASON_REQUIRED" },
    );
    const updatedCase = await updateAdminTestCase(
      problem.id,
      publishedCaseId,
      {
        input: "changed input",
        overrideReason: "Fix sample input formatting",
      },
      adminContext,
    );
    expect(updatedCase.input).toBe("changed input");
    await expectAppError(
      deleteAdminTestCase(
        problem.id,
        publishedCaseId,
        undefined,
        adminContext,
      ),
      { statusCode: 422, code: "OVERRIDE_REASON_REQUIRED" },
    );
    const createdCase = await createAdminTestCase(
      problem.id,
      {
        input: "extra",
        expectedOutput: "extra",
        explanation: null,
        isHidden: true,
        overrideReason: "Add edge case coverage",
      },
      adminContext,
    );
    await expectAppError(
      reorderAdminTestCases(
        problem.id,
        {
          testCaseIds: problem.testCases.map((testCase) => testCase.id),
        },
        adminContext,
      ),
      { statusCode: 422, code: "OVERRIDE_REASON_REQUIRED" },
    );
    const currentCases = (await getAdminProblemDetail(problem.id)).testCases;
    const reversedIds = [...currentCases].reverse().map((testCase) => testCase.id);
    const reordered = await reorderAdminTestCases(
      problem.id,
      {
        testCaseIds: reversedIds,
        overrideReason: "Order hidden tests after visible tests",
      },
      adminContext,
    );
    expect(reordered.testCases.map((testCase) => testCase.id)).toEqual(
      reversedIds,
    );
    const deletedCase = await deleteAdminTestCase(
      problem.id,
      createdCase.id,
      "Remove redundant test case",
      adminContext,
    );
    expect(deletedCase).toEqual({ id: createdCase.id });

    const overrideActions = (
      await prisma.auditLog.findMany({
        where: {
          action: {
            in: [
              "TEST_CASE_OVERRIDE_CREATED",
              "TEST_CASE_OVERRIDE_UPDATED",
              "TEST_CASE_OVERRIDE_DELETED",
              "TEST_CASES_OVERRIDE_REORDERED",
            ],
          },
        },
      })
    ).map((entry) => entry.action);
    expect(overrideActions).toEqual(
      expect.arrayContaining([
        "TEST_CASE_OVERRIDE_CREATED",
        "TEST_CASE_OVERRIDE_UPDATED",
        "TEST_CASE_OVERRIDE_DELETED",
        "TEST_CASES_OVERRIDE_REORDERED",
      ]),
    );

    // The teacher's published problem remains locked even after admin override edits.
    const teacherOwned = await createProblemFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Teacher Owned Problem",
      status: "PUBLISHED",
      templates: [{ language: "PYTHON", starterCode: "print(1)" }],
      testCases: [
        { input: "1", expectedOutput: "1", isHidden: false },
        { input: "2", expectedOutput: "2", isHidden: true },
      ],
    });
    await expectAppError(
      updateTeacherProblem(
        world.teacher.user.id,
        teacherOwned.id,
        { title: "No Override" },
        teacherContext,
      ),
      { statusCode: 409, code: "PROBLEM_LOCKED" },
    );
    await expectAppError(
      deleteAdminProblem(teacherOwned.id, adminContext),
      { statusCode: 409, code: "PROBLEM_LOCKED" },
    );
  });
});
