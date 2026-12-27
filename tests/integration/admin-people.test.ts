import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db/prisma";
import { AppError } from "@/server/api/errors";
import { verifyPassword } from "@/server/auth/password";
import {
  passwordSchema,
  resetPasswordApiSchema,
} from "@/lib/validations/auth";
import {
  labCreateSchema,
  peopleListQuerySchema,
  studentCreateSchema,
  studentUpdateSchema,
  teacherCreateSchema,
  teacherUpdateSchema,
  userStatusUpdateSchema,
} from "@/lib/validations/admin";
import { resetUserPasswordByAdmin } from "@/server/auth/password-service";
import { createLab } from "@/server/services/admin/labs";
import {
  createStudent,
  createTeacher,
  getStudentDetail,
  getTeacherDetail,
  listStudents,
  listTeacherOptions,
  listTeachers,
  updateStudent,
  updateStudentStatus,
  updateTeacher,
  updateTeacherStatus,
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
): Promise<AppError> {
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
  return appError;
}

describe("admin student and teacher services", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("creates students with generated IDs, one-time passwords, and audit entries", async () => {
    const context = await adminContext();
    const { department, semester, batch } = await createReferenceData();

    const first = await createStudent(
      studentCreateSchema.parse({
        name: "Aarav Mehta",
        email: "Aarav@Example.com",
        departmentId: department.id,
        currentSemesterId: semester.id,
        batchId: batch.id,
        rollNumber: "26CS001",
        admissionYear: 2026,
      }),
      context,
    );

    expect(first.student.studentId).toBe("STU-2026-0001");
    expect(first.student.user).toMatchObject({
      email: "aarav@example.com",
      status: "ACTIVE",
      mustChangePassword: true,
    });
    expect(passwordSchema.safeParse(first.temporaryPassword).success).toBe(true);

    const storedUser = await prisma.user.findUniqueOrThrow({
      where: { id: first.student.userId },
    });
    expect(storedUser.mustChangePassword).toBe(true);
    expect(storedUser.passwordHash).not.toBe(first.temporaryPassword);
    await expect(
      verifyPassword(storedUser.passwordHash, first.temporaryPassword),
    ).resolves.toBe(true);

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: "STUDENT_CREATED", entityId: first.student.id },
    });
    expect(audit.actorId).toBe(context.actorId);
    expect(JSON.stringify(audit.metadata)).not.toContain(first.temporaryPassword);

    const second = await createStudent(
      studentCreateSchema.parse({
        name: "Cara Student",
        email: "cara@example.com",
        departmentId: department.id,
        currentSemesterId: semester.id,
        admissionYear: 2026,
      }),
      context,
    );
    expect(second.student.studentId).toBe("STU-2026-0002");

    await expectAppError(
      createStudent(
        studentCreateSchema.parse({
          name: "Duplicate Email",
          email: "aarav@example.com",
          departmentId: department.id,
          currentSemesterId: semester.id,
          admissionYear: 2026,
        }),
        context,
      ),
      { statusCode: 409, code: "DUPLICATE_RECORD" },
    );

    const explicit = await createStudent(
      studentCreateSchema.parse({
        name: "Explicit ID",
        email: "explicit@example.com",
        studentId: "cs-2026-0099",
        departmentId: department.id,
        currentSemesterId: semester.id,
        admissionYear: 2026,
      }),
      context,
    );
    expect(explicit.student.studentId).toBe("CS-2026-0099");

    await expectAppError(
      createStudent(
        studentCreateSchema.parse({
          name: "Duplicate ID",
          email: "other@example.com",
          studentId: "CS-2026-0099",
          departmentId: department.id,
          currentSemesterId: semester.id,
          admissionYear: 2026,
        }),
        context,
      ),
      { statusCode: 409, code: "DUPLICATE_RECORD" },
    );
  });

  it("validates batch/department consistency and updates students with search and filters", async () => {
    const context = await adminContext();
    const { department, semester, batch } = await createReferenceData();
    const secondDepartment = await prisma.department.create({
      data: { code: "ECE", name: "Electronics" },
    });
    const secondBatch = await prisma.batch.create({
      data: {
        code: "2026-ECE-A",
        name: "ECE Batch A",
        departmentId: secondDepartment.id,
        admissionYear: 2026,
      },
    });

    await expectAppError(
      createStudent(
        studentCreateSchema.parse({
          name: "Wrong Batch",
          email: "wrong@example.com",
          departmentId: department.id,
          currentSemesterId: semester.id,
          batchId: secondBatch.id,
          admissionYear: 2026,
        }),
        context,
      ),
      { statusCode: 409, code: "BATCH_DEPARTMENT_MISMATCH" },
    );

    const created = await createStudent(
      studentCreateSchema.parse({
        name: "Aarav Mehta",
        email: "aarav@example.com",
        departmentId: department.id,
        currentSemesterId: semester.id,
        batchId: batch.id,
        rollNumber: "26CS001",
        admissionYear: 2026,
      }),
      context,
    );
    await createStudent(
      studentCreateSchema.parse({
        name: "Cara Student",
        email: "cara@example.com",
        departmentId: department.id,
        currentSemesterId: semester.id,
        admissionYear: 2026,
        status: "INACTIVE",
      }),
      context,
    );

    const searched = await listStudents(
      peopleListQuerySchema.parse({ q: "aarav" }),
    );
    expect(searched.items.map((item) => item.user.email)).toEqual([
      "aarav@example.com",
    ]);
    const byRoll = await listStudents(
      peopleListQuerySchema.parse({ q: "26CS001" }),
    );
    expect(byRoll.items).toHaveLength(1);

    const inactive = await listStudents(
      peopleListQuerySchema.parse({ status: "INACTIVE" }),
    );
    expect(inactive.items.map((item) => item.user.name)).toEqual([
      "Cara Student",
    ]);

    const byBatch = await listStudents(
      peopleListQuerySchema.parse({ batchId: batch.id }),
    );
    expect(byBatch.items).toHaveLength(1);
    expect(byBatch.meta.total).toBe(1);

    const paginated = await listStudents(
      peopleListQuerySchema.parse({ page: 1, pageSize: 1 }),
    );
    expect(paginated.items).toHaveLength(1);
    expect(paginated.meta).toEqual({
      page: 1,
      pageSize: 1,
      total: 2,
      totalPages: 2,
    });

    await expectAppError(
      updateStudent(
        created.student.id,
        studentUpdateSchema.parse({ batchId: secondBatch.id }),
        context,
      ),
      { statusCode: 409, code: "BATCH_DEPARTMENT_MISMATCH" },
    );

    const updated = await updateStudent(
      created.student.id,
      studentUpdateSchema.parse({
        name: "Aarav M.",
        departmentId: secondDepartment.id,
        batchId: secondBatch.id,
        rollNumber: "26EC001",
      }),
      context,
    );
    expect(updated).toMatchObject({
      user: { name: "Aarav M." },
      department: { code: "ECE" },
      batch: { code: "2026-ECE-A" },
      rollNumber: "26EC001",
    });

    const statusResult = await updateStudentStatus(
      created.student.id,
      userStatusUpdateSchema.parse({
        status: "SUSPENDED",
        reason: "Disciplinary review",
      }),
      context,
    );
    expect(statusResult.status).toBe("SUSPENDED");
    const userAfterStatus = await prisma.user.findUniqueOrThrow({
      where: { id: created.student.userId },
    });
    expect(userAfterStatus.status).toBe("SUSPENDED");
    expect(userAfterStatus.sessionVersion).toBe(1);

    const statusAudit = await prisma.auditLog.findFirstOrThrow({
      where: {
        action: "STUDENT_STATUS_CHANGED",
        entityId: created.student.id,
      },
    });
    expect(statusAudit.metadata).toMatchObject({
      before: "ACTIVE",
      after: "SUSPENDED",
      reason: "Disciplinary review",
    });

    const detail = await getStudentDetail(created.student.id);
    expect(detail?.enrollments).toEqual([]);
    expect(detail?.user.email).toBe("aarav@example.com");
  });

  it("creates and manages teachers, including unique IDs and active-lab protection", async () => {
    const context = await adminContext();
    const { department } = await createReferenceData();
    await prisma.semester.deleteMany();

    const created = await createTeacher(
      teacherCreateSchema.parse({
        name: "Dr. Ananya Sharma",
        email: "ananya@example.com",
        departmentId: department.id,
        designation: "Assistant Professor",
        joiningDate: "2024-07-15",
      }),
      context,
    );
    expect(created.teacher.teacherId).toBe("TCH-0001");
    expect(created.teacher).toMatchObject({
      designation: "Assistant Professor",
      department: { code: "CSE" },
      user: { mustChangePassword: true, status: "ACTIVE" },
    });
    expect(passwordSchema.safeParse(created.temporaryPassword).success).toBe(true);

    const second = await createTeacher(
      teacherCreateSchema.parse({
        name: "Dev Teacher",
        email: "dev@example.com",
        departmentId: department.id,
      }),
      context,
    );
    expect(second.teacher.teacherId).toBe("TCH-0002");

    await expectAppError(
      createTeacher(
        teacherCreateSchema.parse({
          name: "Duplicate Email",
          email: "ananya@example.com",
          departmentId: department.id,
        }),
        context,
      ),
      { statusCode: 409, code: "DUPLICATE_RECORD" },
    );

    const list = await listTeachers(peopleListQuerySchema.parse({ q: "ananya" }));
    expect(list.items.map((teacher) => teacher.teacherId)).toEqual(["TCH-0001"]);
    expect(list.meta.total).toBe(1);

    const updated = await updateTeacher(
      created.teacher.id,
      teacherUpdateSchema.parse({ designation: "Associate Professor" }),
      context,
    );
    expect(updated.designation).toBe("Associate Professor");

    const detail = await getTeacherDetail(created.teacher.id);
    expect(detail?.labAssignments).toEqual([]);

    const labResult = await createLab(
      labCreateSchema.parse({
        code: "LAB-CS-1",
        name: "Programming Lab",
        roomNumber: "A-101",
        capacity: 30,
        status: "ACTIVE",
        teacherId: created.teacher.id,
      }),
      context,
    );
    expect(labResult.status).toBe("ACTIVE");

    // The same teacher can be assigned to additional active labs.
    const secondLabResult = await createLab(
      labCreateSchema.parse({
        code: "LAB-CS-2",
        name: "Data Structures Lab",
        roomNumber: "A-102",
        capacity: 25,
        status: "ACTIVE",
        teacherId: created.teacher.id,
      }),
      context,
    );
    expect(secondLabResult.status).toBe("ACTIVE");

    const listWithLabs = await listTeachers(
      peopleListQuerySchema.parse({ q: "ananya" }),
    );
    expect(listWithLabs.items).toHaveLength(1);
    expect(
      listWithLabs.items[0]?.labAssignments
        .map((assignment) => assignment.lab.code)
        .sort(),
    ).toEqual(["LAB-CS-1", "LAB-CS-2"]);

    const detailWithLabs = await getTeacherDetail(created.teacher.id);
    expect(
      detailWithLabs?.labAssignments
        .filter((assignment) => assignment.unassignedAt === null)
        .map((assignment) => assignment.lab.code)
        .sort(),
    ).toEqual(["LAB-CS-1", "LAB-CS-2"]);
    expect(detailWithLabs?.labAssignments.every((assignment) => assignment.unassignedAt === null)).toBe(
      true,
    );

    const deactivationError = await expectAppError(
      updateTeacherStatus(
        created.teacher.id,
        userStatusUpdateSchema.parse({ status: "INACTIVE" }),
        context,
      ),
      { statusCode: 409, code: "TEACHER_HAS_ACTIVE_LAB" },
    );
    expect(deactivationError.message).toContain("2 active labs");

    const optionsWhileAssigned = await listTeacherOptions();
    expect(optionsWhileAssigned.map((teacher) => teacher.id)).toEqual([
      second.teacher.id,
      created.teacher.id,
    ]);
    const assignedTeacherOption = optionsWhileAssigned.find(
      (teacher) => teacher.id === created.teacher.id,
    );
    expect(
      assignedTeacherOption?.labAssignments.map((assignment) => assignment.lab.code),
    ).toEqual(["LAB-CS-1", "LAB-CS-2"]);

    await prisma.teacherLabAssignment.updateMany({
      where: { labId: labResult.id, unassignedAt: null },
      data: { unassignedAt: new Date(), reason: "Test release" },
    });

    // One active lab is still enough to block deactivation.
    const remainingLabError = await expectAppError(
      updateTeacherStatus(
        created.teacher.id,
        userStatusUpdateSchema.parse({ status: "INACTIVE" }),
        context,
      ),
      { statusCode: 409, code: "TEACHER_HAS_ACTIVE_LAB" },
    );
    expect(remainingLabError.message).toContain("active lab");

    const deactivated = await updateTeacherStatus(
      second.teacher.id,
      userStatusUpdateSchema.parse({ status: "SUSPENDED", reason: "On leave" }),
      context,
    );
    expect(deactivated.status).toBe("SUSPENDED");
    const optionsAfter = await listTeacherOptions();
    expect(optionsAfter.map((teacher) => teacher.id)).toEqual([created.teacher.id]);

    const teacherAudit = await prisma.auditLog.findMany({
      where: { entityType: "Teacher" },
    });
    expect(teacherAudit.map((log) => log.action)).toEqual(
      expect.arrayContaining([
        "TEACHER_CREATED",
        "TEACHER_UPDATED",
        "TEACHER_STATUS_CHANGED",
      ]),
    );
  });

  it("integrates with the existing admin password reset flow for created users", async () => {
    const context = await adminContext();
    const { department, semester } = await createReferenceData();
    const created = await createStudent(
      studentCreateSchema.parse({
        name: "Reset Student",
        email: "reset@example.com",
        departmentId: department.id,
        currentSemesterId: semester.id,
        admissionYear: 2026,
      }),
      context,
    );

    const input = resetPasswordApiSchema.parse({
      userId: created.student.userId,
    });
    const result = await resetUserPasswordByAdmin({
      actorId: context.actorId,
      targetUserId: input.userId,
    });
    expect(result.mustChangePassword).toBe(true);
    expect(result.temporaryPassword).not.toBe(created.temporaryPassword);

    const user = await prisma.user.findUniqueOrThrow({
      where: { id: created.student.userId },
    });
    expect(user.sessionVersion).toBe(1);
    await expect(
      verifyPassword(user.passwordHash, result.temporaryPassword),
    ).resolves.toBe(true);
  });
});
