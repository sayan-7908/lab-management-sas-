import type { Announcement, Notification, Prisma } from "@prisma/client";
import {
  TWENTY_FOUR_HOURS_MS,
  announcementDedupeKey,
  deadlineReminderDedupeKey,
  deadlineReminderKinds,
} from "@/lib/notifications";
import type { NotificationListQuery } from "@/lib/validations/engagement";
import { NotFoundError } from "@/server/api/errors";
import { prisma } from "@/server/db/prisma";
import {
  pageMeta,
  type PageMeta,
} from "@/server/services/admin/shared";

type NotificationDbClient = typeof prisma | Prisma.TransactionClient;

export interface NotificationView {
  id: string;
  type: Notification["type"];
  title: string;
  body: string;
  link: string | null;
  announcementId: string | null;
  readAt: Date | null;
  read: boolean;
  createdAt: Date;
}

export interface NotificationListResult {
  items: NotificationView[];
  meta: PageMeta;
  unreadCount: number;
}

export interface NotificationCreateInput {
  userId: string;
  type: Notification["type"];
  title: string;
  body: string;
  link?: string | null;
  announcementId?: string | null;
  dedupeKey?: string | null;
}

function mapNotification(row: Notification): NotificationView {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    link: row.link,
    announcementId: row.announcementId,
    readAt: row.readAt,
    read: row.readAt !== null,
    createdAt: row.createdAt,
  };
}

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

/**
 * Inserts notifications while skipping any row that conflicts on the unique
 * dedupeKey. Returns the number of rows actually inserted.
 */
export async function createNotifications(
  inputs: NotificationCreateInput[],
  client: NotificationDbClient = prisma,
): Promise<number> {
  if (inputs.length === 0) return 0;
  let inserted = 0;
  for (const group of chunk(inputs, 500)) {
    const result = await client.notification.createMany({
      data: group.map((entry) => ({
        userId: entry.userId,
        type: entry.type,
        title: entry.title,
        body: entry.body,
        link: entry.link ?? null,
        announcementId: entry.announcementId ?? null,
        dedupeKey: entry.dedupeKey ?? null,
      })),
      skipDuplicates: true,
    });
    inserted += result.count;
  }
  return inserted;
}

export async function listNotifications(
  userId: string,
  query: NotificationListQuery,
): Promise<NotificationListResult> {
  const where: Prisma.NotificationWhereInput = {
    userId,
    ...(query.unreadOnly ? { readAt: null } : {}),
  };
  const [rows, total, unreadCount] = await Promise.all([
    prisma.notification.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.notification.count({ where }),
    prisma.notification.count({ where: { userId, readAt: null } }),
  ]);
  return {
    items: rows.map(mapNotification),
    meta: pageMeta(query.page, query.pageSize, total),
    unreadCount,
  };
}

