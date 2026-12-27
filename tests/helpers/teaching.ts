import type {
  AssignmentStatus,
  Difficulty,
  EnrollmentStatus,
  LabStatus,
  ProblemStatus,
  ProblemVisibility,
  Role,
} from "@prisma/client";
import { expect } from "vitest";
import { AppError } from "@/server/api/errors";
import { prisma } from "@/server/db/prisma";
import type { TeachingServiceContext } from "@/server/services/teaching/shared";
import { createTestUser } from "./db";

export function teachingContext(
  actorId: string,
  actorRole: Role = "TEACHER",
): TeachingServiceContext {
  return {
    actorId,
    actorRole,
    ipAddress: "203.0.113.10",
    userAgent: "Vitest/Teaching",
    requestId: `teaching-test-${actorId.slice(0, 8)}`,
  };
}

export async function expectAppError(
  promise: Promise<unknown>,
  expected: { statusCode: number; code: string },
): Promise<AppError> {
  let caught: unknown;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  expect(caught, "expected the operation to fail").toBeInstanceOf(AppError);
  const appError = caught as AppError;
  expect(appError.statusCode).toBe(expected.statusCode);
  expect(appError.code).toBe(expected.code);
  return appError;
}

export async function createAdminAccount(email = "admin@test.local") {
  return createTestUser({ email, name: "Test Admin", role: "SUPER_ADMIN" });
}

export async function createTeacherAccount(options: {
  email: string;
  name?: string;
  departmentId: string;
  teacherCode: string;
  userId?: string;
}) {
  const created = await createTestUser({
    email: options.email,
    name: options.name ?? "Test Teacher",
    role: "TEACHER",
  });
  const teacher = await prisma.teacher.create({
    data: {
      userId: options.userId ?? created.user.id,
      teacherId: options.teacherCode,
      departmentId: options.departmentId,
      designation: "Assistant Professor",
    },
  });
  return { ...created, teacher };
}

export async function createLabRecord(options: {
  code: string;
  name?: string;
  status?: LabStatus;
  roomNumber?: string;
  capacity?: number;
}) {
  return prisma.lab.create({
    data: {
      code: options.code,
      name: options.name ?? `Lab ${options.code}`,
      roomNumber: options.roomNumber ?? "A-101",
      capacity: options.capacity ?? 30,
      status: options.status ?? "ACTIVE",
    },
  });
}

export async function assignTeacherToLab(options: {
  labId: string;
  teacherId: string;
  adminId: string;
  reason?: string;
  assignedAt?: Date;
}) {
  return prisma.teacherLabAssignment.create({
    data: {
      labId: options.labId,
      teacherId: options.teacherId,
      assignedById: options.adminId,
      assignedAt: options.assignedAt ?? new Date("2026-12-01T09:00:00.000Z"),
      reason: options.reason ?? "Test assignment",
    },
  });
}

export async function createLabCourse(options: {
  code: string;
  name?: string;
  departmentId: string;
  semesterId?: string;
}) {
  return prisma.course.create({
    data: {
      code: options.code,
      name: options.name ?? `Course ${options.code}`,
      departmentId: options.departmentId,
      semesterId: options.semesterId ?? null,
      credits: 4,
      isActive: true,
    },
  });
}

export async function addBatchToLab(options: {
  labId: string;
  batchId: string;
  academicSessionId: string;
  adminId: string;
}) {
  return prisma.labBatch.create({
    data: {
      labId: options.labId,
      batchId: options.batchId,
      academicSessionId: options.academicSessionId,
      assignedById: options.adminId,
    },
  });
}

export async function createStudentAccount(options: {
  email: string;
  name?: string;
  departmentId: string;
  semesterId: string;
  batchId?: string | null;
  studentCode: string;
  rollNumber?: string | null;
}) {
  const created = await createTestUser({
    email: options.email,
    name: options.name ?? "Test Student",
    role: "STUDENT",
  });
  const student = await prisma.student.create({
    data: {
      userId: created.user.id,
      studentId: options.studentCode,
      departmentId: options.departmentId,
      currentSemesterId: options.semesterId,
      batchId: options.batchId ?? null,
      rollNumber: options.rollNumber ?? null,
      admissionYear: 2026,
    },
  });
  return { ...created, student };
}

export async function enrollStudentInLab(options: {
  labId: string;
  studentId: string;
  batchId: string;
  academicSessionId: string;
  status?: EnrollmentStatus;
  source?: "MANUAL" | "BATCH";
}) {
  return prisma.labEnrollment.create({
    data: {
      labId: options.labId,
      studentId: options.studentId,
      batchId: options.batchId,
      academicSessionId: options.academicSessionId,
      status: options.status ?? "ACTIVE",
      source: options.source ?? "BATCH",
      droppedAt:
        options.status && options.status !== "ACTIVE" ? new Date() : null,
    },
  });
}

