import type { Prisma } from "@prisma/client";
import { ConflictError, NotFoundError, ValidationError } from "@/server/api/errors";
import { prisma } from "@/server/db/prisma";
import type {
  AcademicSessionCreateInput,
  AcademicSessionUpdateInput,
  BatchCreateInput,
  BatchUpdateInput,
  CourseCreateInput,
  CourseUpdateInput,
  DepartmentCreateInput,
  DepartmentUpdateInput,
  SemesterCreateInput,
  SemesterUpdateInput,
} from "@/lib/validations/admin";
import {
  auditAdminAction,
  dateOnly,
  jsonSafe,
  rethrowPrismaError,
  type AdminServiceContext,
} from "@/server/services/admin/shared";

// ---------------------------------------------------------------------------
// Departments
// ---------------------------------------------------------------------------

export async function listDepartments() {
  return prisma.department.findMany({
    orderBy: { name: "asc" },
    include: {
      _count: {
        select: { students: true, teachers: true, batches: true, courses: true },
      },
    },
  });
}

export async function createDepartment(
  input: DepartmentCreateInput,
  context: AdminServiceContext,
) {
  try {
    return await prisma.$transaction(async (tx) => {
      const department = await tx.department.create({ data: input });
      await auditAdminAction(
        context,
        {
          action: "DEPARTMENT_CREATED",
          entityType: "Department",
          entityId: department.id,
          metadata: jsonSafe({ after: department }),
        },
        tx,
      );
      return department;
    });
  } catch (error) {
    rethrowPrismaError(
      error,
      "A department with this code or name already exists.",
    );
  }
}

export async function updateDepartment(
  id: string,
  input: DepartmentUpdateInput,
  context: AdminServiceContext,
) {
  try {
    return await prisma.$transaction(async (tx) => {
      const before = await tx.department.findUnique({ where: { id } });
      if (!before) throw new NotFoundError("Department not found.");
      const department = await tx.department.update({ where: { id }, data: input });
      await auditAdminAction(
        context,
        {
          action: "DEPARTMENT_UPDATED",
          entityType: "Department",
          entityId: id,
          metadata: jsonSafe({ before, after: department }),
        },
        tx,
      );
      return department;
    });
  } catch (error) {
    rethrowPrismaError(
      error,
      "A department with this code or name already exists.",
    );
  }
}

export async function deleteDepartment(id: string, context: AdminServiceContext) {
  try {
    return await prisma.$transaction(async (tx) => {
      const department = await tx.department.findUnique({
        where: { id },
        include: {
          _count: {
            select: {
              students: true,
              teachers: true,
              batches: true,
              courses: true,
              announcements: true,
            },
          },
        },
      });
      if (!department) throw new NotFoundError("Department not found.");
      const references =
        department._count.students +
        department._count.teachers +
        department._count.batches +
        department._count.courses +
        department._count.announcements;
      if (references > 0) {
        throw new ConflictError(
          "This department still has students, teachers, batches, courses, or announcements. Deactivate it instead.",
          "DEPARTMENT_IN_USE",
        );
      }
      await tx.department.delete({ where: { id } });
      await auditAdminAction(
        context,
        {
          action: "DEPARTMENT_DELETED",
          entityType: "Department",
          entityId: id,
          metadata: jsonSafe({ before: department }),
        },
        tx,
      );
      return { id };
    });
  } catch (error) {
    rethrowPrismaError(error, "The department could not be deleted.");
  }
}

// ---------------------------------------------------------------------------
// Academic sessions
// ---------------------------------------------------------------------------

export async function listAcademicSessions() {
  return prisma.academicSession.findMany({
    orderBy: { startDate: "desc" },
    include: {
      _count: {
        select: {
          batches: true,
          labBatches: true,
          labEnrollments: true,
          labSchedules: true,
        },
      },
    },
  });
}

