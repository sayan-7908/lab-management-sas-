import { Prisma } from "@prisma/client";
import { ConflictError, NotFoundError } from "@/server/api/errors";
import { prisma } from "@/server/db/prisma";
import { hashPassword } from "@/server/auth/password";
import { markLeaderboardDirty } from "@/server/services/leaderboards";
import type {
  PeopleListQuery,
  StudentCreateInput,
  StudentUpdateInput,
  TeacherCreateInput,
  TeacherUpdateInput,
  UserStatusUpdateInput,
} from "@/lib/validations/admin";
import {
  auditAdminAction,
  formatStudentId,
  formatTeacherId,
  generateTemporaryPassword,
  isUniqueConstraintError,
  jsonSafe,
  pageMeta,
  rethrowPrismaError,
  type AdminServiceContext,
} from "@/server/services/admin/shared";

const studentListSelect = {
  id: true,
  studentId: true,
  rollNumber: true,
  admissionYear: true,
  userId: true,
  createdAt: true,
  user: {
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      status: true,
      mustChangePassword: true,
      lastLoginAt: true,
    },
  },
  department: { select: { id: true, code: true, name: true } },
  currentSemester: { select: { id: true, number: true, label: true } },
  batch: { select: { id: true, code: true, name: true } },
  _count: { select: { enrollments: true } },
} satisfies Prisma.StudentSelect;

const teacherListSelect = {
  id: true,
  teacherId: true,
  designation: true,
  joiningDate: true,
  userId: true,
  createdAt: true,
  user: {
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      status: true,
      mustChangePassword: true,
      lastLoginAt: true,
    },
  },
  department: { select: { id: true, code: true, name: true } },
  labAssignments: {
    where: { unassignedAt: null },
    orderBy: [{ assignedAt: "desc" }, { lab: { code: "asc" } }],
    select: { lab: { select: { id: true, code: true, name: true, status: true } } },
  },
} satisfies Prisma.TeacherSelect;

function peopleWhere(query: PeopleListQuery): Prisma.StudentWhereInput {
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

function teacherWhere(query: PeopleListQuery): Prisma.TeacherWhereInput {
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

export async function listStudents(query: PeopleListQuery) {
  const where = peopleWhere(query);
  const [items, total] = await Promise.all([
    prisma.student.findMany({
      where,
      orderBy: { user: { name: "asc" } },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: studentListSelect,
    }),
    prisma.student.count({ where }),
  ]);
  return { items, meta: pageMeta(query.page, query.pageSize, total) };
}

export async function getStudentDetail(id: string) {
  const student = await prisma.student.findUnique({
    where: { id },
    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          status: true,
          mustChangePassword: true,
          lastLoginAt: true,
          createdAt: true,
        },
      },
      department: { select: { id: true, code: true, name: true } },
      currentSemester: { select: { id: true, number: true, label: true } },
      batch: { select: { id: true, code: true, name: true } },
      enrollments: {
        orderBy: { enrolledAt: "desc" },
        include: {
          lab: { select: { id: true, code: true, name: true, status: true } },
          batch: { select: { id: true, code: true, name: true } },
          academicSession: { select: { id: true, name: true, isActive: true } },
        },
      },
    },
  });
  return student;
}

async function assertStudentReferences(input: {
  departmentId?: string;
  currentSemesterId?: string;
  batchId?: string | null;
}) {
  if (input.departmentId) {
    const department = await prisma.department.findUnique({
      where: { id: input.departmentId },
    });
    if (!department) throw new NotFoundError("Department not found.");
  }
  if (input.currentSemesterId) {
    const semester = await prisma.semester.findUnique({
      where: { id: input.currentSemesterId },
    });
    if (!semester) throw new NotFoundError("Semester not found.");
  }
  if (input.batchId) {
    const batch = await prisma.batch.findUnique({ where: { id: input.batchId } });
    if (!batch) throw new NotFoundError("Batch not found.");
    if (input.departmentId && batch.departmentId !== input.departmentId) {
      throw new ConflictError(
        "The selected batch belongs to a different department.",
        "BATCH_DEPARTMENT_MISMATCH",
      );
    }
  }
}

