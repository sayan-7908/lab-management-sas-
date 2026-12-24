import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db/prisma";
import type { AdminServiceContext } from "@/server/services/admin/shared";
import { createAnnouncement } from "@/server/services/admin/engagement";
import {
  createDeadlineReminders,
  createNotifications,
  fanOutAnnouncement,
  fanOutDueAnnouncements,
  getUnreadNotificationCount,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  runNotificationJobs,
} from "@/server/services/notifications";
import { announcementCreateSchema, announcementUpdateSchema } from "@/lib/validations/admin";
import { updateAnnouncement } from "@/server/services/admin/engagement";
import { resetDatabase, createTestUser } from "../helpers/db";
import {
  createAssignmentFixture,
  createProblemFixture,
  createStudentAccount,
  enrollStudentInLab,
  expectAppError,
  setupTeachingWorld,
} from "../helpers/teaching";
import { createSubmission } from "../helpers/grading";

const FIXED_NOW = new Date("2026-12-23T12:00:00.000Z");

function adminContext(actorId: string): AdminServiceContext {
  return {
    actorId,
    actorRole: "SUPER_ADMIN",
    ipAddress: "203.0.113.30",
    userAgent: "Vitest/Notifications",
    requestId: "notifications-test-request",
  };
}

async function setupNotificationWorld() {
  const world = await setupTeachingWorld();
  const ece = await prisma.department.create({
    data: { code: "ECE", name: "Electronics and Communication Engineering" },
  });
  const studentA = await createStudentAccount({
    email: "notif-student-a@test.local",
    name: "Aarav Notification",
    departmentId: world.department.id,
    semesterId: world.semester.id,
    batchId: world.batch.id,
    studentCode: "NF-1001",
  });
  await enrollStudentInLab({
    labId: world.lab.id,
    studentId: studentA.student.id,
    batchId: world.batch.id,
    academicSessionId: world.session.id,
  });
  const studentB = await createStudentAccount({
    email: "notif-student-b@test.local",
    name: "Bhavna Notification",
    departmentId: world.department.id,
    semesterId: world.semester.id,
    batchId: world.batch.id,
    studentCode: "NF-1002",
  });
  await enrollStudentInLab({
    labId: world.lab.id,
    studentId: studentB.student.id,
    batchId: world.batch.id,
    academicSessionId: world.session.id,
  });
  const studentC = await createStudentAccount({
    email: "notif-student-c@test.local",
    name: "Chirag Notification",
    departmentId: ece.id,
    semesterId: world.semester.id,
    batchId: world.batch.id,
    studentCode: "NF-1003",
  });
  await enrollStudentInLab({
    labId: world.secondLab.id,
    studentId: studentC.student.id,
    batchId: world.batch.id,
    academicSessionId: world.session.id,
  });
  const studentDropped = await createStudentAccount({
    email: "notif-student-dropped@test.local",
    name: "Dropped Notification",
    departmentId: world.department.id,
    semesterId: world.semester.id,
    batchId: world.batch.id,
    studentCode: "NF-1004",
  });
  await enrollStudentInLab({
    labId: world.lab.id,
    studentId: studentDropped.student.id,
    batchId: world.batch.id,
    academicSessionId: world.session.id,
    status: "DROPPED",
  });
  const inactiveUser = await createTestUser({
    email: "notif-inactive@test.local",
    name: "Inactive User",
    role: "STUDENT",
    status: "SUSPENDED",
  });
  const deletedUser = await createTestUser({
    email: "notif-deleted@test.local",
    name: "Deleted User",
    role: "STUDENT",
    deletedAt: new Date("2026-12-01T00:00:00.000Z"),
  });
  return {
    ...world,
    ece,
    studentA,
    studentB,
    studentC,
    studentDropped,
    inactiveUser,
    deletedUser,
  };
}