export async function createProblemFixture(options: {
  labId: string | null;
  createdById: string;
  title: string;
  slug?: string;
  status?: ProblemStatus;
  visibility?: ProblemVisibility;
  difficulty?: Difficulty;
  description?: string;
  timeLimitMs?: number;
  memoryLimitKb?: number;
  templates?: Array<{
    language: "PYTHON" | "C" | "CPP" | "JAVA" | "JAVASCRIPT";
    starterCode: string;
  }>;
  testCases?: Array<{
    input: string;
    expectedOutput: string;
    explanation?: string | null;
    isHidden: boolean;
    order?: number;
  }>;
}) {
  const defaultTemplates =
    options.templates ??
    (options.status && options.status !== "DRAFT"
      ? [{ language: "PYTHON" as const, starterCode: "def solve():\n    pass\n" }]
      : []);
  const defaultTestCases =
    options.testCases ??
    (options.status && options.status !== "DRAFT"
      ? [
          { input: "1\n", expectedOutput: "1\n", isHidden: false },
          { input: "2\n", expectedOutput: "2\n", isHidden: true },
        ]
      : []);
  return prisma.problem.create({
    data: {
      slug: options.slug ?? `${options.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${Math.random().toString(36).slice(2, 8)}`,
      title: options.title,
      description: options.description ?? "Test problem description.",
      difficulty: options.difficulty ?? "EASY",
      visibility:
        options.visibility ?? (options.labId ? "LAB" : "PUBLIC"),
      status: options.status ?? "DRAFT",
      labId: options.labId,
      createdById: options.createdById,
      timeLimitMs: options.timeLimitMs ?? 2000,
      memoryLimitKb: options.memoryLimitKb ?? 262144,
      templates: { create: defaultTemplates },
      testCases: {
        create: defaultTestCases.map((testCase, index) => ({
          input: testCase.input,
          expectedOutput: testCase.expectedOutput,
          explanation: testCase.explanation ?? null,
          isHidden: testCase.isHidden,
          order: testCase.order ?? index + 1,
        })),
      },
    },
    include: { templates: true, testCases: true },
  });
}

export const FUTURE_START = new Date("2027-01-01T09:00:00.000Z");
export const FUTURE_DUE = new Date("2027-01-15T18:00:00.000Z");

export async function createAssignmentFixture(options: {
  labId: string;
  createdById: string;
  title: string;
  status?: AssignmentStatus;
  startAt?: Date;
  dueAt?: Date;
  allowLateSubmission?: boolean;
  latePenaltyPercent?: number;
  courseId?: string | null;
  batchIds?: string[];
  questions?: Array<{ problemId: string; points: number; order?: number }>;
}) {
  return prisma.assignment.create({
    data: {
      labId: options.labId,
      createdById: options.createdById,
      courseId: options.courseId ?? null,
      title: options.title,
      description: "Test assignment description.",
      instructions: "Follow the lab rules.",
      startAt: options.startAt ?? FUTURE_START,
      dueAt: options.dueAt ?? FUTURE_DUE,
      allowLateSubmission: options.allowLateSubmission ?? false,
      latePenaltyPercent: options.latePenaltyPercent ?? 0,
      status: options.status ?? "DRAFT",
      publishedAt:
        options.status === "PUBLISHED" ? new Date("2026-12-01T00:00:00.000Z") : null,
      archivedAt:
        options.status === "ARCHIVED" ? new Date("2026-12-02T00:00:00.000Z") : null,
      batches:
        options.batchIds && options.batchIds.length > 0
          ? { create: options.batchIds.map((batchId) => ({ batchId })) }
          : undefined,
      questions:
        options.questions && options.questions.length > 0
          ? {
              create: options.questions.map((question, index) => ({
                problemId: question.problemId,
                points: question.points,
                order: question.order ?? index + 1,
              })),
            }
          : undefined,
    },
    include: {
      batches: true,
      questions: { orderBy: { order: "asc" } },
    },
  });
}

/** Creates the standard world: admin, active lab with assigned teacher, second lab/teacher. */
export async function setupTeachingWorld() {
  const { createReferenceData } = await import("./db");
  const reference = await createReferenceData();
  const admin = await createAdminAccount();
  const teacher = await createTeacherAccount({
    email: "teacher@test.local",
    name: "Primary Teacher",
    departmentId: reference.department.id,
    teacherCode: "TCH-0001",
  });
  const lab = await createLabRecord({
    code: "LAB-A",
    name: "Alpha Lab",
    status: "ACTIVE",
  });
  await assignTeacherToLab({
    labId: lab.id,
    teacherId: teacher.teacher.id,
    adminId: admin.user.id,
  });
  await addBatchToLab({
    labId: lab.id,
    batchId: reference.batch.id,
    academicSessionId: reference.session.id,
    adminId: admin.user.id,
  });

  const secondTeacher = await createTeacherAccount({
    email: "teacher2@test.local",
    name: "Second Teacher",
    departmentId: reference.department.id,
    teacherCode: "TCH-0002",
  });
  const secondLab = await createLabRecord({
    code: "LAB-B",
    name: "Beta Lab",
    status: "ACTIVE",
  });
  await assignTeacherToLab({
    labId: secondLab.id,
    teacherId: secondTeacher.teacher.id,
    adminId: admin.user.id,
  });

  const teacherWithoutLab = await createTeacherAccount({
    email: "nolab@test.local",
    name: "No Lab Teacher",
    departmentId: reference.department.id,
    teacherCode: "TCH-0003",
  });

  return {
    ...reference,
    admin,
    teacher,
    lab,
    secondTeacher,
    secondLab,
    teacherWithoutLab,
  };
}