async function syncActiveSessionSetting(
  tx: Prisma.TransactionClient,
  sessionName: string,
  actorId: string,
) {
  await tx.systemSetting.upsert({
    where: { key: "college.academicSession" },
    update: { value: sessionName, updatedById: actorId },
    create: {
      key: "college.academicSession",
      value: sessionName,
      description: "Current active academic session name.",
      updatedById: actorId,
    },
  });
}

export async function createAcademicSession(
  input: AcademicSessionCreateInput,
  context: AdminServiceContext,
) {
  try {
    return await prisma.$transaction(async (tx) => {
      if (input.isActive) {
        await tx.academicSession.updateMany({
          where: { isActive: true },
          data: { isActive: false },
        });
      }
      const session = await tx.academicSession.create({
        data: {
          name: input.name,
          startDate: dateOnly(input.startDate),
          endDate: dateOnly(input.endDate),
          isActive: input.isActive,
        },
      });
      if (session.isActive) {
        await syncActiveSessionSetting(tx, session.name, context.actorId);
      }
      await auditAdminAction(
        context,
        {
          action: "ACADEMIC_SESSION_CREATED",
          entityType: "AcademicSession",
          entityId: session.id,
          metadata: jsonSafe({ after: session }),
        },
        tx,
      );
      return session;
    });
  } catch (error) {
    rethrowPrismaError(error, "A session with this name already exists.");
  }
}

export async function updateAcademicSession(
  id: string,
  input: AcademicSessionUpdateInput,
  context: AdminServiceContext,
) {
  try {
    return await prisma.$transaction(async (tx) => {
      const before = await tx.academicSession.findUnique({ where: { id } });
      if (!before) throw new NotFoundError("Academic session not found.");

      if (before.isActive && input.isActive === false) {
        throw new ConflictError(
          "Activate another session instead of deactivating the current one.",
          "ACTIVE_SESSION_REQUIRED",
        );
      }

      const nextStart = input.startDate
        ? dateOnly(input.startDate)
        : before.startDate;
      const nextEnd = input.endDate ? dateOnly(input.endDate) : before.endDate;
      if (nextEnd <= nextStart) {
        throw new ValidationError("Validation failed.", [
          { path: "endDate", message: "End date must be after the start date" },
        ]);
      }

      if (input.isActive === true) {
        await tx.academicSession.updateMany({
          where: { isActive: true, id: { not: id } },
          data: { isActive: false },
        });
      }

      const session = await tx.academicSession.update({
        where: { id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.startDate !== undefined
            ? { startDate: dateOnly(input.startDate) }
            : {}),
          ...(input.endDate !== undefined ? { endDate: dateOnly(input.endDate) } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        },
      });
      if (session.isActive) {
        await syncActiveSessionSetting(tx, session.name, context.actorId);
      }
      await auditAdminAction(
        context,
        {
          action: "ACADEMIC_SESSION_UPDATED",
          entityType: "AcademicSession",
          entityId: id,
          metadata: jsonSafe({ before, after: session }),
        },
        tx,
      );
      return session;
    });
  } catch (error) {
    rethrowPrismaError(error, "A session with this name already exists.");
  }
}

export async function deleteAcademicSession(
  id: string,
  context: AdminServiceContext,
) {
  try {
    return await prisma.$transaction(async (tx) => {
      const session = await tx.academicSession.findUnique({
        where: { id },
        include: {
          _count: {
            select: {
              batches: true,
              labBatches: true,
              labEnrollments: true,
              labSchedules: true,
            },
          },
        },
      });
      if (!session) throw new NotFoundError("Academic session not found.");
      if (session.isActive) {
        throw new ConflictError(
          "The active academic session cannot be deleted.",
          "ACTIVE_SESSION_DELETE_BLOCKED",
        );
      }
      const references =
        session._count.batches +
        session._count.labBatches +
        session._count.labEnrollments +
        session._count.labSchedules;
      if (references > 0) {
        throw new ConflictError(
          "This session is still used by batches, labs, enrollments, or schedules.",
          "ACADEMIC_SESSION_IN_USE",
        );
      }
      await tx.academicSession.delete({ where: { id } });
      await auditAdminAction(
        context,
        {
          action: "ACADEMIC_SESSION_DELETED",
          entityType: "AcademicSession",
          entityId: id,
          metadata: jsonSafe({ before: session }),
        },
        tx,
      );
      return { id };
    });
  } catch (error) {
    rethrowPrismaError(error, "The academic session could not be deleted.");
  }
}

