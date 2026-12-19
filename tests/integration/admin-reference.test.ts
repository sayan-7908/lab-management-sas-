import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db/prisma";
import { AppError } from "@/server/api/errors";
import {
  createAcademicSession,
  createBatch,
  createCourse,
  createDepartment,
  createSemester,
  deleteAcademicSession,
  deleteBatch,
  deleteCourse,
  deleteDepartment,
  deleteSemester,
  listAcademicSessions,
  listBatches,
  listCourses,
  listDepartments,
  listSemesters,
  updateAcademicSession,
  updateBatch,
  updateCourse,
  updateDepartment,
  updateSemester,
} from "@/server/services/admin/reference-data";
import type { AdminServiceContext } from "@/server/services/admin/shared";
import { createTestUser, resetDatabase } from "../helpers/db";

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

describe("admin reference data services", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("manages departments with duplicate checks, referential guards, and audits", async () => {
    const context = await adminContext();

    const department = await createDepartment(
      {
        code: "CSE",
        name: "Computer Science and Engineering",
        shortName: "CSE",
        isActive: true,
      },
      context,
    );
    expect(department).toMatchObject({ code: "CSE", isActive: true });

    await expectAppError(
      createDepartment(
        {
          code: "CSE",
          name: "Another Department",
          shortName: null,
          isActive: true,
        },
        context,
      ),
      { statusCode: 409, code: "DUPLICATE_RECORD" },
    );

    const updated = await updateDepartment(
      department.id,
      { name: "CSE Department", shortName: "CSE" },
      context,
    );
    expect(updated.name).toBe("CSE Department");

    const semester = await createSemester(
      { number: 1, label: "Semester 1" },
      context,
    );
    const user = await createTestUser({
      email: "student@test.local",
      role: "STUDENT",
    });
    await prisma.student.create({
      data: {
        userId: user.user.id,
        studentId: "STU-2026-0001",
        departmentId: department.id,
        currentSemesterId: semester.id,
        admissionYear: 2026,
      },
    });

    await expectAppError(
      deleteDepartment(department.id, context),
      { statusCode: 409, code: "DEPARTMENT_IN_USE" },
    );

    await prisma.student.deleteMany();
    await deleteDepartment(department.id, context);
    expect(await listDepartments()).toEqual([]);

    const logs = await prisma.auditLog.findMany({
      where: { entityType: "Department" },
      orderBy: { createdAt: "asc" },
    });
    expect(logs.map((log) => log.action)).toEqual([
      "DEPARTMENT_CREATED",
      "DEPARTMENT_UPDATED",
      "DEPARTMENT_DELETED",
    ]);
    expect(logs.every((log) => log.actorId === context.actorId)).toBe(true);
  });

  it("keeps exactly one active academic session and syncs system settings", async () => {
    const context = await adminContext();

    const first = await createAcademicSession(
      {
        name: "2026-2027",
        startDate: "2026-07-01",
        endDate: "2027-06-30",
        isActive: true,
      },
      context,
    );
    const second = await createAcademicSession(
      {
        name: "2027-2028",
        startDate: "2027-07-01",
        endDate: "2028-06-30",
        isActive: true,
      },
      context,
    );

    const sessions = await listAcademicSessions();
    expect(sessions.filter((session) => session.isActive)).toEqual([
      expect.objectContaining({ id: second.id, name: "2027-2028" }),
    ]);
    const setting = await prisma.systemSetting.findUniqueOrThrow({
      where: { key: "college.academicSession" },
    });
    expect(setting.value).toBe("2027-2028");

    await expectAppError(
      updateAcademicSession(second.id, { endDate: "2026-01-01" }, context),
      { statusCode: 422, code: "VALIDATION_ERROR" },
    );
    await expectAppError(
      updateAcademicSession(second.id, { isActive: false }, context),
      { statusCode: 409, code: "ACTIVE_SESSION_REQUIRED" },
    );
    await expectAppError(
      deleteAcademicSession(second.id, context),
      { statusCode: 409, code: "ACTIVE_SESSION_DELETE_BLOCKED" },
    );

    const switched = await updateAcademicSession(
      first.id,
      { isActive: true },
      context,
    );
    expect(switched.isActive).toBe(true);
    const settingAfterSwitch = await prisma.systemSetting.findUniqueOrThrow({
      where: { key: "college.academicSession" },
    });
    expect(settingAfterSwitch.value).toBe(first.name);
    const afterSwitch = await listAcademicSessions();
    expect(afterSwitch.filter((session) => session.isActive)).toHaveLength(1);
    expect(afterSwitch.find((session) => session.isActive)?.id).toBe(first.id);

    await deleteAcademicSession(second.id, context);
    expect(
      await prisma.academicSession.findUnique({ where: { id: second.id } }),
    ).toBeNull();
  });

  it("enforces unique and active-session rules while allowing cleanup", async () => {
    const context = await adminContext();
    const active = await createAcademicSession(
      {
        name: "2026-2027",
        startDate: "2026-07-01",
        endDate: "2027-06-30",
        isActive: true,
      },
      context,
    );
    const inactive = await createAcademicSession(
      {
        name: "2027-2028",
        startDate: "2027-07-01",
        endDate: "2028-06-30",
        isActive: false,
      },
      context,
    );

    await expectAppError(
      createAcademicSession(
        {
          name: "2026-2027",
          startDate: "2026-07-01",
          endDate: "2027-06-30",
          isActive: false,
        },
        context,
      ),
      { statusCode: 409, code: "DUPLICATE_RECORD" },
    );

    const deactivateActive = await updateAcademicSession(
      active.id,
      { isActive: false },
      context,
    ).catch((error: unknown) => error);
    expect(deactivateActive).toBeInstanceOf(AppError);
    expect((deactivateActive as AppError).code).toBe("ACTIVE_SESSION_REQUIRED");

    await deleteAcademicSession(inactive.id, context);
    expect(await prisma.academicSession.count()).toBe(1);
    await expectAppError(
      deleteAcademicSession(active.id, context),
      { statusCode: 409, code: "ACTIVE_SESSION_DELETE_BLOCKED" },
    );
  });

  it("manages semesters, batches, and courses with in-use protection", async () => {
    const context = await adminContext();
    const session = await createAcademicSession(
      {
        name: "2026-2027",
        startDate: "2026-07-01",
        endDate: "2027-06-30",
        isActive: true,
      },
      context,
    );
    const department = await createDepartment(
      {
        code: "ECE",
        name: "Electronics and Communication",
        shortName: null,
        isActive: true,
      },
      context,
    );
    const semester = await createSemester(
      { number: 4, label: "Semester 4" },
      context,
    );
    expect(semester.number).toBe(4);
    await expectAppError(
      createSemester({ number: 4, label: "Duplicate" }, context),
      { statusCode: 409, code: "DUPLICATE_RECORD" },
    );
    const updatedSemester = await updateSemester(
      semester.id,
      { label: "Fourth Semester" },
      context,
    );
    expect(updatedSemester.label).toBe("Fourth Semester");

    const batch = await createBatch(
      {
        code: "2026-ECE-A",
        name: "ECE Batch A",
        departmentId: department.id,
        admissionYear: 2026,
        entrySessionId: session.id,
      },
      context,
    );
    expect(batch.code).toBe("2026-ECE-A");
    await expectAppError(
      createBatch(
        {
          code: "2026-ECE-A",
          name: "Duplicate",
          departmentId: department.id,
          admissionYear: 2026,
          entrySessionId: null,
        },
        context,
      ),
      { statusCode: 409, code: "DUPLICATE_RECORD" },
    );
    const updatedBatch = await updateBatch(
      batch.id,
      { name: "ECE Batch A (Revised)" },
      context,
    );
    expect(updatedBatch.name).toBe("ECE Batch A (Revised)");

    const course = await createCourse(
      {
        code: "EC301",
        name: "Signals and Systems",
        departmentId: department.id,
        semesterId: semester.id,
        credits: 4,
        isActive: true,
      },
      context,
    );
    expect(course).toMatchObject({ code: "EC301", credits: 4 });
    await expectAppError(
      createCourse(
        {
          code: "EC301",
          name: "Duplicate Course",
          departmentId: department.id,
          semesterId: null,
          credits: null,
          isActive: true,
        },
        context,
      ),
      { statusCode: 409, code: "DUPLICATE_RECORD" },
    );
    const updatedCourse = await updateCourse(
      course.id,
      { credits: 3, isActive: false },
      context,
    );
    expect(updatedCourse).toMatchObject({ credits: 3, isActive: false });

    const lab = await prisma.lab.create({
      data: {
        code: "LAB-ECE-1",
        name: "ECE Lab",
        roomNumber: "C-101",
        capacity: 30,
      },
    });
    await prisma.labSchedule.create({
      data: {
        labId: lab.id,
        courseId: course.id,
        batchId: batch.id,
        academicSessionId: session.id,
        dayOfWeek: 1,
        startTime: "09:00",
        endTime: "11:00",
      },
    });
    await expectAppError(
      deleteCourse(course.id, context),
      { statusCode: 409, code: "COURSE_IN_USE" },
    );

    const semesterInUse = await prisma.student.create({
      data: {
        userId: (
          await createTestUser({ email: "stu@test.local", role: "STUDENT" })
        ).user.id,
        studentId: "STU-2026-0100",
        departmentId: department.id,
        currentSemesterId: semester.id,
        admissionYear: 2026,
      },
    });
    await expectAppError(
      deleteSemester(semester.id, context),
      { statusCode: 409, code: "SEMESTER_IN_USE" },
    );
    await expectAppError(
      deleteBatch(batch.id, context),
      { statusCode: 409, code: "BATCH_IN_USE" },
    );
    await expectAppError(
      deleteDepartment(department.id, context),
      { statusCode: 409, code: "DEPARTMENT_IN_USE" },
    );

    await prisma.student.delete({ where: { id: semesterInUse.id } });
    await prisma.labSchedule.deleteMany();
    await deleteCourse(course.id, context);
    await deleteSemester(semester.id, context);
    expect(await listSemesters()).toEqual([]);
    expect(await listCourses()).toEqual([]);
    expect((await listBatches()).length).toBe(1);

    const logs = await prisma.auditLog.findMany({
      where: { action: { in: ["COURSE_DELETED", "SEMESTER_DELETED"] } },
    });
    expect(logs.length).toBe(2);
  });
});