export async function createStudent(
  input: StudentCreateInput,
  context: AdminServiceContext,
) {
  await assertStudentReferences(input);
  const temporaryPassword = generateTemporaryPassword();
  const passwordHash = await hashPassword(temporaryPassword);
  const explicitStudentId = input.studentId ?? null;

  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      const created = await prisma.$transaction(async (tx) => {
        const studentId =
          explicitStudentId ??
          formatStudentId(
            input.admissionYear,
            (await tx.student.count({
              where: { admissionYear: input.admissionYear },
            })) +
              1 +
              attempt,
          );
        const user = await tx.user.create({
          data: {
            name: input.name,
            email: input.email,
            phone: input.phone ?? null,
            passwordHash,
            role: "STUDENT",
            status: input.status,
            mustChangePassword: true,
          },
        });
        const student = await tx.student.create({
          data: {
            userId: user.id,
            studentId,
            departmentId: input.departmentId,
            currentSemesterId: input.currentSemesterId,
            batchId: input.batchId ?? null,
            rollNumber: input.rollNumber ?? null,
            admissionYear: input.admissionYear,
          },
          select: studentListSelect,
        });
        await auditAdminAction(
          context,
          {
            action: "STUDENT_CREATED",
            entityType: "Student",
            entityId: student.id,
            metadata: jsonSafe({
              studentId: student.studentId,
              email: user.email,
              departmentId: input.departmentId,
              batchId: input.batchId ?? null,
            }),
          },
          tx,
        );
        return { student, temporaryPassword };
      });
      await markLeaderboardDirty();
      return created;
    } catch (error) {
      if (isUniqueConstraintError(error) && !explicitStudentId) {
        const target = (error as Prisma.PrismaClientKnownRequestError).meta
          ?.target;
        const targetFields = Array.isArray(target) ? target : [target];
        if (targetFields.includes("studentId")) continue;
      }
      rethrowPrismaError(
        error,
        "An account with this email, student ID, or roll number already exists.",
      );
    }
  }

  throw new ConflictError(
    "A unique student ID could not be generated. Please try again.",
    "STUDENT_ID_GENERATION_FAILED",
  );
}

export async function updateStudent(
  id: string,
  input: StudentUpdateInput,
  context: AdminServiceContext,
) {
  try {
    const updated = await prisma.$transaction(async (tx) => {
      const before = await tx.student.findUnique({
        where: { id },
        include: {
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              phone: true,
              role: true,
              status: true,
              sessionVersion: true,
            },
          },
        },
      });
      if (!before) throw new NotFoundError("Student not found.");
      if (before.user.role !== "STUDENT") {
        throw new ConflictError("This account is not a student account.");
      }

      await assertStudentReferences({
        departmentId: input.departmentId ?? before.departmentId,
        currentSemesterId: input.currentSemesterId,
        batchId:
          input.batchId !== undefined ? input.batchId : before.batchId,
      });

      const statusChanged =
        input.status !== undefined && input.status !== before.user.status;

      if (input.name !== undefined || input.email !== undefined || input.phone !== undefined || input.status !== undefined) {
        await tx.user.update({
          where: { id: before.userId },
          data: {
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.email !== undefined ? { email: input.email } : {}),
            ...(input.phone !== undefined ? { phone: input.phone } : {}),
            ...(input.status !== undefined
              ? {
                  status: input.status,
                  ...(statusChanged ? { sessionVersion: { increment: 1 } } : {}),
                  ...(input.status === "ACTIVE"
                    ? { failedLoginAttempts: 0, lockedUntil: null }
                    : {}),
                }
              : {}),
          },
        });
      }

      const student = await tx.student.update({
        where: { id },
        data: {
          ...(input.studentId !== undefined
            ? { studentId: input.studentId ?? before.studentId }
            : {}),
          ...(input.departmentId !== undefined
            ? { departmentId: input.departmentId }
            : {}),
          ...(input.currentSemesterId !== undefined
            ? { currentSemesterId: input.currentSemesterId }
            : {}),
          ...(input.batchId !== undefined ? { batchId: input.batchId } : {}),
          ...(input.rollNumber !== undefined
            ? { rollNumber: input.rollNumber }
            : {}),
          ...(input.admissionYear !== undefined
            ? { admissionYear: input.admissionYear }
            : {}),
        },
        select: studentListSelect,
      });

      await auditAdminAction(
        context,
        {
          action: "STUDENT_UPDATED",
          entityType: "Student",
          entityId: id,
          metadata: jsonSafe({ before, after: student }),
        },
        tx,
      );
      return student;
    });
    await markLeaderboardDirty();
    return updated;
  } catch (error) {
    rethrowPrismaError(
      error,
      "An account with this email, student ID, or roll number already exists.",
    );
  }
}

