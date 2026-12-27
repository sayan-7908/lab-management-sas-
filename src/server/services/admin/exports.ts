import type { Prisma } from "@prisma/client";
import { toCsv } from "@/lib/csv";
import type { ExportLabsQuery, ExportPeopleQuery } from "@/lib/validations/admin";
import { prisma } from "@/server/db/prisma";
import {
  auditAdminAction,
  type AdminServiceContext,
} from "@/server/services/admin/shared";

export interface ExportResult {
  filename: string;
  csv: string;
  rowCount: number;
}

function studentWhere(query: ExportPeopleQuery): Prisma.StudentWhereInput {
  const where: Prisma.StudentWhereInput = {
    user: {
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
    },
  };
  if (query.departmentId) where.departmentId = query.departmentId;
  if (query.semesterId) where.currentSemesterId = query.semesterId;
  if (query.batchId) where.batchId = query.batchId;
  if (query.q) {
    where.OR = [
      { studentId: { contains: query.q, mode: "insensitive" } },
      { rollNumber: { contains: query.q, mode: "insensitive" } },
      { user: { name: { contains: query.q, mode: "insensitive" } } },
      { user: { email: { contains: query.q, mode: "insensitive" } } },
    ];
  }
  return where;
}

function teacherWhere(query: ExportPeopleQuery): Prisma.TeacherWhereInput {
  const where: Prisma.TeacherWhereInput = {
    user: {
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
    },
  };
  if (query.departmentId) where.departmentId = query.departmentId;
  if (query.q) {
    where.OR = [
      { teacherId: { contains: query.q, mode: "insensitive" } },
      { user: { name: { contains: query.q, mode: "insensitive" } } },
      { user: { email: { contains: query.q, mode: "insensitive" } } },
    ];
  }
  return where;
}

function isoDate(date: Date | null | undefined): string {
  return date ? date.toISOString().slice(0, 10) : "";
}

function isoDateTime(date: Date | null | undefined): string {
  return date ? date.toISOString() : "";
}

function exportDateStamp(): string {
  return new Date().toISOString().slice(0, 10);
}

export async function exportStudentsCsv(
  query: ExportPeopleQuery,
  context: AdminServiceContext,
): Promise<ExportResult> {
  const students = await prisma.student.findMany({
    where: studentWhere(query),
    orderBy: [{ user: { name: "asc" } }],
    select: {
      studentId: true,
      rollNumber: true,
      admissionYear: true,
      createdAt: true,
      user: {
        select: {
          name: true,
          email: true,
          phone: true,
          status: true,
          lastLoginAt: true,
        },
      },
      department: { select: { code: true, name: true } },
      currentSemester: { select: { label: true } },
      batch: { select: { code: true, name: true } },
      _count: { select: { enrollments: true } },
    },
  });

  const csv = toCsv(
    [
      "Student ID",
      "Roll Number",
      "Name",
      "Email",
      "Phone",
      "Status",
      "Department Code",
      "Department",
      "Current Semester",
      "Batch Code",
      "Batch Name",
      "Admission Year",
      "Lab Enrollments",
      "Last Sign-in",
      "Created At",
    ],
    students.map((student) => [
      student.studentId,
      student.rollNumber ?? "",
      student.user.name,
      student.user.email,
      student.user.phone ?? "",
      student.user.status,
      student.department.code,
      student.department.name,
      student.currentSemester.label,
      student.batch?.code ?? "",
      student.batch?.name ?? "",
      student.admissionYear,
      student._count.enrollments,
      isoDateTime(student.user.lastLoginAt),
      isoDateTime(student.createdAt),
    ]),
  );

  await auditAdminAction(context, {
    action: "STUDENTS_EXPORTED",
    entityType: "Student",
    metadata: {
      filters: {
        q: query.q ?? null,
        status: query.status ?? null,
        departmentId: query.departmentId ?? null,
        semesterId: query.semesterId ?? null,
        batchId: query.batchId ?? null,
      },
      rowCount: students.length,
    },
  });

  return {
    filename: `students-${exportDateStamp()}.csv`,
    csv,
    rowCount: students.length,
  };
}

