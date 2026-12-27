import { beforeEach, describe, expect, it } from "vitest";
import { createReferenceData, createTestUser, resetDatabase } from "../helpers/db";
import { prisma } from "@/server/db/prisma";

async function expectConstraintError(
  promise: Promise<unknown>,
  expected: RegExp,
): Promise<void> {
  let caught: unknown;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  expect(caught, "expected the database operation to fail").toBeDefined();
  const message = caught instanceof Error ? caught.message : String(caught);
  const meta = (caught as { meta?: unknown }).meta;
  const combined = `${message} ${meta ? JSON.stringify(meta) : ""}`;
  expect(combined).toMatch(expected);
}

describe("database constraints", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("enforces one active assignment per lab while allowing one teacher multiple active labs and history", async () => {
    const { department } = await createReferenceData();
    const admin = await createTestUser({
      email: "admin@test.local",
      name: "Admin",
      role: "SUPER_ADMIN",
    });
    const teacherUserOne = await createTestUser({
      email: "teacher1@test.local",
      role: "TEACHER",
    });
    const teacherUserTwo = await createTestUser({
      email: "teacher2@test.local",
      role: "TEACHER",
    });

    const teacherOne = await prisma.teacher.create({
      data: {
        userId: teacherUserOne.user.id,
        teacherId: "TCH-1",
        departmentId: department.id,
      },
    });
    const teacherTwo = await prisma.teacher.create({
      data: {
        userId: teacherUserTwo.user.id,
        teacherId: "TCH-2",
        departmentId: department.id,
      },
    });
    const labA = await prisma.lab.create({
      data: { code: "LAB-A", name: "Lab A", roomNumber: "101", capacity: 30, status: "ACTIVE" },
    });
    const labB = await prisma.lab.create({
      data: { code: "LAB-B", name: "Lab B", roomNumber: "102", capacity: 30, status: "ACTIVE" },
    });

    const firstAssignment = await prisma.teacherLabAssignment.create({
      data: {
        labId: labA.id,
        teacherId: teacherOne.id,
        assignedById: admin.user.id,
      },
    });

    // Same lab, second active teacher is still rejected.
    await expectConstraintError(
      prisma.teacherLabAssignment.create({
        data: {
          labId: labA.id,
          teacherId: teacherTwo.id,
          assignedById: admin.user.id,
        },
      }),
      /Unique constraint failed on the fields: \(`labId`\)/,
    );

    // Same teacher, second active lab is allowed.
    const labBAssignment = await prisma.teacherLabAssignment.create({
      data: {
        labId: labB.id,
        teacherId: teacherOne.id,
        assignedById: admin.user.id,
      },
    });
    expect(labBAssignment.unassignedAt).toBeNull();

    // Ending the first assignment frees the lab, but not the teacher's other active lab.
    await prisma.teacherLabAssignment.update({
      where: { id: firstAssignment.id },
      data: { unassignedAt: new Date(), reason: "Reassigned in test" },
    });

    const labAAssignment = await prisma.teacherLabAssignment.create({
      data: { labId: labA.id, teacherId: teacherTwo.id, assignedById: admin.user.id },
    });
    expect(
      await prisma.teacherLabAssignment.count({
        where: { teacherId: teacherOne.id, unassignedAt: null },
      }),
    ).toBe(1);

    // Historical (inactive) rows do not conflict with active assignments.
    const historical = await prisma.teacherLabAssignment.create({
      data: {
        labId: labA.id,
        teacherId: teacherOne.id,
        assignedById: admin.user.id,
        assignedAt: new Date("2025-01-01T00:00:00.000Z"),
        unassignedAt: new Date("2025-06-01T00:00:00.000Z"),
        reason: "Historical assignment",
      },
    });

    expect(labAAssignment.unassignedAt).toBeNull();
    expect(labBAssignment.unassignedAt).toBeNull();
    expect(historical.unassignedAt).not.toBeNull();
  });

  it("rejects assignments whose end time precedes the start time", async () => {
    const { department } = await createReferenceData();
    const admin = await createTestUser({ email: "admin@test.local", role: "SUPER_ADMIN" });
    const teacherUser = await createTestUser({ email: "teacher@test.local", role: "TEACHER" });
    const teacher = await prisma.teacher.create({
      data: { userId: teacherUser.user.id, teacherId: "TCH-1", departmentId: department.id },
    });
    const lab = await prisma.lab.create({
      data: { code: "LAB-A", name: "Lab A", roomNumber: "101", capacity: 30 },
    });

    await expectConstraintError(
      prisma.teacherLabAssignment.create({
        data: {
          labId: lab.id,
          teacherId: teacher.id,
          assignedById: admin.user.id,
          assignedAt: new Date("2026-06-01T10:00:00.000Z"),
          unassignedAt: new Date("2026-06-01T09:00:00.000Z"),
        },
      }),
      /TeacherLabAssignment_timeline_check/,
    );
  });

  it("allows only one active academic session and validates session dates", async () => {
    const first = await prisma.academicSession.create({
      data: {
        name: "2026-2027",
        startDate: new Date("2026-07-01T00:00:00.000Z"),
        endDate: new Date("2027-06-30T00:00:00.000Z"),
        isActive: true,
      },
    });

    await expectConstraintError(
      prisma.academicSession.create({
        data: {
          name: "2027-2028",
          startDate: new Date("2027-07-01T00:00:00.000Z"),
          endDate: new Date("2028-06-30T00:00:00.000Z"),
          isActive: true,
        },
      }),
      /Unique constraint failed on the fields: \(`isActive`\)/,
    );

    // Inactive sessions are unrestricted.
    const upcoming = await prisma.academicSession.create({
      data: {
        name: "2027-2028",
        startDate: new Date("2027-07-01T00:00:00.000Z"),
        endDate: new Date("2028-06-30T00:00:00.000Z"),
        isActive: false,
      },
    });

    await prisma.academicSession.update({
      where: { id: first.id },
      data: { isActive: false },
    });
    const activated = await prisma.academicSession.update({
      where: { id: upcoming.id },
      data: { isActive: true },
    });
    expect(activated.isActive).toBe(true);

    await expectConstraintError(
      prisma.academicSession.create({
        data: {
          name: "Bad-Dates",
          startDate: new Date("2026-08-01T00:00:00.000Z"),
          endDate: new Date("2026-07-01T00:00:00.000Z"),
        },
      }),
      /AcademicSession_date_range_check/,
    );
  });

  it("enforces semester range and positive lab capacity checks", async () => {
    await expectConstraintError(
      prisma.semester.create({ data: { number: 0, label: "Invalid" } }),
      /Semester_number_range_check/,
    );
    await expectConstraintError(
      prisma.semester.create({ data: { number: 9, label: "Invalid" } }),
      /Semester_number_range_check/,
    );
    await expect(
      prisma.semester.create({ data: { number: 8, label: "Semester 8" } }),
    ).resolves.toMatchObject({ number: 8 });

    await expectConstraintError(
      prisma.lab.create({
        data: { code: "LAB-ZERO", name: "Zero", roomNumber: "1", capacity: 0 },
      }),
      /Lab_capacity_positive_check/,
    );
    await expectConstraintError(
      prisma.lab.create({
        data: { code: "LAB-NEG", name: "Negative", roomNumber: "1", capacity: -5 },
      }),
      /Lab_capacity_positive_check/,
    );
    await expect(
      prisma.lab.create({
        data: { code: "LAB-OK", name: "Valid", roomNumber: "1", capacity: 1 },
      }),
    ).resolves.toMatchObject({ capacity: 1 });
  });

  it("enforces case-insensitive email uniqueness at the database level", async () => {
    await createTestUser({ email: "alice@example.com" });

    await expectConstraintError(
      prisma.user.create({
        data: {
          name: "Duplicate Case",
          email: "Alice@Example.com",
          passwordHash: "hash",
          role: "STUDENT",
        },
      }),
      /Unique constraint failed on the fields: \(`lower\(email\)`\)/,
    );

    await expectConstraintError(
      prisma.user.create({
        data: {
          name: "Duplicate Lower",
          email: "alice@example.com",
          passwordHash: "hash",
          role: "TEACHER",
        },
      }),
      /Unique constraint failed on the fields: \(`lower\(email\)`\)|Unique constraint failed on the fields: \(`email`\)/,
    );

    await expect(
      prisma.user.create({
        data: {
          name: "Different User",
          email: "bob@example.com",
          passwordHash: "hash",
          role: "STUDENT",
        },
      }),
    ).resolves.toMatchObject({ email: "bob@example.com" });
  });
});
