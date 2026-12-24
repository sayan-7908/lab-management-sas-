import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db/prisma";
import {
  announcementCreateSchema,
  announcementListQuerySchema,
  announcementUpdateSchema,
  auditLogListQuerySchema,
  exportLabsQuerySchema,
  exportPeopleQuerySchema,
  labBatchCreateSchema,
  labCreateSchema,
  labScheduleCreateSchema,
  settingsUpdateSchema,
  studentCreateSchema,
  teacherCreateSchema,
  userStatusUpdateSchema,
} from "@/lib/validations/admin";
import { getAdminAnalytics } from "@/server/services/admin/analytics";
import {
  createAnnouncement,
  deleteAnnouncement,
  getAnnouncementOptions,
  getAuditFilterOptions,
  getSystemSettings,
  listAnnouncements,
  listAuditLogs,
  updateAnnouncement,
  updateSystemSettings,
} from "@/server/services/admin/engagement";
import {
  exportLabsCsv,
  exportStudentsCsv,
  exportTeachersCsv,
} from "@/server/services/admin/exports";
import { addLabBatch, createLab, createLabSchedule } from "@/server/services/admin/labs";
import {
  createStudent,
  createTeacher,
  updateStudentStatus,
  updateTeacherStatus,
} from "@/server/services/admin/people";
import { createAcademicSession } from "@/server/services/admin/reference-data";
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

