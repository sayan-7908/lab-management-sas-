import type { Prisma } from "@prisma/client";
import { NotFoundError } from "@/server/api/errors";
import { prisma } from "@/server/db/prisma";
import { pageMeta } from "@/server/services/admin/shared";
import type { TeacherRosterQuery } from "@/lib/validations/teaching";
import { getTeacherDashboardData } from "@/server/services/dashboard";
import { getTeacherLabSubmissionMetrics } from "@/server/services/grading/analytics";
import {
  requireTeacherLabScope,
  resolveTeacherLabScope,
} from "@/server/services/teaching/shared";

export interface TeacherWorkspaceOverview {
  profile: Awaited<ReturnType<typeof getTeacherDashboardData>>["profile"];
  assignment: Awaited<ReturnType<typeof getTeacherDashboardData>>["assignment"];
  labId: string | null;
  counts: {
    activeStudents: number;
    totalEnrollments: number;
    labBatches: number;
    scheduleSlots: number;
    draftAssignments: number;
    publishedAssignments: number;
    archivedAssignments: number;
    activeAssignments: number;
    problemBank: number;
    draftProblems: number;
    publishedProblems: number;
  };
  upcomingDeadlines: Array<{
    id: string;
    title: string;
    startAt: Date;
    dueAt: Date;
    status: string;
    questionCount: number;
    totalPoints: number;
    batchCount: number;
  }>;
  recentAssignments: Array<{
    id: string;
    title: string;
    status: string;
    startAt: Date;
    dueAt: Date;
    questionCount: number;
    totalPoints: number;
    batchCount: number;
    updatedAt: Date;
  }>;
  recentProblems: Array<{
    id: string;
    title: string;
    difficulty: string;
    status: string;
    updatedAt: Date;
  }>;
  submissions: {
    available: boolean;
    pendingEvaluation: number;
    completionRate: number;
    averagePerformance: number | null;
    note: string;
  };
}

const SUBMISSIONS_NOTE =
  "Live metrics calculated from submissions, accepted question credit, and grading records in your assigned lab.";

