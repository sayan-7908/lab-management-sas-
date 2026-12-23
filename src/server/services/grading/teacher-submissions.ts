import type { Prisma } from "@prisma/client";
import { isLateSubmission } from "@/lib/grading";
import type {
  TeacherSubmissionListQuery,
  TeacherSubmissionDetailQuery,
} from "@/lib/validations/grading";
import { NotFoundError, ValidationError } from "@/server/api/errors";
import { prisma } from "@/server/db/prisma";
import { pageMeta } from "@/server/services/admin/shared";
import {
  requireTeacherLabScope,
  type TeachingDbClient,
} from "@/server/services/teaching/shared";

function parseDateBoundary(value: string, endOfDay: boolean): Date {
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const date = dateOnly
    ? new Date(`${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z`)
    : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new ValidationError("Validation failed.", [
      { path: endOfDay ? "to" : "from", message: "Enter a valid date" },
    ]);
  }
  return date;
}

async function requireLabAssignment(
  client: TeachingDbClient,
  labId: string,
  assignmentId: string,
) {
  const assignment = await client.assignment.findFirst({
    where: { id: assignmentId, labId },
    select: { id: true, labId: true },
  });
  if (!assignment) throw new NotFoundError("Assignment not found.");
  return assignment;
}

async function requireLabBatch(
  client: TeachingDbClient,
  labId: string,
  batchId: string,
) {
  const batch = await client.labBatch.findFirst({
    where: { labId, batchId },
    select: { batchId: true },
  });
  if (!batch) throw new NotFoundError("Batch not found.");
  return batch;
}

async function requireLabStudent(
  client: TeachingDbClient,
  labId: string,
  studentId: string,
) {
  const student = await client.labEnrollment.findFirst({
    where: { labId, studentId },
    select: { id: true },
  });
  if (!student) throw new NotFoundError("Student not found.");
  return student;
}

const submissionListSelect = {
  id: true,
  status: true,
  language: true,
  isRunOnly: true,
  submittedAt: true,
  completedAt: true,
  executionTimeMs: true,
  memoryKb: true,
  passedTests: true,
  totalTests: true,
  student: {
    select: {
      id: true,
      studentId: true,
      rollNumber: true,
      user: { select: { name: true } },
      batch: { select: { id: true, code: true, name: true } },
    },
  },
  problem: {
    select: { id: true, slug: true, title: true, difficulty: true },
  },
  assignmentQuestion: {
    select: {
      id: true,
      order: true,
      points: true,
      assignment: {
        select: {
          id: true,
          labId: true,
          title: true,
          dueAt: true,
          allowLateSubmission: true,
        },
      },
    },
  },
} satisfies Prisma.SubmissionSelect;

type SubmissionListRecord = Prisma.SubmissionGetPayload<{
  select: typeof submissionListSelect;
}>;

function mapSubmissionListItem(record: SubmissionListRecord) {
  const assignment = record.assignmentQuestion?.assignment ?? null;
  return {
    id: record.id,
    status: record.status,
    language: record.language,
    isRunOnly: record.isRunOnly,
    submittedAt: record.submittedAt,
    completedAt: record.completedAt,
    executionTimeMs: record.executionTimeMs,
    memoryKb: record.memoryKb,
    passedTests: record.passedTests,
    totalTests: record.totalTests,
    isLate: assignment
      ? isLateSubmission(record.submittedAt, assignment.dueAt)
      : false,
    student: {
      id: record.student.id,
      studentId: record.student.studentId,
      rollNumber: record.student.rollNumber,
      name: record.student.user.name,
      batch: record.student.batch,
    },
    assignment: assignment
      ? {
          id: assignment.id,
          title: assignment.title,
          dueAt: assignment.dueAt,
          allowLateSubmission: assignment.allowLateSubmission,
        }
      : null,
    question: record.assignmentQuestion
      ? {
          id: record.assignmentQuestion.id,
          order: record.assignmentQuestion.order,
          points: record.assignmentQuestion.points,
        }
      : null,
    problem: record.problem,
  };
}

/**
 * Lab-scoped teacher submission dashboard. Scope comes exclusively from the
 * active TeacherLabAssignment; explicit filters referencing another lab's
 * assignment, batch, or student collapse to 404.
 */
