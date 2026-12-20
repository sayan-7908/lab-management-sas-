import type { Metadata } from "next";
import Link from "next/link";
import { ClipboardList, Plus } from "lucide-react";
import {
  FilterBar,
  FilterField,
  Pagination,
  TableHead,
  TableShell,
} from "@/components/admin/list-controls";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { formatDateTime } from "@/lib/format";
import { parseQueryParams } from "@/lib/query";
import { assignmentListQuerySchema } from "@/lib/validations/teaching";
import { requireRole } from "@/server/auth/session";
import { listAdminAssignments } from "@/server/services/teaching/assignments";
import { getAdminAssignmentFilterOptions } from "@/server/services/teaching/workspace";

export const metadata: Metadata = {
  title: "Assignments",
};

export default async function AdminAssignmentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireRole("SUPER_ADMIN");
  const query = parseQueryParams(assignmentListQuerySchema, await searchParams);
  const [result, options] = await Promise.all([
    listAdminAssignments(query),
    getAdminAssignmentFilterOptions(),
  ]);
  const filters = {
    q: query.q,
    status: query.status,
    labId: query.labId,
  };

  return (
    <>
      <PageHeader
        title="Assignments"
        description="Monitor assignments across all labs and apply audited super-admin overrides when locked content must change."
        actions={
          <Button asChild>
            <Link href="/admin/assignments/new">
              <Plus className="size-4" />
              New assignment
            </Link>
          </Button>
        }
      />

      <div className="space-y-6">
        <FilterBar basePath="/admin/assignments">
          <FilterField label="Search" className="min-w-48 flex-[2]">
            <Input
              type="search"
              name="q"
              defaultValue={query.q ?? ""}
              placeholder="Title or description"
            />
          </FilterField>
          <FilterField label="Lab">
            <Select name="labId" defaultValue={query.labId ?? ""}>
              <option value="">All labs</option>
              {options.labs.map((lab) => (
                <option key={lab.id} value={lab.id}>
                  {lab.code} — {lab.name}
                  {lab.status === "ACTIVE"
                    ? ""
                    : ` (${lab.status.toLowerCase()})`}
                </option>
              ))}
            </Select>
          </FilterField>
          <FilterField label="Status">
            <Select name="status" defaultValue={query.status ?? ""}>
              <option value="">All statuses</option>
              <option value="DRAFT">Draft</option>
              <option value="PUBLISHED">Published</option>
              <option value="ARCHIVED">Archived</option>
            </Select>
          </FilterField>
        </FilterBar>

        {result.items.length === 0 ? (
          <EmptyState
            icon={ClipboardList}
            title="No assignments found"
            description={
              query.q || query.status || query.labId
                ? "No assignment matches the current filters. Try clearing them."
                : "Create the first assignment for an active lab."
            }
            action={
              <Button asChild size="sm">
                <Link href="/admin/assignments/new">Create assignment</Link>
              </Button>
            }
          />
        ) : (
          <>
            <TableShell>
              <TableHead
                columns={[
                  "Assignment",
                  "Lab",
                  "Status",
                  "Timeline",
                  "Questions",
                  "Targeting",
                  "Actions",
                ]}
              />
              <tbody className="divide-y">
                {result.items.map((assignment) => (
                  <tr key={assignment.id} className="align-top">
                    <td className="px-4 py-3">
                      <Link
                        href={`/admin/assignments/${assignment.id}`}
                        className="text-sm font-medium text-foreground hover:underline"
                      >
                        {assignment.title}
                      </Link>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        Created by {assignment.createdBy.name}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant="outline" className="font-mono">
                        {assignment.lab.code}
                      </Badge>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {assignment.lab.name}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={assignment.status} />
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      <p>Start: {formatDateTime(assignment.startAt)}</p>
                      <p className="mt-0.5 font-medium text-foreground">
                        Due: {formatDateTime(assignment.dueAt)}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {assignment.questionCount} question
                      {assignment.questionCount === 1 ? "" : "s"}
                      <p className="mt-0.5">{assignment.totalPoints} points</p>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {assignment.batchCount === 0
                        ? "Whole lab"
                        : assignment.batches
                            .map((entry) => entry.batch.code)
                            .join(", ")}
                    </td>
                    <td className="px-4 py-3">
                      <Button asChild size="sm" variant="outline">
                        <Link href={`/admin/assignments/${assignment.id}`}>
                          Open
                        </Link>
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </TableShell>
            <Pagination
              basePath="/admin/assignments"
              meta={result.meta}
              filters={filters}
            />
          </>
        )}
      </div>
    </>
  );
}