export async function getTeacherWorkspaceOverview(
  userId: string,
): Promise<TeacherWorkspaceOverview> {
  const [dashboard, scope] = await Promise.all([
    getTeacherDashboardData(userId),
    resolveTeacherLabScope(userId),
  ]);
  const emptyCounts: TeacherWorkspaceOverview["counts"] = {
    activeStudents: 0,
    totalEnrollments: 0,
    labBatches: 0,
    scheduleSlots: 0,
    draftAssignments: 0,
    publishedAssignments: 0,
    archivedAssignments: 0,
    activeAssignments: 0,
    problemBank: 0,
    draftProblems: 0,
    publishedProblems: 0,
  };
  if (!scope) {
    return {
      profile: dashboard.profile,
      assignment: dashboard.assignment,
      labId: null,
      counts: emptyCounts,
      upcomingDeadlines: [],
      recentAssignments: [],
      recentProblems: [],
      submissions: {
        available: false,
        pendingEvaluation: 0,
        completionRate: 0,
        averagePerformance: null,
        note: "No active lab is assigned to your teacher account.",
      },
    };
  }

  const labId = scope.lab.id;
  const now = new Date();
  const [
    activeStudents,
    totalEnrollments,
    labBatches,
    scheduleSlots,
    assignmentStatusGroups,
    openAssignments,
    problemCount,
    problemStatusGroups,
    upcomingRows,
    recentAssignmentRows,
    recentProblemRows,
    submissionMetrics,
  ] = await Promise.all([
    prisma.labEnrollment.count({ where: { labId, status: "ACTIVE" } }),
    prisma.labEnrollment.count({ where: { labId } }),
    prisma.labBatch.count({ where: { labId } }),
    prisma.labSchedule.count({ where: { labId, isActive: true } }),
    prisma.assignment.groupBy({
      by: ["status"],
      where: { labId },
      _count: { _all: true },
    }),
    prisma.assignment.count({
      where: { labId, status: "PUBLISHED", dueAt: { gte: now } },
    }),
    prisma.problem.count({ where: { labId } }),
    prisma.problem.groupBy({
      by: ["status"],
      where: { labId },
      _count: { _all: true },
    }),
    prisma.assignment.findMany({
      where: { labId, status: "PUBLISHED", dueAt: { gte: now } },
      orderBy: { dueAt: "asc" },
      take: 5,
      select: {
        id: true,
        title: true,
        startAt: true,
        dueAt: true,
        status: true,
        questions: { select: { points: true } },
        batches: { select: { id: true } },
      },
    }),
    prisma.assignment.findMany({
      where: { labId },
      orderBy: { updatedAt: "desc" },
      take: 5,
      select: {
        id: true,
        title: true,
        status: true,
        startAt: true,
        dueAt: true,
        updatedAt: true,
        questions: { select: { points: true } },
        batches: { select: { id: true } },
      },
    }),
    prisma.problem.findMany({
      where: { labId },
      orderBy: { updatedAt: "desc" },
      take: 5,
      select: {
        id: true,
        title: true,
        difficulty: true,
        status: true,
        updatedAt: true,
      },
    }),
    getTeacherLabSubmissionMetrics(labId),
  ]);

  const assignmentCounts = { DRAFT: 0, PUBLISHED: 0, ARCHIVED: 0 };
  for (const group of assignmentStatusGroups) {
    assignmentCounts[group.status] = group._count._all;
  }
  const problemCounts = { DRAFT: 0, PUBLISHED: 0, ARCHIVED: 0 };
  for (const group of problemStatusGroups) {
    problemCounts[group.status] = group._count._all;
  }

  const mapAssignmentSummary = (assignment: {
    id: string;
    title: string;
    status: string;
    startAt: Date;
    dueAt: Date;
    questions: Array<{ points: number }>;
    batches: Array<{ id: string }>;
  }) => ({
    id: assignment.id,
    title: assignment.title,
    status: assignment.status,
    startAt: assignment.startAt,
    dueAt: assignment.dueAt,
    questionCount: assignment.questions.length,
    totalPoints: assignment.questions.reduce(
      (sum, question) => sum + question.points,
      0,
    ),
    batchCount: assignment.batches.length,
  });

  return {
    profile: dashboard.profile,
    assignment: dashboard.assignment,
    labId,
    counts: {
      activeStudents,
      totalEnrollments,
      labBatches,
      scheduleSlots,
      draftAssignments: assignmentCounts.DRAFT,
      publishedAssignments: assignmentCounts.PUBLISHED,
      archivedAssignments: assignmentCounts.ARCHIVED,
      activeAssignments: openAssignments,
      problemBank: problemCount,
      draftProblems: problemCounts.DRAFT,
      publishedProblems: problemCounts.PUBLISHED,
    },
    upcomingDeadlines: upcomingRows.map(mapAssignmentSummary),
    recentAssignments: recentAssignmentRows.map((assignment) => ({
      ...mapAssignmentSummary(assignment),
      updatedAt: assignment.updatedAt,
    })),
    recentProblems: recentProblemRows,
    submissions: {
      available: true,
      pendingEvaluation: submissionMetrics.pendingEvaluation,
      completionRate: submissionMetrics.completionRate,
      averagePerformance: submissionMetrics.averagePerformance,
      note: SUBMISSIONS_NOTE,
    },
  };
}

export async function getTeacherLabOverview(userId: string) {
  const scope = await resolveTeacherLabScope(userId);
  if (!scope) return null;

  const [assignment, batches, schedules, enrollmentGroups] = await Promise.all([
    prisma.teacherLabAssignment.findFirst({
      where: {
        teacherId: scope.teacherId,
        labId: scope.lab.id,
        unassignedAt: null,
      },
      orderBy: { assignedAt: "desc" },
      select: {
        id: true,
        assignedAt: true,
        reason: true,
        assignedBy: { select: { id: true, name: true, email: true } },
        teacher: {
          select: {
            id: true,
            teacherId: true,
            designation: true,
            user: { select: { name: true, email: true } },
            department: { select: { id: true, code: true, name: true } },
          },
        },
      },
    }),
    prisma.labBatch.findMany({
      where: { labId: scope.lab.id },
      orderBy: [{ createdAt: "desc" }],
      select: {
        id: true,
        createdAt: true,
        batch: {
          select: {
            id: true,
            code: true,
            name: true,
            admissionYear: true,
            department: { select: { id: true, code: true, name: true } },
          },
        },
        academicSession: {
          select: { id: true, name: true, isActive: true },
        },
      },
    }),
    prisma.labSchedule.findMany({
      where: { labId: scope.lab.id },
      orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }],
      select: {
        id: true,
        dayOfWeek: true,
        startTime: true,
        endTime: true,
        room: true,
        isActive: true,
        batch: { select: { id: true, code: true, name: true } },
        course: { select: { id: true, code: true, name: true } },
        academicSession: { select: { id: true, name: true, isActive: true } },
      },
    }),
    prisma.labEnrollment.groupBy({
      by: ["status"],
      where: { labId: scope.lab.id },
      _count: { _all: true },
    }),
  ]);

  const enrollmentCounts = { ACTIVE: 0, DROPPED: 0, COMPLETED: 0 };
  for (const group of enrollmentGroups) {
    enrollmentCounts[group.status] = group._count._all;
  }

  return {
    scope,
    teacherAssignment: assignment,
    batches,
    schedules,
    enrollmentCounts,
  };
}

