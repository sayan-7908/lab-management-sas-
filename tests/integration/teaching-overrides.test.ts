import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db/prisma";
import {
  addAdminAssignmentQuestion,
  archiveAdminAssignment,
  createAdminAssignment,
  getAdminAssignmentDetail,
  publishAdminAssignment,
  removeAdminAssignmentQuestion,
  reorderAdminAssignmentQuestions,
  unpublishAdminAssignment,
  updateAdminAssignment,
  updateAdminAssignmentQuestion,
} from "@/server/services/teaching/assignments";
import {
  createAdminProblem,
  setAdminProblemStatus,
} from "@/server/services/teaching/problems";
import {
  adminAssignmentCreateSchema,
  problemCreateSchema,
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

describe("super admin assignment override flows", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("requires recorded reasons for locked assignment and question overrides and audits them", async () => {
    const world = await setupTeachingWorld();
    const adminContext = teachingContext(world.admin.user.id, "SUPER_ADMIN");
    const teacherContext = teachingContext(world.teacher.user.id, "TEACHER");

    const problemOne = await createReadyProblem(
      world.lab.id,
      world.teacher.user.id,
      "Override Problem One",
    );
    const problemTwo = await createReadyProblem(
      world.lab.id,
      world.teacher.user.id,
      "Override Problem Two",
    );
    const problemThree = await createReadyProblem(
      world.lab.id,
      world.teacher.user.id,
      "Override Problem Three",
    );

    const assignment = await createAdminAssignment(
      adminAssignmentCreateSchema.parse({
        title: "Published Assignment For Overrides",
        description: "Used to verify super admin override rules.",
        startAt: FUTURE_START.toISOString(),
        dueAt: FUTURE_DUE.toISOString(),
        labId: world.lab.id,
        batchIds: [world.batch.id],
      }),
      adminContext,
    );
    await addAdminAssignmentQuestion(
      assignment.id,
      { problemId: problemOne.id, points: 10 },
      adminContext,
    );
    const withSecond = await addAdminAssignmentQuestion(
      assignment.id,
      { problemId: problemTwo.id, points: 20 },
      adminContext,
    );
    const firstQuestionId = withSecond.questions[0]!.id;
    const secondQuestionId = withSecond.questions[1]!.id;
    const published = await publishAdminAssignment(assignment.id, {}, adminContext);
    expect(published.status).toBe("PUBLISHED");

    // Locked assignment updates require an override reason.
    await expectAppError(
      updateAdminAssignment(
        assignment.id,
        { title: "No Reason Allowed" },
        adminContext,
      ),
      { statusCode: 422, code: "OVERRIDE_REASON_REQUIRED" },
    );
    const updated = await updateAdminAssignment(
      assignment.id,
      {
        title: "Overridden Title",
        description: "Updated by super admin override.",
        batchIds: [],
        overrideReason: "  Correcting inaccurate assignment details  ",
      },
      adminContext,
    );
    expect(updated).toMatchObject({
      title: "Overridden Title",
      description: "Updated by super admin override.",
      status: "PUBLISHED",
      batchCount: 0,
    });
    const updateAudit = await prisma.auditLog.findFirst({
      where: { action: "ASSIGNMENT_OVERRIDE_UPDATED", entityId: assignment.id },
    });
    expect(updateAudit).toMatchObject({
      actorId: world.admin.user.id,
      actorRole: "SUPER_ADMIN",
    });
    expect(updateAudit?.metadata).toMatchObject({
      overrideReason: "Correcting inaccurate assignment details",
      batchIdsBefore: [world.batch.id],
      batchIdsAfter: [],
    });

    // Adding a question to a locked assignment.
    await expectAppError(
      addAdminAssignmentQuestion(
        assignment.id,
        { problemId: problemThree.id, points: 30 },
        adminContext,
      ),
      { statusCode: 422, code: "OVERRIDE_REASON_REQUIRED" },
    );
    const withThird = await addAdminAssignmentQuestion(
      assignment.id,
      {
        problemId: problemThree.id,
        points: 30,
        order: 1,
        overrideReason: "Add a new question for the laboratory",
      },
      adminContext,
    );
    expect(withThird.questions).toHaveLength(3);
    const thirdQuestionId = withThird.questions[0]!.id;
    expect(withThird.questions.map((question) => question.id)).toEqual([
      thirdQuestionId,
      firstQuestionId,
      secondQuestionId,
    ]);
    expect(
      await prisma.auditLog.findFirst({
        where: {
          action: "ASSIGNMENT_QUESTION_OVERRIDE_ADDED",
          entityId: thirdQuestionId,
        },
      }),
    ).not.toBeNull();

    // Updating points/order on a locked assignment question.
    await expectAppError(
      updateAdminAssignmentQuestion(
        assignment.id,
        firstQuestionId,
        { points: 50 },
        adminContext,
      ),
      { statusCode: 422, code: "OVERRIDE_REASON_REQUIRED" },
    );
    const updatedQuestion = await updateAdminAssignmentQuestion(
      assignment.id,
      firstQuestionId,
      {
        points: 50,
        order: 1,
        overrideReason: "Recalibrate marks and ordering",
      },
      adminContext,
    );
    expect(
      updatedQuestion.questions.map((question) => [
        question.id,
        question.points,
        question.order,
      ]),
    ).toEqual([
      [firstQuestionId, 50, 1],
      [thirdQuestionId, 30, 2],
      [secondQuestionId, 20, 3],
    ]);
    expect(
      await prisma.auditLog.findFirst({
        where: {
          action: "ASSIGNMENT_QUESTION_OVERRIDE_UPDATED",
          entityId: firstQuestionId,
        },
      }),
    ).not.toBeNull();

    // Reordering locked questions requires a reason and all question IDs.
    await expectAppError(
      reorderAdminAssignmentQuestions(
        assignment.id,
        {
          questionIds: [secondQuestionId, firstQuestionId, thirdQuestionId],
        },
        adminContext,
      ),
      { statusCode: 422, code: "OVERRIDE_REASON_REQUIRED" },
    );
    const reordered = await reorderAdminAssignmentQuestions(
      assignment.id,
      {
        questionIds: [secondQuestionId, thirdQuestionId, firstQuestionId],
        overrideReason: "Put the hardest question first",
      },
      adminContext,
    );
    expect(reordered.questions.map((question) => question.id)).toEqual([
      secondQuestionId,
      thirdQuestionId,
      firstQuestionId,
    ]);
    expect(
      await prisma.auditLog.findFirst({
        where: {
          action: "ASSIGNMENT_QUESTIONS_OVERRIDE_REORDERED",
          entityId: assignment.id,
        },
      }),
    ).not.toBeNull();

    // Removing a locked question requires a reason and renumbers the rest.
    await expectAppError(
      removeAdminAssignmentQuestion(
        assignment.id,
        thirdQuestionId,
        undefined,
        adminContext,
      ),
      { statusCode: 422, code: "OVERRIDE_REASON_REQUIRED" },
    );
    const afterRemove = await removeAdminAssignmentQuestion(
      assignment.id,
      thirdQuestionId,
      "Remove the extra question",
      adminContext,
    );
    expect(afterRemove.questions.map((question) => question.id)).toEqual([
      secondQuestionId,
      firstQuestionId,
    ]);
    expect(afterRemove.questions.map((question) => question.order)).toEqual([
      1, 2,
    ]);
    expect(
      await prisma.auditLog.findFirst({
        where: {
          action: "ASSIGNMENT_QUESTION_OVERRIDE_REMOVED",
          entityId: thirdQuestionId,
        },
      }),
    ).not.toBeNull();

    // Admin question mutations still require super admin role.
    await expectAppError(
      addAdminAssignmentQuestion(
        assignment.id,
        {
          problemId: problemThree.id,
          points: 10,
          overrideReason: "Teacher cannot leverage admin path",
        },
        teacherContext,
      ),
      { statusCode: 403, code: "FORBIDDEN" },
    );
    await expectAppError(
      updateAdminAssignment(
        assignment.id,
        { title: "Teacher Admin Edit" },
        teacherContext,
      ),
      { statusCode: 403, code: "FORBIDDEN" },
    );
  });

  it("enforces unpublish and archive rules for super admins", async () => {
    const world = await setupTeachingWorld();
    const adminContext = teachingContext(world.admin.user.id, "SUPER_ADMIN");

    const problem = await createReadyProblem(
      world.lab.id,
      world.teacher.user.id,
      "Unpublish Problem",
    );
    const published = await createAdminAssignment(
      adminAssignmentCreateSchema.parse({
        title: "Assignment To Unpublish",
        description: "Verifies the unpublish override.",
        startAt: FUTURE_START.toISOString(),
        dueAt: FUTURE_DUE.toISOString(),
        labId: world.lab.id,
      }),
      adminContext,
    );
    await addAdminAssignmentQuestion(
      published.id,
      { problemId: problem.id, points: 10 },
      adminContext,
    );
    await publishAdminAssignment(published.id, {}, adminContext);

    const draft = await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.admin.user.id,
      title: "Draft Assignment",
      status: "DRAFT",
    });
    await expectAppError(
      unpublishAdminAssignment(
        draft.id,
        { overrideReason: "Draft cannot be unpublished" },
        adminContext,
      ),
      { statusCode: 409, code: "ASSIGNMENT_NOT_PUBLISHED" },
    );

    // Schema enforces a non-blank reason; the service also guards direct calls.
    await expectAppError(
      unpublishAdminAssignment(
        published.id,
        { overrideReason: "   " },
        adminContext,
      ),
      { statusCode: 422, code: "OVERRIDE_REASON_REQUIRED" },
    );

    const unpublished = await unpublishAdminAssignment(
      published.id,
      { overrideReason: "  Students need an extended deadline  " },
      adminContext,
    );
    expect(unpublished.status).toBe("DRAFT");
    expect(unpublished.publishedAt).toBeNull();
    expect(unpublished.isLocked).toBe(false);

    // Unpublishing does not silently revert published problems.
    const problemAfterUnpublish = await prisma.problem.findUniqueOrThrow({
      where: { id: problem.id },
    });
    expect(problemAfterUnpublish.status).toBe("PUBLISHED");

    const unpublishAudit = await prisma.auditLog.findFirst({
      where: {
        action: "ASSIGNMENT_OVERRIDE_UNPUBLISHED",
        entityId: published.id,
      },
    });
    expect(unpublishAudit?.metadata).toMatchObject({
      overrideReason: "Students need an extended deadline",
      beforeStatus: "PUBLISHED",
      afterStatus: "DRAFT",
    });

    // Once draft again, the admin can edit without an override reason and republish.
    const edited = await updateAdminAssignment(
      published.id,
      { title: "Edited After Unpublish" },
      adminContext,
    );
    expect(edited.title).toBe("Edited After Unpublish");
    const republished = await publishAdminAssignment(
      published.id,
      {},
      adminContext,
    );
    expect(republished.status).toBe("PUBLISHED");

    // Archiving a locked assignment does not require a reason, but records one when provided.
    const archivedNoReason = await archiveAdminAssignment(
      published.id,
      {},
      adminContext,
    );
    expect(archivedNoReason.status).toBe("ARCHIVED");
    expect(archivedNoReason.archivedAt).toBeInstanceOf(Date);
    const archiveAudit = await prisma.auditLog.findFirst({
      where: { action: "ASSIGNMENT_ARCHIVED", entityId: published.id },
    });
    expect(archiveAudit?.metadata).toMatchObject({
      beforeStatus: "PUBLISHED",
      afterStatus: "ARCHIVED",
      overrideReason: null,
    });

    const draftToArchive = await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.admin.user.id,
      title: "Draft To Archive",
      status: "DRAFT",
    });
    const archivedWithReason = await archiveAdminAssignment(
      draftToArchive.id,
      { overrideReason: "Superseded by newer lab exercise" },
      adminContext,
    );
    expect(archivedWithReason.status).toBe("ARCHIVED");
    const reasonAudit = await prisma.auditLog.findFirst({
      where: {
        action: "ASSIGNMENT_ARCHIVED",
        entityId: draftToArchive.id,
      },
    });
    expect(reasonAudit?.metadata).toMatchObject({
      overrideReason: "Superseded by newer lab exercise",
    });

    // Admin detail still exposes all stored questions and publish state.
    const detail = await getAdminAssignmentDetail(draftToArchive.id);
    expect(detail.status).toBe("ARCHIVED");
    expect(detail.lockReasons).toEqual(["Assignment is archived"]);
  });
});