export async function updateStudentStatus(
  id: string,
  input: UserStatusUpdateInput,
  context: AdminServiceContext,
) {
  try {
    return await prisma.$transaction(async (tx) => {
      const before = await tx.student.findUnique({
        where: { id },
        include: {
          user: {
            select: { id: true, role: true, status: true, sessionVersion: true },
          },
        },
      });
      if (!before) throw new NotFoundError("Student not found.");
      if (before.user.role !== "STUDENT") {
        throw new ConflictError("This account is not a student account.");
      }
      if (before.user.status === input.status) {
        return { id, userId: before.user.id, status: before.user.status };
      }
      const user = await tx.user.update({
        where: { id: before.userId },
        data: {
          status: input.status,
          sessionVersion: { increment: 1 },
          ...(input.status === "ACTIVE"
            ? { failedLoginAttempts: 0, lockedUntil: null }
            : {}),
        },
      });
      await auditAdminAction(
        context,
        {
          action: "STUDENT_STATUS_CHANGED",
          entityType: "Student",
          entityId: id,
          metadata: jsonSafe({
            before: before.user.status,
            after: user.status,
            reason: input.reason ?? null,
          }),
        },
        tx,
      );
      return { id, userId: user.id, status: user.status };
    });
  } catch (error) {
    rethrowPrismaError(error, "The student status could not be updated.");
  }
}

// ---------------------------------------------------------------------------
// Teachers
// ---------------------------------------------------------------------------

export async function listTeachers(query: PeopleListQuery) {
  const where = teacherWhere(query);
  const [items, total] = await Promise.all([
    prisma.teacher.findMany({
      where,
      orderBy: { user: { name: "asc" } },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: teacherListSelect,
    }),
    prisma.teacher.count({ where }),
  ]);
  return { items, meta: pageMeta(query.page, query.pageSize, total) };
}

export async function getTeacherDetail(id: string) {
  const teacher = await prisma.teacher.findUnique({
    where: { id },
    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          status: true,
          mustChangePassword: true,
          lastLoginAt: true,
          createdAt: true,
        },
      },
      department: { select: { id: true, code: true, name: true } },
      labAssignments: {
        orderBy: { assignedAt: "desc" },
        include: {
          lab: {
            select: {
              id: true,
              code: true,
              name: true,
              roomNumber: true,
              capacity: true,
              status: true,
              _count: { select: { enrollments: true, batches: true, schedules: true } },
            },
          },
          assignedBy: { select: { id: true, name: true } },
        },
      },
    },
  });
  return teacher;
}

export async function createTeacher(
  input: TeacherCreateInput,
  context: AdminServiceContext,
) {
  const department = await prisma.department.findUnique({
    where: { id: input.departmentId },
  });
  if (!department) throw new NotFoundError("Department not found.");

  const temporaryPassword = generateTemporaryPassword();
  const passwordHash = await hashPassword(temporaryPassword);
  const explicitTeacherId = input.teacherId ?? null;

  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      return await prisma.$transaction(async (tx) => {
        const teacherId =
          explicitTeacherId ??
          formatTeacherId((await tx.teacher.count()) + 1 + attempt);
        const user = await tx.user.create({
          data: {
            name: input.name,
            email: input.email,
            phone: input.phone ?? null,
            passwordHash,
            role: "TEACHER",
            status: input.status,
            mustChangePassword: true,
          },
        });
        const teacher = await tx.teacher.create({
          data: {
            userId: user.id,
            teacherId,
            departmentId: input.departmentId,
            designation: input.designation ?? null,
            joiningDate: input.joiningDate
              ? new Date(`${input.joiningDate}T00:00:00.000Z`)
              : null,
          },
          select: teacherListSelect,
        });
        await auditAdminAction(
          context,
          {
            action: "TEACHER_CREATED",
            entityType: "Teacher",
            entityId: teacher.id,
            metadata: jsonSafe({
              teacherId: teacher.teacherId,
              email: user.email,
              departmentId: input.departmentId,
            }),
          },
          tx,
        );
        return { teacher, temporaryPassword };
      });
    } catch (error) {
      if (isUniqueConstraintError(error) && !explicitTeacherId) {
        const target = (error as Prisma.PrismaClientKnownRequestError).meta
          ?.target;
        const targetFields = Array.isArray(target) ? target : [target];
        if (targetFields.includes("teacherId")) continue;
      }
      rethrowPrismaError(
        error,
        "An account with this email or teacher ID already exists.",
      );
    }
  }

  throw new ConflictError(
    "A unique teacher ID could not be generated. Please try again.",
    "TEACHER_ID_GENERATION_FAILED",
  );
}

