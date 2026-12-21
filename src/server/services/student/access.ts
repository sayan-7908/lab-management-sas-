import { ForbiddenError, NotFoundError } from "@/server/api/errors";
import { prisma } from "@/server/db/prisma";

export interface StudentAccessContext {
  student: {
    id: string;
    studentId: string;
    rollNumber: string | null;
    admissionYear: number;
    user: { name: string; email: string };
    department: { id: string; code: string; name: string };
    currentSemester: { id: string; number: number; label: string };
    batch: { id: string; code: string; name: string } | null;
  };
  enrollments: Array<{
    id: string;
    labId: string;
    batchId: string;
    academicSession: { id: string; name: string; isActive: boolean };
    lab: { id: string; code: string; name: string };
  }>;
}

export async function resolveStudentAccess(
  userId: string,
): Promise<StudentAccessContext> {
  const student = await prisma.student.findUnique({
    where: { userId },
    select: {
      id: true,
      studentId: true,
      rollNumber: true,
      admissionYear: true,
      user: { select: { name: true, email: true } },
      department: { select: { id: true, code: true, name: true } },
      currentSemester: { select: { id: true, number: true, label: true } },
      batch: { select: { id: true, code: true, name: true } },
      enrollments: {
        where: { status: "ACTIVE" },
        select: {
          id: true,
          labId: true,
          batchId: true,
          academicSession: { select: { id: true, name: true, isActive: true } },
          lab: { select: { id: true, code: true, name: true } },
        },
      },
    },
  });
  if (!student) {
    throw new ForbiddenError(
      "No student profile is linked to this account.",
      "STUDENT_PROFILE_MISSING",
    );
  }
  return {
    student: {
      id: student.id,
      studentId: student.studentId,
      rollNumber: student.rollNumber,
      admissionYear: student.admissionYear,
      user: student.user,
      department: student.department,
      currentSemester: student.currentSemester,
      batch: student.batch,
    },
    enrollments: student.enrollments,
  };
}

export function isAssignmentTargetedToStudent(
  assignment: { labId: string; batches: Array<{ batchId: string }> },
  enrollments: StudentAccessContext["enrollments"],
): boolean {
  const labEnrollments = enrollments.filter(
    (enrollment) => enrollment.labId === assignment.labId,
  );
  if (labEnrollments.length === 0) return false;
  if (assignment.batches.length === 0) return true;
  const targetBatches = new Set(
    assignment.batches.map((entry) => entry.batchId),
  );
  return labEnrollments.some((enrollment) =>
    targetBatches.has(enrollment.batchId),
  );
}

export interface TargetedAssignmentRow {
  id: string;
  labId: string;
  title: string;
  description: string;
  instructions: string | null;
  startAt: Date;
  dueAt: Date;
  allowLateSubmission: boolean;
  latePenaltyPercent: number;
  publishedAt: Date | null;
  lab: { id: string; code: string; name: string };
  course: { id: string; code: string; name: string } | null;
  batches: Array<{ batchId: string }>;
  questions: Array<{
    id: string;
    order: number;
    points: number;
    problemId: string;
  }>;
}

/**
 * Loads published assignments in the student's active labs and keeps only the
 * ones targeted to the student's enrolled batches. Used by every student
 * assignment, problem, dashboard, and submission entry point.
 */
export async function listTargetedPublishedAssignments(
  access: StudentAccessContext,
  orderBy: "dueAt" | "title" = "dueAt",
): Promise<TargetedAssignmentRow[]> {
  const labIds = [...new Set(access.enrollments.map((entry) => entry.labId))];
  if (labIds.length === 0) return [];
  const rows = await prisma.assignment.findMany({
    where: {
      status: "PUBLISHED",
      labId: { in: labIds },
    },
    orderBy:
      orderBy === "title"
        ? [{ title: "asc" }]
        : [{ dueAt: "asc" }, { title: "asc" }],
    select: {
      id: true,
      labId: true,
      title: true,
      description: true,
      instructions: true,
      startAt: true,
      dueAt: true,
      allowLateSubmission: true,
      latePenaltyPercent: true,
      publishedAt: true,
      lab: { select: { id: true, code: true, name: true } },
      course: { select: { id: true, code: true, name: true } },
      batches: { select: { batchId: true } },
      questions: {
        orderBy: { order: "asc" },
        select: { id: true, order: true, points: true, problemId: true },
      },
    },
  });
  return rows.filter((assignment) =>
    isAssignmentTargetedToStudent(assignment, access.enrollments),
  );
}

export interface ResolvedAssignmentContext {
  assignment: TargetedAssignmentRow;
  question: TargetedAssignmentRow["questions"][number];
}

/**
 * Resolves the optional assignment context for a problem. When an explicit
 * assignment ID is supplied it must be published, targeted to the student,
 * and contain the problem. When omitted, the earliest open targeted assignment
 * containing the problem is preferred.
 */
export async function resolveTargetedAssignmentForProblem(
  access: StudentAccessContext,
  problemId: string,
  assignmentId: string | null | undefined,
  now: Date = new Date(),
): Promise<ResolvedAssignmentContext | null> {
  if (assignmentId) {
    const assignment = await prisma.assignment.findUnique({
      where: { id: assignmentId },
      select: {
        id: true,
        labId: true,
        title: true,
        description: true,
        instructions: true,
        startAt: true,
        dueAt: true,
        allowLateSubmission: true,
        latePenaltyPercent: true,
        publishedAt: true,
        status: true,
        lab: { select: { id: true, code: true, name: true } },
        course: { select: { id: true, code: true, name: true } },
        batches: { select: { batchId: true } },
        questions: {
          where: { problemId },
          orderBy: { order: "asc" },
          select: { id: true, order: true, points: true, problemId: true },
        },
      },
    });
    if (
      !assignment ||
      assignment.status !== "PUBLISHED" ||
      !isAssignmentTargetedToStudent(assignment, access.enrollments) ||
      assignment.questions.length === 0
    ) {
      throw new NotFoundError("Assignment not found.");
    }
    const question = assignment.questions[0]!;
    const { status: _status, ...targeted } = assignment;
    void _status;
    return { assignment: targeted, question };
  }

  const assignments = await listTargetedPublishedAssignments(access);
  const candidates: ResolvedAssignmentContext[] = [];
  for (const assignment of assignments) {
    const question = assignment.questions.find(
      (entry) => entry.problemId === problemId,
    );
    if (question) candidates.push({ assignment, question });
  }
  if (candidates.length === 0) return null;

  const open = candidates.find(
    (candidate) =>
      candidate.assignment.startAt.getTime() <= now.getTime() &&
      candidate.assignment.dueAt.getTime() >= now.getTime(),
  );
  if (open) return open;
  const lateAllowed = candidates.find(
    (candidate) =>
      candidate.assignment.dueAt.getTime() < now.getTime() &&
      candidate.assignment.allowLateSubmission,
  );
  return lateAllowed ?? candidates[0] ?? null;
}
