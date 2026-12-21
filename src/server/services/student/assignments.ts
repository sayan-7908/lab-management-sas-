import { NotFoundError } from "@/server/api/errors";
import { prisma } from "@/server/db/prisma";
import {
  isAssignmentTargetedToStudent,
  resolveStudentAccess,
} from "@/server/services/student/access";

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

  const problemIds = assignment.questions.map(
    (question) => question.problem.id,
  );
  const progressRows =
    problemIds.length > 0
      ? await prisma.studentProgress.findMany({
          where: {
            studentId: access.student.id,
            problemId: { in: problemIds },
          },
          select: {
            problemId: true,
            status: true,
            attempts: true,
            acceptedCount: true,
            firstSolvedAt: true,
            lastAttemptedAt: true,
          },
        })
      : [];
  const progressByProblem = new Map(
    progressRows.map((progress) => [progress.problemId, progress]),
  );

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
    questions: assignment.questions.map((question) => {
      const progress = progressByProblem.get(question.problem.id);
      return {
        id: question.id,
        order: question.order,
        points: question.points,
        progress: progress
          ? {
              status: progress.status as "ATTEMPTED" | "SOLVED",
              attempts: progress.attempts,
              acceptedCount: progress.acceptedCount,
              firstSolvedAt: progress.firstSolvedAt,
              lastAttemptedAt: progress.lastAttemptedAt,
            }
          : null,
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
      };
    }),
  };
}
