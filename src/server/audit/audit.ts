import type { Prisma, Role } from "@prisma/client";
import { prisma } from "@/server/db/prisma";

export interface AuditLogInput {
  actorId?: string | null;
  actorRole?: Role | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  metadata?: Prisma.InputJsonValue;
  ipAddress?: string | null;
  userAgent?: string | null;
  requestId?: string | null;
}

type AuditClient = typeof prisma | Prisma.TransactionClient;

/**
 * Writes an audit record using the supplied Prisma client/transaction.
 * Callers should pass the transaction client when the audited change and the
 * audit row must commit atomically.
 */
export async function writeAuditLog(
  input: AuditLogInput,
  client: AuditClient = prisma,
) {
  return client.auditLog.create({
    data: {
      actorId: input.actorId ?? null,
      actorRole: input.actorRole ?? null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      metadata: input.metadata,
      ipAddress: input.ipAddress ?? null,
      userAgent: input.userAgent ?? null,
      requestId: input.requestId ?? null,
    },
  });
}