export async function listTeacherSubmissions(
  userId: string,
  query: TeacherSubmissionListQuery,
) {
  const scope = await requireTeacherLabScope(userId);
  const labId = scope.lab.id;

  if (query.assignmentId) {
    await requireLabAssignment(prisma, labId, query.assignmentId);
  }
  if (query.batchId) {
    await requireLabBatch(prisma, labId, query.batchId);
  }
  if (query.studentId) {
    await requireLabStudent(prisma, labId, query.studentId);
  }

  const and: Prisma.SubmissionWhereInput[] = [
    {
      OR: [
        { labId },
        { assignmentQuestion: { assignment: { labId } } },
      ],
    },
  ];
  if (query.kind === "submissions") and.push({ isRunOnly: false });
  if (query.kind === "runs") and.push({ isRunOnly: true });
  if (query.assignmentId) {
    and.push({ assignmentQuestion: { assignmentId: query.assignmentId } });
  }
  if (query.studentId) and.push({ studentId: query.studentId });
  if (query.batchId) {
    and.push({
      student: {
        enrollments: { some: { labId, batchId: query.batchId } },
      },
    });
  }
  if (query.status) and.push({ status: query.status });
  if (query.from) {
    and.push({ submittedAt: { gte: parseDateBoundary(query.from, false) } });
  }
  if (query.to) {
    and.push({ submittedAt: { lte: parseDateBoundary(query.to, true) } });
  }
  if (query.q) {
    const q = query.q;
    and.push({
      OR: [
        { student: { studentId: { contains: q, mode: "insensitive" } } },
        { student: { rollNumber: { contains: q, mode: "insensitive" } } },
        { student: { user: { name: { contains: q, mode: "insensitive" } } } },
        { problem: { title: { contains: q, mode: "insensitive" } } },
        {
          assignmentQuestion: {
            assignment: { title: { contains: q, mode: "insensitive" } },
          },
        },
      ],
    });
  }

  const where: Prisma.SubmissionWhereInput = { AND: and };
  const direction = query.order;
  const orderBy: Prisma.SubmissionOrderByWithRelationInput[] =
    query.sort === "student"
      ? [{ student: { user: { name: direction } } }, { submittedAt: "desc" }]
      : query.sort === "status"
        ? [{ status: direction }, { submittedAt: "desc" }]
        : query.sort === "problem"
          ? [{ problem: { title: direction } }, { submittedAt: "desc" }]
          : [{ submittedAt: direction }, { id: "desc" }];

  const [items, total] = await Promise.all([
    prisma.submission.findMany({
      where,
      orderBy,
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: submissionListSelect,
    }),
    prisma.submission.count({ where }),
  ]);

  return {
    lab: scope.lab,
    items: items.map(mapSubmissionListItem),
    meta: pageMeta(query.page, query.pageSize, total),
  };
}

export async function getTeacherSubmissionFilterOptions(userId: string) {
  const scope = await requireTeacherLabScope(userId);
  const labId = scope.lab.id;
  const [assignments, batches, enrollments] = await Promise.all([
    prisma.assignment.findMany({
      where: { labId },
      orderBy: [{ dueAt: "desc" }, { title: "asc" }],
      select: { id: true, title: true, status: true, dueAt: true },
    }),
    prisma.labBatch.findMany({
      where: { labId },
      orderBy: { batch: { code: "asc" } },
      select: {
        batch: { select: { id: true, code: true, name: true } },
      },
    }),
    prisma.labEnrollment.findMany({
      where: { labId },
      orderBy: { student: { user: { name: "asc" } } },
      select: {
        status: true,
        batchId: true,
        student: {
          select: {
            id: true,
            studentId: true,
            rollNumber: true,
            user: { select: { name: true } },
          },
        },
      },
    }),
  ]);

  const batchMap = new Map<
    string,
    { id: string; code: string; name: string }
  >();
  for (const row of batches) batchMap.set(row.batch.id, row.batch);
  const studentMap = new Map<
    string,
    {
      id: string;
      studentId: string;
      rollNumber: string | null;
      name: string;
      batch: { id: string; code: string; name: string } | null;
      active: boolean;
    }
  >();
  for (const row of enrollments) {
    const existing = studentMap.get(row.student.id);
    if (existing) {
      if (row.status === "ACTIVE") existing.active = true;
      continue;
    }
    studentMap.set(row.student.id, {
      id: row.student.id,
      studentId: row.student.studentId,
      rollNumber: row.student.rollNumber,
      name: row.student.user.name,
      batch: batchMap.get(row.batchId) ?? null,
      active: row.status === "ACTIVE",
    });
  }

  return {
    lab: scope.lab,
    assignments,
    batches: [...batchMap.values()],
    students: [...studentMap.values()],
  };
}