describe("Phase 6 notifications", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("lists notifications with unread counts and enforces read ownership with 404", async () => {
    const world = await setupNotificationWorld();
    const inserted = await createNotifications([
      {
        userId: world.studentA.user.id,
        type: "SYSTEM",
        title: "First notice",
        body: "First notice body",
        link: "/notifications",
        dedupeKey: "system:first",
      },
      {
        userId: world.studentA.user.id,
        type: "SYSTEM",
        title: "Duplicate notice",
        body: "Should be skipped",
        dedupeKey: "system:first",
      },
      {
        userId: world.studentA.user.id,
        type: "GRADE",
        title: "Grade published",
        body: "Your grade is ready.",
        link: "/student/grades",
      },
      {
        userId: world.studentB.user.id,
        type: "SYSTEM",
        title: "Own notice",
        body: "Belongs to student B",
        dedupeKey: "system:second",
      },
    ]);
    expect(inserted).toBe(3);

    expect(
      await createNotifications([
        {
          userId: world.studentA.user.id,
          type: "SYSTEM",
          title: "Duplicate retry",
          body: "Should be skipped",
          dedupeKey: "system:first",
        },
      ]),
    ).toBe(0);

    const firstPage = await listNotifications(world.studentA.user.id, {
      page: 1,
      pageSize: 1,
    });
    expect(firstPage.meta).toEqual({
      page: 1,
      pageSize: 1,
      total: 2,
      totalPages: 2,
    });
    expect(firstPage.items).toHaveLength(1);
    expect(firstPage.unreadCount).toBe(2);

    const secondPage = await listNotifications(world.studentA.user.id, {
      page: 2,
      pageSize: 1,
    });
    expect(secondPage.items).toHaveLength(1);
    const allTitles = [
      firstPage.items[0]!.title,
      secondPage.items[0]!.title,
    ].sort();
    expect(allTitles).toEqual(["First notice", "Grade published"]);

    const unreadOnly = await listNotifications(world.studentA.user.id, {
      page: 1,
      pageSize: 20,
      unreadOnly: true,
    });
    expect(unreadOnly.items).toHaveLength(2);
    expect(unreadOnly.unreadCount).toBe(2);
    expect(await getUnreadNotificationCount(world.studentA.user.id)).toBe(2);
    expect(await getUnreadNotificationCount(world.studentB.user.id)).toBe(1);

    const target = secondPage.items[0]!;
    await expectAppError(
      markNotificationRead(world.studentB.user.id, target.id),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    await expectAppError(markNotificationRead(world.studentA.user.id, "bad-id"), {
      statusCode: 404,
      code: "NOT_FOUND",
    });
    await expectAppError(
      markNotificationRead(
        world.studentA.user.id,
        "11111111-1111-4111-8111-111111111111",
      ),
      { statusCode: 404, code: "NOT_FOUND" },
    );

    const read = await markNotificationRead(world.studentA.user.id, target.id);
    expect(read.read).toBe(true);
    expect(read.readAt).toBeInstanceOf(Date);
    expect(read).toMatchObject({
      id: target.id,
      type: target.type,
      title: target.title,
      body: target.body,
      link: target.link,
      announcementId: target.announcementId,
    });
    expect(await getUnreadNotificationCount(world.studentA.user.id)).toBe(1);
    const reread = await markNotificationRead(world.studentA.user.id, target.id);
    expect(reread.readAt?.toISOString()).toBe(read.readAt?.toISOString());

    const afterReadUnread = await listNotifications(world.studentA.user.id, {
      page: 1,
      pageSize: 20,
      unreadOnly: true,
    });
    expect(afterReadUnread.items).toHaveLength(1);
    expect(afterReadUnread.unreadCount).toBe(1);

    const markedAll = await markAllNotificationsRead(world.studentA.user.id);
    expect(markedAll).toEqual({ updated: 1, unreadCount: 0 });
    expect(await getUnreadNotificationCount(world.studentA.user.id)).toBe(0);
    expect(await getUnreadNotificationCount(world.studentB.user.id)).toBe(1);
    expect(await markAllNotificationsRead(world.studentA.user.id)).toEqual({
      updated: 0,
      unreadCount: 0,
    });

    const bList = await listNotifications(world.studentB.user.id, {
      page: 1,
      pageSize: 20,
    });
    expect(bList.items).toHaveLength(1);
    expect(bList.items[0]?.read).toBe(false);
  });

  it("fans out announcements to target audiences with idempotent dedupe keys", async () => {
    const world = await setupNotificationWorld();
    const admin = world.admin.user.id;
    const base = {
      body: "Announcement body text",
      createdById: admin,
      publishedAt: new Date(FIXED_NOW.getTime() - 60_000),
    };
    const allAnnouncement = await prisma.announcement.create({
      data: {
        ...base,
        title: "All users notice",
        audience: "ALL",
      },
    });
    const roleStudent = await prisma.announcement.create({
      data: {
        ...base,
        title: "Students notice",
        audience: "ROLE",
        role: "STUDENT",
      },
    });
    const roleTeacher = await prisma.announcement.create({
      data: {
        ...base,
        title: "Teachers notice",
        audience: "ROLE",
        role: "TEACHER",
      },
    });
    const deptCse = await prisma.announcement.create({
      data: {
        ...base,
        title: "CSE notice",
        audience: "DEPARTMENT",
        departmentId: world.department.id,
      },
    });
    const deptEce = await prisma.announcement.create({
      data: {
        ...base,
        title: "ECE notice",
        audience: "DEPARTMENT",
        departmentId: world.ece.id,
      },
    });
    const labA = await prisma.announcement.create({
      data: {
        ...base,
        title: "Alpha Lab notice",
        audience: "LAB",
        labId: world.lab.id,
      },
    });
    const labB = await prisma.announcement.create({
      data: {
        ...base,
        title: "Beta Lab notice",
        audience: "LAB",
        labId: world.secondLab.id,
      },
    });
    const future = await prisma.announcement.create({
      data: {
        ...base,
        title: "Future notice",
        audience: "ALL",
        publishedAt: new Date(FIXED_NOW.getTime() + 60_000),
      },
    });
    const expired = await prisma.announcement.create({
      data: {
        ...base,
        title: "Expired notice",
        audience: "ALL",
        publishedAt: new Date(FIXED_NOW.getTime() - 120_000),
        expiresAt: new Date(FIXED_NOW.getTime() - 30_000),
      },
    });

    const allResult = await fanOutAnnouncement(allAnnouncement.id, {
      now: FIXED_NOW,
    });
    expect(allResult).toEqual({
      announcementId: allAnnouncement.id,
      recipients: 8,
      inserted: 8,
    });
    expect(
      await fanOutAnnouncement(allAnnouncement.id, { now: FIXED_NOW }),
    ).toEqual({
      announcementId: allAnnouncement.id,
      recipients: 8,
      inserted: 0,
    });

    const notificationA = await prisma.notification.findFirstOrThrow({
      where: {
        userId: world.studentA.user.id,
        announcementId: allAnnouncement.id,
      },
    });
    expect(notificationA).toMatchObject({
      type: "ANNOUNCEMENT",
      title: "All users notice",
      body: "Announcement body text",
      link: "/notifications",
      dedupeKey: `announcement:${allAnnouncement.id}:${world.studentA.user.id}`,
      readAt: null,
    });
    expect(
      await prisma.notification.count({
        where: { userId: world.inactiveUser.user.id },
      }),
    ).toBe(0);
    expect(
      await prisma.notification.count({
        where: { userId: world.deletedUser.user.id },
      }),
    ).toBe(0);

    const expectRecipients = async (
      announcementId: string,
      expected: number,
    ) => {
      const result = await fanOutAnnouncement(announcementId, {
        now: FIXED_NOW,
      });
      expect(result).toEqual({
        announcementId,
        recipients: expected,
        inserted: expected,
      });
    };
    await expectRecipients(roleStudent.id, 4);
    await expectRecipients(roleTeacher.id, 3);
    await expectRecipients(deptCse.id, 6);
    await expectRecipients(deptEce.id, 1);
    await expectRecipients(labA.id, 3);
    await expectRecipients(labB.id, 2);

    const labARecipients = await prisma.notification.findMany({
      where: { announcementId: labA.id },
      select: { userId: true },
    });
    expect(new Set(labARecipients.map((row) => row.userId))).toEqual(
      new Set([
        world.studentA.user.id,
        world.studentB.user.id,
        world.teacher.user.id,
      ]),
    );
    const eceRecipients = await prisma.notification.findMany({
      where: { announcementId: deptEce.id },
      select: { userId: true },
    });
    expect(eceRecipients.map((row) => row.userId)).toEqual([
      world.studentC.user.id,
    ]);

    expect(
      await fanOutAnnouncement(future.id, { now: FIXED_NOW }),
    ).toEqual({ announcementId: future.id, recipients: 0, inserted: 0 });
    expect(
      await fanOutAnnouncement(expired.id, { now: FIXED_NOW }),
    ).toEqual({ announcementId: expired.id, recipients: 0, inserted: 0 });

    const extra = await prisma.announcement.create({
      data: {
        ...base,
        title: "New due notice",
        audience: "ROLE",
        role: "TEACHER",
      },
    });
    const due = await fanOutDueAnnouncements({ now: FIXED_NOW });
    expect(due).toEqual({ announcements: 8, inserted: 3 });
    expect(
      await prisma.notification.count({
        where: { announcementId: extra.id },
      }),
    ).toBe(3);
    expect(await fanOutDueAnnouncements({ now: FIXED_NOW })).toEqual({
      announcements: 8,
      inserted: 0,
    });
  });

  it("fans out announcements created or retargeted through admin services", async () => {
    const world = await setupNotificationWorld();
    const context = adminContext(world.admin.user.id);
    const created = await createAnnouncement(
      announcementCreateSchema.parse({
        title: "Service lab notice",
        body: "Only Alpha Lab should see this.",
        audience: "LAB",
        labId: world.lab.id,
        priority: "IMPORTANT",
        publishedAt: new Date(FIXED_NOW.getTime() - 60_000).toISOString(),
      }),
      context,
    );
    const labANotifications = await prisma.notification.findMany({
      where: { announcementId: created.id },
      select: { userId: true, type: true },
    });
    expect(labANotifications).toHaveLength(3);
    expect(labANotifications.every((row) => row.type === "ANNOUNCEMENT")).toBe(true);

    const updated = await updateAnnouncement(
      created.id,
      announcementUpdateSchema.parse({
        audience: "LAB",
        labId: world.secondLab.id,
      }),
      context,
    );
    expect(updated.labId).toBe(world.secondLab.id);
    const all = await prisma.notification.findMany({
      where: { announcementId: created.id },
      select: { userId: true },
    });
    // Original lab A recipients keep their rows; lab B recipients gain new ones.
    expect(all).toHaveLength(5);
    expect(new Set(all.map((row) => row.userId))).toEqual(
      new Set([
        world.studentA.user.id,
        world.studentB.user.id,
        world.teacher.user.id,
        world.studentC.user.id,
        world.secondTeacher.user.id,
      ]),
    );
  });

  it("creates deduplicated 24-hour and 1-hour deadline reminders only for incomplete targeted students", async () => {
    const world = await setupNotificationWorld();
    const problemOne = await createProblemFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Deadline Problem One",
      slug: "deadline-problem-one",
      status: "PUBLISHED",
      visibility: "LAB",
    });
    const problemTwo = await createProblemFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Deadline Problem Two",
      slug: "deadline-problem-two",
      status: "PUBLISHED",
      visibility: "LAB",
    });
    const dueAt = new Date(FIXED_NOW.getTime() + 90 * 60_000);
    const assignment = await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Deadline Assignment",
      status: "PUBLISHED",
      startAt: new Date(FIXED_NOW.getTime() - 24 * 60 * 60_000),
      dueAt,
      batchIds: [world.batch.id],
      questions: [
        { problemId: problemOne.id, points: 20, order: 1 },
        { problemId: problemTwo.id, points: 20, order: 2 },
      ],
    });
    const questionOne = assignment.questions[0]!;
    const questionTwo = assignment.questions[1]!;

    const makeStudent = async (
      email: string,
      name: string,
      code: string,
      batchId = world.batch.id,
    ) => {
      const student = await createStudentAccount({
        email,
        name,
        departmentId: world.department.id,
        semesterId: world.semester.id,
        batchId,
        studentCode: code,
      });
      await enrollStudentInLab({
        labId: world.lab.id,
        studentId: student.student.id,
        batchId,
        academicSessionId: world.session.id,
      });
      return student;
    };
    const studentE = await makeStudent(
      "notif-student-e@test.local",
      "Esha Partial",
      "NF-1005",
    );
    const studentF = await makeStudent(
      "notif-student-f@test.local",
      "Farhan RunOnly",
      "NF-1006",
    );
    const studentG = await makeStudent(
      "notif-student-g@test.local",
      "Gauri Graded",
      "NF-1007",
    );
    const otherBatch = await prisma.batch.create({
      data: {
        code: "2026-CSE-B",
        name: "CSE Batch B (2026)",
        departmentId: world.department.id,
        admissionYear: 2026,
        entrySessionId: world.session.id,
      },
    });
    const studentOtherBatch = await makeStudent(
      "notif-student-other@test.local",
      "Hitesh Other Batch",
      "NF-1008",
      otherBatch.id,
    );

    // Student B completed both questions with non-run accepted submissions.
    for (const question of [questionOne, questionTwo]) {
      await createSubmission({
        studentId: world.studentB.student.id,
        problemId: question.problemId,
        assignmentQuestionId: question.id,
        status: "ACCEPTED",
        submittedAt: new Date(FIXED_NOW.getTime() - 60 * 60_000),
      });
    }
    // Student E completed only question one.
    await createSubmission({
      studentId: studentE.student.id,
      problemId: questionOne.problemId,
      assignmentQuestionId: questionOne.id,
      status: "ACCEPTED",
      submittedAt: new Date(FIXED_NOW.getTime() - 60 * 60_000),
    });
    // Student F has run-only accepted submissions for both questions.
    for (const question of [questionOne, questionTwo]) {
      await createSubmission({
        studentId: studentF.student.id,
        problemId: question.problemId,
        assignmentQuestionId: question.id,
        status: "ACCEPTED",
        isRunOnly: true,
        submittedAt: new Date(FIXED_NOW.getTime() - 60 * 60_000),
      });
    }
    // Student G is marked complete through QuestionGrade accepted links only,
    // with hidden run-only submissions supplying the accepted submission IDs.
    const grade = await prisma.assignmentGrade.create({
      data: {
        assignmentId: assignment.id,
        studentId: studentG.student.id,
        autoScore: 40,
        finalScore: 40,
        status: "AUTO_GRADED",
      },
    });
    for (const question of [questionOne, questionTwo]) {
      const runOnly = await createSubmission({
        studentId: studentG.student.id,
        problemId: question.problemId,
        assignmentQuestionId: question.id,
        status: "ACCEPTED",
        isRunOnly: true,
        submittedAt: new Date(FIXED_NOW.getTime() - 60 * 60_000),
      });
      await prisma.questionGrade.create({
        data: {
          assignmentGradeId: grade.id,
          assignmentQuestionId: question.id,
          autoScore: 20,
          finalScore: 20,
          acceptedSubmissionId: runOnly.id,
        },
      });
    }

    // Distant published assignment and a draft assignment must not generate reminders.
    await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Distant Deadline Assignment",
      status: "PUBLISHED",
      startAt: new Date(FIXED_NOW.getTime() - 60 * 60_000),
      dueAt: new Date(FIXED_NOW.getTime() + 26 * 60 * 60_000),
      batchIds: [world.batch.id],
      questions: [{ problemId: problemOne.id, points: 10, order: 1 }],
    });
    await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Draft Deadline Assignment",
      status: "DRAFT",
      startAt: new Date(FIXED_NOW.getTime() - 60 * 60_000),
      dueAt,
      batchIds: [world.batch.id],
      questions: [{ problemId: problemOne.id, points: 10, order: 1 }],
    });

    const first = await createDeadlineReminders({ now: FIXED_NOW });
    expect(first).toEqual({ eligibleAssignments: 1, notificationsCreated: 3 });

    const expectedRecipients = [
      world.studentA.user.id,
      studentE.user.id,
      studentF.user.id,
    ];
    const firstRows = await prisma.notification.findMany({
      where: { type: "DEADLINE" },
      orderBy: { userId: "asc" },
    });
    expect(firstRows).toHaveLength(3);
    expect(new Set(firstRows.map((row) => row.userId))).toEqual(
      new Set(expectedRecipients),
    );
    for (const row of firstRows) {
      expect(row).toMatchObject({
        type: "DEADLINE",
        title: "Deadline reminder: Deadline Assignment",
        link: `/student/assignments/${assignment.id}`,
        announcementId: null,
        readAt: null,
      });
      expect(row.body).toContain("Due within 24 hours");
      expect(row.dedupeKey).toMatch(
        new RegExp(`^deadline:24h:${assignment.id}:`),
      );
    }

    expect(
      await createDeadlineReminders({ now: FIXED_NOW }),
    ).toEqual({ eligibleAssignments: 1, notificationsCreated: 0 });

    const insideHour = new Date(dueAt.getTime() - 30 * 60_000);
    const second = await createDeadlineReminders({ now: insideHour });
    expect(second).toEqual({ eligibleAssignments: 1, notificationsCreated: 3 });
    for (const userId of expectedRecipients) {
      const rows = await prisma.notification.findMany({
        where: { userId, type: "DEADLINE" },
        orderBy: { dedupeKey: "asc" },
      });
      expect(rows).toHaveLength(2);
      expect(rows.map((row) => row.dedupeKey)).toEqual([
        `deadline:1h:${assignment.id}:${userId}`,
        `deadline:24h:${assignment.id}:${userId}`,
      ]);
      const oneHourRow = rows.find((row) => row.dedupeKey?.includes(":1h:"));
      expect(oneHourRow?.body).toContain("Due in less than 1 hour");
    }
    expect(
      await createDeadlineReminders({ now: insideHour }),
    ).toEqual({ eligibleAssignments: 1, notificationsCreated: 0 });

    const suppressedIds = [
      world.studentB.user.id,
      world.studentC.user.id,
      world.studentDropped.user.id,
      studentG.user.id,
      studentOtherBatch.user.id,
      world.teacher.user.id,
      world.admin.user.id,
    ];
    expect(
      await prisma.notification.count({
        where: { type: "DEADLINE", userId: { in: suppressedIds } },
      }),
    ).toBe(0);

    const afterDue = await createDeadlineReminders({
      now: new Date(dueAt.getTime() + 60_000),
    });
    expect(afterDue).toEqual({ eligibleAssignments: 0, notificationsCreated: 0 });
  });

  it("runs combined scheduled notification jobs idempotently", async () => {
    const world = await setupNotificationWorld();
    await prisma.announcement.create({
      data: {
        title: "Scheduled notice",
        body: "Visible to students",
        audience: "ROLE",
        role: "STUDENT",
        createdById: world.admin.user.id,
        publishedAt: new Date(FIXED_NOW.getTime() - 60_000),
      },
    });
    await prisma.announcement.create({
      data: {
        title: "Scheduled future notice",
        body: "Not yet published",
        audience: "ROLE",
        role: "STUDENT",
        createdById: world.admin.user.id,
        publishedAt: new Date(FIXED_NOW.getTime() + 60_000),
      },
    });
    const problem = await createProblemFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Scheduled Problem",
      slug: "scheduled-problem",
      status: "PUBLISHED",
      visibility: "LAB",
    });
    const assignment = await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Scheduled Assignment",
      status: "PUBLISHED",
      startAt: new Date(FIXED_NOW.getTime() - 60 * 60_000),
      dueAt: new Date(FIXED_NOW.getTime() + 30 * 60_000),
      batchIds: [world.batch.id],
      questions: [{ problemId: problem.id, points: 10, order: 1 }],
    });

    const first = await runNotificationJobs({ now: FIXED_NOW });
    expect(first).toEqual({
      announcements: 1,
      announcementNotifications: 4,
      deadlineAssignments: 1,
      deadlineNotifications: 4,
    });
    expect(await prisma.notification.count()).toBe(8);
    const deadlineForA = await prisma.notification.findMany({
      where: {
        userId: world.studentA.user.id,
        type: "DEADLINE",
      },
      select: { link: true, dedupeKey: true },
    });
    expect(deadlineForA).toHaveLength(2);
    expect(
      deadlineForA.every(
        (row) => row.link === `/student/assignments/${assignment.id}`,
      ),
    ).toBe(true);

    const second = await runNotificationJobs({ now: FIXED_NOW });
    expect(second).toEqual({
      announcements: 1,
      announcementNotifications: 0,
      deadlineAssignments: 1,
      deadlineNotifications: 0,
    });
    expect(await prisma.notification.count()).toBe(8);
  });
});
