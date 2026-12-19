import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db/prisma";
import {
  getAdminDashboardData,
  getStudentDashboardData,
  getTeacherDashboardData,
} from "@/server/services/dashboard";
import {
  createReferenceData,
  createTestUser,
  resetDatabase,
} from "../helpers/db";

describe("dashboard services", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("returns empty-state data when no records exist", async () => {
    const admin = await getAdminDashboardData();

    expect(admin.counts).toEqual({
      students: 0,
      activeStudents: 0,
      teachers: 0,
      activeTeachers: 0,
      departments: 0,
      activeDepartments: 0,
      batches: 0,
      courses: 0,
      labs: 0,
      activeLabs: 0,
      assignedActiveLabs: 0,
      activeEnrollments: 0,
      activeAnnouncements: 0,
    });
    expect(admin.activeSession).toBeNull();
    expect(admin.activeLabs).toEqual([]);
    expect(admin.recentActivity).toEqual([]);
    expect(admin.resettableUsers).toEqual([]);

    expect(await getTeacherDashboardData("00000000-0000-4000-8000-000000000000")).toEqual({
      profile: null,
      assignment: null,
    });
    expect(await getStudentDashboardData("00000000-0000-4000-8000-000000000000")).toEqual({
      profile: null,
    });
  });

  it("derives admin, teacher, and student dashboard data from live records", async () => {
    const { department, semester, batch, session } = await createReferenceData();
    const admin = await createTestUser({
      email: "admin@test.local",
      name: "Zara Admin",
      role: "SUPER_ADMIN",
    });
    const teacherUser = await createTestUser({
      email: "teacher@test.local",
      name: "Bea Teacher",
      role: "TEACHER",
    });
    const activeStudentUser = await createTestUser({
      email: "student1@test.local",
      name: "Aarav Student",
      role: "STUDENT",
    });
    const inactiveStudentUser = await createTestUser({
      email: "student2@test.local",
      name: "Cara Student",
      role: "STUDENT",
      status: "INACTIVE",
    });
    const secondTeacherUser = await createTestUser({
      email: "teacher2@test.local",
      name: "Dev Teacher",
      role: "TEACHER",
      status: "SUSPENDED",
    });

    const teacher = await prisma.teacher.create({
      data: {
        userId: teacherUser.user.id,
        teacherId: "TCH-0001",
        departmentId: department.id,
        designation: "Assistant Professor",
      },
    });
    await prisma.teacher.create({
      data: {
        userId: secondTeacherUser.user.id,
        teacherId: "TCH-0002",
        departmentId: department.id,
      },
    });

    await prisma.student.create({
      data: {
        userId: activeStudentUser.user.id,
        studentId: "STU-0001",
        departmentId: department.id,
        currentSemesterId: semester.id,
        batchId: batch.id,
        rollNumber: "26CS001",
        admissionYear: 2026,
      },
    });
    await prisma.student.create({
      data: {
        userId: inactiveStudentUser.user.id,
        studentId: "STU-0002",
        departmentId: department.id,
        currentSemesterId: semester.id,
        admissionYear: 2026,
      },
    });

    const activeLab = await prisma.lab.create({
      data: {
        code: "LAB-ACTIVE",
        name: "Active Lab",
        roomNumber: "A-204",
        capacity: 40,
        description: "Active lab description",
        status: "ACTIVE",
      },
    });
    await prisma.lab.create({
      data: {
        code: "LAB-DRAFT",
        name: "Draft Lab",
        roomNumber: "B-101",
        capacity: 20,
        status: "DRAFT",
      },
    });

    await prisma.teacherLabAssignment.create({
      data: {
        labId: activeLab.id,
        teacherId: teacher.id,
        assignedById: admin.user.id,
        assignedAt: new Date("2026-12-01T09:00:00.000Z"),
        reason: "Initial assignment",
      },
    });

    await prisma.auditLog.create({
      data: {
        actorId: admin.user.id,
        actorRole: "SUPER_ADMIN",
        action: "AUTH_LOGIN_SUCCESS",
        entityType: "User",
        entityId: admin.user.id,
        createdAt: new Date("2026-12-19T08:00:00.000Z"),
      },
    });
    await prisma.auditLog.create({
      data: {
        actorId: admin.user.id,
        actorRole: "SUPER_ADMIN",
        action: "ADMIN_PASSWORD_RESET",
        entityType: "User",
        entityId: activeStudentUser.user.id,
        createdAt: new Date("2026-12-19T09:00:00.000Z"),
      },
    });

    const adminData = await getAdminDashboardData();
    expect(adminData.counts).toEqual({
      students: 2,
      activeStudents: 1,
      teachers: 2,
      activeTeachers: 1,
      departments: 1,
      activeDepartments: 1,
      batches: 1,
      courses: 0,
      labs: 2,
      activeLabs: 1,
      assignedActiveLabs: 1,
      activeEnrollments: 0,
      activeAnnouncements: 0,
    });
    expect(adminData.activeSession).toEqual({
      id: session.id,
      name: "2026-2027",
    });

    expect(adminData.activeLabs).toEqual([
      {
        id: activeLab.id,
        code: "LAB-ACTIVE",
        name: "Active Lab",
        roomNumber: "A-204",
        capacity: 40,
        assignedTeacher: {
          name: "Bea Teacher",
          email: "teacher@test.local",
          teacherId: "TCH-0001",
        },
      },
    ]);

    expect(adminData.recentActivity.map((entry) => entry.action)).toEqual([
      "ADMIN_PASSWORD_RESET",
      "AUTH_LOGIN_SUCCESS",
    ]);
    expect(adminData.recentActivity.every((entry) => entry.actorName === "Zara Admin")).toBe(
      true,
    );

    // Super admin is excluded from resettable accounts; results are name-sorted.
    expect(adminData.resettableUsers.map((user) => user.name)).toEqual([
      "Aarav Student",
      "Bea Teacher",
      "Cara Student",
      "Dev Teacher",
    ]);
    expect(
      adminData.resettableUsers.some(
        (user) => (user.role as string) === "SUPER_ADMIN",
      ),
    ).toBe(false);

    const teacherData = await getTeacherDashboardData(teacherUser.user.id);
    expect(teacherData.profile).toEqual({
      teacherId: "TCH-0001",
      designation: "Assistant Professor",
      department: { code: "CSE", name: "Computer Science and Engineering" },
    });
    expect(teacherData.assignment).toEqual({
      assignedAt: new Date("2026-12-01T09:00:00.000Z"),
      assignedByName: "Zara Admin",
      lab: {
        id: activeLab.id,
        code: "LAB-ACTIVE",
        name: "Active Lab",
        roomNumber: "A-204",
        capacity: 40,
        status: "ACTIVE",
        description: "Active lab description",
      },
    });

    // A teacher without an active assignment sees the empty state.
    const secondTeacherData = await getTeacherDashboardData(secondTeacherUser.user.id);
    expect(secondTeacherData.profile).toMatchObject({ teacherId: "TCH-0002" });
    expect(secondTeacherData.assignment).toBeNull();

    // Accounts without a teacher profile get null instead of throwing.
    expect(await getTeacherDashboardData(activeStudentUser.user.id)).toEqual({
      profile: null,
      assignment: null,
    });

    const studentData = await getStudentDashboardData(activeStudentUser.user.id);
    expect(studentData.profile).toEqual({
      studentId: "STU-0001",
      rollNumber: "26CS001",
      admissionYear: 2026,
      department: { code: "CSE", name: "Computer Science and Engineering" },
      currentSemester: { number: 3, label: "Semester 3" },
      batch: { code: "2026-CSE-A", name: "CSE Batch A (2026)" },
    });

    const studentWithoutBatch = await getStudentDashboardData(inactiveStudentUser.user.id);
    expect(studentWithoutBatch.profile?.batch).toBeNull();
    expect(studentWithoutBatch.profile?.rollNumber).toBeNull();

    // Unassigning the teacher is reflected immediately in coverage counts.
    await prisma.teacherLabAssignment.updateMany({
      where: { labId: activeLab.id, unassignedAt: null },
      data: { unassignedAt: new Date(), reason: "Test unassign" },
    });
    const afterUnassign = await getAdminDashboardData();
    expect(afterUnassign.counts.assignedActiveLabs).toBe(0);
    expect(afterUnassign.activeLabs[0]?.assignedTeacher).toBeNull();
    expect((await getTeacherDashboardData(teacherUser.user.id)).assignment).toBeNull();
    expect(session.isActive).toBe(true);
  });
});