export async function updateTeacher(
  id: string,
  input: TeacherUpdateInput,
  context: AdminServiceContext,
) {
  try {
    return await prisma.$transaction(async (tx) => {
      const before = await tx.teacher.findUnique({
        where: { id },
        include: {
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              phone: true,
              role: true,
              status: true,
              sessionVersion: true,
            },
          },
        },
      });
      if (!before) throw new NotFoundError("Teacher not found.");
      if (before.user.role !== "TEACHER") {
        throw new ConflictError("This account is not a teacher account.");
      }
      if (input.departmentId) {
        const department = await tx.department.findUnique({
          where: { id: input.departmentId },
        });
        if (!department) throw new NotFoundError("Department not found.");
      }

      const statusChanged =
        input.status !== undefined && input.status !== before.user.status;

      if (input.name !== undefined || input.email !== undefined || input.phone !== undefined || input.status !== undefined) {
        await tx.user.update({
          where: { id: before.userId },
          data: {
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.email !== undefined ? { email: input.email } : {}),
            ...(input.phone !== undefined ? { phone: input.phone } : {}),
            ...(input.status !== undefined
              ? {
                  status: input.status,
                  ...(statusChanged ? { sessionVersion: { increment: 1 } } : {}),
                  ...(input.status === "ACTIVE"
                    ? { failedLoginAttempts: 0, lockedUntil: null }
                    : {}),
                }
              : {}),
          },
        });
      }

      const teacher = await tx.teacher.update({
        where: { id },
        data: {
          ...(input.teacherId !== undefined
            ? { teacherId: input.teacherId ?? before.teacherId }
            : {}),
          ...(input.departmentId !== undefined
            ? { departmentId: input.departmentId }
            : {}),
          ...(input.designation !== undefined
            ? { designation: input.designation }
            : {}),
          ...(input.joiningDate !== undefined
            ? {
                joiningDate: input.joiningDate
                  ? new Date(`${input.joiningDate}T00:00:00.000Z`)
                  : null,
              }
            : {}),
        },
        select: teacherListSelect,
      });

      await auditAdminAction(
        context,
        {
          action: "TEACHER_UPDATED",
          entityType: "Teacher",
          entityId: id,
          metadata: jsonSafe({ before, after: teacher }),
        },
        tx,
      );
      return teacher;
    });
  } catch (error) {
    rethrowPrismaError(
      error,
      "An account with this email or teacher ID already exists.",
    );
  }
}

export async function updateTeacherStatus(
  id: string,
  input: UserStatusUpdateInput,
  context: AdminServiceContext,
) {
  try {
    return await prisma.$transaction(async (tx) => {
      const before = await tx.teacher.findUnique({
        where: { id },
        include: {
          user: {
            select: { id: true, role: true, status: true, sessionVersion: true },
          },
          labAssignments: { where: { unassignedAt: null } },
        },
      });
      if (!before) throw new NotFoundError("Teacher not found.");
      if (before.user.role !== "TEACHER") {
        throw new ConflictError("This account is not a teacher account.");
      }
      if (before.user.status === input.status) {
        return { id, userId: before.user.id, status: before.user.status };
      }
      if (
        input.status !== "ACTIVE" &&
        before.labAssignments.length > 0
      ) {
        const labCount = before.labAssignments.length;
        throw new ConflictError(
          labCount === 1
            ? "This teacher is responsible for an active lab. Reassign the lab before deactivating the account."
            : `This teacher is responsible for ${labCount} active labs. Reassign those labs before deactivating the account.`,
          "TEACHER_HAS_ACTIVE_LAB",
        );
      }
      const user = await tx.user.update({
        where: { id: before.userId },
        data: {
          status: input.status,
          sessionVersion: { increment: 1 },
          ...(input.status === "ACTIVE"
            ? { failedLoginAttempts: 0, lockedUntil: null }
            : {}),
        },
      });
      await auditAdminAction(
        context,
        {
          action: "TEACHER_STATUS_CHANGED",
          entityType: "Teacher",
          entityId: id,
          metadata: jsonSafe({
            before: before.user.status,
            after: user.status,
            reason: input.reason ?? null,
          }),
        },
        tx,
      );
      return { id, userId: user.id, status: user.status };
    });
  } catch (error) {
    rethrowPrismaError(error, "The teacher status could not be updated.");
  }
}

export async function listTeacherOptions() {
  return prisma.teacher.findMany({
    where: {
      user: { deletedAt: null, status: "ACTIVE" },
    },
    orderBy: { user: { name: "asc" } },
    select: {
      id: true,
      teacherId: true,
      designation: true,
      user: { select: { name: true, email: true } },
      department: { select: { code: true, name: true } },
      labAssignments: {
        where: { unassignedAt: null },
        orderBy: { lab: { code: "asc" } },
        select: { lab: { select: { id: true, code: true, name: true, status: true } } },
      },
    },
  });
}

export async function listStudentOptions() {
  return prisma.student.findMany({
    where: { user: { deletedAt: null, status: "ACTIVE" } },
    orderBy: { user: { name: "asc" } },
    select: {
      id: true,
      studentId: true,
      rollNumber: true,
      user: { select: { name: true, email: true } },
      department: { select: { id: true, code: true, name: true } },
      batch: { select: { id: true, code: true, name: true } },
    },
  });
}