export async function exportTeachersCsv(
  query: ExportPeopleQuery,
  context: AdminServiceContext,
): Promise<ExportResult> {
  const teachers = await prisma.teacher.findMany({
    where: teacherWhere(query),
    orderBy: [{ user: { name: "asc" } }],
    select: {
      teacherId: true,
      designation: true,
      joiningDate: true,
      createdAt: true,
      user: {
        select: {
          name: true,
          email: true,
          phone: true,
          status: true,
          lastLoginAt: true,
        },
      },
      department: { select: { code: true, name: true } },
      labAssignments: {
        where: { unassignedAt: null },
        orderBy: { lab: { code: "asc" } },
        select: { lab: { select: { code: true, name: true, status: true } } },
      },
    },
  });

  const csv = toCsv(
    [
      "Teacher ID",
      "Name",
      "Email",
      "Phone",
      "Status",
      "Department Code",
      "Department",
      "Designation",
      "Joining Date",
      "Active Lab Codes",
      "Active Labs",
      "Active Lab Statuses",
      "Last Sign-in",
      "Created At",
    ],
    teachers.map((teacher) => {
      const labs = teacher.labAssignments.map((assignment) => assignment.lab);
      return [
        teacher.teacherId,
        teacher.user.name,
        teacher.user.email,
        teacher.user.phone ?? "",
        teacher.user.status,
        teacher.department.code,
        teacher.department.name,
        teacher.designation ?? "",
        isoDate(teacher.joiningDate),
        labs.map((lab) => lab.code).join("; "),
        labs.map((lab) => lab.name).join("; "),
        labs.map((lab) => lab.status).join("; "),
        isoDateTime(teacher.user.lastLoginAt),
        isoDateTime(teacher.createdAt),
      ];
    }),
  );

  await auditAdminAction(context, {
    action: "TEACHERS_EXPORTED",
    entityType: "Teacher",
    metadata: {
      filters: {
        q: query.q ?? null,
        status: query.status ?? null,
        departmentId: query.departmentId ?? null,
      },
      rowCount: teachers.length,
    },
  });

  return {
    filename: `teachers-${exportDateStamp()}.csv`,
    csv,
    rowCount: teachers.length,
  };
}

export async function exportLabsCsv(
  query: ExportLabsQuery,
  context: AdminServiceContext,
): Promise<ExportResult> {
  const where: Prisma.LabWhereInput = {
    ...(query.status ? { status: query.status } : {}),
    ...(query.q
      ? {
          OR: [
            { code: { contains: query.q, mode: "insensitive" } },
            { name: { contains: query.q, mode: "insensitive" } },
            { roomNumber: { contains: query.q, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const labs = await prisma.lab.findMany({
    where,
    orderBy: { name: "asc" },
    select: {
      code: true,
      name: true,
      status: true,
      roomNumber: true,
      capacity: true,
      description: true,
      createdAt: true,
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
      _count: {
        select: {
          enrollments: { where: { status: "ACTIVE" } },
          batches: true,
          schedules: true,
        },
      },
    },
  });

  const csv = toCsv(
    [
      "Lab Code",
      "Name",
      "Status",
      "Room Number",
      "Capacity",
      "Active Enrollments",
      "Teacher ID",
      "Teacher Name",
      "Teacher Email",
      "Lab Batches",
      "Schedules",
      "Description",
      "Created At",
    ],
    labs.map((lab) => {
      const teacher = lab.teacherAssignments[0]?.teacher;
      return [
        lab.code,
        lab.name,
        lab.status,
        lab.roomNumber,
        lab.capacity,
        lab._count.enrollments,
        teacher?.teacherId ?? "",
        teacher?.user.name ?? "",
        teacher?.user.email ?? "",
        lab._count.batches,
        lab._count.schedules,
        lab.description ?? "",
        isoDateTime(lab.createdAt),
      ];
    }),
  );

  await auditAdminAction(context, {
    action: "LABS_EXPORTED",
    entityType: "Lab",
    metadata: {
      filters: { q: query.q ?? null, status: query.status ?? null },
      rowCount: labs.length,
    },
  });

  return {
    filename: `labs-${exportDateStamp()}.csv`,
    csv,
    rowCount: labs.length,
  };
}
