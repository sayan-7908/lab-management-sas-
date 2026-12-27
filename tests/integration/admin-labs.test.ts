import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db/prisma";
import { AppError } from "@/server/api/errors";
import {
  labBatchCreateSchema,
  labCreateSchema,
  labEnrollmentCreateSchema,
  labEnrollmentUpdateSchema,
  labScheduleCreateSchema,
  labScheduleUpdateSchema,
  labTeacherAssignSchema,
  labUpdateSchema,
  studentCreateSchema,
  teacherCreateSchema,
  userStatusUpdateSchema,
} from "@/lib/validations/admin";
import {
  addLabBatch,
  assignLabTeacher,
  createLab,
  createLabSchedule,
  deleteLabSchedule,
  enrollStudent,
  getLabDetail,
  removeLabBatch,
  updateEnrollmentStatus,
  updateLab,
  updateLabSchedule,
} from "@/server/services/admin/labs";
import {
  createStudent,
  createTeacher,
  updateStudentStatus,
} from "@/server/services/admin/people";
import type { AdminServiceContext } from "@/server/services/admin/shared";
import {
  createReferenceData,
  createTestUser,
  resetDatabase,
} from "../helpers/db";

async function adminContext(): Promise<AdminServiceContext> {
  const admin = await createTestUser({
    email: "admin@test.local",
    name: "Admin User",
    role: "SUPER_ADMIN",
  });
  return { actorId: admin.user.id, actorRole: "SUPER_ADMIN" };
}

async function expectAppError(
  promise: Promise<unknown>,
  expected: { statusCode: number; code: string },
): Promise<void> {
  let caught: unknown;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  expect(caught, "expected the operation to fail").toBeInstanceOf(AppError);
  const appError = caught as AppError;
  expect(appError.statusCode).toBe(expected.statusCode);
  expect(appError.code).toBe(expected.code);
}

async function createTeacherRecord(
  context: AdminServiceContext,
  departmentId: string,
  email: string,
  name: string,
) {
  return (
    await createTeacher(
      teacherCreateSchema.parse({
        name,
        email,
        departmentId,
      }),
      context,
    )
  ).teacher;
}

async function createStudentRecord(
  context: AdminServiceContext,
  input: {
    email: string;
    name: string;
    departmentId: string;
    semesterId: string;
    batchId?: string | null;
    admissionYear?: number;
  },
) {
  return (
    await createStudent(
      studentCreateSchema.parse({
        name: input.name,
        email: input.email,
        departmentId: input.departmentId,
        currentSemesterId: input.semesterId,
        batchId: input.batchId ?? null,
        admissionYear: input.admissionYear ?? 2026,
      }),
      context,
    )
  ).student;
}