export async function getUnreadNotificationCount(
  userId: string,
): Promise<number> {
  return prisma.notification.count({ where: { userId, readAt: null } });
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Marks one notification read. A notification owned by another user is
 * reported as 404 so its existence is not disclosed.
 */
export async function markNotificationRead(
  userId: string,
  notificationId: string,
): Promise<NotificationView> {
  if (!UUID_PATTERN.test(notificationId)) {
    throw new NotFoundError("Notification not found.");
  }
  const existing = await prisma.notification.findFirst({
    where: { id: notificationId, userId },
  });
  if (!existing) throw new NotFoundError("Notification not found.");
  if (existing.readAt) return mapNotification(existing);
  const updated = await prisma.notification.update({
    where: { id: existing.id },
    data: { readAt: new Date() },
  });
  return mapNotification(updated);
}

export async function markAllNotificationsRead(
  userId: string,
): Promise<{ updated: number; unreadCount: number }> {
  const result = await prisma.notification.updateMany({
    where: { userId, readAt: null },
    data: { readAt: new Date() },
  });
  return { updated: result.count, unreadCount: 0 };
}

type AnnouncementTarget = Pick<
  Announcement,
  | "id"
  | "title"
  | "body"
  | "audience"
  | "role"
  | "departmentId"
  | "labId"
  | "publishedAt"
  | "expiresAt"
>;

async function targetUserIdsForAnnouncement(
  client: NotificationDbClient,
  announcement: AnnouncementTarget,
): Promise<string[]> {
  const activeWhere = {
    deletedAt: null,
    status: "ACTIVE" as const,
  };
  if (announcement.audience === "ALL") {
    const users = await client.user.findMany({
      where: activeWhere,
      select: { id: true },
    });
    return users.map((user) => user.id);
  }
  if (announcement.audience === "ROLE") {
    if (!announcement.role) return [];
    const users = await client.user.findMany({
      where: { ...activeWhere, role: announcement.role },
      select: { id: true },
    });
    return users.map((user) => user.id);
  }
  if (announcement.audience === "DEPARTMENT") {
    if (!announcement.departmentId) return [];
    const users = await client.user.findMany({
      where: {
        ...activeWhere,
        OR: [
          { student: { departmentId: announcement.departmentId } },
          { teacher: { departmentId: announcement.departmentId } },
        ],
      },
      select: { id: true },
    });
    return users.map((user) => user.id);
  }
  if (announcement.audience === "LAB") {
    if (!announcement.labId) return [];
    const users = await client.user.findMany({
      where: {
        ...activeWhere,
        OR: [
          {
            student: {
              enrollments: {
                some: { labId: announcement.labId, status: "ACTIVE" },
              },
            },
          },
          {
            teacher: {
              labAssignments: {
                some: { labId: announcement.labId, unassignedAt: null },
              },
            },
          },
        ],
      },
      select: { id: true },
    });
    return users.map((user) => user.id);
  }
  return [];
}

/**
 * Fans an announcement out as one in-app notification per targeted user.
 * Dedupe keys make repeated calls (edit hooks, scheduled retries, worker
 * sweeps) idempotent. Future or expired announcements are skipped.
 */
export async function fanOutAnnouncement(
  announcementId: string,
  options: { now?: Date; client?: NotificationDbClient } = {},
): Promise<{ announcementId: string; recipients: number; inserted: number }> {
  const client = options.client ?? prisma;
  const now = options.now ?? new Date();
  const announcement = await client.announcement.findUnique({
    where: { id: announcementId },
    select: {
      id: true,
      title: true,
      body: true,
      audience: true,
      role: true,
      departmentId: true,
      labId: true,
      publishedAt: true,
      expiresAt: true,
    },
  });
  if (!announcement) throw new NotFoundError("Announcement not found.");
  if (announcement.publishedAt.getTime() > now.getTime()) {
    return { announcementId, recipients: 0, inserted: 0 };
  }
  if (announcement.expiresAt && announcement.expiresAt.getTime() <= now.getTime()) {
    return { announcementId, recipients: 0, inserted: 0 };
  }
  const userIds = await targetUserIdsForAnnouncement(client, announcement);
  if (userIds.length === 0) {
    return { announcementId, recipients: 0, inserted: 0 };
  }
  const inserted = await createNotifications(
    userIds.map((userId) => ({
      userId,
      type: "ANNOUNCEMENT",
      title: announcement.title,
      body: announcement.body,
      link: "/notifications",
      announcementId: announcement.id,
      dedupeKey: announcementDedupeKey(announcement.id, userId),
    })),
    client,
  );
  return { announcementId, recipients: userIds.length, inserted };
}

export async function fanOutDueAnnouncements(
  options: { now?: Date } = {},
): Promise<{ announcements: number; inserted: number }> {
  const now = options.now ?? new Date();
  const due = await prisma.announcement.findMany({
    where: {
      publishedAt: { lte: now },
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    },
    orderBy: { publishedAt: "desc" },
    take: 200,
    select: { id: true },
  });
  let inserted = 0;
  for (const announcement of due) {
    const result = await fanOutAnnouncement(announcement.id, { now });
    inserted += result.inserted;
  }
  return { announcements: due.length, inserted };
}

/**
 * Creates deduplicated 24-hour and 1-hour in-app reminders for targeted
 * students who have not completed all assignment questions. Run-only
 * submissions are ignored; completion uses credited question grades plus
 * accepted non-run submissions as a fallback.
 */
export async function createDeadlineReminders(
  options: { now?: Date } = {},
): Promise<{
  eligibleAssignments: number;
  notificationsCreated: number;
}> {
  const now = options.now ?? new Date();
  const nowMs = now.getTime();
  const assignments = await prisma.assignment.findMany({
    where: {
      status: "PUBLISHED",
      dueAt: {
        gt: now,
        lte: new Date(nowMs + TWENTY_FOUR_HOURS_MS),
      },
    },
    orderBy: { dueAt: "asc" },
    select: {
      id: true,
      labId: true,
      title: true,
      dueAt: true,
      batches: { select: { batchId: true } },
      questions: { select: { id: true } },
    },
  });
  if (assignments.length === 0) {
    return { eligibleAssignments: 0, notificationsCreated: 0 };
  }

  const assignmentIds = assignments.map((assignment) => assignment.id);
  const labIds = [...new Set(assignments.map((assignment) => assignment.labId))];
  const [enrollments, grades, acceptedSubmissions] = await Promise.all([
    prisma.labEnrollment.findMany({
      where: {
        labId: { in: labIds },
        status: "ACTIVE",
        student: { user: { deletedAt: null, status: "ACTIVE" } },
      },
      select: {
        labId: true,
        batchId: true,
        studentId: true,
        student: { select: { userId: true } },
      },
    }),
    prisma.assignmentGrade.findMany({
      where: { assignmentId: { in: assignmentIds } },
      select: {
        assignmentId: true,
        studentId: true,
        questionGrades: {
          select: {
            assignmentQuestionId: true,
            acceptedSubmissionId: true,
          },
        },
      },
    }),
    prisma.submission.findMany({
      where: {
        isRunOnly: false,
        status: "ACCEPTED",
        assignmentQuestion: { assignmentId: { in: assignmentIds } },
      },
      select: {
        studentId: true,
        assignmentQuestion: {
          select: { id: true, assignmentId: true },
        },
      },
    }),
  ]);

  const completions = new Map<string, Set<string>>();
  const markCompletedQuestion = (
    assignmentId: string,
    studentId: string,
    questionId: string,
  ) => {
    const key = `${assignmentId}:${studentId}`;
    const set = completions.get(key) ?? new Set<string>();
    set.add(questionId);
    completions.set(key, set);
  };
  for (const grade of grades) {
    for (const questionGrade of grade.questionGrades) {
      if (questionGrade.acceptedSubmissionId) {
        markCompletedQuestion(
          grade.assignmentId,
          grade.studentId,
          questionGrade.assignmentQuestionId,
        );
      }
    }
  }
  for (const submission of acceptedSubmissions) {
    if (!submission.assignmentQuestion) continue;
    markCompletedQuestion(
      submission.assignmentQuestion.assignmentId,
      submission.studentId,
      submission.assignmentQuestion.id,
    );
  }

  const enrollmentByLab = new Map<
    string,
    Array<{ studentId: string; batchId: string; userId: string }>
  >();
  for (const enrollment of enrollments) {
    const list = enrollmentByLab.get(enrollment.labId) ?? [];
    list.push({
      studentId: enrollment.studentId,
      batchId: enrollment.batchId,
      userId: enrollment.student.userId,
    });
    enrollmentByLab.set(enrollment.labId, list);
  }

  const notifications: NotificationCreateInput[] = [];
  let eligibleAssignments = 0;
  for (const assignment of assignments) {
    const kinds = deadlineReminderKinds(assignment.dueAt, now);
    if (kinds.length === 0 || assignment.questions.length === 0) continue;
    eligibleAssignments += 1;
    const targetBatches = new Set(
      assignment.batches.map((entry) => entry.batchId),
    );
    const students = (enrollmentByLab.get(assignment.labId) ?? []).filter(
      (enrollment) =>
        targetBatches.size === 0 || targetBatches.has(enrollment.batchId),
    );
    const seenStudents = new Set<string>();
    for (const student of students) {
      if (seenStudents.has(student.studentId)) continue;
      seenStudents.add(student.studentId);
      const completedQuestions =
        completions.get(`${assignment.id}:${student.studentId}`) ??
        new Set<string>();
      const completed = assignment.questions.every((question) =>
        completedQuestions.has(question.id),
      );
      if (completed) continue;
      for (const kind of kinds) {
        notifications.push({
          userId: student.userId,
          type: "DEADLINE",
          title: `Deadline reminder: ${assignment.title}`,
          body:
            kind === "1h"
              ? `Due in less than 1 hour (${assignment.dueAt.toISOString()}). Complete any remaining questions.`
              : `Due within 24 hours (${assignment.dueAt.toISOString()}). Complete any remaining questions.`,
          link: `/student/assignments/${assignment.id}`,
          dedupeKey: deadlineReminderDedupeKey(
            kind,
            assignment.id,
            student.userId,
          ),
        });
      }
    }
  }

  const notificationsCreated = await createNotifications(notifications);
  return { eligibleAssignments, notificationsCreated };
}

export async function runNotificationJobs(
  options: { now?: Date } = {},
): Promise<{
  announcements: number;
  announcementNotifications: number;
  deadlineAssignments: number;
  deadlineNotifications: number;
}> {
  const now = options.now ?? new Date();
  const announcements = await fanOutDueAnnouncements({ now });
  const reminders = await createDeadlineReminders({ now });
  return {
    announcements: announcements.announcements,
    announcementNotifications: announcements.inserted,
    deadlineAssignments: reminders.eligibleAssignments,
    deadlineNotifications: reminders.notificationsCreated,
  };
}
