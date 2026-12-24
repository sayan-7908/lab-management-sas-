import type { AnnouncementAudience, Prisma, Role } from "@prisma/client";
import { NotFoundError, ValidationError } from "@/server/api/errors";
import { prisma } from "@/server/db/prisma";
import { markLeaderboardDirty } from "@/server/services/leaderboards";
import { fanOutAnnouncement } from "@/server/services/notifications";
import type {
  AnnouncementCreateInput,
  AnnouncementListQuery,
  AnnouncementUpdateInput,
  AuditLogListQuery,
  SettingsUpdateInput,
} from "@/lib/validations/admin";
import {
  auditAdminAction,
  dateOnly,
  jsonSafe,
  pageMeta,
  rethrowPrismaError,
  type AdminServiceContext,
} from "@/server/services/admin/shared";

// ---------------------------------------------------------------------------
// Announcements
// ---------------------------------------------------------------------------

const announcementInclude = {
  department: { select: { id: true, code: true, name: true } },
  lab: { select: { id: true, code: true, name: true } },
  createdBy: { select: { id: true, name: true, email: true } },
} satisfies Prisma.AnnouncementInclude;

function validationIssue(path: string, message: string): never {
  throw new ValidationError("Validation failed.", [{ path, message }]);
}

async function validateAnnouncementTargets(
  client: typeof prisma | Prisma.TransactionClient,
  targets: {
    audience: AnnouncementAudience;
    role: Role | null;
    departmentId: string | null;
    labId: string | null;
  },
) {
  if (targets.audience === "ROLE" && !targets.role) {
    validationIssue("role", "Choose a role for role-targeted announcements");
  }
  if (targets.audience === "DEPARTMENT") {
    if (!targets.departmentId) {
      validationIssue(
        "departmentId",
        "Choose a department for department-targeted announcements",
      );
    }
    const department = await client.department.findUnique({
      where: { id: targets.departmentId },
    });
    if (!department) throw new NotFoundError("Department not found.");
  }
  if (targets.audience === "LAB") {
    if (!targets.labId) {
      validationIssue("labId", "Choose a lab for lab-targeted announcements");
    }
    const lab = await client.lab.findUnique({ where: { id: targets.labId } });
    if (!lab) throw new NotFoundError("Lab not found.");
  }
}

function normalizedTargets(input: {
  audience: AnnouncementAudience;
  role?: Role | null;
  departmentId?: string | null;
  labId?: string | null;
}) {
  return {
    role: input.audience === "ROLE" ? (input.role ?? null) : null,
    departmentId:
      input.audience === "DEPARTMENT" ? (input.departmentId ?? null) : null,
    labId: input.audience === "LAB" ? (input.labId ?? null) : null,
  };
}

