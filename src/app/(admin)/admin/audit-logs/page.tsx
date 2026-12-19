import type { Metadata } from "next";
import { ScrollText } from "lucide-react";
import {
  FilterBar,
  FilterField,
  Pagination,
  TableHead,
  TableShell,
} from "@/components/admin/list-controls";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import {
  formatAuditAction,
  formatDateTime,
  formatRoleLabel,
} from "@/lib/format";
import { parseQueryParams } from "@/lib/query";
import { auditLogListQuerySchema } from "@/lib/validations/admin";
import { requireRole } from "@/server/auth/session";
import {
  getAuditFilterOptions,
  listAuditLogs,
} from "@/server/services/admin/engagement";

export const metadata: Metadata = {
  title: "Audit logs",
};

function metadataSummary(metadata: unknown): string {
  if (metadata === null || metadata === undefined) return "";
  try {
    const text =
      typeof metadata === "string" ? metadata : JSON.stringify(metadata);
    return text.length > 400 ? `${text.slice(0, 400)}…` : text;
  } catch {
    return String(metadata);
  }
}

export default async function AdminAuditLogsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireRole("SUPER_ADMIN");
  const query = parseQueryParams(auditLogListQuerySchema, await searchParams);
  const [result, options] = await Promise.all([
    listAuditLogs(query),
    getAuditFilterOptions(),
  ]);

  const filters = {
    q: query.q,
    action: query.action,
    entityType: query.entityType,
    actorId: query.actorId,
    from: query.from,
    to: query.to,
  };
  const hasFilters = Object.values(filters).some(Boolean);

  return (
    <>
      <PageHeader
        title="Audit logs"
        description="Read-only history of authentication, account, academic setup, lab, announcement, and settings changes."
      />

      <FilterBar basePath="/admin/audit-logs">
        <FilterField label="Search" className="min-w-48 flex-[2]">
          <Input
            type="search"
            name="q"
            defaultValue={query.q ?? ""}
            placeholder="Action, entity, actor, or metadata text"
          />
        </FilterField>
        <FilterField label="Action">
          <Select name="action" defaultValue={query.action ?? ""}>
            <option value="">All actions</option>
            {options.actions.map((action) => (
              <option key={action} value={action}>
                {formatAuditAction(action)}
              </option>
            ))}
          </Select>
        </FilterField>
        <FilterField label="Entity">
          <Select name="entityType" defaultValue={query.entityType ?? ""}>
            <option value="">All entities</option>
            {options.entityTypes.map((entityType) => (
              <option key={entityType} value={entityType}>
                {entityType}
              </option>
            ))}
          </Select>
        </FilterField>
        <FilterField label="Actor">
          <Select name="actorId" defaultValue={query.actorId ?? ""}>
            <option value="">All actors</option>
            {options.actors.map((actor) => (
              <option key={actor.id} value={actor.id}>
                {actor.name} ({actor.email})
              </option>
            ))}
          </Select>
        </FilterField>
        <FilterField label="From">
          <Input type="date" name="from" defaultValue={query.from ?? ""} />
        </FilterField>
        <FilterField label="To">
          <Input type="date" name="to" defaultValue={query.to ?? ""} />
        </FilterField>
      </FilterBar>

      <div className="mt-6 space-y-4">
        {result.items.length === 0 ? (
          <EmptyState
            icon={ScrollText}
            title="No audit entries found"
            description={
              hasFilters
                ? "No audit entry matches the current filters. Try widening the date range or clearing filters."
                : "Administrative and security events will appear here as they occur."
            }
          />
        ) : (
          <>
            <TableShell>
              <TableHead
                columns={[
                  "Time",
                  "Actor",
                  "Action",
                  "Entity",
                  "Details",
                  "Context",
                ]}
              />
              <tbody className="divide-y">
                {result.items.map((entry) => {
                  const summary = metadataSummary(entry.metadata);
                  return (
                    <tr key={entry.id} className="align-top">
                      <td className="px-4 py-3 text-xs whitespace-nowrap text-muted-foreground">
                        {formatDateTime(entry.createdAt)}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {entry.actor ? (
                          <>
                            <p className="font-medium text-foreground">
                              {entry.actor.name}
                            </p>
                            <p className="mt-0.5 text-muted-foreground">
                              {entry.actor.email}
                            </p>
                          </>
                        ) : (
                          <span className="text-muted-foreground">
                            System / unknown
                          </span>
                        )}
                        {(entry.actor?.role ?? entry.actorRole) && (
                          <Badge variant="outline" className="mt-1">
                            {formatRoleLabel(
                              (entry.actor?.role ?? entry.actorRole)!,
                            )}
                          </Badge>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <p className="text-sm font-medium text-foreground">
                          {formatAuditAction(entry.action)}
                        </p>
                        <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                          {entry.action}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <Badge variant="muted">{entry.entityType}</Badge>
                        {entry.entityId && (
                          <p className="mt-1 font-mono text-[11px] break-all text-muted-foreground">
                            {entry.entityId}
                          </p>
                        )}
                      </td>
                      <td className="max-w-sm px-4 py-3 text-xs text-muted-foreground">
                        {summary ? (
                          <details>
                            <summary className="cursor-pointer text-foreground">
                              View metadata
                            </summary>
                            <pre className="mt-2 max-h-56 overflow-auto rounded-md border bg-muted/40 p-2 font-mono text-[11px] whitespace-pre-wrap break-all">
                              {summary}
                            </pre>
                          </details>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="px-4 py-3 text-[11px] text-muted-foreground">
                        {entry.ipAddress && <p>IP {entry.ipAddress}</p>}
                        {entry.requestId && (
                          <p className="mt-0.5 font-mono break-all">
                            Req {entry.requestId}
                          </p>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </TableShell>
            <Pagination
              basePath="/admin/audit-logs"
              meta={result.meta}
              filters={filters}
            />
          </>
        )}
      </div>
    </>
  );
}
