import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db/prisma";
import {
  calculateCurrentStreak,
  evaluateSubmissionPermission,
  getStudentDashboardOverview,
  getStudentLabs,
  getStudentProblemWorkspace,
  listStudentProblems,
  resolveProblemForSubmission,
  validateSourceCodeForStudent,
} from "@/server/services/student/workspace";
import { createTestUser, resetDatabase } from "../helpers/db";
import {
  createAssignmentFixture,
  createProblemFixture,
  createStudentAccount,
  enrollStudentInLab,
  expectAppError,
  setupTeachingWorld,
} from "../helpers/teaching";

const OPEN_START = new Date("2026-12-01T00:00:00.000Z");
const OPEN_DUE = new Date("2027-01-15T18:00:00.000Z");
const PAST_START = new Date("2026-01-01T00:00:00.000Z");
const PAST_DUE = new Date("2026-02-01T18:00:00.000Z");
const FUTURE_START = new Date("2027-06-01T00:00:00.000Z");
const FUTURE_DUE = new Date("2027-07-01T18:00:00.000Z");

async function setupStudentWorld(options: { enroll?: boolean } = {}) {
  const world = await setupTeachingWorld();
  const student = await createStudentAccount({
    email: "workspace-student@test.local",
    name: "Workspace Student",
    departmentId: world.department.id,
    semesterId: world.semester.id,
    batchId: world.batch.id,
    studentCode: "STU-2001",
    rollNumber: "26WS001",
  });
  if (options.enroll !== false) {
    await enrollStudentInLab({
      labId: world.lab.id,
      studentId: student.student.id,
      batchId: world.batch.id,
      academicSessionId: world.session.id,
    });
  }
  return { world, student };
}

async function createCoreProblems(world: Awaited<ReturnType<typeof setupTeachingWorld>>) {
  const assignmentProblem = await createProblemFixture({
    labId: world.lab.id,
    createdById: world.teacher.user.id,
    title: "Assignment Secret Problem",
    slug: "assignment-secret-problem",
    status: "PUBLISHED",
    difficulty: "MEDIUM",
    visibility: "LAB",
    templates: [
      { language: "PYTHON", starterCode: "def solve():\n    pass\n" },
      { language: "CPP", starterCode: "int main() { return 0; }" },
    ],
    testCases: [
      {
        input: "visible-input\n",
        expectedOutput: "visible-output\n",
        explanation: "Visible sample.",
        isHidden: false,
        order: 1,
      },
      {
        input: "hidden-secret-input-a\n",
        expectedOutput: "hidden-secret-output-a\n",
        explanation: "Hidden one.",
        isHidden: true,
        order: 2,
      },
      {
        input: "hidden-secret-input-b\n",
        expectedOutput: "hidden-secret-output-b\n",
        explanation: "Hidden two.",
        isHidden: true,
        order: 3,
      },
    ],
  });
  const publicProblem = await createProblemFixture({
    labId: null,
    createdById: world.admin.user.id,
    title: "Public Practice Problem",
    slug: "public-practice-problem",
    status: "PUBLISHED",
    difficulty: "EASY",
    visibility: "PUBLIC",
    templates: [{ language: "PYTHON", starterCode: "print('hi')\n" }],
    testCases: [
      {
        input: "1\n",
        expectedOutput: "1\n",
        isHidden: false,
        order: 1,
      },
      {
        input: "hidden-public-input\n",
        expectedOutput: "hidden-public-output\n",
        isHidden: true,
        order: 2,
      },
    ],
  });
  const otherLabProblem = await createProblemFixture({
    labId: world.secondLab.id,
    createdById: world.secondTeacher.user.id,
    title: "Other Lab Hidden Problem",
    slug: "other-lab-hidden-problem",
    status: "PUBLISHED",
    visibility: "LAB",
    testCases: [
      { input: "visible-other", expectedOutput: "visible-other", isHidden: false },
      { input: "hidden-other-secret", expectedOutput: "hidden-other-secret", isHidden: true },
    ],
  });
  const draftProblem = await createProblemFixture({
    labId: null,
    createdById: world.admin.user.id,
    title: "Draft Problem Hidden",
    slug: "draft-problem-hidden",
    status: "DRAFT",
    visibility: "PUBLIC",
  });
  const archivedProblem = await createProblemFixture({
    labId: null,
    createdById: world.admin.user.id,
    title: "Archived Problem Hidden",
    slug: "archived-problem-hidden",
    status: "ARCHIVED",
    visibility: "PUBLIC",
  });
  return {
    assignmentProblem,
    publicProblem,
    otherLabProblem,
    draftProblem,
    archivedProblem,
  };
}

