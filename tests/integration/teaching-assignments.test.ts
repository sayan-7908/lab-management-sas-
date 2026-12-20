import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db/prisma";
import {
  addAdminAssignmentQuestion,
  addTeacherAssignmentQuestion,
  archiveTeacherAssignment,
  createAdminAssignment,
  createTeacherAssignment,
  deleteAdminAssignment,
  deleteTeacherAssignment,
  getAdminAssignmentDetail,
  getTeacherAssignmentDetail,
  listAdminAssignments,
  listTeacherAssignments,
  publishAdminAssignment,
  publishTeacherAssignment,
  removeAdminAssignmentQuestion,
  removeTeacherAssignmentQuestion,
  reorderAdminAssignmentQuestions,
  reorderTeacherAssignmentQuestions,
  updateAdminAssignment,
  updateAdminAssignmentQuestion,
  updateTeacherAssignment,
  updateTeacherAssignmentQuestion,
} from "@/server/services/teaching/assignments";
import { updateTeacherProblem } from "@/server/services/teaching/problems";
import {
  adminAssignmentCreateSchema,
  assignmentCreateSchema,
} from "@/lib/validations/teaching";
import { resetDatabase } from "../helpers/db";
import {
  createAssignmentFixture,
  createProblemFixture,
  expectAppError,
  FUTURE_DUE,
  FUTURE_START,
  setupTeachingWorld,
  teachingContext,
} from "../helpers/teaching";

function assignmentPayload(overrides: Record<string, unknown> = {}) {
  return assignmentCreateSchema.parse({
    title: "Week 1 Lab",
    description: "Practice loops and number handling.",
    instructions: "Submit one solution per problem.",
    startAt: FUTURE_START.toISOString(),
    dueAt: FUTURE_DUE.toISOString(),
    ...overrides,
  });
}

async function createReadyProblem(
  labId: string,
  createdById: string,
  title: string,
  status: "DRAFT" | "PUBLISHED" = "DRAFT",
) {
  return createProblemFixture({
    labId,
    createdById,
    title,
    status,
    templates: [{ language: "PYTHON", starterCode: "def solve():\n    pass\n" }],
    testCases: [
      { input: "1\n", expectedOutput: "1\n", isHidden: false },
      { input: "2\n", expectedOutput: "2\n", isHidden: true },
    ],
  });
}

