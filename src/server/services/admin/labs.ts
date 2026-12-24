import { Prisma } from "@prisma/client";
import { ConflictError, NotFoundError, ValidationError } from "@/server/api/errors";
import { prisma } from "@/server/db/prisma";
import { markLeaderboardDirty } from "@/server/services/leaderboards";
import type {
  LabBatchCreateInput,
  LabCreateInput,
  LabEnrollmentCreateInput,
  LabEnrollmentUpdateInput,
  LabListQuery,
  LabScheduleCreateInput,
  LabScheduleUpdateInput,
  LabTeacherAssignInput,
  LabUpdateInput,
} from "@/lib/validations/admin";
import {
  auditAdminAction,
  jsonSafe,
  pageMeta,
  rethrowPrismaError,
  requireActiveAcademicSession,
  type AdminServiceContext,
} from "@/server/services/admin/shared";

const labTeacherSelect = {
  where: { unassignedAt: null },
  take: 1,
  orderBy: { assignedAt: "desc" as const },
  select: {
    id: true,
    assignedAt: true,
    reason: true,
    teacher: {
      select: {
        id: true,
        teacherId: true,
        designation: true,
        user: { select: { id: true, name: true, email: true, status: true } },
        department: { select: { id: true, code: true, name: true } },
      },
    },
    assignedBy: { select: { id: true, name: true } },
  },
} satisfies Prisma.Lab$teacherAssignmentsArgs;

export async function listLabs(query: LabListQuery) {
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
  const [items, total] = await Promise.all([
    prisma.lab.findMany({
      where,
      orderBy: [{ status: "asc" }, { name: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      include: {
        teacherAssignments: labTeacherSelect,
        _count: {
          select: {
            enrollments: { where: { status: "ACTIVE" } },
            batches: true,
            schedules: { where: { isActive: true } },
          },
        },
      },
    }),
    prisma.lab.count({ where }),
  ]);
  return { items, meta: pageMeta(query.page, query.pageSize, total) };
}

export async function getLabDetail(id: string) {
  return prisma.lab.findUnique({
    where: { id },
    include: {
      teacherAssignments: {
        orderBy: { assignedAt: "desc" },
        include: {
          teacher: {
            include: {
              user: { select: { id: true, name: true, email: true, status: true } },
              department: { select: { id: true, code: true, name: true } },
            },
          },
          assignedBy: { select: { id: true, name: true } },
        },
      },
      batches: {
        orderBy: { createdAt: "desc" },
        include: {
          batch: {
            include: { department: { select: { id: true, code: true, name: true } } },
          },
          academicSession: { select: { id: true, name: true, isActive: true } },
          assignedBy: { select: { id: true, name: true } },
        },
      },
      enrollments: {
        orderBy: [{ status: "asc" }, { enrolledAt: "desc" }],
        include: {
          student: {
            include: {
              user: { select: { id: true, name: true, email: true, status: true } },
              department: { select: { id: true, code: true, name: true } },
            },
          },
          batch: { select: { id: true, code: true, name: true } },
          academicSession: { select: { id: true, name: true, isActive: true } },
        },
      },
      schedules: {
        orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }],
        include: {
          batch: { select: { id: true, code: true, name: true } },
          course: { select: { id: true, code: true, name: true } },
          academicSession: { select: { id: true, name: true, isActive: true } },
        },
      },
    },
  });
}

async function activeEnrollmentCount(
  client: typeof prisma | Prisma.TransactionClient,
  labId: string,
  academicSessionId: string,
) {
  return client.labEnrollment.count({
    where: { labId, academicSessionId, status: "ACTIVE" },
  });
}

async function assertCapacity(
  client: typeof prisma | Prisma.TransactionClient,
  lab: { id: string; capacity: number },
  academicSessionId: string,
  additional: number,
) {
  const active = await activeEnrollmentCount(client, lab.id, academicSessionId);
  if (active + additional > lab.capacity) {
    throw new ConflictError(
      `Lab capacity is ${lab.capacity}; ${active} students are already enrolled.`,
      "LAB_CAPACITY_EXCEEDED",
    );
  }
}