export async function listTeacherLabRoster(
  userId: string,
  query: TeacherRosterQuery,
) {
  const scope = await requireTeacherLabScope(userId);
  const studentFilter: Prisma.StudentWhereInput = query.q
    ? {
        OR: [
          { studentId: { contains: query.q, mode: "insensitive" } },
          { rollNumber: { contains: query.q, mode: "insensitive" } },
          { user: { name: { contains: query.q, mode: "insensitive" } } },
          { user: { email: { contains: query.q, mode: "insensitive" } } },
        ],
      }
    : {};
  const where: Prisma.LabEnrollmentWhereInput = {
    labId: scope.lab.id,
    ...(query.status ? { status: query.status } : {}),
    ...(query.batchId ? { batchId: query.batchId } : {}),
    ...(query.q ? { student: { is: studentFilter } } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.labEnrollment.findMany({
      where,
      orderBy: [{ enrolledAt: "desc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: {
        id: true,
        status: true,
        source: true,
        enrolledAt: true,
        droppedAt: true,
        batch: { select: { id: true, code: true, name: true } },
        academicSession: { select: { id: true, name: true, isActive: true } },
        student: {
          select: {
            id: true,
            studentId: true,
            rollNumber: true,
            admissionYear: true,
            user: { select: { id: true, name: true, email: true, status: true } },
            department: { select: { id: true, code: true, name: true } },
            currentSemester: { select: { id: true, number: true, label: true } },
            batch: { select: { id: true, code: true, name: true } },
          },
        },
      },
    }),
    prisma.labEnrollment.count({ where }),
  ]);
  return {
    items: rows,
    meta: pageMeta(query.page, query.pageSize, total),
  };
}

export async function getTeacherLabStudentDetail(
  userId: string,
  studentId: string,
) {
  const scope = await requireTeacherLabScope(userId);
  const student = await prisma.student.findUnique({
    where: { id: studentId },
    select: {
      id: true,
      studentId: true,
      rollNumber: true,
      admissionYear: true,
      user: { select: { id: true, name: true, email: true, status: true } },
      department: { select: { id: true, code: true, name: true } },
      currentSemester: { select: { id: true, number: true, label: true } },
      batch: { select: { id: true, code: true, name: true } },
      enrollments: {
        where: { labId: scope.lab.id },
        orderBy: { enrolledAt: "desc" },
        select: {
          id: true,
          status: true,
          source: true,
          enrolledAt: true,
          droppedAt: true,
          batch: { select: { id: true, code: true, name: true } },
          academicSession: { select: { id: true, name: true, isActive: true } },
        },
      },
    },
  });
  if (!student || student.enrollments.length === 0) {
    throw new NotFoundError("Student not found.");
  }

  const enrollmentBatchIds = new Set(
    student.enrollments.map((enrollment) => enrollment.batch.id),
  );
  const activeEnrollmentBatchIds = new Set(
    student.enrollments
      .filter((enrollment) => enrollment.status === "ACTIVE")
      .map((enrollment) => enrollment.batch.id),
  );
  const publishedAssignments = await prisma.assignment.findMany({
    where: { labId: scope.lab.id, status: "PUBLISHED" },
    orderBy: { dueAt: "asc" },
    select: {
      id: true,
      title: true,
      startAt: true,
      dueAt: true,
      allowLateSubmission: true,
      latePenaltyPercent: true,
      batches: { select: { batchId: true } },
      questions: { select: { points: true } },
    },
  });
  const isTargeted = (batchIds: string[], allowed: Set<string>) =>
    batchIds.length === 0 || batchIds.some((batchId) => allowed.has(batchId));

  const targetedAssignments = publishedAssignments
    .filter((assignment) =>
      isTargeted(
        assignment.batches.map((entry) => entry.batchId),
        enrollmentBatchIds,
      ),
    )
    .map((assignment) => ({
      id: assignment.id,
      title: assignment.title,
      startAt: assignment.startAt,
      dueAt: assignment.dueAt,
      allowLateSubmission: assignment.allowLateSubmission,
      latePenaltyPercent: assignment.latePenaltyPercent,
      questionCount: assignment.questions.length,
      totalPoints: assignment.questions.reduce(
        (sum, question) => sum + question.points,
        0,
      ),
      targetedWholeLab: assignment.batches.length === 0,
      eligibleNow:
        activeEnrollmentBatchIds.size > 0 &&
        isTargeted(
          assignment.batches.map((entry) => entry.batchId),
          activeEnrollmentBatchIds,
        ),
    }));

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
    targetedAssignments,
  };
}