describe("teacher assignment services", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("derives assignment ownership from the active lab and validates targeting", async () => {
    const world = await setupTeachingWorld();
    const context = teachingContext(world.teacher.user.id);
    const course = await prisma.course.create({
      data: {
        code: "CS101",
        name: "Programming Fundamentals",
        departmentId: world.department.id,
        semesterId: world.semester.id,
        credits: 4,
      },
    });

    const parsed = assignmentPayload({
      batchIds: [world.batch.id],
      courseId: course.id,
      allowLateSubmission: true,
      latePenaltyPercent: 15,
    });
    const created = await createTeacherAssignment(
      world.teacher.user.id,
      parsed,
      context,
    );
    expect(created).toMatchObject({
      labId: world.lab.id,
      courseId: course.id,
      status: "DRAFT",
      allowLateSubmission: true,
      latePenaltyPercent: 15,
      batchCount: 1,
      questionCount: 0,
      totalPoints: 0,
      isLocked: false,
    });
    expect(created.batches.map((entry) => entry.batchId)).toEqual([
      world.batch.id,
    ]);
    expect(created.publishIssues.map((issue) => issue.path)).toEqual([
      "questions",
    ]);
    const createAudit = await prisma.auditLog.findFirst({
      where: { action: "ASSIGNMENT_CREATED", entityId: created.id },
    });
    expect(createAudit?.metadata).toMatchObject({
      labId: world.lab.id,
      status: "DRAFT",
      batchIds: [world.batch.id],
    });

    // Even a raw payload containing another lab id is scoped to the teacher's lab.
    const ignoresClientLab = await createTeacherAssignment(
      world.teacher.user.id,
      {
        ...assignmentPayload({ title: "Scoped Assignment" }),
        labId: world.secondLab.id,
      } as never,
      context,
    );
    expect(ignoresClientLab.labId).toBe(world.lab.id);

    // Batches must be linked to the assignment's lab.
    const unlinkedBatch = await prisma.batch.create({
      data: {
        code: "2026-CSE-B",
        name: "CSE Batch B",
        departmentId: world.department.id,
        admissionYear: 2026,
        entrySessionId: world.session.id,
      },
    });
    await expectAppError(
      createTeacherAssignment(
        world.teacher.user.id,
        assignmentPayload({ batchIds: [unlinkedBatch.id] }),
        context,
      ),
      { statusCode: 422, code: "VALIDATION_ERROR" },
    );

    // Course must exist.
    await expectAppError(
      createTeacherAssignment(
        world.teacher.user.id,
        assignmentPayload({ courseId: "00000000-0000-4000-8000-000000000000" }),
        context,
      ),
      { statusCode: 422, code: "VALIDATION_ERROR" },
    );

    // The service also rejects invalid timelines directly.
    const invalidTimeline = assignmentPayload();
    invalidTimeline.startAt = FUTURE_DUE.toISOString();
    invalidTimeline.dueAt = FUTURE_START.toISOString();
    await expectAppError(
      createTeacherAssignment(world.teacher.user.id, invalidTimeline, context),
      { statusCode: 422, code: "VALIDATION_ERROR" },
    );

    await expectAppError(
      createTeacherAssignment(
        world.teacherWithoutLab.user.id,
        assignmentPayload(),
        teachingContext(world.teacherWithoutLab.user.id),
      ),
      { statusCode: 403, code: "NO_ACTIVE_LAB" },
    );

    await expectAppError(
      createTeacherAssignment(
        world.admin.user.id,
        assignmentPayload(),
        teachingContext(world.admin.user.id, "SUPER_ADMIN"),
      ),
      { statusCode: 403, code: "FORBIDDEN" },
    );

    // A lab that is not active blocks assignment creation.
    await prisma.lab.update({
      where: { id: world.lab.id },
      data: { status: "DRAFT" },
    });
    await expectAppError(
      createTeacherAssignment(
        world.teacher.user.id,
        assignmentPayload({ title: "Inactive Lab Assignment" }),
        context,
      ),
      { statusCode: 403, code: "LAB_NOT_ACTIVE" },
    );
    await prisma.lab.update({
      where: { id: world.lab.id },
      data: { status: "ACTIVE" },
    });

    // Lists are scoped to the teacher's lab and support filters.
    await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Archived Lab Assignment",
      status: "ARCHIVED",
    });
    await createAssignmentFixture({
      labId: world.secondLab.id,
      createdById: world.secondTeacher.user.id,
      title: "Other Lab Assignment",
      status: "DRAFT",
    });
    const all = await listTeacherAssignments(world.teacher.user.id, {
      page: 1,
      pageSize: 20,
    });
    expect(all.meta.total).toBe(3);
    expect(
      all.items.some((item) => item.title === "Other Lab Assignment"),
    ).toBe(false);
    const filtered = await listTeacherAssignments(world.teacher.user.id, {
      page: 1,
      pageSize: 20,
      status: "DRAFT",
      q: "week",
    });
    expect(filtered.meta.total).toBe(1);
    expect(filtered.items[0]?.id).toBe(created.id);
  });

  it("hides cross-lab assignments and problems behind not-found responses", async () => {
    const world = await setupTeachingWorld();
    const context = teachingContext(world.teacher.user.id);
    const foreignProblem = await createReadyProblem(
      world.secondLab.id,
      world.secondTeacher.user.id,
      "Foreign Ready Problem",
    );
    const foreignAssignment = await createAssignmentFixture({
      labId: world.secondLab.id,
      createdById: world.secondTeacher.user.id,
      title: "Foreign Assignment",
      status: "DRAFT",
      questions: [{ problemId: foreignProblem.id, points: 10, order: 1 }],
    });
    const localProblem = await createReadyProblem(
      world.lab.id,
      world.teacher.user.id,
      "Local Ready Problem",
    );
    const localAssignment = await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Local Assignment",
      status: "DRAFT",
      questions: [{ problemId: localProblem.id, points: 10, order: 1 }],
    });
    const foreignQuestionId = foreignAssignment.questions[0]!.id;

    await expectAppError(
      getTeacherAssignmentDetail(world.teacher.user.id, foreignAssignment.id),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    await expectAppError(
      updateTeacherAssignment(
        world.teacher.user.id,
        foreignAssignment.id,
        { title: "Hijack" },
        context,
      ),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    await expectAppError(
      deleteTeacherAssignment(world.teacher.user.id, foreignAssignment.id, context),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    await expectAppError(
      publishTeacherAssignment(world.teacher.user.id, foreignAssignment.id, context),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    await expectAppError(
      archiveTeacherAssignment(
        world.teacher.user.id,
        foreignAssignment.id,
        {},
        context,
      ),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    await expectAppError(
      addTeacherAssignmentQuestion(
        world.teacher.user.id,
        foreignAssignment.id,
        { problemId: localProblem.id, points: 5 },
        context,
      ),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    await expectAppError(
      updateTeacherAssignmentQuestion(
        world.teacher.user.id,
        foreignAssignment.id,
        foreignQuestionId,
        { points: 50 },
        context,
      ),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    await expectAppError(
      removeTeacherAssignmentQuestion(
        world.teacher.user.id,
        foreignAssignment.id,
        foreignQuestionId,
        context,
      ),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    await expectAppError(
      reorderTeacherAssignmentQuestions(
        world.teacher.user.id,
        foreignAssignment.id,
        { questionIds: [foreignQuestionId] },
        context,
      ),
      { statusCode: 404, code: "NOT_FOUND" },
    );

    // A problem from another lab cannot be added through a teacher's assignment.
    await expectAppError(
      addTeacherAssignmentQuestion(
        world.teacher.user.id,
        localAssignment.id,
        { problemId: foreignProblem.id, points: 10 },
        context,
      ),
      { statusCode: 404, code: "NOT_FOUND" },
    );
  });

  it("manages draft assignment updates, questions, reordering, and deletion", async () => {
    const world = await setupTeachingWorld();
    const context = teachingContext(world.teacher.user.id);
    const problemOne = await createReadyProblem(
      world.lab.id,
      world.teacher.user.id,
      "Problem One",
    );
    const problemTwo = await createReadyProblem(
      world.lab.id,
      world.teacher.user.id,
      "Problem Two",
    );
    const archivedProblem = await createProblemFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Archived Problem",
      status: "ARCHIVED",
      templates: [{ language: "PYTHON", starterCode: "print(1)" }],
      testCases: [
        { input: "1", expectedOutput: "1", isHidden: false },
        { input: "2", expectedOutput: "2", isHidden: true },
      ],
    });

    const assignment = await createTeacherAssignment(
      world.teacher.user.id,
      assignmentPayload({ batchIds: [world.batch.id] }),
      context,
    );

    const updated = await updateTeacherAssignment(
      world.teacher.user.id,
      assignment.id,
      {
        title: "Week 1 Lab Revised",
        description: "Updated description for the laboratory.",
        instructions: "Updated instructions.",
        startAt: "2027-01-02T09:00:00.000Z",
        dueAt: "2027-01-20T18:00:00.000Z",
        allowLateSubmission: true,
        latePenaltyPercent: 20,
        batchIds: [],
      },
      context,
    );
    expect(updated).toMatchObject({
      title: "Week 1 Lab Revised",
      instructions: "Updated instructions.",
      allowLateSubmission: true,
      latePenaltyPercent: 20,
      batchCount: 0,
    });
    expect(new Date(updated.dueAt).toISOString()).toBe(
      "2027-01-20T18:00:00.000Z",
    );
    const updateAudit = await prisma.auditLog.findFirst({
      where: { action: "ASSIGNMENT_UPDATED", entityId: assignment.id },
    });
    expect(updateAudit).not.toBeNull();

    const firstQuestion = await addTeacherAssignmentQuestion(
      world.teacher.user.id,
      assignment.id,
      { problemId: problemOne.id, points: 10 },
      context,
    );
    expect(firstQuestion.questions).toHaveLength(1);
    expect(firstQuestion.totalPoints).toBe(10);

    const secondQuestion = await addTeacherAssignmentQuestion(
      world.teacher.user.id,
      assignment.id,
      { problemId: problemTwo.id, points: 25, order: 1 },
      context,
    );
    expect(secondQuestion.questions.map((question) => question.problemId)).toEqual([
      problemTwo.id,
      problemOne.id,
    ]);
    expect(secondQuestion.questions.map((question) => question.order)).toEqual([
      1, 2,
    ]);
    expect(secondQuestion.totalPoints).toBe(35);

    await expectAppError(
      addTeacherAssignmentQuestion(
        world.teacher.user.id,
        assignment.id,
        { problemId: problemOne.id, points: 5 },
        context,
      ),
      { statusCode: 409, code: "QUESTION_ALREADY_ADDED" },
    );
    await expectAppError(
      addTeacherAssignmentQuestion(
        world.teacher.user.id,
        assignment.id,
        { problemId: problemOne.id, points: 5, order: 9 },
        context,
      ),
      { statusCode: 409, code: "QUESTION_ALREADY_ADDED" },
    );
    await expectAppError(
      addTeacherAssignmentQuestion(
        world.teacher.user.id,
        assignment.id,
        { problemId: archivedProblem.id, points: 5 },
        context,
      ),
      { statusCode: 409, code: "PROBLEM_ARCHIVED" },
    );

    const questionTwo = secondQuestion.questions[0]!;
    const questionOne = secondQuestion.questions[1]!;
    const pointsUpdated = await updateTeacherAssignmentQuestion(
      world.teacher.user.id,
      assignment.id,
      questionOne.id,
      { points: 30, order: 1 },
      context,
    );
    expect(
      pointsUpdated.questions.map((question) => [question.id, question.order, question.points]),
    ).toEqual([
      [questionOne.id, 1, 30],
      [questionTwo.id, 2, 25],
    ]);

    const reordered = await reorderTeacherAssignmentQuestions(
      world.teacher.user.id,
      assignment.id,
      { questionIds: [questionTwo.id, questionOne.id] },
      context,
    );
    expect(reordered.questions.map((question) => question.id)).toEqual([
      questionTwo.id,
      questionOne.id,
    ]);

    await expectAppError(
      reorderTeacherAssignmentQuestions(
        world.teacher.user.id,
        assignment.id,
        { questionIds: [questionTwo.id] },
        context,
      ),
      { statusCode: 422, code: "VALIDATION_ERROR" },
    );
    await expectAppError(
      reorderTeacherAssignmentQuestions(
        world.teacher.user.id,
        assignment.id,
        { questionIds: [questionTwo.id, questionTwo.id] },
        context,
      ),
      { statusCode: 422, code: "VALIDATION_ERROR" },
    );

    const afterRemove = await removeTeacherAssignmentQuestion(
      world.teacher.user.id,
      assignment.id,
      questionTwo.id,
      context,
    );
    expect(afterRemove.questions.map((question) => question.id)).toEqual([
      questionOne.id,
    ]);
    expect(afterRemove.questions[0]?.order).toBe(1);

    const auditActions = (
      await prisma.auditLog.findMany({
        where: {
          action: {
            in: [
              "ASSIGNMENT_QUESTION_ADDED",
              "ASSIGNMENT_QUESTION_UPDATED",
              "ASSIGNMENT_QUESTION_REMOVED",
              "ASSIGNMENT_QUESTIONS_REORDERED",
            ],
          },
        },
      })
    ).map((entry) => entry.action);
    expect(auditActions).toEqual(
      expect.arrayContaining([
        "ASSIGNMENT_QUESTION_ADDED",
        "ASSIGNMENT_QUESTION_UPDATED",
        "ASSIGNMENT_QUESTION_REMOVED",
        "ASSIGNMENT_QUESTIONS_REORDERED",
      ]),
    );

    // Invalid question orders are rejected.
    const extraProblem = await createReadyProblem(
      world.lab.id,
      world.teacher.user.id,
      "Problem Three",
    );
    await expectAppError(
      addTeacherAssignmentQuestion(
        world.teacher.user.id,
        assignment.id,
        { problemId: extraProblem.id, points: 5, order: 5 },
        context,
      ),
      { statusCode: 422, code: "VALIDATION_ERROR" },
    );

    const deleted = await deleteTeacherAssignment(
      world.teacher.user.id,
      assignment.id,
      context,
    );
    expect(deleted).toEqual({ id: assignment.id });
    expect(
      await prisma.assignmentQuestion.count({ where: { assignmentId: assignment.id } }),
    ).toBe(0);
    const deleteAudit = await prisma.auditLog.findFirst({
      where: { action: "ASSIGNMENT_DELETED", entityId: assignment.id },
    });
    expect(deleteAudit).not.toBeNull();
  });

  it("validates publish readiness, publishes automations, and locks teacher mutations", async () => {
    const world = await setupTeachingWorld();
    const context = teachingContext(world.teacher.user.id);

    const empty = await createTeacherAssignment(
      world.teacher.user.id,
      assignmentPayload({ title: "Empty Assignment" }),
      context,
    );
    const emptyError = await expectAppError(
      publishTeacherAssignment(world.teacher.user.id, empty.id, context),
      { statusCode: 422, code: "ASSIGNMENT_NOT_READY" },
    );
    expect(
      (emptyError.details as Array<{ path: string }>).map((issue) => issue.path),
    ).toContain("questions");

    const pastDue = await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Past Due Assignment",
      status: "DRAFT",
      startAt: new Date("2026-01-01T09:00:00.000Z"),
      dueAt: new Date("2026-02-01T18:00:00.000Z"),
    });
    const pastDueProblem = await createReadyProblem(
      world.lab.id,
      world.teacher.user.id,
      "Past Due Problem",
    );
    await addTeacherAssignmentQuestion(
      world.teacher.user.id,
      pastDue.id,
      { problemId: pastDueProblem.id, points: 10 },
      context,
    );
    const pastDueError = await expectAppError(
      publishTeacherAssignment(world.teacher.user.id, pastDue.id, context),
      { statusCode: 422, code: "ASSIGNMENT_NOT_READY" },
    );
    expect(
      (pastDueError.details as Array<{ path: string }>).map((issue) => issue.path),
    ).toContain("dueAt");

    // Unready problem blocks publishing with explicit readiness issues.
    const unreadyProblem = await createProblemFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Unready Question",
      status: "DRAFT",
      templates: [],
      testCases: [
        { input: "1", expectedOutput: "1", isHidden: false },
      ],
    });
    const unreadyAssignment = await createTeacherAssignment(
      world.teacher.user.id,
      assignmentPayload({ title: "Unready Assignment" }),
      context,
    );
    const withUnready = await addTeacherAssignmentQuestion(
      world.teacher.user.id,
      unreadyAssignment.id,
      { problemId: unreadyProblem.id, points: 10 },
      context,
    );
    const unreadyQuestion = withUnready.questions[0]!;
    expect(
      withUnready.publishIssues.map((issue) => issue.path),
    ).toEqual(
      expect.arrayContaining([
        `questions.${unreadyQuestion.id}.starterCode`,
        `questions.${unreadyQuestion.id}.hiddenTests`,
      ]),
    );
    await expectAppError(
      publishTeacherAssignment(
        world.teacher.user.id,
        unreadyAssignment.id,
        context,
      ),
      { statusCode: 422, code: "ASSIGNMENT_NOT_READY" },
    );

    // A problem from another lab directly attached is blocked at publish time.
    const foreignProblem = await createReadyProblem(
      world.secondLab.id,
      world.secondTeacher.user.id,
      "Foreign Lab Problem",
    );
    const crossLabAssignment = await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Cross Lab Assignment",
      status: "DRAFT",
    });
    await prisma.assignmentQuestion.create({
      data: {
        assignmentId: crossLabAssignment.id,
        problemId: foreignProblem.id,
        order: 1,
        points: 10,
      },
    });
    const crossLabError = await expectAppError(
      publishTeacherAssignment(
        world.teacher.user.id,
        crossLabAssignment.id,
        context,
      ),
      { statusCode: 422, code: "ASSIGNMENT_NOT_READY" },
    );
    expect(
      (crossLabError.details as Array<{ path: string; message: string }>).some(
        (issue) => issue.message.includes("assignment's lab"),
      ),
    ).toBe(true);

    // A ready assignment publishes and transitions attached DRAFT problems.
    const readyProblem = await createReadyProblem(
      world.lab.id,
      world.teacher.user.id,
      "Publish Ready Problem",
    );
    const assignment = await createTeacherAssignment(
      world.teacher.user.id,
      assignmentPayload({
        title: "Ready Assignment",
        batchIds: [world.batch.id],
      }),
      context,
    );
    const withQuestion = await addTeacherAssignmentQuestion(
      world.teacher.user.id,
      assignment.id,
      { problemId: readyProblem.id, points: 20 },
      context,
    );
    expect(withQuestion.publishIssues).toEqual([]);
    const questionId = withQuestion.questions[0]!.id;

    const published = await publishTeacherAssignment(
      world.teacher.user.id,
      assignment.id,
      context,
    );
    expect(published.status).toBe("PUBLISHED");
    expect(published.publishedAt).toBeInstanceOf(Date);
    expect(published.isLocked).toBe(true);
    expect(published.lockReasons).toEqual(["Assignment is published"]);
    expect(published.publishIssues).toEqual([]);

    const problemAfterPublish = await prisma.problem.findUniqueOrThrow({
      where: { id: readyProblem.id },
    });
    expect(problemAfterPublish.status).toBe("PUBLISHED");

    const publishAudit = await prisma.auditLog.findFirst({
      where: { action: "ASSIGNMENT_PUBLISHED", entityId: assignment.id },
    });
    expect(publishAudit?.metadata).toMatchObject({
      labId: world.lab.id,
      questionIds: [questionId],
      problemIds: [readyProblem.id],
      batchIds: [world.batch.id],
    });

    await expectAppError(
      publishTeacherAssignment(world.teacher.user.id, assignment.id, context),
      { statusCode: 409, code: "ASSIGNMENT_NOT_DRAFT" },
    );

    // Published assignments are immutable for teachers.
    await expectAppError(
      updateTeacherAssignment(
        world.teacher.user.id,
        assignment.id,
        { title: "Edited After Publish" },
        context,
      ),
      { statusCode: 409, code: "ASSIGNMENT_LOCKED" },
    );
    await expectAppError(
      updateTeacherAssignment(
        world.teacher.user.id,
        assignment.id,
        { title: "Override", overrideReason: "Teacher override attempt" },
        context,
      ),
      { statusCode: 403, code: "OVERRIDE_FORBIDDEN" },
    );
    await expectAppError(
      addTeacherAssignmentQuestion(
        world.teacher.user.id,
        assignment.id,
        { problemId: pastDueProblem.id, points: 5 },
        context,
      ),
      { statusCode: 409, code: "ASSIGNMENT_LOCKED" },
    );
    await expectAppError(
      addTeacherAssignmentQuestion(
        world.teacher.user.id,
        assignment.id,
        {
          problemId: pastDueProblem.id,
          points: 5,
          overrideReason: "Teacher override attempt",
        },
        context,
      ),
      { statusCode: 403, code: "OVERRIDE_FORBIDDEN" },
    );
    await expectAppError(
      updateTeacherAssignmentQuestion(
        world.teacher.user.id,
        assignment.id,
        questionId,
        { points: 40 },
        context,
      ),
      { statusCode: 409, code: "ASSIGNMENT_LOCKED" },
    );
    await expectAppError(
      updateTeacherAssignmentQuestion(
        world.teacher.user.id,
        assignment.id,
        questionId,
        { points: 40, overrideReason: "Teacher override attempt" },
        context,
      ),
      { statusCode: 403, code: "OVERRIDE_FORBIDDEN" },
    );
    await expectAppError(
      reorderTeacherAssignmentQuestions(
        world.teacher.user.id,
        assignment.id,
        { questionIds: [questionId] },
        context,
      ),
      { statusCode: 409, code: "ASSIGNMENT_LOCKED" },
    );
    await expectAppError(
      reorderTeacherAssignmentQuestions(
        world.teacher.user.id,
        assignment.id,
        { questionIds: [questionId], overrideReason: "Teacher override attempt" },
        context,
      ),
      { statusCode: 403, code: "OVERRIDE_FORBIDDEN" },
    );
    await expectAppError(
      removeTeacherAssignmentQuestion(
        world.teacher.user.id,
        assignment.id,
        questionId,
        context,
      ),
      { statusCode: 409, code: "ASSIGNMENT_LOCKED" },
    );
    await expectAppError(
      deleteTeacherAssignment(world.teacher.user.id, assignment.id, context),
      { statusCode: 409, code: "ASSIGNMENT_LOCKED" },
    );

    // The problem is locked for teacher edits because it is used in a published assignment.
    await expectAppError(
      updateTeacherProblem(
        world.teacher.user.id,
        readyProblem.id,
        { title: "Locked By Assignment" },
        context,
      ),
      { statusCode: 409, code: "PROBLEM_LOCKED" },
    );

    // Archiving a locked assignment requires no override reason but rejects one.
    await expectAppError(
      archiveTeacherAssignment(
        world.teacher.user.id,
        assignment.id,
        { overrideReason: "Teacher override attempt" },
        context,
      ),
      { statusCode: 403, code: "OVERRIDE_FORBIDDEN" },
    );
    const archived = await archiveTeacherAssignment(
      world.teacher.user.id,
      assignment.id,
      {},
      context,
    );
    expect(archived.status).toBe("ARCHIVED");
    expect(archived.archivedAt).toBeInstanceOf(Date);
    expect(archived.isLocked).toBe(true);
    expect(archived.lockReasons).toEqual(["Assignment is archived"]);
    const archiveAudit = await prisma.auditLog.findFirst({
      where: { action: "ASSIGNMENT_ARCHIVED", entityId: assignment.id },
    });
    expect(archiveAudit).not.toBeNull();

    // Re-archiving is idempotent and writes no additional audit rows.
    const auditCountBefore = await prisma.auditLog.count({
      where: { action: "ASSIGNMENT_ARCHIVED", entityId: assignment.id },
    });
    await archiveTeacherAssignment(world.teacher.user.id, assignment.id, {}, context);
    expect(
      await prisma.auditLog.count({
        where: { action: "ASSIGNMENT_ARCHIVED", entityId: assignment.id },
      }),
    ).toBe(auditCountBefore);

    await expectAppError(
      updateTeacherAssignment(
        world.teacher.user.id,
        assignment.id,
        { title: "Archived Edit" },
        context,
      ),
      { statusCode: 409, code: "ASSIGNMENT_LOCKED" },
    );
    await expectAppError(
      deleteTeacherAssignment(world.teacher.user.id, assignment.id, context),
      { statusCode: 409, code: "ASSIGNMENT_LOCKED" },
    );
  });
});

