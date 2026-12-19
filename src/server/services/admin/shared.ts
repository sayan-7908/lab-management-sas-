import { randomInt } from "node:crypto";
import { Prisma, type Role } from "@prisma/client";
import { ConflictError, NotFoundError } from "@/server/api/errors";
import { writeAuditLog } from "@/server/audit/audit";
import { prisma } from "@/server/db/prisma";

export interface AdminServiceContext {
  actorId: string;
  actorRole?: Role;
  ipAddress?: string | null;
  userAgent?: string | null;
  requestId?: string | null;
}

type AdminDbClient = typeof prisma | Prisma.TransactionClient;

export interface PageMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export function pageMeta(page: number, pageSize: number, total: number): PageMeta {
  return {
    page,
    pageSize,
    total,
    totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
  };
}

export async function auditAdminAction(
  context: AdminServiceContext,
  input: {
    action: string;
    entityType: string;
    entityId?: string | null;
    metadata?: Prisma.InputJsonValue;
  },
  client: AdminDbClient = prisma,
) {
  return writeAuditLog(
    {
      actorId: context.actorId,
      actorRole: context.actorRole ?? "SUPER_ADMIN",
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      metadata: input.metadata,
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
      requestId: context.requestId ?? null,
    },
    client,
  );
}

export function dateOnly(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

export function dateTime(value: string | Date): Date {
  return value instanceof Date ? value : new Date(value);
}

export function isoOrNull(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null;
}

export async function requireActiveAcademicSession(
  client: AdminDbClient = prisma,
) {
  const session = await client.academicSession.findFirst({
    where: { isActive: true },
  });
  if (!session) {
    throw new ConflictError(
      "No active academic session is configured. Activate a session first.",
      "NO_ACTIVE_SESSION",
    );
  }
  return session;
}

export function rethrowPrismaError(error: unknown, message?: string): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") {
      throw new ConflictError(
        message ?? "A record with the same unique value already exists.",
        "DUPLICATE_RECORD",
      );
    }
    if (error.code === "P2025") {
      throw new NotFoundError();
    }
    if (error.code === "P2003") {
      throw new ConflictError(
        "This record is still referenced by other data and cannot be removed.",
        "RECORD_IN_USE",
      );
    }
    if (error.code === "P2034") {
      throw new ConflictError(
        "Another change conflicted with this request. Please try again.",
        "WRITE_CONFLICT",
      );
    }
  }
  throw error;
}

const PASSWORD_UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const PASSWORD_LOWER = "abcdefghijkmnopqrstuvwxyz";
const PASSWORD_DIGITS = "23456789";
const PASSWORD_SYMBOLS = "!@#$%^&*-_=+?";

function pick(source: string): string {
  return source[randomInt(source.length)] ?? "";
}

function shuffle(values: string[]): string[] {
  for (let index = values.length - 1; index > 0; index -= 1) {
    const swapIndex = randomInt(index + 1);
    const current = values[index];
    const other = values[swapIndex];
    if (current !== undefined && other !== undefined) {
      values[index] = other;
      values[swapIndex] = current;
    }
  }
  return values;
}

/**
 * Generates a one-time password that satisfies the application password policy.
 * The caller must return it once and never persist it in plaintext.
 */
export function generateTemporaryPassword(): string {
  const characters = [
    pick(PASSWORD_UPPER),
    pick(PASSWORD_LOWER),
    pick(PASSWORD_DIGITS),
    pick(PASSWORD_SYMBOLS),
  ];
  const all = PASSWORD_UPPER + PASSWORD_LOWER + PASSWORD_DIGITS + PASSWORD_SYMBOLS;
  for (let index = 0; index < 12; index += 1) {
    characters.push(pick(all));
  }
  return shuffle(characters).join("");
}

export function formatStudentId(admissionYear: number, sequence: number): string {
  return `STU-${admissionYear}-${String(sequence).padStart(4, "0")}`;
}

export function formatTeacherId(sequence: number): string {
  return `TCH-${String(sequence).padStart(4, "0")}`;
}

export function isUniqueConstraintError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

export function jsonSafe<T>(value: T): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

export function activeLabAssignmentSelect() {
  return {
    where: { unassignedAt: null },
    orderBy: { assignedAt: "desc" as const },
    take: 1,
    select: {
      id: true,
      assignedAt: true,
      assignedBy: { select: { id: true, name: true, email: true } },
      teacher: {
        select: {
          id: true,
          teacherId: true,
          designation: true,
          user: { select: { id: true, name: true, email: true, status: true } },
          department: { select: { id: true, code: true, name: true } },
        },
      },
    },
  };
}