export async function getTeacherRosterFilterOptions(userId: string) {
  const scope = await requireTeacherLabScope(userId);
  const batches = await loadLabBatchOptions(scope.lab.id);
  return { lab: scope.lab, batches };
}

export async function getTeacherSubmissionsOverview(userId: string) {
  const scope = await requireTeacherLabScope(userId);
  const [assignments, enrollments] = await Promise.all([
    prisma.assignment.findMany({
      where: { labId: scope.lab.id },
      orderBy: [{ dueAt: "desc" }, { createdAt: "desc" }],
      select: {
        id: true,
        title: true,
        status: true,
        startAt: true,
        dueAt: true,
        batches: { select: { batchId: true } },
        questions: { select: { id: true, points: true } },
      },
    }),
    prisma.labEnrollment.findMany({
      where: { labId: scope.lab.id, status: "ACTIVE" },
      select: { studentId: true, batchId: true },
    }),
  ]);
  const assignmentIds = assignments.map((assignment) => assignment.id);
  const [submissions, grades] = assignmentIds.length > 0
    ? await Promise.all([
        prisma.submission.findMany({
          where: {
            isRunOnly: false,
            assignmentQuestion: { assignmentId: { in: assignmentIds } },
          },
          select: {
            studentId: true,
            status: true,
            assignmentQuestion: { select: { assignmentId: true } },
          },
        }),
        prisma.assignmentGrade.findMany({
          where: { assignmentId: { in: assignmentIds } },
          select: { assignmentId: true, status: true },
        }),
      ])
    : [[], []];
  const activeBatchCounts = new Map<string, number>();
  for (const enrollment of enrollments) {
    activeBatchCounts.set(
      enrollment.batchId,
      (activeBatchCounts.get(enrollment.batchId) ?? 0) + 1,
    );
  }
  const activeStudents = new Set(enrollments.map((entry) => entry.studentId)).size;
  return {
    lab: scope.lab,
    submissionsAvailable: true as const,
    gradesAvailable: true as const,
    note: "Live submission counts, evaluation backlog, and assignment readiness calculated from the lab's current data.",
    assignments: assignments.map((assignment) => {
      const batchIds = assignment.batches.map((entry) => entry.batchId);
      const targetedStudents =
        batchIds.length === 0
          ? activeStudents
          : batchIds.reduce(
              (sum, batchId) => sum + (activeBatchCounts.get(batchId) ?? 0),
              0,
            );
      const assignmentSubmissions = submissions.filter(
        (entry) => entry.assignmentQuestion?.assignmentId === assignment.id,
      );
      const assignmentGrades = grades.filter(
        (entry) => entry.assignmentId === assignment.id,
      );
      return {
        id: assignment.id,
        title: assignment.title,
        status: assignment.status,
        startAt: assignment.startAt,
        dueAt: assignment.dueAt,
        questionCount: assignment.questions.length,
        totalPoints: assignment.questions.reduce(
          (sum, question) => sum + question.points,
          0,
        ),
        batchCount: batchIds.length,
        targetedStudents,
        submissionCount: assignmentSubmissions.length,
        acceptedSubmissionCount: assignmentSubmissions.filter(
          (entry) => entry.status === "ACCEPTED",
        ).length,
        gradedStudents: assignmentGrades.filter(
          (entry) => entry.status !== "PENDING",
        ).length,
        pendingReview: assignmentGrades.filter(
          (entry) => entry.status === "NEEDS_REVIEW" || entry.status === "PENDING",
        ).length,
      };
    }),
  };
}

