import { Prisma } from "@prisma/client";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@/server/api/errors";
import { prisma } from "@/server/db/prisma";
import {
  recalculateAssignmentGradesForAssignmentTx,
} from "@/server/services/grading/engine";
import { markLeaderboardDirty } from "@/server/services/leaderboards";
import {
  pageMeta,
  rethrowPrismaError,
} from "@/server/services/admin/shared";
import type {
  AdminAssignmentCreateInput,
  AssignmentActionInput,
  AssignmentListQuery,
  AssignmentQuestionAddInput,
  AssignmentQuestionReorderInput,
  AssignmentQuestionUpdateInput,
  AssignmentUnpublishInput,
  AssignmentUpdateInput,
  TeacherAssignmentCreateInput,
} from "@/lib/validations/teaching";
import {
  auditTeachingAction,
  collectProblemReadinessIssues,
  isSuperAdmin,
  requireActiveLabForAssignments,
  requireOverrideReason,
  requireTeacherLabScope,
  type TeachingDbClient,
  type TeachingServiceContext,
  type ValidationIssue,
} from "@/server/services/teaching/shared";

const TEMP_ORDER_BASE = 1_000_000;

const assignmentListInclude = {
  lab: { select: { id: true, code: true, name: true, status: true } },
  createdBy: { select: { id: true, name: true, email: true } },
  course: { select: { id: true, code: true, name: true } },
  batches: {
    orderBy: { batch: { code: "asc" as const } },
    include: {
      batch: {
        select: {
          id: true,
          code: true,
          name: true,
          department: { select: { id: true, code: true, name: true } },
        },
      },
    },
  },
  questions: {
    select: {
      id: true,
      points: true,
      problemId: true,
      problem: {
        select: { id: true, title: true, difficulty: true, status: true },
      },
    },
  },
} satisfies Prisma.AssignmentInclude;

type AssignmentListRecord = Prisma.AssignmentGetPayload<{
  include: typeof assignmentListInclude;
}>;

const assignmentDetailInclude = {
  lab: { select: { id: true, code: true, name: true, status: true } },
  createdBy: { select: { id: true, name: true, email: true } },
  course: { select: { id: true, code: true, name: true } },
  batches: {
    orderBy: { batch: { code: "asc" as const } },
    include: {
      batch: {
        select: {
          id: true,
          code: true,
          name: true,
          department: { select: { id: true, code: true, name: true } },
        },
      },
    },
  },
  questions: {
    orderBy: { order: "asc" as const },
    include: {
      problem: {
        include: {
          lab: { select: { id: true, code: true, name: true } },
          createdBy: { select: { id: true, name: true, email: true } },
          templates: { orderBy: { language: "asc" as const } },
          testCases: { orderBy: { order: "asc" as const } },
        },
      },
    },
  },
} satisfies Prisma.AssignmentInclude;

type AssignmentDetailRecord = Prisma.AssignmentGetPayload<{
  include: typeof assignmentDetailInclude;
}>;

function assignmentSummaryForAudit(assignment: {
  title: string;
  description: string;
  instructions: string | null;
  status: string;
  labId: string;
  courseId: string | null;
  startAt: Date;
  dueAt: Date;
  allowLateSubmission: boolean;
  latePenaltyPercent: number;
}) {
  return {
    title: assignment.title,
    description: assignment.description,
    instructions: assignment.instructions,
    status: assignment.status,
    labId: assignment.labId,
    courseId: assignment.courseId,
    startAt: assignment.startAt,
    dueAt: assignment.dueAt,
    allowLateSubmission: assignment.allowLateSubmission,
    latePenaltyPercent: assignment.latePenaltyPercent,
  };
}

export function serializeAssignmentListItem(assignment: AssignmentListRecord) {
  return {
    id: assignment.id,
    labId: assignment.labId,
    lab: assignment.lab,
    createdById: assignment.createdById,
    createdBy: assignment.createdBy,
    courseId: assignment.courseId,
    course: assignment.course,
    title: assignment.title,
    description: assignment.description,
    status: assignment.status,
    startAt: assignment.startAt,
    dueAt: assignment.dueAt,
    allowLateSubmission: assignment.allowLateSubmission,
    latePenaltyPercent: assignment.latePenaltyPercent,
    publishedAt: assignment.publishedAt,
    archivedAt: assignment.archivedAt,
    createdAt: assignment.createdAt,
    updatedAt: assignment.updatedAt,
    batches: assignment.batches.map((entry) => ({
      id: entry.id,
      batchId: entry.batchId,
      batch: entry.batch,
    })),
    batchCount: assignment.batches.length,
    questionCount: assignment.questions.length,
    totalPoints: assignment.questions.reduce(
      (sum, question) => sum + question.points,
      0,
    ),
    questions: assignment.questions.map((question) => ({
      id: question.id,
      points: question.points,
      problemId: question.problemId,
      problem: question.problem,
    })),
  };
}

export function collectAssignmentPublishIssues(
  assignment: AssignmentDetailRecord,
  now: Date = new Date(),
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (assignment.dueAt.getTime() <= assignment.startAt.getTime()) {
    issues.push({
      path: "dueAt",
      message: "Deadline must be after the start time.",
    });
  }
  if (assignment.dueAt.getTime() <= now.getTime()) {
    issues.push({
      path: "dueAt",
      message: "Deadline must be in the future before publishing.",
    });
  }
  if (assignment.questions.length === 0) {
    issues.push({
      path: "questions",
      message: "Add at least one question before publishing.",
    });
  }
  for (const question of assignment.questions) {
    const prefix = `questions.${question.id}`;
    if (question.points <= 0) {
      issues.push({
        path: `${prefix}.points`,
        message: "Points must be greater than zero.",
      });
    }
    if (question.problem.status === "ARCHIVED") {
      issues.push({
        path: `${prefix}.status`,
        message: "Archived problems cannot be published in an assignment.",
      });
    }
    if (question.problem.labId !== assignment.labId) {
      issues.push({
        path: `${prefix}.problemId`,
        message: "Question problem must belong to the assignment's lab.",
      });
    }
    issues.push(
      ...collectProblemReadinessIssues(question.problem, prefix),
    );
  }
  return issues;
}

