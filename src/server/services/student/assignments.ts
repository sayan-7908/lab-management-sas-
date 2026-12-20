import { ForbiddenError, NotFoundError } from "@/server/api/errors";
import { prisma } from "@/server/db/prisma";

interface StudentAccessContext {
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

async function resolveStudentAccess(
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

function isAssignmentTargetedToStudent(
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

export async function listStudentAssignments(userId: string) {
  const access = await resolveStudentAccess(userId);
  const labIds = [...new Set(access.enrollments.map((entry) => entry.labId))];
  if (labIds.length === 0) {
    return {
      student: access.student,
      enrollments: access.enrollments,
      assignments: [],
    };
  }
  const rows = await prisma.assignment.findMany({
    where: {
      status: "PUBLISHED",
      labId: { in: labIds },
    },
    orderBy: [{ dueAt: "asc" }, { title: "asc" }],
    select: {
      id: true,
      labId: true,
      title: true,
      description: true,
      startAt: true,
      dueAt: true,
      allowLateSubmission: true,
      latePenaltyPercent: true,
      publishedAt: true,
      lab: { select: { id: true, code: true, name: true } },
      course: { select: { id: true, code: true, name: true } },
      batches: { select: { batchId: true } },
      questions: { select: { points: true } },
    },
  });
  const now = new Date();
  const assignments = rows
    .filter((assignment) =>
      isAssignmentTargetedToStudent(assignment, access.enrollments),
    )
    .map((assignment) => ({
      id: assignment.id,
      title: assignment.title,
      description: assignment.description,
      startAt: assignment.startAt,
      dueAt: assignment.dueAt,
      allowLateSubmission: assignment.allowLateSubmission,
      latePenaltyPercent: assignment.latePenaltyPercent,
      publishedAt: assignment.publishedAt,
      lab: assignment.lab,
      course: assignment.course,
      questionCount: assignment.questions.length,
      totalPoints: assignment.questions.reduce(
        (sum, question) => sum + question.points,
        0,
      ),
      isOpen:
        assignment.startAt.getTime() <= now.getTime() &&
        assignment.dueAt.getTime() >= now.getTime(),
      isPastDue: assignment.dueAt.getTime() < now.getTime(),
    }));
  return {
    student: access.student,
    enrollments: access.enrollments,
    assignments,
  };
}

export async function getStudentAssignmentDetail(
  userId: string,
  assignmentId: string,
) {
  const access = await resolveStudentAccess(userId);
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
      status: true,
      allowLateSubmission: true,
      latePenaltyPercent: true,
      publishedAt: true,
      lab: { select: { id: true, code: true, name: true } },
      course: { select: { id: true, code: true, name: true } },
      batches: { select: { batchId: true } },
      questions: {
        orderBy: { order: "asc" },
        select: {
          id: true,
          order: true,
          points: true,
          problem: {
            select: {
              id: true,
              slug: true,
              title: true,
              description: true,
              inputFormat: true,
              outputFormat: true,
              constraints: true,
              difficulty: true,
              timeLimitMs: true,
              memoryLimitKb: true,
              templates: {
                orderBy: { language: "asc" },
                select: { language: true, starterCode: true },
              },
              // Hidden test cases are filtered at the query level so their
              // content never enters a student-facing DTO.
              testCases: {
                where: { isHidden: false },
                orderBy: { order: "asc" },
                select: {
                  id: true,
                  input: true,
                  expectedOutput: true,
                  explanation: true,
                  order: true,
                },
              },
              _count: {
                select: {
                  testCases: { where: { isHidden: true } },
                },
              },
            },
          },
        },
      },
    },
  });
  if (
    !assignment ||
    assignment.status !== "PUBLISHED" ||
    !isAssignmentTargetedToStudent(assignment, access.enrollments)
  ) {
    throw new NotFoundError("Assignment not found.");
  }
  const now = new Date();
  return {
    id: assignment.id,
    title: assignment.title,
    description: assignment.description,
    instructions: assignment.instructions,
    startAt: assignment.startAt,
    dueAt: assignment.dueAt,
    allowLateSubmission: assignment.allowLateSubmission,
    latePenaltyPercent: assignment.latePenaltyPercent,
    publishedAt: assignment.publishedAt,
    lab: assignment.lab,
    course: assignment.course,
    questionCount: assignment.questions.length,
    totalPoints: assignment.questions.reduce(
      (sum, question) => sum + question.points,
      0,
    ),
    isOpen:
      assignment.startAt.getTime() <= now.getTime() &&
      assignment.dueAt.getTime() >= now.getTime(),
    isPastDue: assignment.dueAt.getTime() < now.getTime(),
    questions: assignment.questions.map((question) => ({
      id: question.id,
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
        timeLimitMs: question.problem.timeLimitMs,
        memoryLimitKb: question.problem.memoryLimitKb,
        templates: question.problem.templates,
        testCases: question.problem.testCases,
        hiddenTestCount: question.problem._count.testCases,
      },
    })),
  };
}