async function assertAssignableTeacher(
  client: typeof prisma | Prisma.TransactionClient,
  teacherId: string,
  labId: string,
) {
  const teacher = await client.teacher.findUnique({
    where: { id: teacherId },
    include: {
      user: { select: { id: true, name: true, status: true, deletedAt: true } },
      labAssignments: {
        where: { unassignedAt: null, labId: { not: labId } },
        include: { lab: { select: { id: true, code: true, name: true } } },
      },
    },
  });
  if (!teacher) throw new NotFoundError("Teacher not found.");
  if (teacher.user.deletedAt || teacher.user.status !== "ACTIVE") {
    throw new ConflictError(
      "Only an active teacher account can be assigned to a lab.",
      "TEACHER_NOT_ACTIVE",
    );
  }
  const otherAssignment = teacher.labAssignments[0];
  if (otherAssignment) {
    throw new ConflictError(
      `This teacher is already responsible for ${otherAssignment.lab.code} (${otherAssignment.lab.name}). Reassign that lab first.`,
      "TEACHER_ALREADY_ASSIGNED",
    );
  }
  return teacher;
}

export async function createLab(
  input: LabCreateInput,
  context: AdminServiceContext,
) {
  if (input.status === "ACTIVE" && !input.teacherId) {
    throw new ValidationError("An active lab requires a responsible teacher.", [
      { path: "teacherId", message: "Choose a responsible teacher" },
    ]);
  }

  try {
    return await prisma.$transaction(async (tx) => {
      const lab = await tx.lab.create({
        data: {
          code: input.code,
          name: input.name,
          roomNumber: input.roomNumber,
          capacity: input.capacity,
          description: input.description ?? null,
          status: input.status,
        },
      });
      await auditAdminAction(
        context,
        {
          action: "LAB_CREATED",
          entityType: "Lab",
          entityId: lab.id,
          metadata: jsonSafe({ after: lab }),
        },
        tx,
      );

      if (input.teacherId) {
        const teacher = await assertAssignableTeacher(tx, input.teacherId, lab.id);
        const assignment = await tx.teacherLabAssignment.create({
          data: {
            labId: lab.id,
            teacherId: teacher.id,
            assignedById: context.actorId,
            reason: "Assigned when lab was created",
          },
        });
        await auditAdminAction(
          context,
          {
            action: "LAB_TEACHER_ASSIGNED",
            entityType: "TeacherLabAssignment",
            entityId: assignment.id,
            metadata: jsonSafe({
              labId: lab.id,
              teacherId: teacher.id,
              teacherIdLabel: teacher.teacherId,
            }),
          },
          tx,
        );
      }

      return lab;
    });
  } catch (error) {
    rethrowPrismaError(error, "A lab with this code already exists.");
  }
}

export async function updateLab(
  id: string,
  input: LabUpdateInput,
  context: AdminServiceContext,
) {
  try {
    return await prisma.$transaction(async (tx) => {
      const before = await tx.lab.findUnique({
        where: { id },
        include: {
          teacherAssignments: { where: { unassignedAt: null }, take: 1 },
        },
      });
      if (!before) throw new NotFoundError("Lab not found.");

      if (
        before.status === "ARCHIVED" &&
        input.status !== undefined &&
        input.status !== "ARCHIVED"
      ) {
        throw new ConflictError(
          "Archived labs cannot be reactivated. Create a new lab instead.",
          "LAB_ARCHIVED",
        );
      }

      if (input.capacity !== undefined) {
        const active = await tx.labEnrollment.count({
          where: { labId: id, status: "ACTIVE" },
        });
        if (input.capacity < active) {
          throw new ConflictError(
            `Capacity cannot be lower than the ${active} active enrollments already in this lab.`,
            "LAB_CAPACITY_BELOW_ENROLLMENTS",
          );
        }
      }

      if (input.status === "ACTIVE" && before.teacherAssignments.length === 0) {
        throw new ConflictError(
          "Assign a responsible teacher before activating this lab.",
          "LAB_TEACHER_REQUIRED",
        );
      }

      const now = new Date();
      if (input.status === "ARCHIVED" && before.status !== "ARCHIVED") {
        await tx.teacherLabAssignment.updateMany({
          where: { labId: id, unassignedAt: null },
          data: {
            unassignedAt: now,
            reason: "Lab archived",
          },
        });
      }

      const lab = await tx.lab.update({
        where: { id },
        data: {
          ...(input.code !== undefined ? { code: input.code } : {}),
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.roomNumber !== undefined ? { roomNumber: input.roomNumber } : {}),
          ...(input.capacity !== undefined ? { capacity: input.capacity } : {}),
          ...(input.description !== undefined
            ? { description: input.description }
            : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
        },
      });

      await auditAdminAction(
        context,
        {
          action:
            input.status === "ARCHIVED" && before.status !== "ARCHIVED"
              ? "LAB_ARCHIVED"
              : "LAB_UPDATED",
          entityType: "Lab",
          entityId: id,
          metadata: jsonSafe({ before, after: lab }),
        },
        tx,
      );
      return lab;
    });
  } catch (error) {
    rethrowPrismaError(error, "A lab with this code already exists.");
  }
}