export function serializeAssignmentDetail(assignment: AssignmentDetailRecord) {
  const isLocked = assignment.status !== "DRAFT";
  return {
    id: assignment.id,
    labId: assignment.labId,
    lab: assignment.lab,
    createdById: assignment.createdById,
    createdBy: assignment.createdBy,
    courseId: assignment.courseId,
    course: assignment.course,
    title: assignment.title,
    description: assignment.description,
    instructions: assignment.instructions,
    status: assignment.status,
    startAt: assignment.startAt,
    dueAt: assignment.dueAt,
    allowLateSubmission: assignment.allowLateSubmission,
    latePenaltyPercent: assignment.latePenaltyPercent,
    publishedAt: assignment.publishedAt,
    archivedAt: assignment.archivedAt,
    createdAt: assignment.createdAt,
    updatedAt: assignment.updatedAt,
    batches: assignment.batches.map((entry) => ({
      id: entry.id,
      batchId: entry.batchId,
      batch: entry.batch,
    })),
    batchCount: assignment.batches.length,
    questionCount: assignment.questions.length,
    totalPoints: assignment.questions.reduce(
      (sum, question) => sum + question.points,
      0,
    ),
    questions: assignment.questions.map((question) => ({
      id: question.id,
      assignmentId: question.assignmentId,
      problemId: question.problemId,
      order: question.order,
      points: question.points,
      problem: {
        id: question.problem.id,
        slug: question.problem.slug,
        title: question.problem.title,
        description: question.problem.description,
        inputFormat: question.problem.inputFormat,
        outputFormat: question.problem.outputFormat,
        constraints: question.problem.constraints,
        difficulty: question.problem.difficulty,
        visibility: question.problem.visibility,
        status: question.problem.status,
        labId: question.problem.labId,
        lab: question.problem.lab,
        createdById: question.problem.createdById,
        createdBy: question.problem.createdBy,
        timeLimitMs: question.problem.timeLimitMs,
        memoryLimitKb: question.problem.memoryLimitKb,
        templates: question.problem.templates,
        testCases: question.problem.testCases,
      },
    })),
    publishIssues:
      assignment.status === "DRAFT"
        ? collectAssignmentPublishIssues(assignment)
        : [],
    isLocked,
    lockReasons: isLocked
      ? [
          assignment.status === "PUBLISHED"
            ? "Assignment is published"
            : "Assignment is archived",
        ]
      : [],
  };
}

async function loadAssignmentDetail(
  client: TeachingDbClient,
  id: string,
): Promise<AssignmentDetailRecord> {
  const assignment = await client.assignment.findUnique({
    where: { id },
    include: assignmentDetailInclude,
  });
  if (!assignment) throw new NotFoundError("Assignment not found.");
  return assignment;
}

function mergedTimeline(
  before: { startAt: Date; dueAt: Date },
  input: { startAt?: string; dueAt?: string },
) {
  const startAt = input.startAt ? new Date(input.startAt) : before.startAt;
  const dueAt = input.dueAt ? new Date(input.dueAt) : before.dueAt;
  if (
    Number.isNaN(startAt.getTime()) ||
    Number.isNaN(dueAt.getTime()) ||
    dueAt.getTime() <= startAt.getTime()
  ) {
    throw new ValidationError("Validation failed.", [
      { path: "dueAt", message: "Deadline must be after the start time." },
    ]);
  }
  return { startAt, dueAt };
}

async function validateCourseExists(
  client: TeachingDbClient,
  courseId: string | null | undefined,
) {
  if (!courseId) return;
  const course = await client.course.findUnique({
    where: { id: courseId },
    select: { id: true },
  });
  if (!course) {
    throw new ValidationError("Validation failed.", [
      { path: "courseId", message: "Selected course does not exist." },
    ]);
  }
}

async function validateBatchesForLab(
  client: TeachingDbClient,
  labId: string,
  batchIds: string[],
) {
  if (batchIds.length === 0) return;
  const rows = await client.labBatch.findMany({
    where: { labId, batchId: { in: batchIds } },
    select: { batchId: true },
  });
  const allowed = new Set(rows.map((row) => row.batchId));
  const invalid = batchIds.filter((id) => !allowed.has(id));
  if (invalid.length > 0) {
    throw new ValidationError("Validation failed.", [
      {
        path: "batchIds",
        message: "All targeted batches must be linked to this lab.",
      },
    ]);
  }
}

