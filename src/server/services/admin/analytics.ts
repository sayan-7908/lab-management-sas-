import type { EnrollmentStatus, Role, UserStatus } from "@prisma/client";
import { prisma } from "@/server/db/prisma";

export interface AccountStatusSummary {
  total: number;
  active: number;
  inactive: number;
  suspended: number;
}

export interface AdminAnalyticsData {
  accounts: {
    students: AccountStatusSummary;
    teachers: AccountStatusSummary;
  };
  academics: {
    departments: number;
    activeDepartments: number;
    sessions: number;
    activeSession: { id: string; name: string } | null;
    semesters: number;
    batches: number;
    courses: number;
    activeCourses: number;
  };
  labs: {
    total: number;
    draft: number;
    active: number;
    archived: number;
    assignedActive: number;
    activeEnrollments: number;
    enrollmentsByStatus: Record<EnrollmentStatus, number>;
    scheduleCount: number;
    labBatchCount: number;
  };
  announcements: {
    total: number;
    active: number;
  };
  departmentSummaries: Array<{
    id: string;
    code: string;
    name: string;
    isActive: boolean;
    students: number;
    teachers: number;
    batches: number;
    courses: number;
  }>;
  labSummaries: Array<{
    id: string;
    code: string;
    name: string;
    roomNumber: string;
    capacity: number;
    status: "DRAFT" | "ACTIVE" | "ARCHIVED";
    teacher: { id: string; name: string; teacherId: string } | null;
    activeEnrollments: number;
    totalEnrollments: number;
    batches: number;
    schedules: number;
    utilizationPercent: number;
  }>;
  submissions: {
    available: false;
    total: null;
    note: string;
  };
}

function emptyAccountSummary(): AccountStatusSummary {
  return { total: 0, active: 0, inactive: 0, suspended: 0 };
}

function applyStatusCounts(
  target: AccountStatusSummary,
  role: Role,
  status: UserStatus,
  count: number,
) {
  void role;
  target.total += count;
  if (status === "ACTIVE") target.active += count;
  else if (status === "INACTIVE") target.inactive += count;
  else if (status === "SUSPENDED") target.suspended += count;
}

export async function getAdminAnalytics(): Promise<AdminAnalyticsData> {
  const now = new Date();
  const [
    accountGroups,
    departments,
    activeDepartments,
    sessions,
    activeSession,
    semesters,
    batches,
    courses,
    activeCourses,
    labGroups,
    assignedActive,
    enrollmentsByStatusGroups,
    scheduleCount,
    labBatchCount,
    announcementTotal,
    activeAnnouncements,
    departmentRows,
    labRows,
    labEnrollmentGroups,
  ] = await Promise.all([
    prisma.user.groupBy({
      by: ["role", "status"],
      where: { deletedAt: null, role: { in: ["STUDENT", "TEACHER"] } },
      _count: { _all: true },
    }),
    prisma.department.count(),
    prisma.department.count({ where: { isActive: true } }),
    prisma.academicSession.count(),
    prisma.academicSession.findFirst({
      where: { isActive: true },
      select: { id: true, name: true },
    }),
    prisma.semester.count(),
    prisma.batch.count(),
    prisma.course.count(),
    prisma.course.count({ where: { isActive: true } }),
    prisma.lab.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.teacherLabAssignment.count({
      where: { unassignedAt: null, lab: { status: "ACTIVE" } },
    }),
    prisma.labEnrollment.groupBy({
      by: ["status"],
      _count: { _all: true },
    }),
    prisma.labSchedule.count(),
    prisma.labBatch.count(),
    prisma.announcement.count(),
    prisma.announcement.count({
      where: {
        publishedAt: { lte: now },
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
    }),
    prisma.department.findMany({
      orderBy: { name: "asc" },
      select: {
        id: true,
        code: true,
        name: true,
        isActive: true,
        _count: {
          select: { students: true, teachers: true, batches: true, courses: true },
        },
      },
    }),
    prisma.lab.findMany({
      orderBy: [{ status: "asc" }, { name: "asc" }],
      select: {
        id: true,
        code: true,
        name: true,
        roomNumber: true,
        capacity: true,
        status: true,
        teacherAssignments: {
          where: { unassignedAt: null },
          take: 1,
          select: {
            teacher: {
              select: {
                id: true,
                teacherId: true,
                user: { select: { name: true } },
              },
            },
          },
        },
        _count: {
          select: { batches: true, schedules: true },
        },
      },
    }),
    prisma.labEnrollment.groupBy({
      by: ["labId", "status"],
      _count: { _all: true },
    }),
  ]);

  const students = emptyAccountSummary();
  const teachers = emptyAccountSummary();
  for (const group of accountGroups) {
    const target = group.role === "STUDENT" ? students : teachers;
    applyStatusCounts(target, group.role, group.status, group._count._all);
  }

  const labCounts = { DRAFT: 0, ACTIVE: 0, ARCHIVED: 0 };
  for (const group of labGroups) {
    labCounts[group.status] = group._count._all;
  }

  const enrollmentsByStatus: Record<EnrollmentStatus, number> = {
    ACTIVE: 0,
    DROPPED: 0,
    COMPLETED: 0,
  };
  for (const group of enrollmentsByStatusGroups) {
    enrollmentsByStatus[group.status] = group._count._all;
  }

  const enrollmentByLab = new Map<
    string,
    { active: number; total: number }
  >();
  for (const group of labEnrollmentGroups) {
    const entry = enrollmentByLab.get(group.labId) ?? { active: 0, total: 0 };
    entry.total += group._count._all;
    if (group.status === "ACTIVE") entry.active += group._count._all;
    enrollmentByLab.set(group.labId, entry);
  }

  return {
    accounts: { students, teachers },
    academics: {
      departments,
      activeDepartments,
      sessions,
      activeSession,
      semesters,
      batches,
      courses,
      activeCourses,
    },
    labs: {
      total: labCounts.DRAFT + labCounts.ACTIVE + labCounts.ARCHIVED,
      draft: labCounts.DRAFT,
      active: labCounts.ACTIVE,
      archived: labCounts.ARCHIVED,
      assignedActive,
      activeEnrollments: enrollmentsByStatus.ACTIVE,
      enrollmentsByStatus,
      scheduleCount,
      labBatchCount,
    },
    announcements: {
      total: announcementTotal,
      active: activeAnnouncements,
    },
    departmentSummaries: departmentRows.map((department) => ({
      id: department.id,
      code: department.code,
      name: department.name,
      isActive: department.isActive,
      students: department._count.students,
      teachers: department._count.teachers,
      batches: department._count.batches,
      courses: department._count.courses,
    })),
    labSummaries: labRows.map((lab) => {
      const counts = enrollmentByLab.get(lab.id) ?? { active: 0, total: 0 };
      const assignment = lab.teacherAssignments[0];
      return {
        id: lab.id,
        code: lab.code,
        name: lab.name,
        roomNumber: lab.roomNumber,
        capacity: lab.capacity,
        status: lab.status,
        teacher: assignment
          ? {
              id: assignment.teacher.id,
              name: assignment.teacher.user.name,
              teacherId: assignment.teacher.teacherId,
            }
          : null,
        activeEnrollments: counts.active,
        totalEnrollments: counts.total,
        batches: lab._count.batches,
        schedules: lab._count.schedules,
        utilizationPercent:
          lab.capacity > 0
            ? Math.round((counts.active / lab.capacity) * 100)
            : 0,
      };
    }),
    submissions: {
      available: false,
      total: null,
      note: "Submission analytics will appear with the analytics phase; no synthetic totals are shown.",
    },
  };
}