describe("admin assignment services", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("requires explicit lab ownership, validates active labs, and manages drafts", async () => {
    const world = await setupTeachingWorld();
    const adminContext = teachingContext(world.admin.user.id, "SUPER_ADMIN");

    const parsed = adminAssignmentCreateSchema.parse({
      title: "Admin Created Assignment",
      description: "Created by super admin for a specific lab.",
      startAt: FUTURE_START.toISOString(),
      dueAt: FUTURE_DUE.toISOString(),
      labId: world.lab.id,
      batchIds: [world.batch.id],
    });
    const created = await createAdminAssignment(parsed, adminContext);
    expect(created.labId).toBe(world.lab.id);
    expect(created.status).toBe("DRAFT");

    await expectAppError(
      createAdminAssignment(
        adminAssignmentCreateSchema.parse({
          title: "Missing Lab",
          description: "Should not resolve without lab.",
          startAt: FUTURE_START.toISOString(),
          dueAt: FUTURE_DUE.toISOString(),
          labId: "00000000-0000-4000-8000-000000000000",
        }),
        adminContext,
      ),
      { statusCode: 422, code: "VALIDATION_ERROR" },
    );

    await prisma.lab.update({
      where: { id: world.secondLab.id },
      data: { status: "DRAFT" },
    });
    await expectAppError(
      createAdminAssignment(
        adminAssignmentCreateSchema.parse({
          title: "Draft Lab Assignment",
          description: "Cannot create for inactive lab.",
          startAt: FUTURE_START.toISOString(),
          dueAt: FUTURE_DUE.toISOString(),
          labId: world.secondLab.id,
        }),
        adminContext,
      ),
      { statusCode: 409, code: "LAB_NOT_ACTIVE" },
    );

    await expectAppError(
      createAdminAssignment(
        parsed,
        teachingContext(world.teacher.user.id, "TEACHER"),
      ),
      { statusCode: 403, code: "FORBIDDEN" },
    );

    const listed = await listAdminAssignments({
      page: 1,
      pageSize: 20,
      labId: world.lab.id,
    });
    expect(listed.meta.total).toBe(1);
    expect(listed.items[0]?.id).toBe(created.id);

    // Draft admin updates succeed without an override reason.
    const updated = await updateAdminAssignment(
      created.id,
      { title: "Admin Updated Draft" },
      adminContext,
    );
    expect(updated.title).toBe("Admin Updated Draft");
    const detail = await getAdminAssignmentDetail(created.id);
    expect(detail.publishIssues.length).toBeGreaterThan(0);

    const problem = await createReadyProblem(
      world.lab.id,
      world.admin.user.id,
      "Admin Ready Problem",
    );
    await addAdminAssignmentQuestion(
      created.id,
      { problemId: problem.id, points: 15 },
      adminContext,
    );
    const published = await publishAdminAssignment(created.id, {}, adminContext);
    expect(published.status).toBe("PUBLISHED");

    // Admin deletion is still restricted to drafts even for super admins.
    await expectAppError(
      deleteAdminAssignment(created.id, adminContext),
      { statusCode: 409, code: "ASSIGNMENT_LOCKED" },
    );

    const draft = await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.admin.user.id,
      title: "Admin Draft To Delete",
      status: "DRAFT",
    });
    const deleted = await deleteAdminAssignment(draft.id, adminContext);
    expect(deleted).toEqual({ id: draft.id });

    await expectAppError(
      publishAdminAssignment(created.id, {}, teachingContext(world.teacher.user.id)),
      { statusCode: 403, code: "FORBIDDEN" },
    );
    await expectAppError(
      updateAdminAssignmentQuestion(
        created.id,
        published.questions[0]!.id,
        { points: 30 },
        adminContext,
      ),
      { statusCode: 422, code: "OVERRIDE_REASON_REQUIRED" },
    );
    await expectAppError(
      removeAdminAssignmentQuestion(
        created.id,
        published.questions[0]!.id,
        undefined,
        adminContext,
      ),
      { statusCode: 422, code: "OVERRIDE_REASON_REQUIRED" },
    );
    await expectAppError(
      reorderAdminAssignmentQuestions(
        created.id,
        { questionIds: [published.questions[0]!.id] },
        adminContext,
      ),
      { statusCode: 422, code: "OVERRIDE_REASON_REQUIRED" },
    );
  });
});