// ---------------------------------------------------------------------------
// Semesters
// ---------------------------------------------------------------------------

export async function listSemesters() {
  return prisma.semester.findMany({
    orderBy: { number: "asc" },
    include: { _count: { select: { students: true, courses: true } } },
  });
}

export async function createSemester(
  input: SemesterCreateInput,
  context: AdminServiceContext,
) {
  try {
    return await prisma.$transaction(async (tx) => {
      const semester = await tx.semester.create({ data: input });
      await auditAdminAction(
        context,
        {
          action: "SEMESTER_CREATED",
          entityType: "Semester",
          entityId: semester.id,
          metadata: jsonSafe({ after: semester }),
        },
        tx,
      );
      return semester;
    });
  } catch (error) {
    rethrowPrismaError(error, "A semester with this number already exists.");
  }
}

export async function updateSemester(
  id: string,
  input: SemesterUpdateInput,
  context: AdminServiceContext,
) {
  try {
    return await prisma.$transaction(async (tx) => {
      const before = await tx.semester.findUnique({ where: { id } });
      if (!before) throw new NotFoundError("Semester not found.");
      const semester = await tx.semester.update({ where: { id }, data: input });
      await auditAdminAction(
        context,
        {
          action: "SEMESTER_UPDATED",
          entityType: "Semester",
          entityId: id,
          metadata: jsonSafe({ before, after: semester }),
        },
        tx,
      );
      return semester;
    });
  } catch (error) {
    rethrowPrismaError(error, "A semester with this number already exists.");
  }
}

export async function deleteSemester(id: string, context: AdminServiceContext) {
  try {
    return await prisma.$transaction(async (tx) => {
      const semester = await tx.semester.findUnique({
        where: { id },
        include: { _count: { select: { students: true, courses: true } } },
      });
      if (!semester) throw new NotFoundError("Semester not found.");
      if (semester._count.students + semester._count.courses > 0) {
        throw new ConflictError(
          "This semester is still assigned to students or courses.",
          "SEMESTER_IN_USE",
        );
      }
      await tx.semester.delete({ where: { id } });
      await auditAdminAction(
        context,
        {
          action: "SEMESTER_DELETED",
          entityType: "Semester",
          entityId: id,
          metadata: jsonSafe({ before: semester }),
        },
        tx,
      );
      return { id };
    });
  } catch (error) {
    rethrowPrismaError(error, "The semester could not be deleted.");
  }
}

// ---------------------------------------------------------------------------
// Batches
// ---------------------------------------------------------------------------

export async function listBatches() {
  return prisma.batch.findMany({
    orderBy: [{ admissionYear: "desc" }, { name: "asc" }],
    include: {
      department: { select: { id: true, code: true, name: true } },
      entrySession: { select: { id: true, name: true } },
      _count: {
        select: {
          students: true,
          labBatches: true,
          labEnrollments: true,
          labSchedules: true,
        },
      },
    },
  });
}

export async function createBatch(
  input: BatchCreateInput,
  context: AdminServiceContext,
) {
  try {
    return await prisma.$transaction(async (tx) => {
      const department = await tx.department.findUnique({
        where: { id: input.departmentId },
      });
      if (!department) throw new NotFoundError("Department not found.");
      if (input.entrySessionId) {
        const session = await tx.academicSession.findUnique({
          where: { id: input.entrySessionId },
        });
        if (!session) throw new NotFoundError("Academic session not found.");
      }
      const batch = await tx.batch.create({
        data: {
          code: input.code,
          name: input.name,
          departmentId: input.departmentId,
          admissionYear: input.admissionYear,
          entrySessionId: input.entrySessionId ?? null,
        },
      });
      await auditAdminAction(
        context,
        {
          action: "BATCH_CREATED",
          entityType: "Batch",
          entityId: batch.id,
          metadata: jsonSafe({ after: batch }),
        },
        tx,
      );
      return batch;
    });
  } catch (error) {
    rethrowPrismaError(error, "A batch with this code already exists.");
  }
}

