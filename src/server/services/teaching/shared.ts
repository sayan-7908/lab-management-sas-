import { Prisma, type Role } from "@prisma/client";
import {
  AppError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@/server/api/errors";
import { writeAuditLog } from "@/server/audit/audit";
import { prisma } from "@/server/db/prisma";

export type TeachingDbClient = typeof prisma | Prisma.TransactionClient;

export interface TeachingServiceContext {
  actorId: string;
  actorRole?: Role;
  ipAddress?: string | null;
  userAgent?: string | null;
  requestId?: string | null;
}

export const TIME_LIMIT_MIN_MS = 100;
export const TIME_LIMIT_MAX_MS = 30_000;
export const MEMORY_LIMIT_MIN_KB = 1024;
export const MEMORY_LIMIT_MAX_KB = 1_048_576;

export async function auditTeachingAction(
  context: TeachingServiceContext,
  input: {
    action: string;
    entityType: string;
    entityId?: string | null;
    metadata?: Prisma.InputJsonValue;
  },
  client: TeachingDbClient = prisma,
) {
  return writeAuditLog(
    {
      actorId: context.actorId,
      actorRole: context.actorRole ?? "TEACHER",
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      metadata: input.metadata,
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
      requestId: context.requestId ?? null,
    },
    client,
  );
}

export function isSuperAdmin(context: TeachingServiceContext): boolean {
  return context.actorRole === "SUPER_ADMIN";
}

export function requireOverrideReason(
  overrideReason: string | null | undefined,
  actionLabel: string,
): string {
  if (!overrideReason || overrideReason.trim().length < 5) {
    throw new ValidationError(
      `A recorded override reason of at least 5 characters is required to ${actionLabel}.`,
      [{ path: "overrideReason", message: "Provide an override reason" }],
      "OVERRIDE_REASON_REQUIRED",
    );
  }
  return overrideReason.trim();
}

export interface TeacherLabScope {
  teacherId: string;
  teacherCode: string;
  userId: string;
  lab: {
    id: string;
    code: string;
    name: string;
    roomNumber: string;
    capacity: number;
    status: "DRAFT" | "ACTIVE" | "ARCHIVED";
    description: string | null;
  };
}

/**
 * Resolves a teacher's lab exclusively from the active TeacherLabAssignment.
 * Client-supplied lab IDs are never consulted.
 */
export async function resolveTeacherLabScope(
  userId: string,
  client: TeachingDbClient = prisma,
): Promise<TeacherLabScope | null> {
  const assignment = await client.teacherLabAssignment.findFirst({
    where: {
      unassignedAt: null,
      teacher: {
        userId,
        user: { deletedAt: null, status: "ACTIVE" },
      },
    },
    orderBy: { assignedAt: "desc" },
    select: {
      teacherId: true,
      teacher: { select: { teacherId: true, userId: true } },
      lab: {
        select: {
          id: true,
          code: true,
          name: true,
          roomNumber: true,
          capacity: true,
          status: true,
          description: true,
        },
      },
    },
  });
  if (!assignment) return null;
  return {
    teacherId: assignment.teacherId,
    teacherCode: assignment.teacher.teacherId,
    userId: assignment.teacher.userId,
    lab: assignment.lab,
  };
}

export async function requireTeacherLabScope(
  userId: string,
  client: TeachingDbClient = prisma,
): Promise<TeacherLabScope> {
  const scope = await resolveTeacherLabScope(userId, client);
  if (!scope) {
    throw new ForbiddenError(
      "No active lab is assigned to your teacher account.",
      "NO_ACTIVE_LAB",
    );
  }
  return scope;
}

export function isNoActiveLabError(error: unknown): boolean {
  return error instanceof AppError && error.code === "NO_ACTIVE_LAB";
}

export function requireActiveLabForAssignments(scope: TeacherLabScope): void {
  if (scope.lab.status !== "ACTIVE") {
    throw new ForbiddenError(
      "Assignments can only be managed for an active lab.",
      "LAB_NOT_ACTIVE",
    );
  }
}

/** Loads a lab row for teacher-scoped resources, collapsing cross-lab access to 404. */
export async function requireOwnedLab(
  client: TeachingDbClient,
  labId: string,
  resourceLabel: string,
): Promise<void> {
  const lab = await client.lab.findUnique({
    where: { id: labId },
    select: { id: true },
  });
  if (!lab) throw new NotFoundError(`${resourceLabel} not found.`);
}

export function slugifyTitle(value: string): string {
  const slug = value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return slug.length > 0 ? slug : "problem";
}

export async function generateUniqueProblemSlug(
  client: TeachingDbClient,
  title: string,
): Promise<string> {
  const base = slugifyTitle(title);
  const existing = await client.problem.findMany({
    where: { slug: { startsWith: base } },
    select: { slug: true },
  });
  const taken = new Set(existing.map((row) => row.slug));
  if (!taken.has(base)) return base;
  let suffix = 2;
  while (taken.has(`${base}-${suffix}`)) suffix += 1;
  return `${base}-${suffix}`;
}

export interface ProblemReadinessInput {
  id?: string;
  title?: string;
  timeLimitMs: number;
  memoryLimitKb: number;
  templates: Array<{ language: string }>;
  testCases: Array<{ isHidden: boolean }>;
}

export interface ValidationIssue {
  path: string;
  message: string;
}

/**
 * Shared publish-readiness rules for problems and assignment questions.
 * Every question must be solvable and gradable before students can see it.
 */
export function collectProblemReadinessIssues(
  problem: ProblemReadinessInput,
  pathPrefix: string,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (problem.templates.length === 0) {
    issues.push({
      path: `${pathPrefix}.starterCode`,
      message: "Add starter code for at least one supported language.",
    });
  }
  const visible = problem.testCases.filter((test) => !test.isHidden).length;
  const hidden = problem.testCases.filter((test) => test.isHidden).length;
  if (visible === 0) {
    issues.push({
      path: `${pathPrefix}.visibleTests`,
      message: "Add at least one visible example test case.",
    });
  }
  if (hidden === 0) {
    issues.push({
      path: `${pathPrefix}.hiddenTests`,
      message: "Add at least one hidden test case.",
    });
  }
  if (
    !Number.isInteger(problem.timeLimitMs) ||
    problem.timeLimitMs < TIME_LIMIT_MIN_MS ||
    problem.timeLimitMs > TIME_LIMIT_MAX_MS
  ) {
    issues.push({
      path: `${pathPrefix}.timeLimitMs`,
      message: `Time limit must be between ${TIME_LIMIT_MIN_MS} and ${TIME_LIMIT_MAX_MS} ms.`,
    });
  }
  if (
    !Number.isInteger(problem.memoryLimitKb) ||
    problem.memoryLimitKb < MEMORY_LIMIT_MIN_KB ||
    problem.memoryLimitKb > MEMORY_LIMIT_MAX_KB
  ) {
    issues.push({
      path: `${pathPrefix}.memoryLimitKb`,
      message: `Memory limit must be between ${MEMORY_LIMIT_MIN_KB} and ${MEMORY_LIMIT_MAX_KB} KB.`,
    });
  }
  return issues;
}

export function assertProblemLimits(timeLimitMs: number, memoryLimitKb: number) {
  const issues: ValidationIssue[] = [];
  if (
    !Number.isInteger(timeLimitMs) ||
    timeLimitMs < TIME_LIMIT_MIN_MS ||
    timeLimitMs > TIME_LIMIT_MAX_MS
  ) {
    issues.push({
      path: "timeLimitMs",
      message: `Time limit must be between ${TIME_LIMIT_MIN_MS} and ${TIME_LIMIT_MAX_MS} ms.`,
    });
  }
  if (
    !Number.isInteger(memoryLimitKb) ||
    memoryLimitKb < MEMORY_LIMIT_MIN_KB ||
    memoryLimitKb > MEMORY_LIMIT_MAX_KB
  ) {
    issues.push({
      path: "memoryLimitKb",
      message: `Memory limit must be between ${MEMORY_LIMIT_MIN_KB} and ${MEMORY_LIMIT_MAX_KB} KB.`,
    });
  }
  if (issues.length > 0) throw new ValidationError("Validation failed.", issues);
}

export const problemDetailInclude = {
  lab: { select: { id: true, code: true, name: true } },
  createdBy: { select: { id: true, name: true, email: true } },
  templates: { orderBy: { language: "asc" as const } },
  testCases: { orderBy: { order: "asc" as const } },
  assignmentQuestions: {
    select: {
      id: true,
      assignmentId: true,
      assignment: { select: { id: true, title: true, status: true } },
    },
  },
} satisfies Prisma.ProblemInclude;

export type ProblemDetailRecord = Prisma.ProblemGetPayload<{
  include: typeof problemDetailInclude;
}>;

export function problemLockReasons(problem: {
  status: string;
  assignmentQuestions: Array<{ assignment: { status: string } }>;
}): string[] {
  const reasons: string[] = [];
  if (problem.status === "PUBLISHED") reasons.push("Problem is published");
  if (problem.status === "ARCHIVED") reasons.push("Problem is archived");
  if (
    problem.assignmentQuestions.some(
      (question) => question.assignment.status === "PUBLISHED",
    )
  ) {
    reasons.push("Problem is used in a published assignment");
  }
  return reasons;
}

export { NotFoundError };
