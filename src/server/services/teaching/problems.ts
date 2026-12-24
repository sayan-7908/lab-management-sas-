import { Prisma } from "@prisma/client";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@/server/api/errors";
import { prisma } from "@/server/db/prisma";
import { markLeaderboardDirty } from "@/server/services/leaderboards";
import {
  pageMeta,
  rethrowPrismaError,
} from "@/server/services/admin/shared";
import type {
  ProblemCreateInput,
  ProblemListQuery,
  ProblemStatusActionInput,
  ProblemUpdateInput,
  TeacherProblemCreateInput,
  TestCaseCreateInput,
  TestCaseReorderInput,
  TestCaseUpdateInput,
} from "@/lib/validations/teaching";
import {
  assertProblemLimits,
  auditTeachingAction,
  collectProblemReadinessIssues,
  generateUniqueProblemSlug,
  isSuperAdmin,
  problemDetailInclude,
  problemLockReasons,
  requireOverrideReason,
  requireTeacherLabScope,
  requireActiveLabForAssignments,
  type ProblemDetailRecord,
  type TeachingDbClient,
  type TeachingServiceContext,
} from "@/server/services/teaching/shared";

const TEMP_ORDER_BASE = 1_000_000;

const problemListInclude = {
  lab: { select: { id: true, code: true, name: true } },
  createdBy: { select: { id: true, name: true, email: true } },
  templates: { select: { language: true } },
  testCases: { select: { isHidden: true } },
  assignmentQuestions: {
    select: { assignment: { select: { status: true } } },
  },
} satisfies Prisma.ProblemInclude;

type ProblemListRecord = Prisma.ProblemGetPayload<{
  include: typeof problemListInclude;
}>;

function serializeProblemListItem(problem: ProblemListRecord) {
  const testCases = problem.testCases;
  const lockReasons = problemLockReasons({
    status: problem.status,
    assignmentQuestions: problem.assignmentQuestions,
  });
  return {
    id: problem.id,
    slug: problem.slug,
    title: problem.title,
    difficulty: problem.difficulty,
    visibility: problem.visibility,
    status: problem.status,
    labId: problem.labId,
    lab: problem.lab,
    createdById: problem.createdById,
    createdBy: problem.createdBy,
    timeLimitMs: problem.timeLimitMs,
    memoryLimitKb: problem.memoryLimitKb,
    createdAt: problem.createdAt,
    updatedAt: problem.updatedAt,
    languages: problem.templates.map((template) => template.language),
    templateCount: problem.templates.length,
    testCaseCount: testCases.length,
    visibleTestCount: testCases.filter((test) => !test.isHidden).length,
    hiddenTestCount: testCases.filter((test) => test.isHidden).length,
    assignmentCount: problem.assignmentQuestions.length,
    publishedAssignmentCount: problem.assignmentQuestions.filter(
      (question) => question.assignment.status === "PUBLISHED",
    ).length,
    lockReasons,
    isLocked: lockReasons.length > 0,
  };
}

export function serializeProblemDetail(problem: ProblemDetailRecord) {
  const lockReasons = problemLockReasons(problem);
  return {
    id: problem.id,
    slug: problem.slug,
    title: problem.title,
    description: problem.description,
    inputFormat: problem.inputFormat,
    outputFormat: problem.outputFormat,
    constraints: problem.constraints,
    difficulty: problem.difficulty,
    visibility: problem.visibility,
    status: problem.status,
    labId: problem.labId,
    lab: problem.lab,
    createdById: problem.createdById,
    createdBy: problem.createdBy,
    timeLimitMs: problem.timeLimitMs,
    memoryLimitKb: problem.memoryLimitKb,
    createdAt: problem.createdAt,
    updatedAt: problem.updatedAt,
    templates: problem.templates,
    testCases: problem.testCases,
    assignments: problem.assignmentQuestions.map((question) => ({
      questionId: question.id,
      assignmentId: question.assignmentId,
      title: question.assignment.title,
      status: question.assignment.status,
    })),
    lockReasons,
    isLocked: lockReasons.length > 0,
  };
}