export async function assignLabTeacher(
  labId: string,
  input: LabTeacherAssignInput,
  context: AdminServiceContext,
) {
  try {
    return await prisma.$transaction(
      async (tx) => {
        const lab = await tx.lab.findUnique({
          where: { id: labId },
          include: {
            teacherAssignments: {
              where: { unassignedAt: null },
              include: { teacher: { include: { user: true } } },
            },
          },
        });
        if (!lab) throw new NotFoundError("Lab not found.");
        if (lab.status === "ARCHIVED") {
          throw new ConflictError(
            "Archived labs cannot receive teacher assignments.",
            "LAB_ARCHIVED",
          );
        }

        const teacher = await assertAssignableTeacher(tx, input.teacherId, labId);
        const current = lab.teacherAssignments[0];
        if (current?.teacherId === teacher.id) {
          return { assignmentId: current.id, changed: false };
        }

        const now = new Date();
        if (current) {
          await tx.teacherLabAssignment.update({
            where: { id: current.id },
            data: {
              unassignedAt: now,
              reason: input.reason ?? "Reassigned by super admin",
            },
          });
        }
        const assignment = await tx.teacherLabAssignment.create({
          data: {
            labId,
            teacherId: teacher.id,
            assignedById: context.actorId,
            assignedAt: now,
            reason: input.reason ?? null,
          },
        });

        await auditAdminAction(
          context,
          {
            action: current ? "LAB_TEACHER_CHANGED" : "LAB_TEACHER_ASSIGNED",
            entityType: "Lab",
            entityId: labId,
            metadata: jsonSafe({
              before: current
                ? {
                    assignmentId: current.id,
                    teacherId: current.teacherId,
                    teacherLabel: current.teacher.teacherId,
                  }
                : null,
              after: {
                assignmentId: assignment.id,
                teacherId: teacher.id,
                teacherLabel: teacher.teacherId,
              },
              reason: input.reason ?? null,
            }),
          },
          tx,
        );
        return { assignmentId: assignment.id, changed: true };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (error) {
    rethrowPrismaError(
      error,
      "This lab or teacher already has an active assignment.",
    );
  }
}

export async function addLabBatch(
  labId: string,
  input: LabBatchCreateInput,
  context: AdminServiceContext,
) {
  try {
    const result = await prisma.$transaction(async (tx) => {
      const lab = await tx.lab.findUnique({ where: { id: labId } });
      if (!lab) throw new NotFoundError("Lab not found.");
      if (lab.status === "ARCHIVED") {
        throw new ConflictError(
          "Archived labs cannot receive new batches.",
          "LAB_ARCHIVED",
        );
      }
      const session = input.academicSessionId
        ? await tx.academicSession.findUnique({
            where: { id: input.academicSessionId },
          })
        : await requireActiveAcademicSession(tx);
      if (!session) throw new NotFoundError("Academic session not found.");
      const batch = await tx.batch.findUnique({
        where: { id: input.batchId },
        include: { department: { select: { code: true, name: true } } },
      });
      if (!batch) throw new NotFoundError("Batch not found.");

      const existing = await tx.labBatch.findUnique({
        where: {
          labId_batchId_academicSessionId: {
            labId,
            batchId: input.batchId,
            academicSessionId: session.id,
          },
        },
      });
      if (existing) {
        throw new ConflictError(
          "This batch is already assigned to the lab for the session.",
          "LAB_BATCH_EXISTS",
        );
      }

      const labBatch = await tx.labBatch.create({
        data: {
          labId,
          batchId: input.batchId,
          academicSessionId: session.id,
          assignedById: context.actorId,
        },
      });

      let enrolled = 0;
      let reactivated = 0;
      if (input.enrollStudents) {
        const students = await tx.student.findMany({
          where: {
            batchId: batch.id,
            user: { status: "ACTIVE", deletedAt: null },
          },
          select: { id: true },
        });
        const studentIds = students.map((student) => student.id);
        const existingEnrollments =
          studentIds.length > 0
            ? await tx.labEnrollment.findMany({
                where: {
                  labId,
                  academicSessionId: session.id,
                  studentId: { in: studentIds },
                },
              })
            : [];
        const byStudent = new Map(
          existingEnrollments.map((enrollment) => [enrollment.studentId, enrollment]),
        );
        const toCreate: string[] = [];
        const toReactivate: string[] = [];
        for (const studentId of studentIds) {
          const enrollment = byStudent.get(studentId);
          if (!enrollment) toCreate.push(studentId);
          else if (enrollment.status === "DROPPED") toReactivate.push(enrollment.id);
        }
        await assertCapacity(tx, lab, session.id, toCreate.length + toReactivate.length);
        if (toCreate.length > 0) {
          await tx.labEnrollment.createMany({
            data: toCreate.map((studentId) => ({
              labId,
              studentId,
              batchId: batch.id,
              academicSessionId: session.id,
              status: "ACTIVE" as const,
              source: "BATCH" as const,
            })),
            skipDuplicates: true,
          });
          enrolled = toCreate.length;
        }
        if (toReactivate.length > 0) {
          await tx.labEnrollment.updateMany({
            where: { id: { in: toReactivate } },
            data: {
              status: "ACTIVE",
              source: "BATCH",
              batchId: batch.id,
              droppedAt: null,
              enrolledAt: new Date(),
            },
          });
          reactivated = toReactivate.length;
        }
      }

      await auditAdminAction(
        context,
        {
          action: "LAB_BATCH_ASSIGNED",
          entityType: "LabBatch",
          entityId: labBatch.id,
          metadata: jsonSafe({
            labId,
            batchId: batch.id,
            batchCode: batch.code,
            academicSessionId: session.id,
            enrolled,
            reactivated,
          }),
        },
        tx,
      );
      return { labBatch, enrolled, reactivated };
    });
    await markLeaderboardDirty();
    return result;
  } catch (error) {
    rethrowPrismaError(error, "The batch is already assigned to this lab.");
  }
}

export async function removeLabBatch(
  labId: string,
  batchId: string,
  academicSessionId: string,
  context: AdminServiceContext,
) {
  try {
    const result = await prisma.$transaction(async (tx) => {
      const labBatch = await tx.labBatch.findUnique({
        where: {
          labId_batchId_academicSessionId: {
            labId,
            batchId,
            academicSessionId,
          },
        },
      });
      if (!labBatch) throw new NotFoundError("Lab batch not found.");

      const dropped = await tx.labEnrollment.updateMany({
        where: {
          labId,
          batchId,
          academicSessionId,
          source: "BATCH",
          status: "ACTIVE",
        },
        data: { status: "DROPPED", droppedAt: new Date() },
      });
      await tx.labBatch.delete({ where: { id: labBatch.id } });
      await auditAdminAction(
        context,
        {
          action: "LAB_BATCH_REMOVED",
          entityType: "LabBatch",
          entityId: labBatch.id,
          metadata: jsonSafe({
            labId,
            batchId,
            academicSessionId,
            droppedEnrollments: dropped.count,
          }),
        },
        tx,
      );
      return { id: labBatch.id, droppedEnrollments: dropped.count };
    });
    await markLeaderboardDirty();
    return result;
  } catch (error) {
    rethrowPrismaError(error, "The lab batch could not be removed.");
  }
}

export async function enrollStudent(
  labId: string,
  input: LabEnrollmentCreateInput,
  context: AdminServiceContext,
) {
  try {
    const result = await prisma.$transaction(async (tx) => {
      const lab = await tx.lab.findUnique({ where: { id: labId } });
      if (!lab) throw new NotFoundError("Lab not found.");
      if (lab.status === "ARCHIVED") {
        throw new ConflictError(
          "Archived labs cannot receive new enrollments.",
          "LAB_ARCHIVED",
        );
      }
      const session = input.academicSessionId
        ? await tx.academicSession.findUnique({
            where: { id: input.academicSessionId },
          })
        : await requireActiveAcademicSession(tx);
      if (!session) throw new NotFoundError("Academic session not found.");

      const student = await tx.student.findUnique({
        where: { id: input.studentId },
        include: { user: { select: { status: true, deletedAt: true } } },
      });
      if (!student) throw new NotFoundError("Student not found.");
      if (student.user.deletedAt || student.user.status !== "ACTIVE") {
        throw new ConflictError(
          "Only an active student account can be enrolled.",
          "STUDENT_NOT_ACTIVE",
        );
      }
      if (!student.batchId) {
        throw new ConflictError(
          "Assign the student to a batch before enrolling them in a lab.",
          "STUDENT_BATCH_REQUIRED",
        );
      }

      const existing = await tx.labEnrollment.findUnique({
        where: {
          labId_studentId_academicSessionId: {
            labId,
            studentId: student.id,
            academicSessionId: session.id,
          },
        },
      });

      if (existing?.status === "ACTIVE") {
        throw new ConflictError(
          "This student is already enrolled in the lab for the session.",
          "LAB_ENROLLMENT_EXISTS",
        );
      }
      if (existing?.status === "COMPLETED") {
        throw new ConflictError(
          "This student has completed the lab and cannot be re-enrolled.",
          "LAB_ENROLLMENT_COMPLETED",
        );
      }

      await assertCapacity(tx, lab, session.id, 1);
      const enrollment = existing
        ? await tx.labEnrollment.update({
            where: { id: existing.id },
            data: {
              status: "ACTIVE",
              source: "MANUAL",
              batchId: student.batchId,
              droppedAt: null,
              enrolledAt: new Date(),
            },
          })
        : await tx.labEnrollment.create({
            data: {
              labId,
              studentId: student.id,
              batchId: student.batchId,
              academicSessionId: session.id,
              status: "ACTIVE",
              source: "MANUAL",
            },
          });

      await auditAdminAction(
        context,
        {
          action: existing ? "LAB_ENROLLMENT_REACTIVATED" : "LAB_ENROLLMENT_CREATED",
          entityType: "LabEnrollment",
          entityId: enrollment.id,
          metadata: jsonSafe({
            labId,
            studentId: student.id,
            studentLabel: student.studentId,
            academicSessionId: session.id,
          }),
        },
        tx,
      );
      return enrollment;
    });
    await markLeaderboardDirty();
    return result;
  } catch (error) {
    rethrowPrismaError(error, "The student could not be enrolled.");
  }
}

export async function updateEnrollmentStatus(
  labId: string,
  enrollmentId: string,
  input: LabEnrollmentUpdateInput,
  context: AdminServiceContext,
) {
  try {
    const result = await prisma.$transaction(async (tx) => {
      const enrollment = await tx.labEnrollment.findFirst({
        where: { id: enrollmentId, labId },
        include: { lab: true, student: true },
      });
      if (!enrollment) throw new NotFoundError("Enrollment not found.");
      if (enrollment.status === input.status) return enrollment;

      if (input.status === "ACTIVE") {
        if (enrollment.lab.status === "ARCHIVED") {
          throw new ConflictError(
            "Archived labs cannot receive new enrollments.",
            "LAB_ARCHIVED",
          );
        }
        await assertCapacity(
          tx,
          enrollment.lab,
          enrollment.academicSessionId,
          1,
        );
      }

      const updated = await tx.labEnrollment.update({
        where: { id: enrollmentId },
        data: {
          status: input.status,
          droppedAt: input.status === "ACTIVE" ? null : new Date(),
          ...(input.status === "ACTIVE" ? { enrolledAt: new Date() } : {}),
        },
      });
      await auditAdminAction(
        context,
        {
          action: "LAB_ENROLLMENT_STATUS_CHANGED",
          entityType: "LabEnrollment",
          entityId: enrollmentId,
          metadata: jsonSafe({
            before: enrollment.status,
            after: updated.status,
            reason: input.reason ?? null,
          }),
        },
        tx,
      );
      return updated;
    });
    await markLeaderboardDirty();
    return result;
  } catch (error) {
    rethrowPrismaError(error, "The enrollment status could not be updated.");
  }
}

async function assertNoScheduleOverlap(
  client: typeof prisma | Prisma.TransactionClient,
  input: {
    labId: string;
    academicSessionId: string;
    dayOfWeek: number;
    startTime: string;
    endTime: string;
    excludeId?: string;
  },
) {
  const overlapping = await client.labSchedule.findFirst({
    where: {
      labId: input.labId,
      academicSessionId: input.academicSessionId,
      dayOfWeek: input.dayOfWeek,
      isActive: true,
      ...(input.excludeId ? { id: { not: input.excludeId } } : {}),
      startTime: { lt: input.endTime },
      endTime: { gt: input.startTime },
    },
    select: { id: true, startTime: true, endTime: true },
  });
  if (overlapping) {
    throw new ConflictError(
      `This lab already has an overlapping schedule (${overlapping.startTime}-${overlapping.endTime}) on that day.`,
      "SCHEDULE_OVERLAP",
    );
  }
}

export async function createLabSchedule(
  labId: string,
  input: LabScheduleCreateInput,
  context: AdminServiceContext,
) {
  try {
    return await prisma.$transaction(async (tx) => {
      const lab = await tx.lab.findUnique({ where: { id: labId } });
      if (!lab) throw new NotFoundError("Lab not found.");
      if (lab.status === "ARCHIVED") {
        throw new ConflictError(
          "Archived labs cannot receive new schedules.",
          "LAB_ARCHIVED",
        );
      }
      const session = input.academicSessionId
        ? await tx.academicSession.findUnique({
            where: { id: input.academicSessionId },
          })
        : await requireActiveAcademicSession(tx);
      if (!session) throw new NotFoundError("Academic session not found.");
      if (input.batchId) {
        const batch = await tx.batch.findUnique({ where: { id: input.batchId } });
        if (!batch) throw new NotFoundError("Batch not found.");
      }
      if (input.courseId) {
        const course = await tx.course.findUnique({
          where: { id: input.courseId },
        });
        if (!course) throw new NotFoundError("Course not found.");
      }
      if (input.isActive) {
        await assertNoScheduleOverlap(tx, {
          labId,
          academicSessionId: session.id,
          dayOfWeek: input.dayOfWeek,
          startTime: input.startTime,
          endTime: input.endTime,
        });
      }

      const schedule = await tx.labSchedule.create({
        data: {
          labId,
          batchId: input.batchId ?? null,
          courseId: input.courseId ?? null,
          academicSessionId: session.id,
          dayOfWeek: input.dayOfWeek,
          startTime: input.startTime,
          endTime: input.endTime,
          room: input.room ?? null,
          isActive: input.isActive,
        },
      });
      await auditAdminAction(
        context,
        {
          action: "LAB_SCHEDULE_CREATED",
          entityType: "LabSchedule",
          entityId: schedule.id,
          metadata: jsonSafe({ after: schedule }),
        },
        tx,
      );
      return schedule;
    });
  } catch (error) {
    rethrowPrismaError(error, "The schedule could not be created.");
  }
}

export async function updateLabSchedule(
  labId: string,
  scheduleId: string,
  input: LabScheduleUpdateInput,
  context: AdminServiceContext,
) {
  try {
    return await prisma.$transaction(async (tx) => {
      const before = await tx.labSchedule.findFirst({
        where: { id: scheduleId, labId },
        include: { lab: true },
      });
      if (!before) throw new NotFoundError("Schedule not found.");
      if (before.lab.status === "ARCHIVED") {
        throw new ConflictError(
          "Archived lab schedules cannot be changed.",
          "LAB_ARCHIVED",
        );
      }
      if (input.batchId) {
        const batch = await tx.batch.findUnique({ where: { id: input.batchId } });
        if (!batch) throw new NotFoundError("Batch not found.");
      }
      if (input.courseId) {
        const course = await tx.course.findUnique({
          where: { id: input.courseId },
        });
        if (!course) throw new NotFoundError("Course not found.");
      }
      if (input.academicSessionId) {
        const session = await tx.academicSession.findUnique({
          where: { id: input.academicSessionId },
        });
        if (!session) throw new NotFoundError("Academic session not found.");
      }

      const nextSessionId =
        input.academicSessionId ?? before.academicSessionId;
      const nextDay = input.dayOfWeek ?? before.dayOfWeek;
      const nextStart = input.startTime ?? before.startTime;
      const nextEnd = input.endTime ?? before.endTime;
      const nextActive = input.isActive ?? before.isActive;
      if (nextStart >= nextEnd) {
        throw new ValidationError("Validation failed.", [
          { path: "endTime", message: "End time must be after the start time" },
        ]);
      }
      if (nextActive) {
        await assertNoScheduleOverlap(tx, {
          labId,
          academicSessionId: nextSessionId,
          dayOfWeek: nextDay,
          startTime: nextStart,
          endTime: nextEnd,
          excludeId: scheduleId,
        });
      }

      const schedule = await tx.labSchedule.update({
        where: { id: scheduleId },
        data: {
          ...(input.batchId !== undefined ? { batchId: input.batchId } : {}),
          ...(input.courseId !== undefined ? { courseId: input.courseId } : {}),
          academicSessionId: nextSessionId,
          ...(input.dayOfWeek !== undefined ? { dayOfWeek: input.dayOfWeek } : {}),
          ...(input.startTime !== undefined ? { startTime: input.startTime } : {}),
          ...(input.endTime !== undefined ? { endTime: input.endTime } : {}),
          ...(input.room !== undefined ? { room: input.room } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        },
      });
      await auditAdminAction(
        context,
        {
          action: "LAB_SCHEDULE_UPDATED",
          entityType: "LabSchedule",
          entityId: scheduleId,
          metadata: jsonSafe({ before, after: schedule }),
        },
        tx,
      );
      return schedule;
    });
  } catch (error) {
    rethrowPrismaError(error, "The schedule could not be updated.");
  }
}

export async function deleteLabSchedule(
  labId: string,
  scheduleId: string,
  context: AdminServiceContext,
) {
  try {
    return await prisma.$transaction(async (tx) => {
      const schedule = await tx.labSchedule.findFirst({
        where: { id: scheduleId, labId },
      });
      if (!schedule) throw new NotFoundError("Schedule not found.");
      await tx.labSchedule.delete({ where: { id: scheduleId } });
      await auditAdminAction(
        context,
        {
          action: "LAB_SCHEDULE_DELETED",
          entityType: "LabSchedule",
          entityId: scheduleId,
          metadata: jsonSafe({ before: schedule }),
        },
        tx,
      );
      return { id: scheduleId };
    });
  } catch (error) {
    rethrowPrismaError(error, "The schedule could not be deleted.");
  }
}

export async function getLabOptions() {
  return prisma.lab.findMany({
    where: { status: { not: "ARCHIVED" } },
    orderBy: { name: "asc" },
    select: { id: true, code: true, name: true, status: true },
  });
}