describe("super admin problem status override flows", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("requires reasons when changing locked or in-use problem statuses", async () => {
    const world = await setupTeachingWorld();
    const adminContext = teachingContext(world.admin.user.id, "SUPER_ADMIN");

    // Admin publishing an unready problem is still blocked by readiness.
    const unready = await createAdminProblem(
      problemCreateSchema.parse({
        title: "Unready Admin Problem",
        description: "Missing test cases for publish readiness.",
        difficulty: "EASY",
        visibility: "LAB",
        labId: world.lab.id,
        templates: [{ language: "PYTHON", starterCode: "def solve():\n    pass" }],
        testCases: [
          { input: "1", expectedOutput: "1", isHidden: false },
        ],
      }),
      adminContext,
    );
    await expectAppError(
      setAdminProblemStatus(unready.id, { status: "PUBLISHED" }, adminContext),
      { statusCode: 422, code: "PROBLEM_NOT_READY" },
    );

    const ready = await createReadyProblem(
      world.lab.id,
      world.teacher.user.id,
      "Admin Status Problem",
    );
    const published = await setAdminProblemStatus(
      ready.id,
      { status: "PUBLISHED" },
      adminContext,
    );
    expect(published.status).toBe("PUBLISHED");
    expect(
      await prisma.auditLog.findFirst({
        where: { action: "PROBLEM_PUBLISHED", entityId: ready.id },
      }),
    ).not.toBeNull();

    // Reverting a published problem to draft requires an override reason.
    await expectAppError(
      setAdminProblemStatus(ready.id, { status: "DRAFT" }, adminContext),
      { statusCode: 422, code: "OVERRIDE_REASON_REQUIRED" },
    );
    const reverted = await setAdminProblemStatus(
      ready.id,
      {
        status: "DRAFT",
        overrideReason: "Needs revision before next cohort",
      },
      adminContext,
    );
    expect(reverted.status).toBe("DRAFT");
    const statusAudit = await prisma.auditLog.findFirst({
      where: {
        action: "PROBLEM_OVERRIDE_STATUS_CHANGED",
        entityId: ready.id,
      },
    });
    expect(statusAudit?.metadata).toMatchObject({
      overrideReason: "Needs revision before next cohort",
      beforeStatus: "PUBLISHED",
      afterStatus: "DRAFT",
    });

    // Unused draft problems can be archived without a reason.
    const unusedDraft = await createReadyProblem(
      world.lab.id,
      world.teacher.user.id,
      "Unused Draft Problem",
    );
    const archived = await setAdminProblemStatus(
      unusedDraft.id,
      { status: "ARCHIVED" },
      adminContext,
    );
    expect(archived.status).toBe("ARCHIVED");
    expect(
      await prisma.auditLog.findFirst({
        where: { action: "PROBLEM_ARCHIVED", entityId: unusedDraft.id },
      }),
    ).not.toBeNull();

    // A problem in use by an active assignment requires an override reason to archive.
    const usedProblem = await createReadyProblem(
      world.lab.id,
      world.teacher.user.id,
      "Used In Assignment Problem",
    );
    const assignment = await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Assignment Holding Used Problem",
      status: "PUBLISHED",
      questions: [{ problemId: usedProblem.id, points: 10, order: 1 }],
    });
    await expectAppError(
      setAdminProblemStatus(
        usedProblem.id,
        { status: "ARCHIVED" },
        adminContext,
      ),
      { statusCode: 422, code: "OVERRIDE_REASON_REQUIRED" },
    );
    const archivedUsed = await setAdminProblemStatus(
      usedProblem.id,
      {
        status: "ARCHIVED",
        overrideReason: "Retire problem despite active assignment",
      },
      adminContext,
    );
    expect(archivedUsed.status).toBe("ARCHIVED");
    const usedAudit = await prisma.auditLog.findFirst({
      where: {
        action: "PROBLEM_OVERRIDE_STATUS_CHANGED",
        entityId: usedProblem.id,
      },
    });
    expect(usedAudit?.metadata).toMatchObject({
      overrideReason: "Retire problem despite active assignment",
      beforeStatus: "DRAFT",
      afterStatus: "ARCHIVED",
    });
    expect(
      await prisma.assignment.count({ where: { id: assignment.id } }),
    ).toBe(1);
  });
});
