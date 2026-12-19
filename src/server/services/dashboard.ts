import type { LabStatus } from "@prisma/client";
import { prisma } from "@/server/db/prisma";

export interface AdminDashboardData {
  counts: {
    students: number;
    activeStudents: number;
    teachers: number;
    activeTeachers: number;
    departments: number;
    activeDepartments: number;
    batches: number;
    courses: number;
    labs: number;
    activeLabs: number;
    assignedActiveLabs: number;
    activeEnrollments: number;
    activeAnnouncements: number;
  };
  activeSession: {
    id: string;
    name: string;
  } | null;
  activeLabs: Array<{
    id: string;
    code: string;
    name: string;
    roomNumber: string;
    capacity: number;
    assignedTeacher: {
      name: string;
      email: string;
      teacherId: string;
    } | null;
  }>;
  recentActivity: Array<{
    id: string;
    action: string;
    entityType: string;
    actorName: string | null;
    createdAt: Date;
  }>;
  resettableUsers: Array<{
    id: string;
    name: string;
    email: string;
    role: "TEACHER" | "STUDENT";
    status: "ACTIVE" | "INACTIVE" | "SUSPENDED";
    mustChangePassword: boolean;
    lastLoginAt: Date | null;
  }>;
}

export async function getAdminDashboardData(): Promise<AdminDashboardData> {
  const now = new Date();
  const [
    students,
    activeStudents,
    teachers,
    activeTeachers,
    departments,
    activeDepartments,
    batches,
    courses,
    labs,
    activeLabs,
    assignedActiveLabs,
    activeEnrollments,
    activeAnnouncements,
    activeSession,
    activeLabRows,
    recentActivity,
    resettableUsers,
  ] = await Promise.all([
    prisma.user.count({ where: { role: "STUDENT", deletedAt: null } }),
    prisma.user.count({
      where: { role: "STUDENT", deletedAt: null, status: "ACTIVE" },
    }),
    prisma.user.count({ where: { role: "TEACHER", deletedAt: null } }),
    prisma.user.count({
      where: { role: "TEACHER", deletedAt: null, status: "ACTIVE" },
    }),
    prisma.department.count(),
    prisma.department.count({ where: { isActive: true } }),
    prisma.batch.count(),
    prisma.course.count(),
    prisma.lab.count(),
    prisma.lab.count({ where: { status: "ACTIVE" } }),
    prisma.teacherLabAssignment.count({
      where: { unassignedAt: null, lab: { status: "ACTIVE" } },
    }),
    prisma.labEnrollment.count({ where: { status: "ACTIVE" } }),
    prisma.announcement.count({
      where: {
        publishedAt: { lte: now },
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
    }),
    prisma.academicSession.findFirst({
      where: { isActive: true },
      select: { id: true, name: true },
    }),
    prisma.lab.findMany({
      where: { status: "ACTIVE" },
      orderBy: { name: "asc" },
      take: 6,
      select: {
        id: true,
        code: true,
        name: true,
        roomNumber: true,
        capacity: true,
        teacherAssignments: {
          where: { unassignedAt: null },
          take: 1,
          select: {
            teacher: {
              select: {
                teacherId: true,
                user: { select: { name: true, email: true } },
              },
            },
          },
        },
      },
    }),
    prisma.auditLog.findMany({
      orderBy: { createdAt: "desc" },
      take: 8,
      select: {
        id: true,
        action: true,
        entityType: true,
        createdAt: true,
        actor: { select: { name: true } },
      },
    }),
    prisma.user.findMany({
      where: {
        role: { in: ["TEACHER", "STUDENT"] },
        deletedAt: null,
      },
      orderBy: { name: "asc" },
      take: 12,
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        status: true,
        mustChangePassword: true,
        lastLoginAt: true,
      },
    }),
  ]);

  return {
    counts: {
      students,
      activeStudents,
      teachers,
      activeTeachers,
      departments,
      activeDepartments,
      batches,
      courses,
      labs,
      activeLabs,
      assignedActiveLabs,
      activeEnrollments,
      activeAnnouncements,
    },
    activeSession,
    activeLabs: activeLabRows.map((lab) => {
      const assignment = lab.teacherAssignments[0];
      return {
        id: lab.id,
        code: lab.code,
        name: lab.name,
        roomNumber: lab.roomNumber,
        capacity: lab.capacity,
        assignedTeacher: assignment
          ? {
              name: assignment.teacher.user.name,
              email: assignment.teacher.user.email,
              teacherId: assignment.teacher.teacherId,
            }
          : null,
      };
    }),
    recentActivity: recentActivity.map((log) => ({
      id: log.id,
      action: log.action,
      entityType: log.entityType,
      actorName: log.actor?.name ?? null,
      createdAt: log.createdAt,
    })),
    resettableUsers: resettableUsers.map((user) => ({
      ...user,
      role: user.role as "TEACHER" | "STUDENT",
    })),
  };
}

export interface TeacherDashboardData {
  profile: {
    teacherId: string;
    designation: string | null;
    department: { code: string; name: string };
  } | null;
  assignment: {
    assignedAt: Date;
    assignedByName: string;
    lab: {
      id: string;
      code: string;
      name: string;
      roomNumber: string;
      capacity: number;
      status: LabStatus;
      description: string | null;
    };
  } | null;
}

export async function getTeacherDashboardData(
  userId: string,
): Promise<TeacherDashboardData> {
  const teacher = await prisma.teacher.findUnique({
    where: { userId },
    select: {
      teacherId: true,
      designation: true,
      department: { select: { code: true, name: true } },
      labAssignments: {
        where: { unassignedAt: null },
        orderBy: { assignedAt: "desc" },
        take: 1,
        select: {
          assignedAt: true,
          assignedBy: { select: { name: true } },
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
      },
    },
  });

  if (!teacher) return { profile: null, assignment: null };

  const activeAssignment = teacher.labAssignments[0];
  return {
    profile: {
      teacherId: teacher.teacherId,
      designation: teacher.designation,
      department: teacher.department,
    },
    assignment: activeAssignment
      ? {
          assignedAt: activeAssignment.assignedAt,
          assignedByName: activeAssignment.assignedBy.name,
          lab: activeAssignment.lab,
        }
      : null,
  };
}

export interface StudentDashboardData {
  profile: {
    studentId: string;
    rollNumber: string | null;
    admissionYear: number;
    department: { code: string; name: string };
    currentSemester: { number: number; label: string };
    batch: { code: string; name: string } | null;
  } | null;
}

export async function getStudentDashboardData(
  userId: string,
): Promise<StudentDashboardData> {
  const student = await prisma.student.findUnique({
    where: { userId },
    select: {
      studentId: true,
      rollNumber: true,
      admissionYear: true,
      department: { select: { code: true, name: true } },
      currentSemester: { select: { number: true, label: true } },
      batch: { select: { code: true, name: true } },
    },
  });

  return { profile: student };
}