describe("admin lab management services", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("enforces one active teacher per lab while allowing a teacher to cover multiple labs with history", async () => {
    const context = await adminContext();
    const { department } = await createReferenceData();
    const teacherOne = await createTeacherRecord(
      context,
      department.id,
      "teacher1@example.com",
      "Teacher One",
    );
    const teacherTwo = await createTeacherRecord(
      context,
      department.id,
      "teacher2@example.com",
      "Teacher Two",
    );

    const draft = await createLab(
      labCreateSchema.parse({
        code: "LAB-DRAFT",
        name: "Draft Lab",
        roomNumber: "A-101",
        capacity: 30,
      }),
      context,
    );
    expect(draft.status).toBe("DRAFT");

    await expectAppError(
      createLab(
        labCreateSchema.parse({
          code: "LAB-NO-TEACHER",
          name: "Active Without Teacher",
          roomNumber: "A-102",
          capacity: 30,
          status: "ACTIVE",
        }),
        context,
      ),
      { statusCode: 422, code: "VALIDATION_ERROR" },
    );

    const labOne = await createLab(
      labCreateSchema.parse({
        code: "LAB-ONE",
        name: "Lab One",
        roomNumber: "A-103",
        capacity: 30,
        status: "ACTIVE",
        teacherId: teacherOne.id,
      }),
      context,
    );
    expect(labOne.status).toBe("ACTIVE");

    const detail = await getLabDetail(labOne.id);
    expect(detail?.teacherAssignments).toHaveLength(1);
    expect(detail?.teacherAssignments[0]?.teacher.id).toBe(teacherOne.id);

    // A teacher can be assigned to a second active lab at creation time.
    const extraLab = await createLab(
      labCreateSchema.parse({
        code: "LAB-EXTRA",
        name: "Extra Lab",
        roomNumber: "A-106",
        capacity: 25,
        status: "ACTIVE",
        teacherId: teacherOne.id,
      }),
      context,
    );
    expect(extraLab.status).toBe("ACTIVE");
    expect(
      await prisma.teacherLabAssignment.count({
        where: { teacherId: teacherOne.id, unassignedAt: null },
      }),
    ).toBe(2);

    // Reassign lab one to teacher two; the previous assignment is preserved as
    // history and teacher one's assignment for the extra lab is unaffected.
    const reassigned = await assignLabTeacher(
      labOne.id,
      labTeacherAssignSchema.parse({
        teacherId: teacherTwo.id,
        reason: "Department rotation",
      }),
      context,
    );
    expect(reassigned.changed).toBe(true);
    const assignments = await prisma.teacherLabAssignment.findMany({
      where: { labId: labOne.id },
      orderBy: { assignedAt: "asc" },
    });
    expect(assignments).toHaveLength(2);
    expect(assignments.filter((assignment) => assignment.unassignedAt === null)).toHaveLength(1);
    expect(assignments.find((assignment) => assignment.unassignedAt !== null)).toMatchObject({
      teacherId: teacherOne.id,
      reason: "Department rotation",
    });
    expect(
      await prisma.teacherLabAssignment.findFirst({
        where: { labId: extraLab.id, teacherId: teacherOne.id, unassignedAt: null },
      }),
    ).not.toBeNull();

    // Reassigning the same teacher to the same lab is idempotent.
    const idempotent = await assignLabTeacher(
      labOne.id,
      labTeacherAssignSchema.parse({ teacherId: teacherTwo.id }),
      context,
    );
    expect(idempotent).toEqual({
      assignmentId: reassigned.assignmentId,
      changed: false,
    });

    // A teacher already responsible for one lab can be assigned to another
    // lab through the dedicated assignment path.
    await assignLabTeacher(
      draft.id,
      labTeacherAssignSchema.parse({ teacherId: teacherOne.id }),
      context,
    );
    expect(
      await prisma.teacherLabAssignment.count({
        where: { teacherId: teacherOne.id, unassignedAt: null },
      }),
    ).toBe(2);

    // Replacing the teacher on a lab only ends that lab's active assignment.
    await assignLabTeacher(
      draft.id,
      labTeacherAssignSchema.parse({ teacherId: teacherTwo.id }),
      context,
    );
    expect(
      await prisma.teacherLabAssignment.count({
        where: { teacherId: teacherOne.id, unassignedAt: null },
      }),
    ).toBe(1);
    expect(
      await prisma.teacherLabAssignment.count({
        where: { teacherId: teacherTwo.id, unassignedAt: null },
      }),
    ).toBe(2);

    // Creating an active lab with a teacher who already covers other labs works.
    const sharedLab = await createLab(
      labCreateSchema.parse({
        code: "LAB-SHARED",
        name: "Shared Teacher Lab",
        roomNumber: "A-107",
        capacity: 20,
        status: "ACTIVE",
        teacherId: teacherTwo.id,
      }),
      context,
    );
    expect(sharedLab.status).toBe("ACTIVE");
    expect(
      await prisma.teacherLabAssignment.count({
        where: { teacherId: teacherTwo.id, unassignedAt: null },
      }),
    ).toBe(3);

    // Creating an active lab with an inactive teacher rolls back cleanly.
    const inactiveTeacher = (
      await createTeacher(
        teacherCreateSchema.parse({
          name: "Inactive Teacher",
          email: "inactive-teacher@example.com",
          departmentId: department.id,
          status: "INACTIVE",
        }),
        context,
      )
    ).teacher;
    const labCountBefore = await prisma.lab.count();
    await expectAppError(
      createLab(
        labCreateSchema.parse({
          code: "LAB-ROLLBACK",
          name: "Should Roll Back",
          roomNumber: "A-104",
          capacity: 20,
          status: "ACTIVE",
          teacherId: inactiveTeacher.id,
        }),
        context,
      ),
      { statusCode: 409, code: "TEACHER_NOT_ACTIVE" },
    );
    expect(await prisma.lab.count()).toBe(labCountBefore);
    await expectAppError(
      assignLabTeacher(
        draft.id,
        labTeacherAssignSchema.parse({ teacherId: inactiveTeacher.id }),
        context,
      ),
      { statusCode: 409, code: "TEACHER_NOT_ACTIVE" },
    );

    // Archiving unassigns only this lab's responsible teacher and preserves
    // that teacher's other active lab responsibilities.
    const archived = await updateLab(
      labOne.id,
      labUpdateSchema.parse({ status: "ARCHIVED" }),
      context,
    );
    expect(archived.status).toBe("ARCHIVED");
    expect(
      await prisma.teacherLabAssignment.count({
        where: { labId: labOne.id, unassignedAt: null },
      }),
    ).toBe(0);
    expect(
      await prisma.teacherLabAssignment.count({
        where: { teacherId: teacherTwo.id, unassignedAt: null },
      }),
    ).toBe(2);

    await expectAppError(
      assignLabTeacher(
        labOne.id,
        labTeacherAssignSchema.parse({ teacherId: teacherOne.id }),
        context,
      ),
      { statusCode: 409, code: "LAB_ARCHIVED" },
    );
    await expectAppError(
      updateLab(
        labOne.id,
        labUpdateSchema.parse({ status: "ACTIVE" }),
        context,
      ),
      { statusCode: 409, code: "LAB_ARCHIVED" },
    );

    const thirdLab = await createLab(
      labCreateSchema.parse({
        code: "LAB-THREE",
        name: "Lab Three",
        roomNumber: "A-105",
        capacity: 25,
      }),
      context,
    );
    await assignLabTeacher(
      thirdLab.id,
      labTeacherAssignSchema.parse({ teacherId: teacherTwo.id }),
      context,
    );
    expect(
      await prisma.teacherLabAssignment.count({
        where: { teacherId: teacherTwo.id, unassignedAt: null },
      }),
    ).toBe(3);
    expect(
      await prisma.teacherLabAssignment.count({
        where: { teacherId: teacherOne.id, unassignedAt: null },
      }),
    ).toBe(1);

    const auditActions = (
      await prisma.auditLog.findMany({
        where: {
          action: {
            in: [
              "LAB_CREATED",
              "LAB_ARCHIVED",
              "LAB_TEACHER_ASSIGNED",
              "LAB_TEACHER_CHANGED",
            ],
          },
        },
        orderBy: { createdAt: "asc" },
      })
    ).map((log) => log.action);
    expect(auditActions).toEqual(
      expect.arrayContaining([
        "LAB_CREATED",
        "LAB_TEACHER_ASSIGNED",
        "LAB_TEACHER_CHANGED",
        "LAB_ARCHIVED",
      ]),
    );
  });

  it("bulk-enrolls batches, supports manual cross-department enrollment, and enforces capacity", async () => {
    const context = await adminContext();
    const { session, department, semester, batch } = await createReferenceData();
    const otherDepartment = await prisma.department.create({
      data: { code: "ECE", name: "Electronics" },
    });
    const otherBatch = await prisma.batch.create({
      data: {
        code: "2026-ECE-A",
        name: "ECE Batch A",
        departmentId: otherDepartment.id,
        admissionYear: 2026,
        entrySessionId: session.id,
      },
    });

    const studentOne = await createStudentRecord(context, {
      name: "Student One",
      email: "s1@example.com",
      departmentId: department.id,
      semesterId: semester.id,
      batchId: batch.id,
    });
    const studentTwo = await createStudentRecord(context, {
      name: "Student Two",
      email: "s2@example.com",
      departmentId: department.id,
      semesterId: semester.id,
      batchId: batch.id,
    });
    const inactiveStudent = await createStudentRecord(context, {
      name: "Inactive Student",
      email: "s3@example.com",
      departmentId: department.id,
      semesterId: semester.id,
      batchId: batch.id,
    });
    await updateStudentStatus(
      inactiveStudent.id,
      userStatusUpdateSchema.parse({ status: "INACTIVE" }),
      context,
    );
    const otherStudent = await createStudentRecord(context, {
      name: "Other Dept Student",
      email: "s4@example.com",
      departmentId: otherDepartment.id,
      semesterId: semester.id,
      batchId: otherBatch.id,
    });
    const noBatchStudent = await createStudentRecord(context, {
      name: "No Batch Student",
      email: "s5@example.com",
      departmentId: department.id,
      semesterId: semester.id,
    });

    const lab = await createLab(
      labCreateSchema.parse({
        code: "LAB-ENROLL",
        name: "Enrollment Lab",
        roomNumber: "B-201",
        capacity: 2,
      }),
      context,
    );

    const batchResult = await addLabBatch(
      lab.id,
      labBatchCreateSchema.parse({ batchId: batch.id, enrollStudents: true }),
      context,
    );
    expect(batchResult.enrolled).toBe(2);
    expect(batchResult.reactivated).toBe(0);
    expect(batchResult.labBatch.academicSessionId).toBe(session.id);

    const enrolled = await prisma.labEnrollment.findMany({
      where: { labId: lab.id, academicSessionId: session.id },
      orderBy: { studentId: "asc" },
    });
    expect(enrolled).toHaveLength(2);
    expect(enrolled.every((row) => row.status === "ACTIVE" && row.source === "BATCH")).toBe(true);
    expect(enrolled.map((row) => row.studentId).sort()).toEqual(
      [studentOne.id, studentTwo.id].sort(),
    );

    await expectAppError(
      addLabBatch(
        lab.id,
        labBatchCreateSchema.parse({ batchId: batch.id, enrollStudents: true }),
        context,
      ),
      { statusCode: 409, code: "LAB_BATCH_EXISTS" },
    );

    const removed = await removeLabBatch(
      lab.id,
      batch.id,
      session.id,
      context,
    );
    expect(removed.droppedEnrollments).toBe(2);
    const droppedRows = await prisma.labEnrollment.findMany({
      where: { labId: lab.id, status: "DROPPED" },
    });
    expect(droppedRows).toHaveLength(2);
    expect(droppedRows.every((row) => row.droppedAt !== null)).toBe(true);

    const readded = await addLabBatch(
      lab.id,
      labBatchCreateSchema.parse({ batchId: batch.id, enrollStudents: true }),
      context,
    );
    expect(readded.enrolled).toBe(0);
    expect(readded.reactivated).toBe(2);

    await expectAppError(
      enrollStudent(
        lab.id,
        labEnrollmentCreateSchema.parse({ studentId: otherStudent.id }),
        context,
      ),
      { statusCode: 409, code: "LAB_CAPACITY_EXCEEDED" },
    );

    const increased = await updateLab(
      lab.id,
      labUpdateSchema.parse({ capacity: 3 }),
      context,
    );
    expect(increased.capacity).toBe(3);
    const manual = await enrollStudent(
      lab.id,
      labEnrollmentCreateSchema.parse({ studentId: otherStudent.id }),
      context,
    );
    expect(manual).toMatchObject({
      source: "MANUAL",
      status: "ACTIVE",
      batchId: otherBatch.id,
      studentId: otherStudent.id,
    });

    await expectAppError(
      updateLab(lab.id, labUpdateSchema.parse({ capacity: 2 }), context),
      { statusCode: 409, code: "LAB_CAPACITY_BELOW_ENROLLMENTS" },
    );

    await expectAppError(
      enrollStudent(
        lab.id,
        labEnrollmentCreateSchema.parse({ studentId: inactiveStudent.id }),
        context,
      ),
      { statusCode: 409, code: "STUDENT_NOT_ACTIVE" },
    );
    await expectAppError(
      enrollStudent(
        lab.id,
        labEnrollmentCreateSchema.parse({ studentId: noBatchStudent.id }),
        context,
      ),
      { statusCode: 409, code: "STUDENT_BATCH_REQUIRED" },
    );

    await expectAppError(
      enrollStudent(
        lab.id,
        labEnrollmentCreateSchema.parse({ studentId: otherStudent.id }),
        context,
      ),
      { statusCode: 409, code: "LAB_ENROLLMENT_EXISTS" },
    );

    const droppedManual = await updateEnrollmentStatus(
      lab.id,
      manual.id,
      labEnrollmentUpdateSchema.parse({
        status: "DROPPED",
        reason: "Schedule clash",
      }),
      context,
    );
    expect(droppedManual.status).toBe("DROPPED");
    expect(droppedManual.droppedAt).not.toBeNull();

    const reactivatedManual = await enrollStudent(
      lab.id,
      labEnrollmentCreateSchema.parse({ studentId: otherStudent.id }),
      context,
    );
    expect(reactivatedManual).toMatchObject({
      id: manual.id,
      status: "ACTIVE",
      source: "MANUAL",
    });
    expect(reactivatedManual.droppedAt).toBeNull();
    await updateEnrollmentStatus(
      lab.id,
      manual.id,
      labEnrollmentUpdateSchema.parse({ status: "DROPPED" }),
      context,
    );

    // With two active batch students left, capacity can now be lowered to 2.
    await updateLab(lab.id, labUpdateSchema.parse({ capacity: 2 }), context);
    await expectAppError(
      updateEnrollmentStatus(
        lab.id,
        manual.id,
        labEnrollmentUpdateSchema.parse({ status: "ACTIVE" }),
        context,
      ),
      { statusCode: 409, code: "LAB_CAPACITY_EXCEEDED" },
    );

    await updateEnrollmentStatus(
      lab.id,
      manual.id,
      labEnrollmentUpdateSchema.parse({ status: "COMPLETED" }),
      context,
    );
    const completed = await prisma.labEnrollment.findUniqueOrThrow({
      where: { id: manual.id },
    });
    expect(completed.status).toBe("COMPLETED");
    expect(completed.droppedAt).not.toBeNull();

    await updateLab(lab.id, labUpdateSchema.parse({ status: "ARCHIVED" }), context);
    await expectAppError(
      enrollStudent(
        lab.id,
        labEnrollmentCreateSchema.parse({ studentId: otherStudent.id }),
        context,
      ),
      { statusCode: 409, code: "LAB_ARCHIVED" },
    );
    await expectAppError(
      addLabBatch(
        lab.id,
        labBatchCreateSchema.parse({ batchId: batch.id, enrollStudents: true }),
        context,
      ),
      { statusCode: 409, code: "LAB_ARCHIVED" },
    );

    const auditActions = (
      await prisma.auditLog.findMany({
        where: { entityType: { in: ["LabBatch", "LabEnrollment"] } },
      })
    ).map((log) => log.action);
    expect(auditActions).toEqual(
      expect.arrayContaining([
        "LAB_BATCH_ASSIGNED",
        "LAB_BATCH_REMOVED",
        "LAB_ENROLLMENT_CREATED",
        "LAB_ENROLLMENT_REACTIVATED",
        "LAB_ENROLLMENT_STATUS_CHANGED",
      ]),
    );
  });

  it("manages lab schedules with time validation and overlap protection", async () => {
    const context = await adminContext();
    const { session, department, batch } = await createReferenceData();
    await prisma.semester.deleteMany();
    const course = await prisma.course.create({
      data: {
        code: "CS201",
        name: "Data Structures",
        departmentId: department.id,
      },
    });
    const lab = await createLab(
      labCreateSchema.parse({
        code: "LAB-SCHED",
        name: "Schedule Lab",
        roomNumber: "C-301",
        capacity: 30,
      }),
      context,
    );

    const first = await createLabSchedule(
      lab.id,
      labScheduleCreateSchema.parse({
        batchId: batch.id,
        courseId: course.id,
        academicSessionId: session.id,
        dayOfWeek: 1,
        startTime: "09:00",
        endTime: "11:00",
        room: "C-301",
      }),
      context,
    );
    expect(first).toMatchObject({
      dayOfWeek: 1,
      startTime: "09:00",
      endTime: "11:00",
      room: "C-301",
    });

    await expectAppError(
      createLabSchedule(
        lab.id,
        labScheduleCreateSchema.parse({
          academicSessionId: session.id,
          dayOfWeek: 1,
          startTime: "10:00",
          endTime: "12:00",
        }),
        context,
      ),
      { statusCode: 409, code: "SCHEDULE_OVERLAP" },
    );

    const adjacent = await createLabSchedule(
      lab.id,
      labScheduleCreateSchema.parse({
        academicSessionId: session.id,
        dayOfWeek: 1,
        startTime: "11:00",
        endTime: "12:00",
      }),
      context,
    );
    expect(adjacent.startTime).toBe("11:00");

    // Inactive schedules do not trigger overlap conflicts.
    const inactive = await createLabSchedule(
      lab.id,
      labScheduleCreateSchema.parse({
        academicSessionId: session.id,
        dayOfWeek: 1,
        startTime: "09:30",
        endTime: "10:30",
        isActive: false,
      }),
      context,
    );
    expect(inactive.isActive).toBe(false);

    await expectAppError(
      updateLabSchedule(
        lab.id,
        adjacent.id,
        labScheduleUpdateSchema.parse({ startTime: "12:30" }),
        context,
      ),
      { statusCode: 422, code: "VALIDATION_ERROR" },
    );

    await expectAppError(
      updateLabSchedule(
        lab.id,
        adjacent.id,
        labScheduleUpdateSchema.parse({
          startTime: "10:30",
          endTime: "11:30",
        }),
        context,
      ),
      { statusCode: 409, code: "SCHEDULE_OVERLAP" },
    );

    const updated = await updateLabSchedule(
      lab.id,
      adjacent.id,
      labScheduleUpdateSchema.parse({
        dayOfWeek: 2,
        startTime: "10:00",
        endTime: "11:30",
      }),
      context,
    );
    expect(updated).toMatchObject({
      dayOfWeek: 2,
      startTime: "10:00",
      endTime: "11:30",
    });

    await deleteLabSchedule(lab.id, adjacent.id, context);
    expect(
      await prisma.labSchedule.findUnique({ where: { id: adjacent.id } }),
    ).toBeNull();

    const auditActions = (
      await prisma.auditLog.findMany({
        where: { entityType: "LabSchedule" },
      })
    ).map((log) => log.action);
    expect(auditActions).toEqual(
      expect.arrayContaining([
        "LAB_SCHEDULE_CREATED",
        "LAB_SCHEDULE_UPDATED",
        "LAB_SCHEDULE_DELETED",
      ]),
    );
  });
});