function validateVisibilityAndLab(
  input: { visibility?: string; labId?: string | null },
  isAdmin: boolean,
): { visibility: "PUBLIC" | "LAB" | "ASSIGNMENT"; labId: string | null } {
  if (!isAdmin) {
    return { visibility: "LAB", labId: input.labId ?? null };
  }
  const visibility = (input.visibility ?? "LAB") as
    | "PUBLIC"
    | "LAB"
    | "ASSIGNMENT";
  if (visibility === "PUBLIC") {
    if (input.labId) {
      throw new ValidationError("Validation failed.", [
        { path: "labId", message: "Public problems cannot belong to a lab" },
      ]);
    }
    return { visibility, labId: null };
  }
  if (!input.labId) {
    throw new ValidationError("Validation failed.", [
      { path: "labId", message: "Choose a lab for this problem" },
    ]);
  }
  return { visibility, labId: input.labId };
}

function templateCreateData(
  templates: Array<{ language: string; starterCode: string }>,
) {
  return templates.map((template) => ({
    language: template.language as Prisma.ProblemTemplateCreateWithoutProblemInput["language"],
    starterCode: template.starterCode,
  }));
}

function testCaseCreateData(
  testCases: Array<{
    input: string;
    expectedOutput: string;
    explanation: string | null;
    isHidden: boolean;
  }>,
) {
  return testCases.map((testCase, index) => ({
    input: testCase.input,
    expectedOutput: testCase.expectedOutput,
    explanation: testCase.explanation ?? null,
    isHidden: testCase.isHidden,
    order: index + 1,
  }));
}