const submissionDetailSelect = {
  id: true,
  studentId: true,
  problemId: true,
  assignmentQuestionId: true,
  labId: true,
  language: true,
  sourceCode: true,
  customInput: true,
  isRunOnly: true,
  status: true,
  compileOutput: true,
  stdout: true,
  stderr: true,
  judgeToken: true,
  executionTimeMs: true,
  memoryKb: true,
  passedTests: true,
  totalTests: true,
  submittedAt: true,
  startedAt: true,
  completedAt: true,
  student: {
    select: {
      id: true,
      studentId: true,
      rollNumber: true,
      user: { select: { name: true, email: true } },
      batch: { select: { id: true, code: true, name: true } },
    },
  },
  problem: {
    select: {
      id: true,
      slug: true,
      title: true,
      difficulty: true,
      timeLimitMs: true,
      memoryLimitKb: true,
    },
  },
  assignmentQuestion: {
    select: {
      id: true,
      order: true,
      points: true,
      assignment: {
        select: {
          id: true,
          labId: true,
          title: true,
          dueAt: true,
          startAt: true,
          allowLateSubmission: true,
          latePenaltyPercent: true,
          lab: { select: { id: true, code: true, name: true } },
        },
      },
    },
  },
  results: {
    orderBy: { order: "asc" },
    select: {
      id: true,
      testCaseId: true,
      order: true,
      verdict: true,
      isHiddenSnapshot: true,
      executionTimeMs: true,
      memoryKb: true,
      stdout: true,
      stderr: true,
      testCase: {
        select: {
          id: true,
          order: true,
          input: true,
          expectedOutput: true,
          explanation: true,
          isHidden: true,
        },
      },
    },
  },
} satisfies Prisma.SubmissionSelect;

type SubmissionDetailRecord = Prisma.SubmissionGetPayload<{
  select: typeof submissionDetailSelect;
}>;

async function loadScopedSubmission(
  labId: string,
  submissionId: string,
): Promise<SubmissionDetailRecord> {
  const submission = await prisma.submission.findUnique({
    where: { id: submissionId },
    select: submissionDetailSelect,
  });
  if (!submission) throw new NotFoundError("Submission not found.");
  const assignmentLabId = submission.assignmentQuestion?.assignment.labId ?? null;
  const inScope = assignmentLabId
    ? assignmentLabId === labId
    : submission.labId === labId;
  if (!inScope) throw new NotFoundError("Submission not found.");
  return submission;
}