async function assertLabUsableForAssignments(
  client: TeachingDbClient,
  labId: string,
) {
  const lab = await client.lab.findUnique({
    where: { id: labId },
    select: { id: true, status: true },
  });
  if (!lab) {
    throw new ValidationError("Validation failed.", [
      { path: "labId", message: "Selected lab does not exist." },
    ]);
  }
  if (lab.status !== "ACTIVE") {
    throw new ConflictError(
      "Assignments can only be created for an active lab.",
      "LAB_NOT_ACTIVE",
    );
  }
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export async function listTeacherAssignments(
  userId: string,
  query: AssignmentListQuery,
) {
  const scope = await requireTeacherLabScope(userId);
  const where: Prisma.AssignmentWhereInput = {
    labId: scope.lab.id,
    ...(query.status ? { status: query.status } : {}),
    ...(query.q
      ? {
          OR: [
            { title: { contains: query.q, mode: "insensitive" } },
            { description: { contains: query.q, mode: "insensitive" } },
          ],
        }
      : {}),
  };
  const [items, total] = await Promise.all([
    prisma.assignment.findMany({
      where,
      orderBy: [{ dueAt: "desc" }, { createdAt: "desc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      include: assignmentListInclude,
    }),
    prisma.assignment.count({ where }),
  ]);
  return {
    items: items.map(serializeAssignmentListItem),
    meta: pageMeta(query.page, query.pageSize, total),
  };
}

export async function listAdminAssignments(query: AssignmentListQuery) {
  const where: Prisma.AssignmentWhereInput = {
    ...(query.labId ? { labId: query.labId } : {}),
    ...(query.status ? { status: query.status } : {}),
    ...(query.q
      ? {
          OR: [
            { title: { contains: query.q, mode: "insensitive" } },
            { description: { contains: query.q, mode: "insensitive" } },
          ],
        }
      : {}),
  };
  const [items, total] = await Promise.all([
    prisma.assignment.findMany({
      where,
      orderBy: [{ dueAt: "desc" }, { createdAt: "desc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      include: assignmentListInclude,
    }),
    prisma.assignment.count({ where }),
  ]);
  return {
    items: items.map(serializeAssignmentListItem),
    meta: pageMeta(query.page, query.pageSize, total),
  };
}

export async function getTeacherAssignmentDetail(userId: string, id: string) {
  const scope = await requireTeacherLabScope(userId);
  const assignment = await loadAssignmentDetail(prisma, id);
  if (assignment.labId !== scope.lab.id) {
    throw new NotFoundError("Assignment not found.");
  }
  return serializeAssignmentDetail(assignment);
}

export async function getAdminAssignmentDetail(id: string) {
  const assignment = await loadAssignmentDetail(prisma, id);
  return serializeAssignmentDetail(assignment);
}

// ---------------------------------------------------------------------------
// Assignment CRUD and lifecycle
// ---------------------------------------------------------------------------

export async function createTeacherAssignment(
  userId: string,
  input: TeacherAssignmentCreateInput,
  context: TeachingServiceContext,
) {
  if (context.actorRole !== "TEACHER") throw new ForbiddenError();
  const scope = await requireTeacherLabScope(userId);
  requireActiveLabForAssignments(scope);
  await assertLabUsableForAssignments(prisma, scope.lab.id);
  const startAt = new Date(input.startAt);
  const dueAt = new Date(input.dueAt);
  if (dueAt.getTime() <= startAt.getTime()) {
    throw new ValidationError("Validation failed.", [
      { path: "dueAt", message: "Deadline must be after the start time." },
    ]);
  }
  await validateCourseExists(prisma, input.courseId);
  await validateBatchesForLab(prisma, scope.lab.id, input.batchIds);

  try {
    const assignment = await prisma.$transaction(async (tx) => {
      const created = await tx.assignment.create({
        data: {
          labId: scope.lab.id,
          createdById: context.actorId,
          courseId: input.courseId ?? null,
          title: input.title,
          description: input.description,
          instructions: input.instructions ?? null,
          startAt,
          dueAt,
          status: "DRAFT",
          allowLateSubmission: input.allowLateSubmission,
          latePenaltyPercent: input.latePenaltyPercent,
          batches:
            input.batchIds.length > 0
              ? {
                  create: input.batchIds.map((batchId) => ({ batchId })),
                }
              : undefined,
        },
      });
      await auditTeachingAction(
        context,
        {
          action: "ASSIGNMENT_CREATED",
          entityType: "Assignment",
          entityId: created.id,
          metadata: {
            labId: scope.lab.id,
            title: created.title,
            status: created.status,
            batchIds: input.batchIds,
            startAt: created.startAt,
            dueAt: created.dueAt,
          },
        },
        tx,
      );
      return created;
    });
    return getTeacherAssignmentDetail(userId, assignment.id);
  } catch (error) {
    rethrowPrismaError(error);
  }
}

export async function createAdminAssignment(
  input: AdminAssignmentCreateInput,
  context: TeachingServiceContext,
) {
  if (!isSuperAdmin(context)) throw new ForbiddenError();
  await assertLabUsableForAssignments(prisma, input.labId);
  const startAt = new Date(input.startAt);
  const dueAt = new Date(input.dueAt);
  if (dueAt.getTime() <= startAt.getTime()) {
    throw new ValidationError("Validation failed.", [
      { path: "dueAt", message: "Deadline must be after the start time." },
    ]);
  }
  await validateCourseExists(prisma, input.courseId);
  await validateBatchesForLab(prisma, input.labId, input.batchIds);

  try {
    const assignment = await prisma.$transaction(async (tx) => {
      const created = await tx.assignment.create({
        data: {
          labId: input.labId,
          createdById: context.actorId,
          courseId: input.courseId ?? null,
          title: input.title,
          description: input.description,
          instructions: input.instructions ?? null,
          startAt,
          dueAt,
          status: "DRAFT",
          allowLateSubmission: input.allowLateSubmission,
          latePenaltyPercent: input.latePenaltyPercent,
          batches:
            input.batchIds.length > 0
              ? {
                  create: input.batchIds.map((batchId) => ({ batchId })),
                }
              : undefined,
        },
      });
      await auditTeachingAction(
        context,
        {
          action: "ASSIGNMENT_CREATED",
          entityType: "Assignment",
          entityId: created.id,
          metadata: {
            labId: created.labId,
            title: created.title,
            status: created.status,
            batchIds: input.batchIds,
            startAt: created.startAt,
            dueAt: created.dueAt,
          },
        },
        tx,
      );
      return created;
    });
    return getAdminAssignmentDetail(assignment.id);
  } catch (error) {
    rethrowPrismaError(error);
  }
}

async function updateAssignmentCore(
  assignmentId: string,
  input: AssignmentUpdateInput,
  context: TeachingServiceContext,
  options: { teacherLabId?: string },
) {
  const isTeacherPath = options.teacherLabId !== undefined;
  if (isTeacherPath && input.overrideReason !== undefined) {
    throw new ForbiddenError(
      "Only a super admin can override a published or archived assignment.",
      "OVERRIDE_FORBIDDEN",
    );
  }
  try {
    await prisma.$transaction(async (tx) => {
      const assignment = await loadAssignmentDetail(tx, assignmentId);
      if (
        options.teacherLabId !== undefined &&
        assignment.labId !== options.teacherLabId
      ) {
        throw new NotFoundError("Assignment not found.");
      }
      const isOverride = assignment.status !== "DRAFT";
      if (isTeacherPath && isOverride) {
        throw new ConflictError(
          "Published or archived assignments are locked. Only a super admin can override with a recorded reason.",
          "ASSIGNMENT_LOCKED",
        );
      }
      let overrideReason: string | null = null;
      if (!isTeacherPath && isOverride) {
        overrideReason = requireOverrideReason(
          input.overrideReason,
          "edit a published or archived assignment",
        );
      }
      const timeline = mergedTimeline(assignment, input);
      if (input.courseId !== undefined) {
        await validateCourseExists(tx, input.courseId);
      }
      if (input.batchIds !== undefined) {
        await validateBatchesForLab(tx, assignment.labId, input.batchIds);
      }

      if (input.batchIds !== undefined) {
        await tx.assignmentBatch.deleteMany({ where: { assignmentId } });
        if (input.batchIds.length > 0) {
          await tx.assignmentBatch.createMany({
            data: input.batchIds.map((batchId) => ({
              assignmentId,
              batchId,
            })),
          });
        }
      }
      const updated = await tx.assignment.update({
        where: { id: assignmentId },
        data: {
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.description !== undefined
            ? { description: input.description }
            : {}),
          ...(input.instructions !== undefined
            ? { instructions: input.instructions }
            : {}),
          ...(input.courseId !== undefined ? { courseId: input.courseId } : {}),
          ...(input.startAt !== undefined ? { startAt: timeline.startAt } : {}),
          ...(input.dueAt !== undefined ? { dueAt: timeline.dueAt } : {}),
          ...(input.allowLateSubmission !== undefined
            ? { allowLateSubmission: input.allowLateSubmission }
            : {}),
          ...(input.latePenaltyPercent !== undefined
            ? { latePenaltyPercent: input.latePenaltyPercent }
            : {}),
        },
      });
      const scoringPolicyChanged =
        updated.dueAt.getTime() !== assignment.dueAt.getTime() ||
        updated.allowLateSubmission !== assignment.allowLateSubmission ||
        updated.latePenaltyPercent !== assignment.latePenaltyPercent;
      let recalculatedGrades = 0;
      if (scoringPolicyChanged) {
        const results = await recalculateAssignmentGradesForAssignmentTx(
          tx,
          assignmentId,
        );
        recalculatedGrades = results.filter(
          (entry) => !entry.skippedFinalized && entry.changed,
        ).length;
      }
      await auditTeachingAction(
        context,
        {
          action: isOverride
            ? "ASSIGNMENT_OVERRIDE_UPDATED"
            : "ASSIGNMENT_UPDATED",
          entityType: "Assignment",
          entityId: assignmentId,
          metadata: {
            overrideReason,
            before: assignmentSummaryForAudit(assignment),
            after: assignmentSummaryForAudit(updated),
            batchIdsBefore: assignment.batches.map((entry) => entry.batchId),
            batchIdsAfter:
              input.batchIds ??
              assignment.batches.map((entry) => entry.batchId),
            recalculatedGrades,
          },
        },
        tx,
      );
    });
  } catch (error) {
    rethrowPrismaError(error);
  }
  await markLeaderboardDirty();
}

export async function updateTeacherAssignment(
  userId: string,
  id: string,
  input: AssignmentUpdateInput,
  context: TeachingServiceContext,
) {
  if (context.actorRole !== "TEACHER") throw new ForbiddenError();
  const scope = await requireTeacherLabScope(userId);
  requireActiveLabForAssignments(scope);
  await updateAssignmentCore(id, input, context, {
    teacherLabId: scope.lab.id,
  });
  return getTeacherAssignmentDetail(userId, id);
}

export async function updateAdminAssignment(
  id: string,
  input: AssignmentUpdateInput,
  context: TeachingServiceContext,
) {
  if (!isSuperAdmin(context)) throw new ForbiddenError();
  await updateAssignmentCore(id, input, context, {});
  return getAdminAssignmentDetail(id);
}

async function publishAssignmentCore(
  assignmentId: string,
  context: TeachingServiceContext,
  options: { teacherLabId?: string },
) {
  try {
    await prisma.$transaction(async (tx) => {
      const assignment = await loadAssignmentDetail(tx, assignmentId);
      if (
        options.teacherLabId !== undefined &&
        assignment.labId !== options.teacherLabId
      ) {
        throw new NotFoundError("Assignment not found.");
      }
      if (assignment.status !== "DRAFT") {
        throw new ConflictError(
          "Only draft assignments can be published.",
          "ASSIGNMENT_NOT_DRAFT",
        );
      }
      const issues = collectAssignmentPublishIssues(assignment);
      if (issues.length > 0) {
        throw new ValidationError(
          "This assignment is not ready to publish.",
          issues,
          "ASSIGNMENT_NOT_READY",
        );
      }
      const now = new Date();
      await tx.assignment.update({
        where: { id: assignmentId },
        data: { status: "PUBLISHED", publishedAt: now },
      });
      const problemIds = assignment.questions.map(
        (question) => question.problemId,
      );
      if (problemIds.length > 0) {
        await tx.problem.updateMany({
          where: { id: { in: problemIds }, status: "DRAFT" },
          data: { status: "PUBLISHED" },
        });
      }
      await auditTeachingAction(
        context,
        {
          action: "ASSIGNMENT_PUBLISHED",
          entityType: "Assignment",
          entityId: assignmentId,
          metadata: {
            labId: assignment.labId,
            title: assignment.title,
            publishedAt: now,
            questionIds: assignment.questions.map((question) => question.id),
            problemIds,
            batchIds: assignment.batches.map((entry) => entry.batchId),
          },
        },
        tx,
      );
    });
  } catch (error) {
    rethrowPrismaError(error);
  }
  await markLeaderboardDirty();
}

export async function publishTeacherAssignment(
  userId: string,
  id: string,
  context: TeachingServiceContext,
) {
  if (context.actorRole !== "TEACHER") throw new ForbiddenError();
  const scope = await requireTeacherLabScope(userId);
  requireActiveLabForAssignments(scope);
  await publishAssignmentCore(id, context, { teacherLabId: scope.lab.id });
  return getTeacherAssignmentDetail(userId, id);
}

export async function publishAdminAssignment(
  id: string,
  _input: AssignmentActionInput,
  context: TeachingServiceContext,
) {
  if (!isSuperAdmin(context)) throw new ForbiddenError();
  await publishAssignmentCore(id, context, {});
  return getAdminAssignmentDetail(id);
}

export async function unpublishAdminAssignment(
  id: string,
  input: AssignmentUnpublishInput,
  context: TeachingServiceContext,
) {
  if (!isSuperAdmin(context)) throw new ForbiddenError();
  const overrideReason = requireOverrideReason(
    input.overrideReason,
    "return a published assignment to draft",
  );
  try {
    await prisma.$transaction(async (tx) => {
      const assignment = await loadAssignmentDetail(tx, id);
      if (assignment.status !== "PUBLISHED") {
        throw new ConflictError(
          "Only published assignments can be returned to draft.",
          "ASSIGNMENT_NOT_PUBLISHED",
        );
      }
      await tx.assignment.update({
        where: { id },
        data: { status: "DRAFT", publishedAt: null },
      });
      await auditTeachingAction(
        context,
        {
          action: "ASSIGNMENT_OVERRIDE_UNPUBLISHED",
          entityType: "Assignment",
          entityId: id,
          metadata: {
            overrideReason,
            beforeStatus: assignment.status,
            afterStatus: "DRAFT",
            title: assignment.title,
          },
        },
        tx,
      );
    });
  } catch (error) {
    rethrowPrismaError(error);
  }
  await markLeaderboardDirty();
  return getAdminAssignmentDetail(id);
}

async function archiveAssignmentCore(
  assignmentId: string,
  input: AssignmentActionInput,
  context: TeachingServiceContext,
  options: { teacherLabId?: string },
) {
  const isTeacherPath = options.teacherLabId !== undefined;
  if (isTeacherPath && input.overrideReason !== undefined) {
    throw new ForbiddenError(
      "Only a super admin can override assignment content.",
      "OVERRIDE_FORBIDDEN",
    );
  }
  try {
    await prisma.$transaction(async (tx) => {
      const assignment = await loadAssignmentDetail(tx, assignmentId);
      if (
        options.teacherLabId !== undefined &&
        assignment.labId !== options.teacherLabId
      ) {
        throw new NotFoundError("Assignment not found.");
      }
      if (assignment.status === "ARCHIVED") return;
      const overrideReason = !isTeacherPath && input.overrideReason
        ? input.overrideReason.trim()
        : null;
      const now = new Date();
      await tx.assignment.update({
        where: { id: assignmentId },
        data: { status: "ARCHIVED", archivedAt: now },
      });
      await auditTeachingAction(
        context,
        {
          action: "ASSIGNMENT_ARCHIVED",
          entityType: "Assignment",
          entityId: assignmentId,
          metadata: {
            overrideReason,
            beforeStatus: assignment.status,
            afterStatus: "ARCHIVED",
            archivedAt: now,
            title: assignment.title,
          },
        },
        tx,
      );
    });
  } catch (error) {
    rethrowPrismaError(error);
  }
  await markLeaderboardDirty();
}

export async function archiveTeacherAssignment(
  userId: string,
  id: string,
  input: AssignmentActionInput,
  context: TeachingServiceContext,
) {
  if (context.actorRole !== "TEACHER") throw new ForbiddenError();
  const scope = await requireTeacherLabScope(userId);
  await archiveAssignmentCore(id, input, context, {
    teacherLabId: scope.lab.id,
  });
  return getTeacherAssignmentDetail(userId, id);
}

export async function archiveAdminAssignment(
  id: string,
  input: AssignmentActionInput,
  context: TeachingServiceContext,
) {
  if (!isSuperAdmin(context)) throw new ForbiddenError();
  await archiveAssignmentCore(id, input, context, {});
  return getAdminAssignmentDetail(id);
}

async function deleteAssignmentCore(
  assignmentId: string,
  context: TeachingServiceContext,
  options: { teacherLabId?: string },
) {
  try {
    await prisma.$transaction(async (tx) => {
      const assignment = await loadAssignmentDetail(tx, assignmentId);
      if (
        options.teacherLabId !== undefined &&
        assignment.labId !== options.teacherLabId
      ) {
        throw new NotFoundError("Assignment not found.");
      }
      if (assignment.status !== "DRAFT") {
        throw new ConflictError(
          "Only draft assignments can be deleted. Archive it instead.",
          "ASSIGNMENT_LOCKED",
        );
      }
      await tx.assignment.delete({ where: { id: assignmentId } });
      await auditTeachingAction(
        context,
        {
          action: "ASSIGNMENT_DELETED",
          entityType: "Assignment",
          entityId: assignmentId,
          metadata: {
            labId: assignment.labId,
            title: assignment.title,
            status: assignment.status,
            questionCount: assignment.questions.length,
          },
        },
        tx,
      );
    });
  } catch (error) {
    rethrowPrismaError(error);
  }
}

export async function deleteTeacherAssignment(
  userId: string,
  id: string,
  context: TeachingServiceContext,
) {
  if (context.actorRole !== "TEACHER") throw new ForbiddenError();
  const scope = await requireTeacherLabScope(userId);
  await deleteAssignmentCore(id, context, { teacherLabId: scope.lab.id });
  return { id };
}

export async function deleteAdminAssignment(
  id: string,
  context: TeachingServiceContext,
) {
  if (!isSuperAdmin(context)) throw new ForbiddenError();
  await deleteAssignmentCore(id, context, {});
  return { id };
}

// ---------------------------------------------------------------------------
// Assignment questions
// ---------------------------------------------------------------------------

async function rewriteQuestionOrders(
  tx: Prisma.TransactionClient,
  orderedIds: string[],
) {
  for (let index = 0; index < orderedIds.length; index += 1) {
    await tx.assignmentQuestion.update({
      where: { id: orderedIds[index]! },
      data: { order: TEMP_ORDER_BASE + index + 1 },
    });
  }
  for (let index = 0; index < orderedIds.length; index += 1) {
    await tx.assignmentQuestion.update({
      where: { id: orderedIds[index]! },
      data: { order: index + 1 },
    });
  }
}

async function addQuestionCore(
  assignmentId: string,
  input: AssignmentQuestionAddInput,
  context: TeachingServiceContext,
  options: { teacherLabId?: string },
) {
  const isTeacherPath = options.teacherLabId !== undefined;
  if (isTeacherPath && input.overrideReason !== undefined) {
    throw new ForbiddenError(
      "Only a super admin can override a locked assignment.",
      "OVERRIDE_FORBIDDEN",
    );
  }
  try {
    await prisma.$transaction(async (tx) => {
      const assignment = await loadAssignmentDetail(tx, assignmentId);
      if (
        options.teacherLabId !== undefined &&
        assignment.labId !== options.teacherLabId
      ) {
        throw new NotFoundError("Assignment not found.");
      }
      const isLocked = assignment.status !== "DRAFT";
      if (isTeacherPath && isLocked) {
        throw new ConflictError(
          "Published or archived assignments are locked. Only a super admin can override with a recorded reason.",
          "ASSIGNMENT_LOCKED",
        );
      }
      const overrideReason = !isTeacherPath && isLocked
        ? requireOverrideReason(input.overrideReason, "add a question to a locked assignment")
        : null;

      const problem = await tx.problem.findUnique({
        where: { id: input.problemId },
        select: { id: true, labId: true, status: true, title: true },
      });
      if (!problem) {
        if (isTeacherPath) throw new NotFoundError("Problem not found.");
        throw new ValidationError("Validation failed.", [
          { path: "problemId", message: "Selected problem does not exist." },
        ]);
      }
      if (isTeacherPath && problem.labId !== assignment.labId) {
        throw new NotFoundError("Problem not found.");
      }
      if (!isTeacherPath && problem.labId !== assignment.labId) {
        throw new ValidationError("Validation failed.", [
          {
            path: "problemId",
            message: "Problem must belong to the assignment's lab.",
          },
        ]);
      }
      if (problem.status === "ARCHIVED") {
        throw new ConflictError(
          "Archived problems cannot be added to an assignment.",
          "PROBLEM_ARCHIVED",
        );
      }
      if (assignment.questions.some((question) => question.problemId === problem.id)) {
        throw new ConflictError(
          "This problem is already part of the assignment.",
          "QUESTION_ALREADY_ADDED",
        );
      }

      const existingIds = assignment.questions.map((question) => question.id);
      const targetOrder = input.order ?? existingIds.length + 1;
      if (targetOrder < 1 || targetOrder > existingIds.length + 1) {
        throw new ValidationError("Validation failed.", [
          {
            path: "order",
            message: `Order must be between 1 and ${existingIds.length + 1}`,
          },
        ]);
      }

      let questionId: string;
      if (targetOrder === existingIds.length + 1) {
        const created = await tx.assignmentQuestion.create({
          data: {
            assignmentId,
            problemId: problem.id,
            order: existingIds.length + 1,
            points: input.points,
          },
        });
        questionId = created.id;
      } else {
        const created = await tx.assignmentQuestion.create({
          data: {
            assignmentId,
            problemId: problem.id,
            order: TEMP_ORDER_BASE + existingIds.length + 2,
            points: input.points,
          },
        });
        questionId = created.id;
        const orderedIds = [...existingIds];
        orderedIds.splice(targetOrder - 1, 0, created.id);
        await rewriteQuestionOrders(tx, orderedIds);
      }

      const recalculatedGrades = await recalculateAssignmentGradesForAssignmentTx(
        tx,
        assignmentId,
      );
      await auditTeachingAction(
        context,
        {
          action: overrideReason
            ? "ASSIGNMENT_QUESTION_OVERRIDE_ADDED"
            : "ASSIGNMENT_QUESTION_ADDED",
          entityType: "AssignmentQuestion",
          entityId: questionId,
          metadata: {
            assignmentId,
            problemId: problem.id,
            problemTitle: problem.title,
            points: input.points,
            overrideReason,
            recalculatedGrades: recalculatedGrades.filter(
              (entry) => !entry.skippedFinalized && entry.changed,
            ).length,
          },
        },
        tx,
      );
    });
  } catch (error) {
    rethrowPrismaError(error, "This problem is already part of the assignment.");
  }
  await markLeaderboardDirty();
}

export async function addTeacherAssignmentQuestion(
  userId: string,
  assignmentId: string,
  input: AssignmentQuestionAddInput,
  context: TeachingServiceContext,
) {
  if (context.actorRole !== "TEACHER") throw new ForbiddenError();
  const scope = await requireTeacherLabScope(userId);
  requireActiveLabForAssignments(scope);
  await addQuestionCore(assignmentId, input, context, {
    teacherLabId: scope.lab.id,
  });
  return getTeacherAssignmentDetail(userId, assignmentId);
}

export async function addAdminAssignmentQuestion(
  assignmentId: string,
  input: AssignmentQuestionAddInput,
  context: TeachingServiceContext,
) {
  if (!isSuperAdmin(context)) throw new ForbiddenError();
  await addQuestionCore(assignmentId, input, context, {});
  return getAdminAssignmentDetail(assignmentId);
}

async function updateQuestionCore(
  assignmentId: string,
  questionId: string,
  input: AssignmentQuestionUpdateInput,
  context: TeachingServiceContext,
  options: { teacherLabId?: string },
) {
  const isTeacherPath = options.teacherLabId !== undefined;
  if (isTeacherPath && input.overrideReason !== undefined) {
    throw new ForbiddenError(
      "Only a super admin can override a locked assignment.",
      "OVERRIDE_FORBIDDEN",
    );
  }
  try {
    await prisma.$transaction(async (tx) => {
      const assignment = await loadAssignmentDetail(tx, assignmentId);
      if (
        options.teacherLabId !== undefined &&
        assignment.labId !== options.teacherLabId
      ) {
        throw new NotFoundError("Assignment not found.");
      }
      const question = assignment.questions.find(
        (entry) => entry.id === questionId,
      );
      if (!question) throw new NotFoundError("Assignment question not found.");
      const isLocked = assignment.status !== "DRAFT";
      if (isTeacherPath && isLocked) {
        throw new ConflictError(
          "Published or archived assignment questions are locked. Only a super admin can override with a recorded reason.",
          "ASSIGNMENT_LOCKED",
        );
      }
      const overrideReason = !isTeacherPath && isLocked
        ? requireOverrideReason(input.overrideReason, "edit a question on a locked assignment")
        : null;

      await tx.assignmentQuestion.update({
        where: { id: questionId },
        data: {
          ...(input.points !== undefined ? { points: input.points } : {}),
        },
      });
      if (input.order !== undefined) {
        const orderedIds = assignment.questions
          .map((entry) => entry.id)
          .filter((id) => id !== questionId);
        const target = Math.min(
          Math.max(input.order, 1),
          orderedIds.length + 1,
        );
        orderedIds.splice(target - 1, 0, questionId);
        await rewriteQuestionOrders(tx, orderedIds);
      }
      const finalQuestion = await tx.assignmentQuestion.findUniqueOrThrow({
        where: { id: questionId },
      });
      let recalculatedGrades = 0;
      if (finalQuestion.points !== question.points) {
        const results = await recalculateAssignmentGradesForAssignmentTx(
          tx,
          assignmentId,
        );
        recalculatedGrades = results.filter(
          (entry) => !entry.skippedFinalized && entry.changed,
        ).length;
      }
      await auditTeachingAction(
        context,
        {
          action: overrideReason
            ? "ASSIGNMENT_QUESTION_OVERRIDE_UPDATED"
            : "ASSIGNMENT_QUESTION_UPDATED",
          entityType: "AssignmentQuestion",
          entityId: questionId,
          metadata: {
            assignmentId,
            problemId: question.problemId,
            pointsBefore: question.points,
            pointsAfter: finalQuestion.points,
            orderBefore: question.order,
            orderAfter: finalQuestion.order,
            overrideReason,
            recalculatedGrades,
          },
        },
        tx,
      );
    });
  } catch (error) {
    rethrowPrismaError(error);
  }
  await markLeaderboardDirty();
}

export async function updateTeacherAssignmentQuestion(
  userId: string,
  assignmentId: string,
  questionId: string,
  input: AssignmentQuestionUpdateInput,
  context: TeachingServiceContext,
) {
  if (context.actorRole !== "TEACHER") throw new ForbiddenError();
  const scope = await requireTeacherLabScope(userId);
  requireActiveLabForAssignments(scope);
  await updateQuestionCore(assignmentId, questionId, input, context, {
    teacherLabId: scope.lab.id,
  });
  return getTeacherAssignmentDetail(userId, assignmentId);
}

export async function updateAdminAssignmentQuestion(
  assignmentId: string,
  questionId: string,
  input: AssignmentQuestionUpdateInput,
  context: TeachingServiceContext,
) {
  if (!isSuperAdmin(context)) throw new ForbiddenError();
  await updateQuestionCore(assignmentId, questionId, input, context, {});
  return getAdminAssignmentDetail(assignmentId);
}

async function reorderQuestionsCore(
  assignmentId: string,
  input: AssignmentQuestionReorderInput,
  context: TeachingServiceContext,
  options: { teacherLabId?: string },
) {
  const isTeacherPath = options.teacherLabId !== undefined;
  if (isTeacherPath && input.overrideReason !== undefined) {
    throw new ForbiddenError(
      "Only a super admin can override a locked assignment.",
      "OVERRIDE_FORBIDDEN",
    );
  }
  try {
    await prisma.$transaction(async (tx) => {
      const assignment = await loadAssignmentDetail(tx, assignmentId);
      if (
        options.teacherLabId !== undefined &&
        assignment.labId !== options.teacherLabId
      ) {
        throw new NotFoundError("Assignment not found.");
      }
      const isLocked = assignment.status !== "DRAFT";
      if (isTeacherPath && isLocked) {
        throw new ConflictError(
          "Published or archived assignment questions are locked. Only a super admin can override with a recorded reason.",
          "ASSIGNMENT_LOCKED",
        );
      }
      const overrideReason = !isTeacherPath && isLocked
        ? requireOverrideReason(input.overrideReason, "reorder questions on a locked assignment")
        : null;
      const existingIds = assignment.questions.map((question) => question.id);
      const uniqueInput = new Set(input.questionIds);
      if (
        input.questionIds.length !== existingIds.length ||
        uniqueInput.size !== existingIds.length ||
        existingIds.some((id) => !uniqueInput.has(id))
      ) {
        throw new ValidationError("Validation failed.", [
          {
            path: "questionIds",
            message: "Provide every assignment question exactly once.",
          },
        ]);
      }
      await rewriteQuestionOrders(tx, input.questionIds);
      await auditTeachingAction(
        context,
        {
          action: overrideReason
            ? "ASSIGNMENT_QUESTIONS_OVERRIDE_REORDERED"
            : "ASSIGNMENT_QUESTIONS_REORDERED",
          entityType: "Assignment",
          entityId: assignmentId,
          metadata: {
            assignmentId,
            order: input.questionIds,
            overrideReason,
          },
        },
        tx,
      );
    });
  } catch (error) {
    rethrowPrismaError(error);
  }
}

export async function reorderTeacherAssignmentQuestions(
  userId: string,
  assignmentId: string,
  input: AssignmentQuestionReorderInput,
  context: TeachingServiceContext,
) {
  if (context.actorRole !== "TEACHER") throw new ForbiddenError();
  const scope = await requireTeacherLabScope(userId);
  requireActiveLabForAssignments(scope);
  await reorderQuestionsCore(assignmentId, input, context, {
    teacherLabId: scope.lab.id,
  });
  return getTeacherAssignmentDetail(userId, assignmentId);
}

export async function reorderAdminAssignmentQuestions(
  assignmentId: string,
  input: AssignmentQuestionReorderInput,
  context: TeachingServiceContext,
) {
  if (!isSuperAdmin(context)) throw new ForbiddenError();
  await reorderQuestionsCore(assignmentId, input, context, {});
  return getAdminAssignmentDetail(assignmentId);
}

async function removeQuestionCore(
  assignmentId: string,
  questionId: string,
  overrideReasonInput: string | undefined,
  context: TeachingServiceContext,
  options: { teacherLabId?: string },
) {
  const isTeacherPath = options.teacherLabId !== undefined;
  if (isTeacherPath && overrideReasonInput !== undefined) {
    throw new ForbiddenError(
      "Only a super admin can override a locked assignment.",
      "OVERRIDE_FORBIDDEN",
    );
  }
  try {
    await prisma.$transaction(async (tx) => {
      const assignment = await loadAssignmentDetail(tx, assignmentId);
      if (
        options.teacherLabId !== undefined &&
        assignment.labId !== options.teacherLabId
      ) {
        throw new NotFoundError("Assignment not found.");
      }
      const question = assignment.questions.find(
        (entry) => entry.id === questionId,
      );
      if (!question) throw new NotFoundError("Assignment question not found.");
      const isLocked = assignment.status !== "DRAFT";
      if (isTeacherPath && isLocked) {
        throw new ConflictError(
          "Published or archived assignment questions are locked. Only a super admin can override with a recorded reason.",
          "ASSIGNMENT_LOCKED",
        );
      }
      const overrideReason = !isTeacherPath && isLocked
        ? requireOverrideReason(overrideReasonInput, "remove a question from a locked assignment")
        : null;
      const [questionGradeCount, submissionCount] = await Promise.all([
        tx.questionGrade.count({ where: { assignmentQuestionId: questionId } }),
        tx.submission.count({ where: { assignmentQuestionId: questionId } }),
      ]);
      if (questionGradeCount > 0 || submissionCount > 0) {
        throw new ConflictError(
          "Questions with submissions or grade records cannot be removed from an assignment.",
          "QUESTION_HAS_GRADES",
        );
      }
      await tx.assignmentQuestion.delete({ where: { id: questionId } });
      const remaining = assignment.questions
        .filter((entry) => entry.id !== questionId)
        .map((entry) => entry.id);
      await rewriteQuestionOrders(tx, remaining);
      const recalculated = await recalculateAssignmentGradesForAssignmentTx(
        tx,
        assignmentId,
      );
      await auditTeachingAction(
        context,
        {
          action: overrideReason
            ? "ASSIGNMENT_QUESTION_OVERRIDE_REMOVED"
            : "ASSIGNMENT_QUESTION_REMOVED",
          entityType: "AssignmentQuestion",
          entityId: questionId,
          metadata: {
            assignmentId,
            problemId: question.problemId,
            overrideReason,
            recalculatedGrades: recalculated.filter(
              (entry) => !entry.skippedFinalized && entry.changed,
            ).length,
          },
        },
        tx,
      );
    });
  } catch (error) {
    rethrowPrismaError(error);
  }
  await markLeaderboardDirty();
}

export async function removeTeacherAssignmentQuestion(
  userId: string,
  assignmentId: string,
  questionId: string,
  context: TeachingServiceContext,
) {
  if (context.actorRole !== "TEACHER") throw new ForbiddenError();
  const scope = await requireTeacherLabScope(userId);
  requireActiveLabForAssignments(scope);
  await removeQuestionCore(
    assignmentId,
    questionId,
    undefined,
    context,
    { teacherLabId: scope.lab.id },
  );
  return getTeacherAssignmentDetail(userId, assignmentId);
}

export async function removeAdminAssignmentQuestion(
  assignmentId: string,
  questionId: string,
  overrideReasonInput: string | undefined,
  context: TeachingServiceContext,
) {
  if (!isSuperAdmin(context)) throw new ForbiddenError();
  await removeQuestionCore(assignmentId, questionId, overrideReasonInput, context, {});
  return getAdminAssignmentDetail(assignmentId);
}

// Export detail loaders for services that need raw scoped data.
export async function loadTeacherAssignmentRecord(
  client: TeachingDbClient,
  userId: string,
  id: string,
) {
  const scope = await requireTeacherLabScope(userId, client);
  const assignment = await loadAssignmentDetail(client, id);
  if (assignment.labId !== scope.lab.id) {
    throw new NotFoundError("Assignment not found.");
  }
  return assignment;
}