export async function updateBatch(
  id: string,
  input: BatchUpdateInput,
  context: AdminServiceContext,
) {
  try {
    return await prisma.$transaction(async (tx) => {
      const before = await tx.batch.findUnique({ where: { id } });
      if (!before) throw new NotFoundError("Batch not found.");
      if (input.departmentId) {
        const department = await tx.department.findUnique({
          where: { id: input.departmentId },
        });
        if (!department) throw new NotFoundError("Department not found.");
      }
      if (input.entrySessionId) {
        const session = await tx.academicSession.findUnique({
          where: { id: input.entrySessionId },
        });
        if (!session) throw new NotFoundError("Academic session not found.");
      }
      const batch = await tx.batch.update({
        where: { id },
        data: {
          ...(input.code !== undefined ? { code: input.code } : {}),
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.departmentId !== undefined
            ? { departmentId: input.departmentId }
            : {}),
          ...(input.admissionYear !== undefined
            ? { admissionYear: input.admissionYear }
            : {}),
          ...(input.entrySessionId !== undefined
            ? { entrySessionId: input.entrySessionId }
            : {}),
        },
      });
      await auditAdminAction(
        context,
        {
          action: "BATCH_UPDATED",
          entityType: "Batch",
          entityId: id,
          metadata: jsonSafe({ before, after: batch }),
        },
        tx,
      );
      return batch;
    });
  } catch (error) {
    rethrowPrismaError(error, "A batch with this code already exists.");
  }
}

export async function deleteBatch(id: string, context: AdminServiceContext) {
  try {
    return await prisma.$transaction(async (tx) => {
      const batch = await tx.batch.findUnique({
        where: { id },
        include: {
          _count: {
            select: {
              students: true,
              labBatches: true,
              labEnrollments: true,
              labSchedules: true,
            },
          },
        },
      });
      if (!batch) throw new NotFoundError("Batch not found.");
      const references =
        batch._count.students +
        batch._count.labBatches +
        batch._count.labEnrollments +
        batch._count.labSchedules;
      if (references > 0) {
        throw new ConflictError(
          "This batch still has students, labs, enrollments, or schedules.",
          "BATCH_IN_USE",
        );
      }
      await tx.batch.delete({ where: { id } });
      await auditAdminAction(
        context,
        {
          action: "BATCH_DELETED",
          entityType: "Batch",
          entityId: id,
          metadata: jsonSafe({ before: batch }),
        },
        tx,
      );
      return { id };
    });
  } catch (error) {
    rethrowPrismaError(error, "The batch could not be deleted.");
  }
}

// ---------------------------------------------------------------------------
// Courses
// ---------------------------------------------------------------------------

export async function listCourses() {
  return prisma.course.findMany({
    orderBy: { name: "asc" },
    include: {
      department: { select: { id: true, code: true, name: true } },
      semester: { select: { id: true, number: true, label: true } },
      _count: { select: { labSchedules: true } },
    },
  });
}

