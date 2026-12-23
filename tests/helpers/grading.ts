import type { SubmissionStatus } from "@prisma/client";
import { prisma } from "@/server/db/prisma";
import {
  createAssignmentFixture,
  createProblemFixture,
  createStudentAccount,
  enrollStudentInLab,
  FUTURE_DUE,
  FUTURE_START,
  setupTeachingWorld,
} from "./teaching";

export const GRADING_START = FUTURE_START;
export const GRADING_DUE = FUTURE_DUE;

export async function setupGradingWorld(options: {
  allowLateSubmission?: boolean;
  latePenaltyPercent?: number;
  dueAt?: Date;
  startAt?: Date;
  title?: string;
  points?: [number, number];
} = {}) {
  const world = await setupTeachingWorld();
  const studentA = await createStudentAccount({
    email: "grade-student-a@test.local",
    name: "Aarav Mehta",
    departmentId: world.department.id,
    semesterId: world.semester.id,
    batchId: world.batch.id,
    studentCode: "STU-5001",
    rollNumber: "ROLL-001",
  });
  await enrollStudentInLab({
    labId: world.lab.id,
    studentId: studentA.student.id,
    batchId: world.batch.id,
    academicSessionId: world.session.id,
  });
  const studentB = await createStudentAccount({
    email: "grade-student-b@test.local",
    name: "Bhavna Rao",
    departmentId: world.department.id,
    semesterId: world.semester.id,
    batchId: world.batch.id,
    studentCode: "STU-5002",
    rollNumber: "ROLL-002",
  });
  await enrollStudentInLab({
    labId: world.lab.id,
    studentId: studentB.student.id,
    batchId: world.batch.id,
    academicSessionId: world.session.id,
  });

  const [pointsQ1, pointsQ2] = options.points ?? [20, 10];
  const problemOne = await createProblemFixture({
    labId: world.lab.id,
    createdById: world.teacher.user.id,
    title: "Grade Problem One",
    slug: `grade-problem-one-${Math.random().toString(36).slice(2, 8)}`,
    status: "PUBLISHED",
    visibility: "LAB",
    templates: [{ language: "PYTHON", starterCode: "def solve():\n    pass\n" }],
    testCases: [
      { input: "visible-one\n", expectedOutput: "out-one\n", isHidden: false },
      { input: "hidden-one\n", expectedOutput: "hidden-out-one\n", isHidden: true },
    ],
  });
  const problemTwo = await createProblemFixture({
    labId: world.lab.id,
    createdById: world.teacher.user.id,
    title: "Grade Problem Two",
    slug: `grade-problem-two-${Math.random().toString(36).slice(2, 8)}`,
    status: "PUBLISHED",
    visibility: "LAB",
    templates: [{ language: "PYTHON", starterCode: "def solve():\n    pass\n" }],
    testCases: [
      { input: "visible-two\n", expectedOutput: "out-two\n", isHidden: false },
      { input: "hidden-two\n", expectedOutput: "hidden-out-two\n", isHidden: true },
    ],
  });
  const assignment = await createAssignmentFixture({
    labId: world.lab.id,
    createdById: world.teacher.user.id,
    title: options.title ?? "Grading Assignment",
    status: "PUBLISHED",
    startAt: options.startAt ?? GRADING_START,
    dueAt: options.dueAt ?? GRADING_DUE,
    allowLateSubmission: options.allowLateSubmission ?? false,
    latePenaltyPercent: options.latePenaltyPercent ?? 0,
    batchIds: [world.batch.id],
    questions: [
      { problemId: problemOne.id, points: pointsQ1, order: 1 },
      { problemId: problemTwo.id, points: pointsQ2, order: 2 },
    ],
  });
  return {
    ...world,
    studentA,
    studentB,
    students: [studentA, studentB],
    problemOne,
    problemTwo,
    assignment,
    questionOne: assignment.questions[0]!,
    questionTwo: assignment.questions[1]!,
  };
}

export async function createSubmission(options: {
  studentId: string;
  problemId: string;
  assignmentQuestionId?: string | null;
  labId?: string | null;
  isRunOnly?: boolean;
  customInput?: string | null;
  status?: SubmissionStatus;
  submittedAt?: Date;
  language?: "PYTHON" | "CPP" | "JAVA" | "C" | "JAVASCRIPT";
  sourceCode?: string;
  stdout?: string | null;
  stderr?: string | null;
  compileOutput?: string | null;
}) {
  const submittedAt = options.submittedAt ?? new Date("2026-12-20T10:00:00.000Z");
  return prisma.submission.create({
    data: {
      studentId: options.studentId,
      problemId: options.problemId,
      assignmentQuestionId: options.assignmentQuestionId ?? null,
      labId: options.labId ?? null,
      language: options.language ?? "PYTHON",
      sourceCode: options.sourceCode ?? "print('grade')",
      customInput: options.customInput ?? null,
      isRunOnly: options.isRunOnly ?? false,
      status: options.status ?? "ACCEPTED",
      stdout: options.stdout ?? null,
      stderr: options.stderr ?? null,
      compileOutput: options.compileOutput ?? null,
      submittedAt,
      startedAt: submittedAt,
      completedAt: new Date(submittedAt.getTime() + 1_000),
      passedTests: options.status === "ACCEPTED" ? 2 : 1,
      totalTests: 2,
    },
  });
}