export async function getAdminAssignmentFilterOptions() {
  const [labs, courses] = await Promise.all([
    prisma.lab.findMany({
      orderBy: { name: "asc" },
      select: {
        id: true,
        code: true,
        name: true,
        status: true,
        batches: {
          orderBy: { batch: { code: "asc" } },
          select: {
            batch: { select: { id: true, code: true, name: true } },
          },
        },
      },
    }),
    prisma.course.findMany({
      where: { isActive: true },
      orderBy: { code: "asc" },
      select: { id: true, code: true, name: true },
    }),
  ]);
  return {
    labs: labs.map((lab) => ({
      id: lab.id,
      code: lab.code,
      name: lab.name,
      status: lab.status,
      batches: dedupeBatches(lab.batches.map((entry) => entry.batch)),
    })),
    courses,
  };
}

function dedupeBatches<T extends { id: string }>(batches: T[]): T[] {
  const seen = new Set<string>();
  return batches.filter((batch) => {
    if (seen.has(batch.id)) return false;
    seen.add(batch.id);
    return true;
  });
}

export async function listAdminAssignmentFormOptions() {
  return getAdminAssignmentFilterOptions();
}

export interface ProblemOptionSummary {
  id: string;
  title: string;
  difficulty: string;
  status: string;
  templateCount: number;
  visibleTestCount: number;
  hiddenTestCount: number;
}

async function loadProblemOptionsForLab(
  labId: string,
): Promise<ProblemOptionSummary[]> {
  const rows = await prisma.problem.findMany({
    where: { labId, status: { not: "ARCHIVED" } },
    orderBy: [{ title: "asc" }],
    select: {
      id: true,
      title: true,
      difficulty: true,
      status: true,
      templates: { select: { id: true } },
      testCases: { select: { isHidden: true } },
    },
  });
  return rows.map((problem) => ({
    id: problem.id,
    title: problem.title,
    difficulty: problem.difficulty,
    status: problem.status,
    templateCount: problem.templates.length,
    visibleTestCount: problem.testCases.filter((test) => !test.isHidden).length,
    hiddenTestCount: problem.testCases.filter((test) => test.isHidden).length,
  }));
}

async function loadLabBatchOptions(labId: string) {
  const rows = await prisma.labBatch.findMany({
    where: { labId },
    orderBy: { batch: { code: "asc" } },
    select: {
      batch: { select: { id: true, code: true, name: true } },
    },
  });
  return dedupeBatches(rows.map((row) => row.batch));
}

async function loadActiveCourseOptions() {
  return prisma.course.findMany({
    where: { isActive: true },
    orderBy: { code: "asc" },
    select: { id: true, code: true, name: true },
  });
}

export async function getTeacherAssignmentFormOptions(userId: string) {
  const scope = await requireTeacherLabScope(userId);
  const [batches, courses, problems] = await Promise.all([
    loadLabBatchOptions(scope.lab.id),
    loadActiveCourseOptions(),
    loadProblemOptionsForLab(scope.lab.id),
  ]);
  return {
    lab: scope.lab,
    batches,
    courses,
    problems,
  };
}

export async function getAdminAssignmentFormOptions(labId?: string) {
  const [filterOptions, problems] = await Promise.all([
    getAdminAssignmentFilterOptions(),
    labId ? loadProblemOptionsForLab(labId) : Promise.resolve([]),
  ]);
  return {
    labs: filterOptions.labs,
    courses: filterOptions.courses,
    problems,
  };
}

export async function getAdminProblemFormOptions() {
  const labs = await prisma.lab.findMany({
    orderBy: { name: "asc" },
    select: { id: true, code: true, name: true, status: true },
  });
  return { labs };
}