export async function createCourse(
  input: CourseCreateInput,
  context: AdminServiceContext,
) {
  try {
    return await prisma.$transaction(async (tx) => {
      const department = await tx.department.findUnique({
        where: { id: input.departmentId },
      });
      if (!department) throw new NotFoundError("Department not found.");
      if (input.semesterId) {
        const semester = await tx.semester.findUnique({
          where: { id: input.semesterId },
        });
        if (!semester) throw new NotFoundError("Semester not found.");
      }
      const course = await tx.course.create({
        data: {
          code: input.code,
          name: input.name,
          departmentId: input.departmentId,
          semesterId: input.semesterId ?? null,
          credits: input.credits ?? null,
          isActive: input.isActive,
        },
      });
      await auditAdminAction(
        context,
        {
          action: "COURSE_CREATED",
          entityType: "Course",
          entityId: course.id,
          metadata: jsonSafe({ after: course }),
        },
        tx,
      );
      return course;
    });
  } catch (error) {
    rethrowPrismaError(error, "A course with this code already exists.");
  }
}

export async function updateCourse(
  id: string,
  input: CourseUpdateInput,
  context: AdminServiceContext,
) {
  try {
    return await prisma.$transaction(async (tx) => {
      const before = await tx.course.findUnique({ where: { id } });
      if (!before) throw new NotFoundError("Course not found.");
      if (input.departmentId) {
        const department = await tx.department.findUnique({
          where: { id: input.departmentId },
        });
        if (!department) throw new NotFoundError("Department not found.");
      }
      if (input.semesterId) {
        const semester = await tx.semester.findUnique({
          where: { id: input.semesterId },
        });
        if (!semester) throw new NotFoundError("Semester not found.");
      }
      const course = await tx.course.update({
        where: { id },
        data: {
          ...(input.code !== undefined ? { code: input.code } : {}),
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.departmentId !== undefined
            ? { departmentId: input.departmentId }
            : {}),
          ...(input.semesterId !== undefined
            ? { semesterId: input.semesterId }
            : {}),
          ...(input.credits !== undefined ? { credits: input.credits } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        },
      });
      await auditAdminAction(
        context,
        {
          action: "COURSE_UPDATED",
          entityType: "Course",
          entityId: id,
          metadata: jsonSafe({ before, after: course }),
        },
        tx,
      );
      return course;
    });
  } catch (error) {
    rethrowPrismaError(error, "A course with this code already exists.");
  }
}

export async function deleteCourse(id: string, context: AdminServiceContext) {
  try {
    return await prisma.$transaction(async (tx) => {
      const course = await tx.course.findUnique({
        where: { id },
        include: { _count: { select: { labSchedules: true } } },
      });
      if (!course) throw new NotFoundError("Course not found.");
      if (course._count.labSchedules > 0) {
        throw new ConflictError(
          "This course is used by lab schedules. Deactivate it instead.",
          "COURSE_IN_USE",
        );
      }
      await tx.course.delete({ where: { id } });
      await auditAdminAction(
        context,
        {
          action: "COURSE_DELETED",
          entityType: "Course",
          entityId: id,
          metadata: jsonSafe({ before: course }),
        },
        tx,
      );
      return { id };
    });
  } catch (error) {
    rethrowPrismaError(error, "The course could not be deleted.");
  }
}

// ---------------------------------------------------------------------------
// Shared select options
// ---------------------------------------------------------------------------

export async function getReferenceOptions() {
  const [departments, sessions, semesters, batches, courses] = await Promise.all([
    prisma.department.findMany({
      where: { isActive: true },
      orderBy: { name: "asc" },
      select: { id: true, code: true, name: true },
    }),
    prisma.academicSession.findMany({
      orderBy: { startDate: "desc" },
      select: { id: true, name: true, isActive: true },
    }),
    prisma.semester.findMany({
      orderBy: { number: "asc" },
      select: { id: true, number: true, label: true },
    }),
    prisma.batch.findMany({
      orderBy: [{ admissionYear: "desc" }, { name: "asc" }],
      select: {
        id: true,
        code: true,
        name: true,
        departmentId: true,
        admissionYear: true,
      },
    }),
    prisma.course.findMany({
      where: { isActive: true },
      orderBy: { name: "asc" },
      select: {
        id: true,
        code: true,
        name: true,
        departmentId: true,
        semesterId: true,
      },
    }),
  ]);

  return { departments, sessions, semesters, batches, courses };
}