function problemSummaryForAudit(problem: {
  title: string;
  description: string;
  difficulty: string;
  visibility: string;
  status: string;
  labId: string | null;
  timeLimitMs: number;
  memoryLimitKb: number;
}) {
  return {
    title: problem.title,
    description: problem.description,
    difficulty: problem.difficulty,
    visibility: problem.visibility,
    status: problem.status,
    labId: problem.labId,
    timeLimitMs: problem.timeLimitMs,
    memoryLimitKb: problem.memoryLimitKb,
  };
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export async function listTeacherProblems(
  userId: string,
  query: ProblemListQuery,
) {
  const scope = await requireTeacherLabScope(userId);
  const where: Prisma.ProblemWhereInput = {
    labId: scope.lab.id,
    ...(query.status ? { status: query.status } : {}),
    ...(query.difficulty ? { difficulty: query.difficulty } : {}),
    ...(query.q
      ? {
          OR: [
            { title: { contains: query.q, mode: "insensitive" } },
            { slug: { contains: query.q, mode: "insensitive" } },
            { description: { contains: query.q, mode: "insensitive" } },
          ],
        }
      : {}),
  };
  const [items, total] = await Promise.all([
    prisma.problem.findMany({
      where,
      orderBy: [{ updatedAt: "desc" }, { title: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      include: problemListInclude,
    }),
    prisma.problem.count({ where }),
  ]);
  return {
    items: items.map(serializeProblemListItem),
    meta: pageMeta(query.page, query.pageSize, total),
  };
}

export async function listAdminProblems(query: ProblemListQuery) {
  const where: Prisma.ProblemWhereInput = {
    ...(query.status ? { status: query.status } : {}),
    ...(query.difficulty ? { difficulty: query.difficulty } : {}),
    ...(query.visibility ? { visibility: query.visibility } : {}),
    ...(query.labId ? { labId: query.labId } : {}),
    ...(query.q
      ? {
          OR: [
            { title: { contains: query.q, mode: "insensitive" } },
            { slug: { contains: query.q, mode: "insensitive" } },
            { description: { contains: query.q, mode: "insensitive" } },
          ],
        }
      : {}),
  };
  const [items, total] = await Promise.all([
    prisma.problem.findMany({
      where,
      orderBy: [{ updatedAt: "desc" }, { title: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      include: problemListInclude,
    }),
    prisma.problem.count({ where }),
  ]);
  return {
    items: items.map(serializeProblemListItem),
    meta: pageMeta(query.page, query.pageSize, total),
  };
}

export async function getTeacherProblemDetail(userId: string, id: string) {
  const scope = await requireTeacherLabScope(userId);
  const problem = await prisma.problem.findUnique({
    where: { id },
    include: problemDetailInclude,
  });
  if (!problem || problem.labId !== scope.lab.id) {
    throw new NotFoundError("Problem not found.");
  }
  return serializeProblemDetail(problem);
}

export async function getAdminProblemDetail(id: string) {
  const problem = await prisma.problem.findUnique({
    where: { id },
    include: problemDetailInclude,
  });
  if (!problem) throw new NotFoundError("Problem not found.");
  return serializeProblemDetail(problem);
}

// ---------------------------------------------------------------------------
// Problem mutations
// ---------------------------------------------------------------------------

export async function createTeacherProblem(
  userId: string,
  input: TeacherProblemCreateInput,
  context: TeachingServiceContext,
) {
  if (context.actorRole !== "TEACHER") {
    throw new ForbiddenError();
  }
  const scope = await requireTeacherLabScope(userId);
  requireActiveLabForAssignments(scope);
  assertProblemLimits(input.timeLimitMs, input.memoryLimitKb);

  try {
    const problem = await prisma.$transaction(async (tx) => {
      const slug = await generateUniqueProblemSlug(tx, input.title);
      const created = await tx.problem.create({
        data: {
          slug,
          title: input.title,
          description: input.description,
          inputFormat: input.inputFormat ?? null,
          outputFormat: input.outputFormat ?? null,
          constraints: input.constraints ?? null,
          difficulty: input.difficulty,
          visibility: "LAB",
          status: "DRAFT",
          labId: scope.lab.id,
          createdById: context.actorId,
          timeLimitMs: input.timeLimitMs,
          memoryLimitKb: input.memoryLimitKb,
          templates: {
            create: templateCreateData(input.templates),
          },
          testCases: {
            create: testCaseCreateData(input.testCases),
          },
        },
        include: problemDetailInclude,
      });
      await auditTeachingAction(
        context,
        {
          action: "PROBLEM_CREATED",
          entityType: "Problem",
          entityId: created.id,
          metadata: {
            labId: scope.lab.id,
            slug: created.slug,
            title: created.title,
            difficulty: created.difficulty,
            visibility: created.visibility,
            templateCount: created.templates.length,
            testCaseCount: created.testCases.length,
          },
        },
        tx,
      );
      return created;
    });
    return serializeProblemDetail(problem);
  } catch (error) {
    rethrowPrismaError(error);
  }
}

export async function createAdminProblem(
  input: ProblemCreateInput,
  context: TeachingServiceContext,
) {
  if (!isSuperAdmin(context)) throw new ForbiddenError();
  const scope = validateVisibilityAndLab(input, true);
  if (scope.labId) {
    const lab = await prisma.lab.findUnique({
      where: { id: scope.labId },
      select: { id: true },
    });
    if (!lab) {
      throw new ValidationError("Validation failed.", [
        { path: "labId", message: "Selected lab does not exist" },
      ]);
    }
  }
  assertProblemLimits(input.timeLimitMs, input.memoryLimitKb);

  try {
    const problem = await prisma.$transaction(async (tx) => {
      const slug = await generateUniqueProblemSlug(tx, input.title);
      const created = await tx.problem.create({
        data: {
          slug,
          title: input.title,
          description: input.description,
          inputFormat: input.inputFormat ?? null,
          outputFormat: input.outputFormat ?? null,
          constraints: input.constraints ?? null,
          difficulty: input.difficulty,
          visibility: scope.visibility,
          status: "DRAFT",
          labId: scope.labId,
          createdById: context.actorId,
          timeLimitMs: input.timeLimitMs,
          memoryLimitKb: input.memoryLimitKb,
          templates: { create: templateCreateData(input.templates) },
          testCases: { create: testCaseCreateData(input.testCases) },
        },
        include: problemDetailInclude,
      });
      await auditTeachingAction(
        context,
        {
          action: "PROBLEM_CREATED",
          entityType: "Problem",
          entityId: created.id,
          metadata: {
            labId: scope.labId,
            slug: created.slug,
            title: created.title,
            difficulty: created.difficulty,
            visibility: created.visibility,
            templateCount: created.templates.length,
            testCaseCount: created.testCases.length,
          },
        },
        tx,
      );
      return created;
    });
    return serializeProblemDetail(problem);
  } catch (error) {
    rethrowPrismaError(error);
  }
}

async function loadProblemForMutation(
  client: TeachingDbClient,
  id: string,
  labId?: string,
): Promise<ProblemDetailRecord> {
  const problem = await client.problem.findUnique({
    where: { id },
    include: problemDetailInclude,
  });
  if (!problem || (labId !== undefined && problem.labId !== labId)) {
    throw new NotFoundError("Problem not found.");
  }
  return problem;
}

function assertTeacherProblemEditable(problem: ProblemDetailRecord) {
  const lockReasons = problemLockReasons(problem);
  if (lockReasons.length > 0) {
    throw new ConflictError(
      `${lockReasons.join("; ")}. Only a super admin can override with a recorded reason.`,
      "PROBLEM_LOCKED",
    );
  }
}

async function updateProblemCore(
  problemId: string,
  input: ProblemUpdateInput,
  context: TeachingServiceContext,
  options: { teacherLabId?: string },
) {
  if (
    options.teacherLabId !== undefined &&
    input.overrideReason !== undefined
  ) {
    throw new ForbiddenError(
      "Only a super admin can override locked problem content.",
      "OVERRIDE_FORBIDDEN",
    );
  }
  if (input.timeLimitMs !== undefined || input.memoryLimitKb !== undefined) {
    assertProblemLimits(
      input.timeLimitMs ?? 2000,
      input.memoryLimitKb ?? 262144,
    );
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const before = await loadProblemForMutation(tx, problemId, options.teacherLabId);
      const lockReasons = problemLockReasons(before);
      if (options.teacherLabId !== undefined) {
        assertTeacherProblemEditable(before);
      }
      const isOverride = lockReasons.length > 0 || before.status !== "DRAFT";
      let overrideReason: string | null = null;
      if (options.teacherLabId === undefined && isOverride) {
        overrideReason = requireOverrideReason(
          input.overrideReason,
          "edit a locked problem",
        );
      }

      const updateData: Prisma.ProblemUpdateInput = {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.description !== undefined
          ? { description: input.description }
          : {}),
        ...(input.inputFormat !== undefined
          ? { inputFormat: input.inputFormat }
          : {}),
        ...(input.outputFormat !== undefined
          ? { outputFormat: input.outputFormat }
          : {}),
        ...(input.constraints !== undefined
          ? { constraints: input.constraints }
          : {}),
        ...(input.difficulty !== undefined
          ? { difficulty: input.difficulty }
          : {}),
        ...(input.timeLimitMs !== undefined
          ? { timeLimitMs: input.timeLimitMs }
          : {}),
        ...(input.memoryLimitKb !== undefined
          ? { memoryLimitKb: input.memoryLimitKb }
          : {}),
      };

      if (input.templates !== undefined) {
        await tx.problemTemplate.deleteMany({ where: { problemId } });
        if (input.templates.length > 0) {
          await tx.problemTemplate.createMany({
            data: templateCreateData(input.templates).map((template) => ({
              ...template,
              problemId,
            })),
          });
        }
      }

      await tx.problem.update({
        where: { id: problemId },
        data: updateData,
      });
      const after = await tx.problem.findUniqueOrThrow({
        where: { id: problemId },
        include: problemDetailInclude,
      });

      await auditTeachingAction(
        context,
        {
          action: isOverride ? "PROBLEM_OVERRIDE_UPDATED" : "PROBLEM_UPDATED",
          entityType: "Problem",
          entityId: problemId,
          metadata: {
            overrideReason,
            before: problemSummaryForAudit(before),
            after: problemSummaryForAudit(after),
            templateCountBefore: before.templates.length,
            templateCountAfter: after.templates.length,
          },
        },
        tx,
      );
      return after;
    });
    await markLeaderboardDirty();
    return serializeProblemDetail(result);
  } catch (error) {
    rethrowPrismaError(error);
  }
}

export async function updateTeacherProblem(
  userId: string,
  id: string,
  input: ProblemUpdateInput,
  context: TeachingServiceContext,
) {
  if (context.actorRole !== "TEACHER") throw new ForbiddenError();
  const scope = await requireTeacherLabScope(userId);
  requireActiveLabForAssignments(scope);
  return updateProblemCore(id, input, context, { teacherLabId: scope.lab.id });
}

export async function updateAdminProblem(
  id: string,
  input: ProblemUpdateInput,
  context: TeachingServiceContext,
) {
  if (!isSuperAdmin(context)) throw new ForbiddenError();
  return updateProblemCore(id, input, context, {});
}

async function deleteProblemCore(
  problemId: string,
  context: TeachingServiceContext,
  labId?: string,
) {
  try {
    await prisma.$transaction(async (tx) => {
      const problem = await loadProblemForMutation(tx, problemId, labId);
      if (problem.status !== "DRAFT") {
        throw new ConflictError(
          "Only draft problems can be deleted. Archive published or used problems instead.",
          "PROBLEM_LOCKED",
        );
      }
      if (problem.assignmentQuestions.length > 0) {
        throw new ConflictError(
          "This problem is used by an assignment. Remove it from assignments or archive it instead.",
          "PROBLEM_IN_USE",
        );
      }
      await tx.problem.delete({ where: { id: problemId } });
      await auditTeachingAction(
        context,
        {
          action: "PROBLEM_DELETED",
          entityType: "Problem",
          entityId: problemId,
          metadata: {
            labId: problem.labId,
            slug: problem.slug,
            title: problem.title,
          },
        },
        tx,
      );
    });
  } catch (error) {
    rethrowPrismaError(error);
  }
}

export async function deleteTeacherProblem(
  userId: string,
  id: string,
  context: TeachingServiceContext,
) {
  if (context.actorRole !== "TEACHER") throw new ForbiddenError();
  const scope = await requireTeacherLabScope(userId);
  requireActiveLabForAssignments(scope);
  await deleteProblemCore(id, context, scope.lab.id);
  return { id };
}

export async function deleteAdminProblem(
  id: string,
  context: TeachingServiceContext,
) {
  if (!isSuperAdmin(context)) throw new ForbiddenError();
  await deleteProblemCore(id, context);
  return { id };
}

async function setProblemStatusCore(
  problemId: string,
  input: ProblemStatusActionInput,
  context: TeachingServiceContext,
  options: { teacherLabId?: string },
) {
  const isTeacherPath = options.teacherLabId !== undefined;
  if (isTeacherPath && input.overrideReason !== undefined) {
    throw new ForbiddenError(
      "Only a super admin can override locked problem content.",
      "OVERRIDE_FORBIDDEN",
    );
  }
  try {
    const result = await prisma.$transaction(async (tx) => {
      const problem = await loadProblemForMutation(tx, problemId, options.teacherLabId);
      const lockReasons = problemLockReasons(problem);
      if (problem.status === input.status) return problem;

      if (isTeacherPath) {
        if (input.status === "DRAFT") {
          throw new ForbiddenError(
            "Published or archived problems can only be reverted by a super admin override.",
            "OVERRIDE_REQUIRED",
          );
        }
        if (problem.status === "ARCHIVED") {
          throw new ConflictError(
            "Archived problems cannot be changed.",
            "PROBLEM_ARCHIVED",
          );
        }
        if (input.status === "PUBLISHED") {
          const issues = collectProblemReadinessIssues(problem, "problem");
          if (issues.length > 0) {
            throw new ValidationError(
              "This problem is not ready to publish.",
              issues,
              "PROBLEM_NOT_READY",
            );
          }
        }
        if (input.status === "ARCHIVED") {
          const activeUsage = problem.assignmentQuestions.some((question) =>
            ["DRAFT", "PUBLISHED"].includes(question.assignment.status),
          );
          if (activeUsage) {
            throw new ConflictError(
              "Remove this problem from active assignments before archiving it.",
              "PROBLEM_IN_USE",
            );
          }
          if (lockReasons.includes("Problem is used in a published assignment")) {
            throw new ConflictError(
              "Problem is used in a published assignment. Only a super admin can override archiving it.",
              "PROBLEM_LOCKED",
            );
          }
        }
      } else {
        if (input.status === "PUBLISHED") {
          const issues = collectProblemReadinessIssues(problem, "problem");
          if (issues.length > 0) {
            throw new ValidationError(
              "This problem is not ready to publish.",
              issues,
              "PROBLEM_NOT_READY",
            );
          }
        }
      }

      const needsOverride = !isTeacherPath && lockReasons.length > 0;
      const overrideReason = needsOverride
        ? requireOverrideReason(input.overrideReason, "change a locked problem")
        : input.status === "ARCHIVED" &&
            problem.assignmentQuestions.some((question) =>
              ["DRAFT", "PUBLISHED"].includes(question.assignment.status),
            ) &&
            !isTeacherPath
          ? requireOverrideReason(
              input.overrideReason,
              "archive a problem used by an active assignment",
            )
          : null;

      const updated = await tx.problem.update({
        where: { id: problemId },
        data: { status: input.status },
        include: problemDetailInclude,
      });
      await auditTeachingAction(
        context,
        {
          action: overrideReason
            ? "PROBLEM_OVERRIDE_STATUS_CHANGED"
            : input.status === "PUBLISHED"
              ? "PROBLEM_PUBLISHED"
              : "PROBLEM_ARCHIVED",
          entityType: "Problem",
          entityId: problemId,
          metadata: {
            overrideReason,
            beforeStatus: problem.status,
            afterStatus: input.status,
          },
        },
        tx,
      );
      return updated;
    });
    return serializeProblemDetail(result);
  } catch (error) {
    rethrowPrismaError(error);
  }
}

export async function setTeacherProblemStatus(
  userId: string,
  id: string,
  input: ProblemStatusActionInput,
  context: TeachingServiceContext,
) {
  if (context.actorRole !== "TEACHER") throw new ForbiddenError();
  const scope = await requireTeacherLabScope(userId);
  requireActiveLabForAssignments(scope);
  return setProblemStatusCore(id, input, context, { teacherLabId: scope.lab.id });
}

export async function setAdminProblemStatus(
  id: string,
  input: ProblemStatusActionInput,
  context: TeachingServiceContext,
) {
  if (!isSuperAdmin(context)) throw new ForbiddenError();
  return setProblemStatusCore(id, input, context, {});
}

// ---------------------------------------------------------------------------
// Test cases
// ---------------------------------------------------------------------------

async function rewriteTestCaseOrders(
  tx: Prisma.TransactionClient,
  orderedIds: string[],
) {
  for (let index = 0; index < orderedIds.length; index += 1) {
    await tx.testCase.update({
      where: { id: orderedIds[index]! },
      data: { order: TEMP_ORDER_BASE + index + 1 },
    });
  }
  for (let index = 0; index < orderedIds.length; index += 1) {
    await tx.testCase.update({
      where: { id: orderedIds[index]! },
      data: { order: index + 1 },
    });
  }
}

async function loadTestCaseForProblem(
  client: TeachingDbClient,
  problemId: string,
  testCaseId: string,
) {
  const testCase = await client.testCase.findUnique({
    where: { id: testCaseId },
    select: { id: true, problemId: true },
  });
  if (!testCase || testCase.problemId !== problemId) {
    throw new NotFoundError("Test case not found.");
  }
  return testCase;
}

async function createTestCaseCore(
  problemId: string,
  input: TestCaseCreateInput,
  context: TeachingServiceContext,
  options: { teacherLabId?: string },
) {
  const isTeacherPath = options.teacherLabId !== undefined;
  if (isTeacherPath && input.overrideReason !== undefined) {
    throw new ForbiddenError(
      "Only a super admin can override locked problem content.",
      "OVERRIDE_FORBIDDEN",
    );
  }
  try {
    const result = await prisma.$transaction(async (tx) => {
      const problem = await loadProblemForMutation(tx, problemId, options.teacherLabId);
      const lockReasons = problemLockReasons(problem);
      if (isTeacherPath) {
        assertTeacherProblemEditable(problem);
      }
      const needsOverride = !isTeacherPath && lockReasons.length > 0;
      const overrideReason = needsOverride
        ? requireOverrideReason(input.overrideReason, "add test cases to a locked problem")
        : null;

      const existing = problem.testCases;
      const targetOrder = input.order ?? existing.length + 1;
      if (targetOrder < 1 || targetOrder > existing.length + 1) {
        throw new ValidationError("Validation failed.", [
          {
            path: "order",
            message: `Order must be between 1 and ${existing.length + 1}`,
          },
        ]);
      }

      let created;
      if (targetOrder === existing.length + 1) {
        created = await tx.testCase.create({
          data: {
            problemId,
            input: input.input,
            expectedOutput: input.expectedOutput,
            explanation: input.explanation ?? null,
            isHidden: input.isHidden,
            order: existing.length + 1,
          },
        });
      } else {
        created = await tx.testCase.create({
          data: {
            problemId,
            input: input.input,
            expectedOutput: input.expectedOutput,
            explanation: input.explanation ?? null,
            isHidden: input.isHidden,
            order: TEMP_ORDER_BASE + existing.length + 2,
          },
        });
        const orderedIds = existing.map((testCase) => testCase.id);
        orderedIds.splice(targetOrder - 1, 0, created.id);
        await rewriteTestCaseOrders(tx, orderedIds);
        created = await tx.testCase.findUniqueOrThrow({ where: { id: created.id } });
      }

      await auditTeachingAction(
        context,
        {
          action: overrideReason ? "TEST_CASE_OVERRIDE_CREATED" : "TEST_CASE_CREATED",
          entityType: "TestCase",
          entityId: created.id,
          metadata: {
            problemId,
            overrideReason,
            isHidden: created.isHidden,
            order: created.order,
          },
        },
        tx,
      );
      return created;
    });
    return result;
  } catch (error) {
    rethrowPrismaError(error);
  }
}

export async function createTeacherTestCase(
  userId: string,
  problemId: string,
  input: TestCaseCreateInput,
  context: TeachingServiceContext,
) {
  if (context.actorRole !== "TEACHER") throw new ForbiddenError();
  const scope = await requireTeacherLabScope(userId);
  requireActiveLabForAssignments(scope);
  return createTestCaseCore(problemId, input, context, {
    teacherLabId: scope.lab.id,
  });
}

export async function createAdminTestCase(
  problemId: string,
  input: TestCaseCreateInput,
  context: TeachingServiceContext,
) {
  if (!isSuperAdmin(context)) throw new ForbiddenError();
  return createTestCaseCore(problemId, input, context, {});
}

async function updateTestCaseCore(
  problemId: string,
  testCaseId: string,
  input: TestCaseUpdateInput,
  context: TeachingServiceContext,
  options: { teacherLabId?: string },
) {
  const isTeacherPath = options.teacherLabId !== undefined;
  if (isTeacherPath && input.overrideReason !== undefined) {
    throw new ForbiddenError(
      "Only a super admin can override locked problem content.",
      "OVERRIDE_FORBIDDEN",
    );
  }
  try {
    return await prisma.$transaction(async (tx) => {
      const problem = await loadProblemForMutation(tx, problemId, options.teacherLabId);
      const lockReasons = problemLockReasons(problem);
      if (isTeacherPath) assertTeacherProblemEditable(problem);
      const needsOverride = !isTeacherPath && lockReasons.length > 0;
      const overrideReason = needsOverride
        ? requireOverrideReason(input.overrideReason, "edit test cases on a locked problem")
        : null;

      await loadTestCaseForProblem(tx, problemId, testCaseId);
      const orderedIds = problem.testCases
        .map((testCase) => testCase.id)
        .filter((id) => id !== testCaseId);

      if (input.order !== undefined) {
        const nextOrder = Math.min(Math.max(input.order, 1), orderedIds.length + 1);
        orderedIds.splice(nextOrder - 1, 0, testCaseId);
      }
      const moveTo = input.order !== undefined ? orderedIds : null;

      const updated = await tx.testCase.update({
        where: { id: testCaseId },
        data: {
          ...(input.input !== undefined ? { input: input.input } : {}),
          ...(input.expectedOutput !== undefined
            ? { expectedOutput: input.expectedOutput }
            : {}),
          ...(input.explanation !== undefined
            ? { explanation: input.explanation }
            : {}),
          ...(input.isHidden !== undefined ? { isHidden: input.isHidden } : {}),
        },
      });
      if (moveTo) {
        await rewriteTestCaseOrders(tx, moveTo);
      }
      const finalCase = await tx.testCase.findUniqueOrThrow({
        where: { id: updated.id },
      });
      await auditTeachingAction(
        context,
        {
          action: overrideReason ? "TEST_CASE_OVERRIDE_UPDATED" : "TEST_CASE_UPDATED",
          entityType: "TestCase",
          entityId: testCaseId,
          metadata: {
            problemId,
            overrideReason,
            isHidden: finalCase.isHidden,
            order: finalCase.order,
          },
        },
        tx,
      );
      return finalCase;
    });
  } catch (error) {
    rethrowPrismaError(error);
  }
}

export async function updateTeacherTestCase(
  userId: string,
  problemId: string,
  testCaseId: string,
  input: TestCaseUpdateInput,
  context: TeachingServiceContext,
) {
  if (context.actorRole !== "TEACHER") throw new ForbiddenError();
  const scope = await requireTeacherLabScope(userId);
  requireActiveLabForAssignments(scope);
  return updateTestCaseCore(problemId, testCaseId, input, context, {
    teacherLabId: scope.lab.id,
  });
}

export async function updateAdminTestCase(
  problemId: string,
  testCaseId: string,
  input: TestCaseUpdateInput,
  context: TeachingServiceContext,
) {
  if (!isSuperAdmin(context)) throw new ForbiddenError();
  return updateTestCaseCore(problemId, testCaseId, input, context, {});
}

async function deleteTestCaseCore(
  problemId: string,
  testCaseId: string,
  overrideReasonInput: string | undefined,
  context: TeachingServiceContext,
  options: { teacherLabId?: string },
) {
  const isTeacherPath = options.teacherLabId !== undefined;
  if (isTeacherPath && overrideReasonInput !== undefined) {
    throw new ForbiddenError(
      "Only a super admin can override locked problem content.",
      "OVERRIDE_FORBIDDEN",
    );
  }
  try {
    await prisma.$transaction(async (tx) => {
      const problem = await loadProblemForMutation(tx, problemId, options.teacherLabId);
      const lockReasons = problemLockReasons(problem);
      if (isTeacherPath) assertTeacherProblemEditable(problem);
      const needsOverride = !isTeacherPath && lockReasons.length > 0;
      const overrideReason = needsOverride
        ? requireOverrideReason(overrideReasonInput, "delete test cases from a locked problem")
        : null;

      await loadTestCaseForProblem(tx, problemId, testCaseId);
      await tx.testCase.delete({ where: { id: testCaseId } });
      const remaining = await tx.testCase.findMany({
        where: { problemId },
        orderBy: { order: "asc" },
        select: { id: true },
      });
      await rewriteTestCaseOrders(
        tx,
        remaining.map((testCase) => testCase.id),
      );
      await auditTeachingAction(
        context,
        {
          action: overrideReason ? "TEST_CASE_OVERRIDE_DELETED" : "TEST_CASE_DELETED",
          entityType: "TestCase",
          entityId: testCaseId,
          metadata: { problemId, overrideReason },
        },
        tx,
      );
    });
    return { id: testCaseId };
  } catch (error) {
    rethrowPrismaError(error);
  }
}

export async function deleteTeacherTestCase(
  userId: string,
  problemId: string,
  testCaseId: string,
  context: TeachingServiceContext,
) {
  if (context.actorRole !== "TEACHER") throw new ForbiddenError();
  const scope = await requireTeacherLabScope(userId);
  requireActiveLabForAssignments(scope);
  return deleteTestCaseCore(problemId, testCaseId, undefined, context, {
    teacherLabId: scope.lab.id,
  });
}

export async function deleteAdminTestCase(
  problemId: string,
  testCaseId: string,
  overrideReasonInput: string | undefined,
  context: TeachingServiceContext,
) {
  if (!isSuperAdmin(context)) throw new ForbiddenError();
  return deleteTestCaseCore(problemId, testCaseId, overrideReasonInput, context, {});
}

async function reorderTestCasesCore(
  problemId: string,
  input: TestCaseReorderInput,
  context: TeachingServiceContext,
  options: { teacherLabId?: string },
) {
  const isTeacherPath = options.teacherLabId !== undefined;
  if (isTeacherPath && input.overrideReason !== undefined) {
    throw new ForbiddenError(
      "Only a super admin can override locked problem content.",
      "OVERRIDE_FORBIDDEN",
    );
  }
  try {
    await prisma.$transaction(async (tx) => {
      const problem = await loadProblemForMutation(tx, problemId, options.teacherLabId);
      const lockReasons = problemLockReasons(problem);
      if (isTeacherPath) assertTeacherProblemEditable(problem);
      const needsOverride = !isTeacherPath && lockReasons.length > 0;
      const overrideReason = needsOverride
        ? requireOverrideReason(input.overrideReason, "reorder test cases on a locked problem")
        : null;

      const existingIds = problem.testCases.map((testCase) => testCase.id);
      const uniqueInput = new Set(input.testCaseIds);
      if (
        input.testCaseIds.length !== existingIds.length ||
        uniqueInput.size !== existingIds.length ||
        existingIds.some((id) => !uniqueInput.has(id))
      ) {
        throw new ValidationError("Validation failed.", [
          {
            path: "testCaseIds",
            message: "Provide every test case of this problem exactly once.",
          },
        ]);
      }
      await rewriteTestCaseOrders(tx, input.testCaseIds);
      await auditTeachingAction(
        context,
        {
          action: overrideReason ? "TEST_CASES_OVERRIDE_REORDERED" : "TEST_CASES_REORDERED",
          entityType: "Problem",
          entityId: problemId,
          metadata: { problemId, overrideReason, order: input.testCaseIds },
        },
        tx,
      );
    });
    return getAdminProblemDetailById(problemId);
  } catch (error) {
    rethrowPrismaError(error);
  }
}

async function getAdminProblemDetailById(id: string) {
  const problem = await prisma.problem.findUniqueOrThrow({
    where: { id },
    include: problemDetailInclude,
  });
  return serializeProblemDetail(problem);
}

export async function reorderTeacherTestCases(
  userId: string,
  problemId: string,
  input: TestCaseReorderInput,
  context: TeachingServiceContext,
) {
  if (context.actorRole !== "TEACHER") throw new ForbiddenError();
  const scope = await requireTeacherLabScope(userId);
  requireActiveLabForAssignments(scope);
  await reorderTestCasesCore(problemId, input, context, {
    teacherLabId: scope.lab.id,
  });
  return getTeacherProblemDetail(userId, problemId);
}

export async function reorderAdminTestCases(
  problemId: string,
  input: TestCaseReorderInput,
  context: TeachingServiceContext,
) {
  if (!isSuperAdmin(context)) throw new ForbiddenError();
  await reorderTestCasesCore(problemId, input, context, {});
  return getAdminProblemDetail(problemId);
}