describe("admin announcements, settings, audit logs, analytics, and exports", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("manages targeted announcements with validation and audits", async () => {
    const context = await adminContext();
    const { department } = await createReferenceData();
    const lab = await createLab(
      labCreateSchema.parse({
        code: "LAB-ANN",
        name: "Announcement Lab",
        roomNumber: "D-101",
        capacity: 20,
      }),
      context,
    );

    const globalAnnouncement = await createAnnouncement(
      announcementCreateSchema.parse({
        title: "Welcome to the new term",
        body: "All lab schedules are now published.",
        audience: "ALL",
        priority: "NORMAL",
        role: "STUDENT",
        departmentId: department.id,
      }),
      context,
    );
    expect(globalAnnouncement).toMatchObject({
      audience: "ALL",
      role: null,
      departmentId: null,
      labId: null,
      priority: "NORMAL",
    });

    const roleAnnouncement = await createAnnouncement(
      announcementCreateSchema.parse({
        title: "Students only",
        body: "Bring your lab records.",
        audience: "ROLE",
        role: "STUDENT",
      }),
      context,
    );
    expect(roleAnnouncement.role).toBe("STUDENT");

    const departmentAnnouncement = await createAnnouncement(
      announcementCreateSchema.parse({
        title: "CSE notice",
        body: "Department seminar on Friday.",
        audience: "DEPARTMENT",
        departmentId: department.id,
        priority: "IMPORTANT",
      }),
      context,
    );
    expect(departmentAnnouncement.department?.id).toBe(department.id);

    const labAnnouncement = await createAnnouncement(
      announcementCreateSchema.parse({
        title: "Lab maintenance",
        body: "Lab closed on Saturday morning.",
        audience: "LAB",
        labId: lab.id,
        priority: "URGENT",
      }),
      context,
    );
    expect(labAnnouncement.lab?.id).toBe(lab.id);

    expect(
      announcementCreateSchema.safeParse({
        title: "Missing department",
        body: "No target given.",
        audience: "DEPARTMENT",
      }).success,
    ).toBe(false);

    await expect(
      createAnnouncement(
        {
          title: "Missing department service check",
          body: "No target given.",
          audience: "DEPARTMENT",
          role: null,
          departmentId: null,
          labId: null,
          priority: "NORMAL",
        },
        context,
      ),
    ).rejects.toMatchObject({ statusCode: 422, code: "VALIDATION_ERROR" });

    await expect(
      createAnnouncement(
        {
          title: "Unknown department",
          body: "A target that does not exist.",
          audience: "DEPARTMENT",
          role: null,
          departmentId: "00000000-0000-4000-8000-000000000001",
          labId: null,
          priority: "NORMAL",
        },
        context,
      ),
    ).rejects.toMatchObject({ statusCode: 404 });

    const switched = await updateAnnouncement(
      roleAnnouncement.id,
      announcementUpdateSchema.parse({
        audience: "ALL",
        title: "Everyone",
      }),
      context,
    );
    expect(switched).toMatchObject({ audience: "ALL", role: null, title: "Everyone" });

    await expect(
      updateAnnouncement(
        roleAnnouncement.id,
        announcementUpdateSchema.parse({ audience: "DEPARTMENT" }),
        context,
      ),
    ).rejects.toMatchObject({ statusCode: 422, code: "VALIDATION_ERROR" });

    await expect(
      updateAnnouncement(
        globalAnnouncement.id,
        announcementUpdateSchema.parse({
          expiresAt: new Date(Date.now() - 60_000).toISOString(),
        }),
        context,
      ),
    ).rejects.toMatchObject({ statusCode: 422, code: "VALIDATION_ERROR" });

    const list = await listAnnouncements(
      announcementListQuerySchema.parse({ audience: "ROLE" }),
    );
    expect(list.items).toHaveLength(0);
    const searched = await listAnnouncements(
      announcementListQuerySchema.parse({ q: "maintenance" }),
    );
    expect(searched.items.map((item) => item.title)).toEqual(["Lab maintenance"]);

    const options = await getAnnouncementOptions();
    expect(options.departments.map((entry) => entry.id)).toContain(department.id);
    expect(options.labs.map((entry) => entry.id)).toContain(lab.id);

    await deleteAnnouncement(globalAnnouncement.id, context);
    expect(
      await prisma.announcement.findUnique({ where: { id: globalAnnouncement.id } }),
    ).toBeNull();

    const auditActions = (
      await prisma.auditLog.findMany({
        where: { entityType: "Announcement" },
      })
    ).map((log) => log.action);
    expect(auditActions).toEqual(
      expect.arrayContaining([
        "ANNOUNCEMENT_CREATED",
        "ANNOUNCEMENT_UPDATED",
        "ANNOUNCEMENT_DELETED",
      ]),
    );
  });

  it("updates college settings, switches the active session, and reads settings", async () => {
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
        isActive: false,
      },
      context,
    );

    const result = await updateSystemSettings(
      settingsUpdateSchema.parse({
        collegeName: "Example Institute of Technology",
        timezone: "Asia/Kolkata",
        activeSessionId: second.id,
      }),
      context,
    );
    expect(result.activeSessionName).toBe("2027-2028");

    const sessions = await prisma.academicSession.findMany();
    expect(sessions.filter((session) => session.isActive).map((session) => session.id)).toEqual([
      second.id,
    ]);
    const stored = await prisma.systemSetting.findMany({
      where: { key: { in: ["college.name", "college.timezone", "college.academicSession"] } },
      orderBy: { key: "asc" },
    });
    expect(stored.map((setting) => [setting.key, setting.value])).toEqual([
      ["college.academicSession", "2027-2028"],
      ["college.name", "Example Institute of Technology"],
      ["college.timezone", "Asia/Kolkata"],
    ]);
    expect(stored.every((setting) => setting.updatedById === context.actorId)).toBe(true);

    const current = await getSystemSettings();
    expect(current).toMatchObject({
      collegeName: "Example Institute of Technology",
      timezone: "Asia/Kolkata",
      activeSessionId: second.id,
      activeSessionName: "2027-2028",
    });
    expect(current.sessions).toHaveLength(2);

    await expect(
      updateSystemSettings(
        {
          collegeName: "Bad Timezone College",
          timezone: "Not/AZone",
          activeSessionId: first.id,
        },
        context,
      ),
    ).rejects.toMatchObject({ statusCode: 422, code: "VALIDATION_ERROR" });
    await expect(
      updateSystemSettings(
        {
          collegeName: "Missing Session College",
          timezone: "Asia/Kolkata",
          activeSessionId: "00000000-0000-4000-8000-000000000001",
        },
        context,
      ),
    ).rejects.toMatchObject({ statusCode: 404 });
    // Settings validation is handled by settingsUpdateSchema at the API boundary.
    expect(
      settingsUpdateSchema.safeParse({
        collegeName: "Bad Timezone College",
        timezone: "Not/AZone",
        activeSessionId: first.id,
      }).success,
    ).toBe(false);

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: "SYSTEM_SETTINGS_UPDATED" },
    });
    expect(audit.entityId).toBe(second.id);
  });

  it("lists and filters audit logs with pagination", async () => {
    const context = await adminContext();
    await prisma.auditLog.deleteMany();
    await prisma.auditLog.createMany({
      data: [
        {
          actorId: context.actorId,
          actorRole: "SUPER_ADMIN",
          action: "STUDENT_CREATED",
          entityType: "Student",
          entityId: "entity-1",
          createdAt: new Date("2026-01-10T10:00:00.000Z"),
          metadata: { marker: "alpha" },
        },
        {
          actorId: context.actorId,
          actorRole: "SUPER_ADMIN",
          action: "TEACHER_UPDATED",
          entityType: "Teacher",
          entityId: "entity-2",
          createdAt: new Date("2026-02-15T10:00:00.000Z"),
          metadata: { marker: "beta" },
        },
        {
          actorId: context.actorId,
          actorRole: "SUPER_ADMIN",
          action: "LAB_ARCHIVED",
          entityType: "Lab",
          entityId: "entity-3",
          createdAt: new Date("2026-03-20T10:00:00.000Z"),
          metadata: { marker: "gamma" },
        },
      ],
    });

    const all = await listAuditLogs(auditLogListQuerySchema.parse({}));
    expect(all.meta.total).toBe(3);
    expect(all.items.map((item) => item.action)).toEqual([
      "LAB_ARCHIVED",
      "TEACHER_UPDATED",
      "STUDENT_CREATED",
    ]);

    const byAction = await listAuditLogs(
      auditLogListQuerySchema.parse({ action: "student" }),
    );
    expect(byAction.items.map((item) => item.action)).toEqual(["STUDENT_CREATED"]);

    const byEntity = await listAuditLogs(
      auditLogListQuerySchema.parse({ entityType: "teach" }),
    );
    expect(byEntity.items.map((item) => item.entityType)).toEqual(["Teacher"]);

    const byDate = await listAuditLogs(
      auditLogListQuerySchema.parse({ from: "2026-02-01", to: "2026-02-28" }),
    );
    expect(byDate.items.map((item) => item.entityId)).toEqual(["entity-2"]);

    const byQuery = await listAuditLogs(
      auditLogListQuerySchema.parse({ q: "gamma" }),
    );
    expect(byQuery.items.map((item) => item.action)).toEqual(["LAB_ARCHIVED"]);

    const byActor = await listAuditLogs(
      auditLogListQuerySchema.parse({ actorId: context.actorId }),
    );
    expect(byActor.meta.total).toBe(3);

    const page = await listAuditLogs(
      auditLogListQuerySchema.parse({ page: 2, pageSize: 2 }),
    );
    expect(page.items).toHaveLength(1);
    expect(page.meta).toEqual({ page: 2, pageSize: 2, total: 3, totalPages: 2 });

    const options = await getAuditFilterOptions();
    expect(options.actions).toEqual([
      "LAB_ARCHIVED",
      "STUDENT_CREATED",
      "TEACHER_UPDATED",
    ]);
    expect(options.entityTypes).toEqual(["Lab", "Student", "Teacher"]);
    expect(options.actors.map((actor) => actor.email)).toEqual(["admin@test.local"]);
  });

  it("derives admin analytics from live database records", async () => {
    const context = await adminContext();
    const { session, department, semester, batch } = await createReferenceData();

    const activeTeacher = (
      await createTeacher(
        teacherCreateSchema.parse({
          name: "Active Teacher",
          email: "active.teacher@example.com",
          departmentId: department.id,
        }),
        context,
      )
    ).teacher;
    const suspendedTeacher = (
      await createTeacher(
        teacherCreateSchema.parse({
          name: "Suspended Teacher",
          email: "suspended.teacher@example.com",
          departmentId: department.id,
        }),
        context,
      )
    ).teacher;
    await updateTeacherStatus(
      suspendedTeacher.id,
      userStatusUpdateSchema.parse({ status: "SUSPENDED" }),
      context,
    );

    const studentOne = (
      await createStudent(
        studentCreateSchema.parse({
          name: "Student One",
          email: "student1@example.com",
          departmentId: department.id,
          currentSemesterId: semester.id,
          batchId: batch.id,
          admissionYear: 2026,
        }),
        context,
      )
    ).student;
    const studentTwo = (
      await createStudent(
        studentCreateSchema.parse({
          name: "Student Two",
          email: "student2@example.com",
          departmentId: department.id,
          currentSemesterId: semester.id,
          batchId: batch.id,
          admissionYear: 2026,
        }),
        context,
      )
    ).student;
    const inactiveStudent = (
      await createStudent(
        studentCreateSchema.parse({
          name: "Inactive Student",
          email: "student3@example.com",
          departmentId: department.id,
          currentSemesterId: semester.id,
          admissionYear: 2026,
        }),
        context,
      )
    ).student;
    await updateStudentStatus(
      inactiveStudent.id,
      userStatusUpdateSchema.parse({ status: "INACTIVE" }),
      context,
    );

    const activeLab = await createLab(
      labCreateSchema.parse({
        code: "LAB-ANALYTICS-ACTIVE",
        name: "Analytics Active Lab",
        roomNumber: "E-101",
        capacity: 4,
        status: "ACTIVE",
        teacherId: activeTeacher.id,
      }),
      context,
    );
    await createLab(
      labCreateSchema.parse({
        code: "LAB-ANALYTICS-DRAFT",
        name: "Analytics Draft Lab",
        roomNumber: "E-102",
        capacity: 2,
      }),
      context,
    );
    await createLab(
      labCreateSchema.parse({
        code: "LAB-ANALYTICS-ARCHIVED",
        name: "Analytics Archived Lab",
        roomNumber: "E-103",
        capacity: 2,
      }),
      context,
    );
    await prisma.lab.update({
      where: { id: (await prisma.lab.findUniqueOrThrow({ where: { code: "LAB-ANALYTICS-ARCHIVED" } })).id },
      data: { status: "ARCHIVED" },
    });

    await addLabBatch(
      activeLab.id,
      labBatchCreateSchema.parse({ batchId: batch.id, enrollStudents: true }),
      context,
    );
    await createLabSchedule(
      activeLab.id,
      labScheduleCreateSchema.parse({
        batchId: batch.id,
        academicSessionId: session.id,
        dayOfWeek: 2,
        startTime: "09:00",
        endTime: "10:00",
      }),
      context,
    );

    // Drop one enrolled student so both ACTIVE and DROPPED statuses are represented.
    const enrollment = await prisma.labEnrollment.findFirstOrThrow({
      where: { labId: activeLab.id, studentId: studentOne.id },
    });
    await prisma.labEnrollment.update({
      where: { id: enrollment.id },
      data: { status: "DROPPED", droppedAt: new Date() },
    });
    expect(studentTwo.id).toBeDefined();

    await createAnnouncement(
      announcementCreateSchema.parse({
        title: "Active announcement",
        body: "Currently visible.",
        audience: "ALL",
      }),
      context,
    );
    const now = Date.now();
    await createAnnouncement(
      announcementCreateSchema.parse({
        title: "Expired announcement",
        body: "No longer visible.",
        audience: "ALL",
        publishedAt: new Date(now - 10 * 86_400_000).toISOString(),
        expiresAt: new Date(now - 5 * 86_400_000).toISOString(),
      }),
      context,
    );

    const analytics = await getAdminAnalytics();
    expect(analytics.accounts.students).toEqual({
      total: 3,
      active: 2,
      inactive: 1,
      suspended: 0,
    });
    expect(analytics.accounts.teachers).toEqual({
      total: 2,
      active: 1,
      inactive: 0,
      suspended: 1,
    });
    expect(analytics.academics).toEqual({
      departments: 1,
      activeDepartments: 1,
      sessions: 1,
      activeSession: { id: session.id, name: "2026-2027" },
      semesters: 1,
      batches: 1,
      courses: 0,
      activeCourses: 0,
    });
    expect(analytics.labs).toEqual({
      total: 3,
      draft: 1,
      active: 1,
      archived: 1,
      assignedActive: 1,
      activeEnrollments: 1,
      enrollmentsByStatus: { ACTIVE: 1, DROPPED: 1, COMPLETED: 0 },
      scheduleCount: 1,
      labBatchCount: 1,
    });
    expect(analytics.announcements).toEqual({ total: 2, active: 1 });
    expect(analytics.departmentSummaries).toEqual([
      {
        id: department.id,
        code: "CSE",
        name: "Computer Science and Engineering",
        isActive: true,
        students: 3,
        teachers: 2,
        batches: 1,
        courses: 0,
      },
    ]);
    const activeSummary = analytics.labSummaries.find(
      (lab) => lab.id === activeLab.id,
    );
    expect(activeSummary).toMatchObject({
      capacity: 4,
      status: "ACTIVE",
      activeEnrollments: 1,
      totalEnrollments: 2,
      batches: 1,
      schedules: 1,
      utilizationPercent: 25,
      teacher: {
        id: activeTeacher.id,
        name: "Active Teacher",
      },
    });
    expect(analytics.submissions).toEqual({
      available: true,
      total: 0,
      accepted: 0,
      pending: 0,
      runOnly: 0,
      acceptanceRate: 0,
      lastSubmittedAt: null,
    });
    expect(analytics.activity.timeZone).toBe("Asia/Kolkata");
    expect(analytics.submissionTrends).toHaveLength(30);
    expect(analytics.submissionTrends.every((point) => point.submissions === 0)).toBe(true);
    expect(analytics.departmentPerformance).toHaveLength(1);
    expect(analytics.labPerformance).toHaveLength(3);
    expect(analytics.rankings.allTime.scope).toBe("COLLEGE");
    expect(analytics.rankings.allTime.totalStudents).toBe(3);
    expect(analytics.rankings.allTime.entries).toHaveLength(3);
    expect(
      analytics.rankings.allTime.entries.every((entry) => entry.points === 0),
    ).toBe(true);
    expect(analytics.rankings.weekly.period).toBe("WEEKLY");
    expect(analytics.rankings.monthly.period).toBe("MONTHLY");
  });

  it("exports student, teacher, and lab CSV lists with filters and audit entries", async () => {
    const context = await adminContext();
    const { semester, department, batch } = await createReferenceData();

    const activeStudent = (
      await createStudent(
        studentCreateSchema.parse({
          name: "Aarav, \"Ace\" Mehta",
          email: "aarav@example.com",
          departmentId: department.id,
          currentSemesterId: semester.id,
          batchId: batch.id,
          admissionYear: 2026,
        }),
        context,
      )
    ).student;
    await createStudent(
      studentCreateSchema.parse({
        name: "Inactive Student",
        email: "inactive@example.com",
        departmentId: department.id,
        currentSemesterId: semester.id,
        admissionYear: 2026,
        status: "INACTIVE",
      }),
      context,
    );
    const teacher = (
      await createTeacher(
        teacherCreateSchema.parse({
          name: "Dr. Export Teacher",
          email: "teacher@example.com",
          departmentId: department.id,
          designation: "Professor",
        }),
        context,
      )
    ).teacher;
    const lab = await createLab(
      labCreateSchema.parse({
        code: "LAB-EXPORT",
        name: "Export Lab",
        roomNumber: "F-101",
        capacity: 25,
        status: "ACTIVE",
        teacherId: teacher.id,
      }),
      context,
    );
    await addLabBatch(
      lab.id,
      labBatchCreateSchema.parse({ batchId: batch.id, enrollStudents: true }),
      context,
    );

    const studentsCsv = await exportStudentsCsv(
      exportPeopleQuerySchema.parse({ status: "ACTIVE" }),
      context,
    );
    expect(studentsCsv.filename).toMatch(/^students-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(studentsCsv.rowCount).toBe(1);
    expect(studentsCsv.csv.startsWith("\uFEFFStudent ID,Roll Number,Name,")).toBe(true);
    expect(studentsCsv.csv).toContain(
      `${activeStudent.studentId},, "Aarav, ""Ace"" Mehta"`.replace(", ", ","),
    );
    expect(studentsCsv.csv).toContain("2026-CSE-A");
    expect(studentsCsv.csv).not.toContain("inactive@example.com");

    const teachersCsv = await exportTeachersCsv(
      exportPeopleQuerySchema.parse({ q: "export" }),
      context,
    );
    expect(teachersCsv.rowCount).toBe(1);
    expect(teachersCsv.csv).toContain("TCH-0001");
    expect(teachersCsv.csv).toContain("Dr. Export Teacher");
    expect(teachersCsv.csv).toContain("LAB-EXPORT");
    expect(teachersCsv.csv).toContain("ACTIVE");

    const labsCsv = await exportLabsCsv(
      exportLabsQuerySchema.parse({ status: "ACTIVE" }),
      context,
    );
    expect(labsCsv.rowCount).toBe(1);
    expect(labsCsv.csv).toContain("LAB-EXPORT");
    expect(labsCsv.csv).toContain("Export Lab");
    expect(labsCsv.csv).toContain("TCH-0001");
    expect(labsCsv.csv).toContain(",1,");

    const exportAudits = await prisma.auditLog.findMany({
      where: {
        action: { in: ["STUDENTS_EXPORTED", "TEACHERS_EXPORTED", "LABS_EXPORTED"] },
      },
      orderBy: { createdAt: "asc" },
    });
    expect(exportAudits.map((audit) => audit.action)).toEqual([
      "STUDENTS_EXPORTED",
      "TEACHERS_EXPORTED",
      "LABS_EXPORTED",
    ]);
    expect(exportAudits[0]?.metadata).toMatchObject({
      rowCount: 1,
      filters: { status: "ACTIVE" },
    });
  });
});