describe("student workspace services", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("lists only accessible problems, hides hidden tests, and redacts workspace and lab data", async () => {
    const { world, student } = await setupStudentWorld();
    const problems = await createCoreProblems(world);
    const assignment = await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Targeted Assignment",
      status: "PUBLISHED",
      startAt: OPEN_START,
      dueAt: OPEN_DUE,
      batchIds: [world.batch.id],
      questions: [{ problemId: problems.assignmentProblem.id, points: 30, order: 1 }],
    });
    await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Draft Assignment Hidden",
      status: "DRAFT",
      batchIds: [world.batch.id],
      questions: [{ problemId: problems.assignmentProblem.id, points: 10 }],
    });
    await createAssignmentFixture({
      labId: world.secondLab.id,
      createdById: world.secondTeacher.user.id,
      title: "Other Lab Assignment",
      status: "PUBLISHED",
      startAt: OPEN_START,
      dueAt: OPEN_DUE,
      questions: [{ problemId: problems.otherLabProblem.id, points: 10 }],
    });

    await prisma.labSchedule.createMany({
      data: [
        {
          labId: world.lab.id,
          batchId: world.batch.id,
          academicSessionId: world.session.id,
          dayOfWeek: 2,
          startTime: "10:00",
          endTime: "12:00",
          room: "A-101",
          isActive: true,
        },
        {
          labId: world.lab.id,
          batchId: null,
          academicSessionId: world.session.id,
          dayOfWeek: 3,
          startTime: "14:00",
          endTime: "16:00",
          room: "A-102",
          isActive: true,
        },
      ],
    });

    const list = await listStudentProblems(student.user.id, {
      page: 1,
      pageSize: 20,
      solved: "all",
    });
    expect(list.items.map((item) => item.slug).sort()).toEqual([
      "assignment-secret-problem",
      "public-practice-problem",
    ]);
    expect(list.meta).toMatchObject({ page: 1, pageSize: 20, total: 2, totalPages: 1 });
    const listJson = JSON.stringify(list);
    expect(listJson).not.toContain("hidden-secret-input-a");
    expect(listJson).not.toContain("hidden-secret-output-a");
    expect(listJson).not.toContain("hidden-public-input");
    expect(listJson).not.toContain("hidden-other-secret");
    expect(listJson).not.toContain("draft-problem-hidden");
    expect(listJson).not.toContain("archived-problem-hidden");

    const assignmentListItem = list.items.find(
      (item) => item.id === problems.assignmentProblem.id,
    )!;
    expect(assignmentListItem.hiddenTestCount).toBe(2);
    expect(assignmentListItem.assignment).toMatchObject({
      id: assignment.id,
      title: "Targeted Assignment",
      isOpen: true,
      isPastDue: false,
    });
    expect(list.items.find((item) => item.id === problems.publicProblem.id)!.hiddenTestCount).toBe(1);

    const workspace = await getStudentProblemWorkspace(
      student.user.id,
      "assignment-secret-problem",
      { assignmentId: assignment.id },
    );
    expect(workspace.problem.hiddenTestCount).toBe(2);
    expect(workspace.problem.testCases).toHaveLength(1);
    expect(workspace.problem.testCases[0]).toMatchObject({
      order: 1,
      input: "visible-input\n",
      expectedOutput: "visible-output\n",
    });
    expect(workspace.problem.testCases[0]).not.toHaveProperty("isHidden");
    expect(workspace.assignment).toMatchObject({
      id: assignment.id,
      title: "Targeted Assignment",
      question: { problemId: problems.assignmentProblem.id, points: 30 },
    });
    expect(workspace.permissions).toMatchObject({ canRun: true, canSubmit: true });
    expect(workspace.problem.templates).toHaveLength(2);
    const workspaceJson = JSON.stringify(workspace);
    expect(workspaceJson).not.toContain("hidden-secret-input-a");
    expect(workspaceJson).not.toContain("hidden-secret-output-b");
    expect(workspaceJson).not.toContain("isHidden");

    const practiceWorkspace = await getStudentProblemWorkspace(
      student.user.id,
      "public-practice-problem",
    );
    expect(practiceWorkspace.assignment).toBeNull();
    expect(practiceWorkspace.problem.hiddenTestCount).toBe(1);
    expect(JSON.stringify(practiceWorkspace)).not.toContain("hidden-public-input");

    for (const [slug, assignmentId] of [
      ["assignment-secret-problem", "00000000-0000-4000-8000-000000000000"],
      ["other-lab-hidden-problem", null],
      ["draft-problem-hidden", null],
      ["archived-problem-hidden", null],
      ["missing-problem", null],
    ] as const) {
      await expectAppError(
        getStudentProblemWorkspace(student.user.id, slug, { assignmentId }),
        { statusCode: 404, code: "NOT_FOUND" },
      );
    }

    const otherLabAssignment = await prisma.assignment.findFirstOrThrow({
      where: { title: "Other Lab Assignment" },
    });
    await expectAppError(
      getStudentProblemWorkspace(student.user.id, "assignment-secret-problem", {
        assignmentId: otherLabAssignment.id,
      }),
      { statusCode: 404, code: "NOT_FOUND" },
    );

    const labs = await getStudentLabs(student.user.id);
    expect(labs.student.id).toBe(student.student.id);
    expect(labs.labs).toHaveLength(1);
    expect(labs.labs[0]).toMatchObject({
      id: world.lab.id,
      code: "LAB-A",
      teacherName: "Primary Teacher",
    });
    expect(labs.labs[0]!.schedules.map((schedule) => schedule.dayOfWeek).sort()).toEqual([
      2, 3,
    ]);

    await expectAppError(
      listStudentProblems(
        (await createTestUser({ email: "noprofile-ws@test.local", role: "STUDENT" })).user.id,
        { page: 1, pageSize: 20, solved: "all" },
      ),
      { statusCode: 403, code: "STUDENT_PROFILE_MISSING" },
    );
  });

  it("enforces assignment windows and honors practice access for public problems", async () => {
    const { world, student } = await setupStudentWorld();
    const problems = await createCoreProblems(world);

    const closedAssignment = await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Closed Assignment",
      status: "PUBLISHED",
      startAt: PAST_START,
      dueAt: PAST_DUE,
      batchIds: [world.batch.id],
      questions: [
        { problemId: problems.assignmentProblem.id, points: 10 },
        { problemId: problems.publicProblem.id, points: 10, order: 2 },
      ],
    });
    const lateProblem = await createProblemFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Late Allowed Problem",
      slug: "late-allowed-problem",
      status: "PUBLISHED",
      visibility: "LAB",
      templates: [{ language: "PYTHON", starterCode: "pass" }],
      testCases: [{ input: "x", expectedOutput: "x", isHidden: true }],
    });
    const lateAssignment = await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Late Allowed Assignment",
      status: "PUBLISHED",
      startAt: PAST_START,
      dueAt: PAST_DUE,
      batchIds: [world.batch.id],
      questions: [{ problemId: lateProblem.id, points: 15, order: 1 }],
    });
    await prisma.assignment.update({
      where: { id: lateAssignment.id },
      data: { allowLateSubmission: true, latePenaltyPercent: 10 },
    });
    const upcomingAssignment = await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Upcoming Assignment",
      status: "PUBLISHED",
      startAt: FUTURE_START,
      dueAt: FUTURE_DUE,
      batchIds: [world.batch.id],
      questions: [{ problemId: problems.assignmentProblem.id, points: 5 }],
    });

    const closedWorkspace = await getStudentProblemWorkspace(
      student.user.id,
      "assignment-secret-problem",
      { assignmentId: closedAssignment.id },
    );
    expect(closedWorkspace.permissions).toMatchObject({
      canRun: false,
      canSubmit: false,
      code: "ASSIGNMENT_CLOSED",
    });

    const upcomingWorkspace = await getStudentProblemWorkspace(
      student.user.id,
      "assignment-secret-problem",
      { assignmentId: upcomingAssignment.id },
    );
    expect(upcomingWorkspace.permissions).toMatchObject({
      canRun: false,
      canSubmit: false,
      code: "ASSIGNMENT_NOT_OPEN",
    });

    const lateWorkspace = await getStudentProblemWorkspace(
      student.user.id,
      "late-allowed-problem",
      { assignmentId: lateAssignment.id },
    );
    expect(lateWorkspace.permissions).toMatchObject({ canRun: true, canSubmit: true });

    // Public problem with explicit closed context remains blocked.
    const publicExplicit = await getStudentProblemWorkspace(
      student.user.id,
      "public-practice-problem",
      { assignmentId: closedAssignment.id },
    );
    expect(publicExplicit.assignment?.id).toBe(closedAssignment.id);
    expect(publicExplicit.permissions.code).toBe("ASSIGNMENT_CLOSED");

    // Public problem without assignment context falls back to open practice.
    const publicPractice = await getStudentProblemWorkspace(
      student.user.id,
      "public-practice-problem",
    );
    expect(publicPractice.assignment).toBeNull();
    expect(publicPractice.permissions).toMatchObject({ canRun: true, canSubmit: true });

    const publicTarget = await resolveProblemForSubmission(
      student.user.id,
      problems.publicProblem.id,
      null,
    );
    expect(publicTarget.context).toBeNull();

    const publicExplicitTarget = await resolveProblemForSubmission(
      student.user.id,
      problems.publicProblem.id,
      closedAssignment.id,
    );
    expect(publicExplicitTarget.context?.assignment.id).toBe(closedAssignment.id);
    expect(
      evaluateSubmissionPermission(publicExplicitTarget.context, new Date()),
    ).toMatchObject({ canRun: false, code: "ASSIGNMENT_CLOSED" });

    // LAB problem without explicit assignment resolves the closed context and blocks.
    const labTarget = await resolveProblemForSubmission(
      student.user.id,
      problems.assignmentProblem.id,
      null,
    );
    expect(labTarget.context).not.toBeNull();
    expect(labTarget.context!.assignment.id).toBe(closedAssignment.id);
    expect(evaluateSubmissionPermission(labTarget.context, new Date()).code).toBe(
      "ASSIGNMENT_CLOSED",
    );

    // Draft and other-lab problems stay inaccessible even if IDs are guessed.
    for (const problemId of [
      problems.draftProblem.id,
      problems.archivedProblem.id,
      problems.otherLabProblem.id,
      "00000000-0000-4000-8000-000000000000",
    ]) {
      await expectAppError(
        resolveProblemForSubmission(student.user.id, problemId, null),
        { statusCode: 404, code: "NOT_FOUND" },
      );
    }

    // Assignment explicit context that doesn't contain the problem yields 404.
    await expectAppError(
      resolveProblemForSubmission(
        student.user.id,
        problems.publicProblem.id,
        upcomingAssignment.id,
      ),
      { statusCode: 404, code: "NOT_FOUND" },
    );
  });

  it("computes dashboard statistics from real records while excluding run-only activity", async () => {
    const { world, student } = await setupStudentWorld();
    const problems = await createCoreProblems(world);
    const assignment = await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Dashboard Assignment",
      status: "PUBLISHED",
      startAt: OPEN_START,
      dueAt: OPEN_DUE,
      batchIds: [world.batch.id],
      questions: [
        { problemId: problems.assignmentProblem.id, points: 30, order: 1 },
        { problemId: problems.publicProblem.id, points: 20, order: 2 },
      ],
    });
    const question = assignment.questions[0]!;
    const completedAt = new Date();
    await prisma.studentProgress.create({
      data: {
        studentId: student.student.id,
        problemId: problems.assignmentProblem.id,
        status: "SOLVED",
        attempts: 2,
        acceptedCount: 1,
        firstSolvedAt: completedAt,
        lastAttemptedAt: completedAt,
      },
    });
    const accepted = await prisma.submission.create({
      data: {
        studentId: student.student.id,
        problemId: problems.assignmentProblem.id,
        assignmentQuestionId: question.id,
        labId: world.lab.id,
        language: "PYTHON",
        sourceCode: "print(1)",
        status: "ACCEPTED",
        isRunOnly: false,
        submittedAt: completedAt,
        completedAt,
        passedTests: 2,
        totalTests: 2,
        executionTimeMs: 12,
        memoryKb: 1024,
      },
    });
    await prisma.submission.create({
      data: {
        studentId: student.student.id,
        problemId: problems.assignmentProblem.id,
        assignmentQuestionId: question.id,
        labId: world.lab.id,
        language: "PYTHON",
        sourceCode: "print(2)",
        status: "WRONG_ANSWER",
        isRunOnly: false,
        submittedAt: new Date(completedAt.getTime() - 60_000),
        completedAt: new Date(completedAt.getTime() - 60_000),
      },
    });
    await prisma.submission.create({
      data: {
        studentId: student.student.id,
        problemId: problems.publicProblem.id,
        language: "PYTHON",
        sourceCode: "print(3)",
        status: "ACCEPTED",
        isRunOnly: true,
        submittedAt: completedAt,
        completedAt,
      },
    });

    const dashboard = await getStudentDashboardOverview(student.user.id);
    expect(dashboard.profile?.studentId).toBe("STU-2001");
    expect(dashboard.stats).toEqual({
      solvedProblems: 1,
      attemptedProblems: 1,
      totalSubmissions: 2,
      acceptedSubmissions: 1,
      acceptanceRate: 50,
      currentStreakDays: 1,
    });
    expect(dashboard.problems.total).toBe(2);
    expect(dashboard.problems.solved).toBe(1);
    expect(dashboard.upcomingDeadlines).toHaveLength(1);
    expect(dashboard.upcomingDeadlines[0]).toMatchObject({
      id: assignment.id,
      questionCount: 2,
      solvedCount: 1,
      totalPoints: 50,
      isOpen: true,
      isPastDue: false,
    });
    expect(dashboard.recentActivity).toHaveLength(3);
    expect(dashboard.recentActivity.some((item) => item.isRunOnly)).toBe(true);
    expect(dashboard.recentActivity.find((item) => item.id === accepted.id)).toMatchObject({
      status: "ACCEPTED",
      assignmentTitle: "Dashboard Assignment",
    });
    expect(dashboard.difficultyProgress).toEqual([
      { difficulty: "EASY", solved: 0, attempted: 0 },
      { difficulty: "MEDIUM", solved: 1, attempted: 1 },
      { difficulty: "HARD", solved: 0, attempted: 0 },
    ]);
    expect(dashboard.labs).toHaveLength(1);

    const noProfileUser = await createTestUser({
      email: "empty-dashboard@test.local",
      role: "STUDENT",
    });
    const emptyDashboard = await getStudentDashboardOverview(noProfileUser.user.id);
    expect(emptyDashboard.profile).toBeNull();
    expect(emptyDashboard.stats.totalSubmissions).toBe(0);
    expect(emptyDashboard.problems.items).toEqual([]);
  });

  it("filters problems, paginates, validates source code, and computes streaks", async () => {
    const { world, student } = await setupStudentWorld();
    const problems = await createCoreProblems(world);
    await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Solved Problem Assignment",
      status: "PUBLISHED",
      startAt: OPEN_START,
      dueAt: OPEN_DUE,
      batchIds: [world.batch.id],
      questions: [{ problemId: problems.assignmentProblem.id, points: 10, order: 1 }],
    });
    await prisma.studentProgress.create({
      data: {
        studentId: student.student.id,
        problemId: problems.assignmentProblem.id,
        status: "SOLVED",
        attempts: 1,
        acceptedCount: 1,
        firstSolvedAt: new Date(),
        lastAttemptedAt: new Date(),
      },
    });

    const solved = await listStudentProblems(student.user.id, {
      page: 1,
      pageSize: 20,
      solved: "solved",
    });
    expect(solved.items.map((item) => item.id)).toEqual([problems.assignmentProblem.id]);

    const unsolved = await listStudentProblems(student.user.id, {
      page: 1,
      pageSize: 20,
      solved: "unsolved",
    });
    expect(unsolved.items.map((item) => item.id)).toEqual([problems.publicProblem.id]);

    const hard = await listStudentProblems(student.user.id, {
      page: 1,
      pageSize: 20,
      difficulty: "HARD",
      solved: "all",
    });
    expect(hard.items).toEqual([]);

    const search = await listStudentProblems(student.user.id, {
      page: 1,
      pageSize: 20,
      q: "PUBLIC",
      solved: "all",
    });
    expect(search.items.map((item) => item.slug)).toEqual(["public-practice-problem"]);

    const paged = await listStudentProblems(student.user.id, {
      page: 2,
      pageSize: 1,
      solved: "all",
    });
    expect(paged.items).toHaveLength(1);
    expect(paged.meta).toEqual({ page: 2, pageSize: 1, total: 2, totalPages: 2 });

    await expect(
      validateSourceCodeForStudent("print(1)", { maxSourceChars: 100 }),
    ).resolves.toBeUndefined();
    await expectAppError(
      validateSourceCodeForStudent("   \n\t ", { maxSourceChars: 100 }),
      { statusCode: 422, code: "VALIDATION_ERROR" },
    );
    await expectAppError(
      validateSourceCodeForStudent("x".repeat(101), { maxSourceChars: 100 }),
      { statusCode: 422, code: "VALIDATION_ERROR" },
    );

    const now = new Date("2026-12-20T10:00:00.000Z");
    expect(calculateCurrentStreak([], now)).toBe(0);
    expect(
      calculateCurrentStreak(
        [
          new Date("2026-12-20T04:00:00.000Z"),
          new Date("2026-12-19T04:00:00.000Z"),
          new Date("2026-12-18T04:00:00.000Z"),
        ],
        now,
      ),
    ).toBe(3);
    expect(
      calculateCurrentStreak(
        [
          new Date("2026-12-19T04:00:00.000Z"),
          new Date("2026-12-18T04:00:00.000Z"),
        ],
        now,
      ),
    ).toBe(2);
    expect(
      calculateCurrentStreak([new Date("2026-12-17T04:00:00.000Z")], now),
    ).toBe(0);
  });

  it("blocks students without an active lab enrollment from assignment content", async () => {
    const { world, student } = await setupStudentWorld({ enroll: false });
    const problem = await createProblemFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Enrollment Gated Problem",
      slug: "enrollment-gated-problem",
      status: "PUBLISHED",
      visibility: "LAB",
      templates: [{ language: "PYTHON", starterCode: "pass" }],
      testCases: [{ input: "a", expectedOutput: "a", isHidden: true }],
    });
    await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Enrollment Gated Assignment",
      status: "PUBLISHED",
      startAt: OPEN_START,
      dueAt: OPEN_DUE,
      batchIds: [world.batch.id],
      questions: [{ problemId: problem.id, points: 10 }],
    });

    const list = await listStudentProblems(student.user.id, {
      page: 1,
      pageSize: 20,
      solved: "all",
    });
    expect(list.items).toEqual([]);
    await expectAppError(
      getStudentProblemWorkspace(student.user.id, "enrollment-gated-problem"),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    await expectAppError(
      resolveProblemForSubmission(student.user.id, problem.id, null),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    const labs = await getStudentLabs(student.user.id);
    expect(labs.labs).toEqual([]);
  });
});
