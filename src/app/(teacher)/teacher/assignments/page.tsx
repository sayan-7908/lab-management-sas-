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
import { NoActiveLabNotice } from "@/components/teaching/teacher-no-lab";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { formatDateTime } from "@/lib/format";
import { parseQueryParams } from "@/lib/query";
import { assignmentListQuerySchema } from "@/lib/validations/teaching";
import { requireRole } from "@/server/auth/session";
import { resolveTeacherLabScope } from "@/server/services/teaching/shared";
import { listTeacherAssignments } from "@/server/services/teaching/assignments";

export const metadata: Metadata = {
  title: "Assignments",
};

export default async function TeacherAssignmentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireRole("TEACHER");
  const query = parseQueryParams(assignmentListQuerySchema, await searchParams);
  const scope = await resolveTeacherLabScope(user.id);

  if (!scope) {
    return (
      <>
        <PageHeader
          title="Assignments"
          description="Create, organize, and publish coding assignments for your selected lab."
        />
        <NoActiveLabNotice />
      </>
    );
  }

  const result = await listTeacherAssignments(user.id, query);
  const filters = { q: query.q, status: query.status };
  const labActive = scope.lab.status === "ACTIVE";

  return (
    <>
      <PageHeader
        title="Assignments"
        description={`Draft, publish, and track coding assignments for ${scope.lab.name} (${scope.lab.code}).`}
        actions={
          labActive ? (
            <Button asChild>
              <Link href="/teacher/assignments/new">
                <Plus className="size-4" />
                New assignment
              </Link>
            </Button>
          ) : (
            <Badge variant="outline" className="font-mono">
              {scope.lab.code}
            </Badge>
          )
        }
      />

      <div className="space-y-6">
        {!labActive && (
          <Alert variant="warning">
            <AlertDescription>
              {scope.lab.name} is {scope.lab.status.toLowerCase()}. Assignments
              are read-only until the lab is active.
            </AlertDescription>
          </Alert>
        )}

        <FilterBar basePath="/teacher/assignments">
          <FilterField label="Search" className="min-w-48 flex-[2]">
            <Input
              type="search"
              name="q"
              defaultValue={query.q ?? ""}
              placeholder="Title or description"
            />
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
              query.q || query.status
                ? "No assignment matches the current filters. Try clearing them."
                : "Create a draft assignment, attach questions from your question bank, and publish it when ready."
            }
            action={
              labActive ? (
                <Button asChild size="sm">
                  <Link href="/teacher/assignments/new">Create assignment</Link>
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            <TableShell>
              <TableHead
                columns={[
                  "Assignment",
                  "Status",
                  "Timeline",
                  "Questions",
                  "Targeting",
                  "Updated",
                  "Actions",
                ]}
              />
              <tbody className="divide-y">
                {result.items.map((assignment) => (
                  <tr key={assignment.id} className="align-top">
                    <td className="px-4 py-3">
                      <Link
                        href={`/teacher/assignments/${assignment.id}`}
                        className="text-sm font-medium text-foreground hover:underline"
                      >
                        {assignment.title}
                      </Link>
                      <p className="mt-1 line-clamp-2 max-w-sm text-xs text-muted-foreground">
                        {assignment.description}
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
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {formatDateTime(assignment.updatedAt)}
                    </td>
                    <td className="px-4 py-3">
                      <Button asChild size="sm" variant="outline">
                        <Link href={`/teacher/assignments/${assignment.id}`}>
                          Open
                        </Link>
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </TableShell>
            <Pagination
              basePath="/teacher/assignments"
              meta={result.meta}
              filters={filters}
            />
          </>
        )}
      </div>
    </>
  );
}