async function mapSubmissionDetail(record: SubmissionDetailRecord) {
  const assignment = record.assignmentQuestion?.assignment ?? null;
  const attemptRows = assignment
    ? await prisma.submission.findMany({
        where: {
          studentId: record.studentId,
          problemId: record.problemId,
          assignmentQuestionId: record.assignmentQuestionId,
        },
        orderBy: [{ submittedAt: "desc" }, { id: "desc" }],
        take: 50,
        select: {
          id: true,
          status: true,
          language: true,
          isRunOnly: true,
          submittedAt: true,
          completedAt: true,
          passedTests: true,
          totalTests: true,
        },
      })
    : await prisma.submission.findMany({
        where: {
          studentId: record.studentId,
          problemId: record.problemId,
          assignmentQuestionId: null,
        },
        orderBy: [{ submittedAt: "desc" }, { id: "desc" }],
        take: 50,
        select: {
          id: true,
          status: true,
          language: true,
          isRunOnly: true,
          submittedAt: true,
          completedAt: true,
          passedTests: true,
          totalTests: true,
        },
      });
  const latestAccepted = attemptRows.find(
    (entry) => !entry.isRunOnly && entry.status === "ACCEPTED",
  );
  const grade = assignment
    ? await prisma.assignmentGrade.findUnique({
        where: {
          assignmentId_studentId: {
            assignmentId: assignment.id,
            studentId: record.studentId,
          },
        },
        select: {
          id: true,
          status: true,
          autoScore: true,
          finalScore: true,
          feedback: true,
          isLate: true,
          finalizedAt: true,
        },
      })
    : null;

  return {
    id: record.id,
    status: record.status,
    language: record.language,
    isRunOnly: record.isRunOnly,
    sourceCode: record.sourceCode,
    customInput: record.isRunOnly ? record.customInput : null,
    compileOutput:
      record.status === "SYSTEM_ERROR" ? null : (record.compileOutput ?? null),
    // Top-level output is only exposed for run-only executions; graded suite
    // output is withheld so hidden test output can never leak.
    stdout: record.isRunOnly ? record.stdout : null,
    stderr: record.isRunOnly ? record.stderr : null,
    executionTimeMs: record.executionTimeMs,
    memoryKb: record.memoryKb,
    passedTests: record.passedTests,
    totalTests: record.totalTests,
    submittedAt: record.submittedAt,
    startedAt: record.startedAt,
    completedAt: record.completedAt,
    isLate: assignment
      ? isLateSubmission(record.submittedAt, assignment.dueAt)
      : false,
    student: {
      id: record.student.id,
      studentId: record.student.studentId,
      rollNumber: record.student.rollNumber,
      name: record.student.user.name,
      email: record.student.user.email,
      batch: record.student.batch,
    },
    assignment: assignment
      ? {
          id: assignment.id,
          title: assignment.title,
          labId: assignment.labId,
          lab: assignment.lab,
          startAt: assignment.startAt,
          dueAt: assignment.dueAt,
          allowLateSubmission: assignment.allowLateSubmission,
          latePenaltyPercent: assignment.latePenaltyPercent,
        }
      : null,
    question: record.assignmentQuestion
      ? {
          id: record.assignmentQuestion.id,
          order: record.assignmentQuestion.order,
          points: record.assignmentQuestion.points,
        }
      : null,
    problem: record.problem,
    results: record.results.map((result) => {
      const hidden = result.isHiddenSnapshot || result.testCase?.isHidden === true;
      if (hidden) {
        // Verify hidden test inputs, expected outputs, stdout, and stderr are
        // never serialized for anyone other than the judge worker.
        return {
          id: result.id,
          order: result.order,
          verdict: result.verdict,
          isHidden: true,
          executionTimeMs: result.executionTimeMs,
          memoryKb: result.memoryKb,
        };
      }
      return {
        id: result.id,
        order: result.order,
        verdict: result.verdict,
        isHidden: false,
        executionTimeMs: result.executionTimeMs,
        memoryKb: result.memoryKb,
        testCaseId: result.testCaseId,
        input: result.testCase?.input ?? null,
        expectedOutput: result.testCase?.expectedOutput ?? null,
        explanation: result.testCase?.explanation ?? null,
        stdout: result.stdout,
        stderr: result.stderr,
      };
    }),
    attempts: attemptRows,
    latestAcceptedSubmissionId: latestAccepted?.id ?? null,
    isLatestAccepted: latestAccepted?.id === record.id,
    grade,
  };
}

export async function getTeacherSubmissionDetail(
  userId: string,
  submissionId: string,
  query: TeacherSubmissionDetailQuery = {},
) {
  const scope = await requireTeacherLabScope(userId);
  const submission = await loadScopedSubmission(scope.lab.id, submissionId);
  const detail = await mapSubmissionDetail(submission);

  let comparison: Awaited<ReturnType<typeof mapSubmissionDetail>> | null = null;
  if (query.compareId) {
    const other = await loadScopedSubmission(scope.lab.id, query.compareId);
    if (other.studentId !== submission.studentId) {
      throw new NotFoundError("Submission not found.");
    }
    comparison = await mapSubmissionDetail(other);
  }

  return {
    submission: detail,
    comparison,
  };
}

export type TeacherSubmissionDetail = Awaited<
  ReturnType<typeof getTeacherSubmissionDetail>
>;