export async function listAnnouncements(query: AnnouncementListQuery) {
  const where: Prisma.AnnouncementWhereInput = {
    ...(query.audience ? { audience: query.audience } : {}),
    ...(query.q
      ? {
          OR: [
            { title: { contains: query.q, mode: "insensitive" } },
            { body: { contains: query.q, mode: "insensitive" } },
          ],
        }
      : {}),
  };
  const [items, total] = await Promise.all([
    prisma.announcement.findMany({
      where,
      orderBy: [{ publishedAt: "desc" }, { createdAt: "desc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      include: announcementInclude,
    }),
    prisma.announcement.count({ where }),
  ]);
  return { items, meta: pageMeta(query.page, query.pageSize, total) };
}

export async function getAnnouncementOptions() {
  const [departments, labs] = await Promise.all([
    prisma.department.findMany({
      orderBy: { name: "asc" },
      select: { id: true, code: true, name: true },
    }),
    prisma.lab.findMany({
      orderBy: { name: "asc" },
      select: { id: true, code: true, name: true, status: true },
    }),
  ]);
  return { departments, labs };
}

export async function createAnnouncement(
  input: AnnouncementCreateInput,
  context: AdminServiceContext,
) {
  try {
    return await prisma.$transaction(async (tx) => {
      const targets = normalizedTargets(input);
      await validateAnnouncementTargets(tx, {
        audience: input.audience,
        ...targets,
      });
      const publishedAt = input.publishedAt
        ? new Date(input.publishedAt)
        : new Date();
      const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
      if (expiresAt && expiresAt <= publishedAt) {
        validationIssue("expiresAt", "Expiry must be after the publish time");
      }
      const announcement = await tx.announcement.create({
        data: {
          title: input.title,
          body: input.body,
          audience: input.audience,
          ...targets,
          priority: input.priority,
          publishedAt,
          expiresAt,
          createdById: context.actorId,
        },
        include: announcementInclude,
      });
      await auditAdminAction(
        context,
        {
          action: "ANNOUNCEMENT_CREATED",
          entityType: "Announcement",
          entityId: announcement.id,
          metadata: jsonSafe({
            title: announcement.title,
            audience: announcement.audience,
            priority: announcement.priority,
          }),
        },
        tx,
      );
      await fanOutAnnouncement(announcement.id, { client: tx });
      return announcement;
    });
  } catch (error) {
    rethrowPrismaError(error, "The announcement could not be created.");
  }
}

export async function updateAnnouncement(
  id: string,
  input: AnnouncementUpdateInput,
  context: AdminServiceContext,
) {
  try {
    return await prisma.$transaction(async (tx) => {
      const before = await tx.announcement.findUnique({ where: { id } });
      if (!before) throw new NotFoundError("Announcement not found.");

      const audience = input.audience ?? before.audience;
      const rawRole =
        input.role !== undefined ? input.role : before.role;
      const rawDepartmentId =
        input.departmentId !== undefined
          ? input.departmentId
          : before.departmentId;
      const rawLabId =
        input.labId !== undefined ? input.labId : before.labId;

      const targets = normalizedTargets({
        audience,
        role: rawRole,
        departmentId: rawDepartmentId,
        labId: rawLabId,
      });
      await validateAnnouncementTargets(tx, { audience, ...targets });

      const publishedAt =
        input.publishedAt !== undefined
          ? new Date(input.publishedAt)
          : before.publishedAt;
      const expiresAt =
        input.expiresAt !== undefined
          ? input.expiresAt
            ? new Date(input.expiresAt)
            : null
          : before.expiresAt;
      if (expiresAt && expiresAt <= publishedAt) {
        validationIssue("expiresAt", "Expiry must be after the publish time");
      }

      const announcement = await tx.announcement.update({
        where: { id },
        data: {
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.body !== undefined ? { body: input.body } : {}),
          audience,
          ...targets,
          ...(input.priority !== undefined ? { priority: input.priority } : {}),
          publishedAt,
          expiresAt,
        },
        include: announcementInclude,
      });
      await auditAdminAction(
        context,
        {
          action: "ANNOUNCEMENT_UPDATED",
          entityType: "Announcement",
          entityId: id,
          metadata: jsonSafe({ before, after: announcement }),
        },
        tx,
      );
      await fanOutAnnouncement(id, { client: tx });
      return announcement;
    });
  } catch (error) {
    rethrowPrismaError(error, "The announcement could not be updated.");
  }
}

export async function deleteAnnouncement(
  id: string,
  context: AdminServiceContext,
) {
  try {
    return await prisma.$transaction(async (tx) => {
      const before = await tx.announcement.findUnique({ where: { id } });
      if (!before) throw new NotFoundError("Announcement not found.");
      await tx.announcement.delete({ where: { id } });
      await auditAdminAction(
        context,
        {
          action: "ANNOUNCEMENT_DELETED",
          entityType: "Announcement",
          entityId: id,
          metadata: jsonSafe({ before }),
        },
        tx,
      );
      return { id };
    });
  } catch (error) {
    rethrowPrismaError(error, "The announcement could not be deleted.");
  }
}

// ---------------------------------------------------------------------------
// System settings
// ---------------------------------------------------------------------------

const SETTING_KEYS = ["college.name", "college.timezone", "college.academicSession"] as const;

export async function getSystemSettings() {
  const [settings, sessions, activeSession] = await Promise.all([
    prisma.systemSetting.findMany({
      where: { key: { in: [...SETTING_KEYS] } },
      include: { updatedBy: { select: { name: true, email: true } } },
    }),
    prisma.academicSession.findMany({
      orderBy: { startDate: "desc" },
      select: { id: true, name: true, startDate: true, endDate: true, isActive: true },
    }),
    prisma.academicSession.findFirst({ where: { isActive: true } }),
  ]);

  const byKey = new Map(settings.map((setting) => [setting.key, setting]));
  const updatedAt = settings.reduce<Date | null>((latest, setting) => {
    if (!setting.updatedAt) return latest;
    return !latest || setting.updatedAt > latest ? setting.updatedAt : latest;
  }, null);
  const updatedBy = settings.find((setting) => setting.updatedBy)?.updatedBy ?? null;

  return {
    collegeName:
      typeof byKey.get("college.name")?.value === "string"
        ? (byKey.get("college.name")?.value as string)
        : "",
    timezone:
      typeof byKey.get("college.timezone")?.value === "string"
        ? (byKey.get("college.timezone")?.value as string)
        : "",
    activeSessionId: activeSession?.id ?? "",
    activeSessionName: activeSession?.name ?? null,
    sessions,
    updatedAt,
    updatedBy,
  };
}

function isValidTimezone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

export async function updateSystemSettings(
  input: SettingsUpdateInput,
  context: AdminServiceContext,
) {
  if (!isValidTimezone(input.timezone)) {
    throw new ValidationError("Validation failed.", [
      {
        path: "timezone",
        message: "Enter a valid IANA timezone, for example Asia/Kolkata",
      },
    ]);
  }
  try {
    const result = await prisma.$transaction(async (tx) => {
      const targetSession = await tx.academicSession.findUnique({
        where: { id: input.activeSessionId },
      });
      if (!targetSession) throw new NotFoundError("Academic session not found.");

      const before = await tx.systemSetting.findMany({
        where: { key: { in: [...SETTING_KEYS] } },
      });

      await tx.academicSession.updateMany({
        where: { isActive: true, id: { not: targetSession.id } },
        data: { isActive: false },
      });
      await tx.academicSession.update({
        where: { id: targetSession.id },
        data: { isActive: true },
      });

      const values: Array<{ key: string; value: string; description: string }> = [
        {
          key: "college.name",
          value: input.collegeName,
          description: "Display name shown across the platform.",
        },
        {
          key: "college.timezone",
          value: input.timezone,
          description: "Default timezone for dates, deadlines, and reports.",
        },
        {
          key: "college.academicSession",
          value: targetSession.name,
          description: "Current active academic session name.",
        },
      ];

      for (const setting of values) {
        await tx.systemSetting.upsert({
          where: { key: setting.key },
          update: {
            value: setting.value,
            description: setting.description,
            updatedById: context.actorId,
          },
          create: {
            key: setting.key,
            value: setting.value,
            description: setting.description,
            updatedById: context.actorId,
          },
        });
      }

      await auditAdminAction(
        context,
        {
          action: "SYSTEM_SETTINGS_UPDATED",
          entityType: "SystemSetting",
          entityId: targetSession.id,
          metadata: jsonSafe({
            before: before.map((setting) => ({
              key: setting.key,
              value: setting.value,
            })),
            after: values.map((setting) => ({
              key: setting.key,
              value: setting.value,
            })),
          }),
        },
        tx,
      );

      return {
        collegeName: input.collegeName,
        timezone: input.timezone,
        activeSessionId: targetSession.id,
        activeSessionName: targetSession.name,
      };
    });
    await markLeaderboardDirty();
    return result;
  } catch (error) {
    rethrowPrismaError(error, "The settings could not be saved.");
  }
}

// ---------------------------------------------------------------------------
// Audit logs
// ---------------------------------------------------------------------------

export async function listAuditLogs(query: AuditLogListQuery) {
  const where: Prisma.AuditLogWhereInput = {};
  if (query.action) where.action = { contains: query.action, mode: "insensitive" };
  if (query.entityType) {
    where.entityType = { contains: query.entityType, mode: "insensitive" };
  }
  if (query.actorId) where.actorId = query.actorId;
  if (query.from || query.to) {
    const createdAt: Prisma.DateTimeFilter = {};
    if (query.from) createdAt.gte = dateOnly(query.from);
    if (query.to) {
      const end = dateOnly(query.to);
      end.setUTCDate(end.getUTCDate() + 1);
      createdAt.lt = end;
    }
    where.createdAt = createdAt;
  }
  if (query.q) {
    const pattern = `%${query.q.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;
    const metadataMatches = await prisma.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "AuditLog"
      WHERE "metadata" IS NOT NULL AND "metadata"::text ILIKE ${pattern}
      LIMIT 1000
    `;
    where.OR = [
      { action: { contains: query.q, mode: "insensitive" } },
      { entityType: { contains: query.q, mode: "insensitive" } },
      { entityId: { contains: query.q, mode: "insensitive" } },
      { actor: { name: { contains: query.q, mode: "insensitive" } } },
      { actor: { email: { contains: query.q, mode: "insensitive" } } },
      ...(metadataMatches.length > 0
        ? [{ id: { in: metadataMatches.map((row) => row.id) } }]
        : []),
    ];
  }

  const [items, total] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      include: {
        actor: { select: { id: true, name: true, email: true, role: true } },
      },
    }),
    prisma.auditLog.count({ where }),
  ]);
  return { items, meta: pageMeta(query.page, query.pageSize, total) };
}

export async function getAuditFilterOptions() {
  const [actions, entityTypes, actors] = await Promise.all([
    prisma.auditLog.findMany({
      distinct: ["action"],
      orderBy: { action: "asc" },
      select: { action: true },
    }),
    prisma.auditLog.findMany({
      distinct: ["entityType"],
      orderBy: { entityType: "asc" },
      select: { entityType: true },
    }),
    prisma.user.findMany({
      where: { role: "SUPER_ADMIN", deletedAt: null },
      orderBy: { name: "asc" },
      select: { id: true, name: true, email: true },
    }),
  ]);
  return {
    actions: actions.map((row) => row.action),
    entityTypes: entityTypes.map((row) => row.entityType),
    actors,
  };
}
