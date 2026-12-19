import type { Metadata } from "next";
import Link from "next/link";
import { FlaskConical } from "lucide-react";
import { ExportCsvButton } from "@/components/admin/export-csv-button";
import { LabCreateForm } from "@/components/admin/lab-forms";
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
import { parseQueryParams, toQueryString } from "@/lib/query";
import { labListQuerySchema } from "@/lib/validations/admin";
import { requireRole } from "@/server/auth/session";
import { listLabs } from "@/server/services/admin/labs";
import { listTeacherOptions } from "@/server/services/admin/people";

export const metadata: Metadata = {
  title: "Labs",
};

export default async function AdminLabsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireRole("SUPER_ADMIN");
  const query = parseQueryParams(labListQuerySchema, await searchParams);
  const [result, teachers] = await Promise.all([
    listLabs(query),
    listTeacherOptions(),
  ]);

  const filters = { q: query.q, status: query.status };
  const exportHref = `/api/v1/admin/labs/export${toQueryString(filters)}`;

  return (
    <>
      <PageHeader
        title="Labs"
        description="Manage lab spaces, one active responsible teacher per lab, batch assignment, enrollments, and weekly schedules."
        actions={<ExportCsvButton href={exportHref} label="Export labs" />}
      />

      <FilterBar basePath="/admin/labs">
        <FilterField label="Search" className="min-w-48 flex-[2]">
          <Input
            type="search"
            name="q"
            defaultValue={query.q ?? ""}
            placeholder="Code, name, or room number"
          />
        </FilterField>
        <FilterField label="Status">
          <Select name="status" defaultValue={query.status ?? ""}>
            <option value="">All statuses</option>
            <option value="ACTIVE">Active</option>
            <option value="DRAFT">Draft</option>
            <option value="ARCHIVED">Archived</option>
          </Select>
        </FilterField>
      </FilterBar>

      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-4">
          {result.items.length === 0 ? (
            <EmptyState
              icon={FlaskConical}
              title="No labs found"
              description={
                query.q || query.status
                  ? "No lab matches the current filters. Try clearing them."
                  : "Create the first lab using the form. A draft lab can be prepared before assigning a teacher."
              }
            />
          ) : (
            <>
              <TableShell>
                <TableHead
                  columns={[
                    "Lab",
                    "Status",
                    "Responsible teacher",
                    "Capacity",
                    "Activity",
                    "Actions",
                  ]}
                />
                <tbody className="divide-y">
                  {result.items.map((lab) => {
                    const assignment = lab.teacherAssignments[0];
                    return (
                      <tr key={lab.id} className="align-top">
                        <td className="px-4 py-3">
                          <Link
                            href={`/admin/labs/${lab.id}`}
                            className="font-medium text-foreground hover:underline"
                          >
                            {lab.name}
                          </Link>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <Badge variant="outline" className="font-mono">
                              {lab.code}
                            </Badge>
                            <span className="text-xs text-muted-foreground">
                              Room {lab.roomNumber}
                            </span>
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge status={lab.status} />
                        </td>
                        <td className="px-4 py-3 text-xs">
                          {assignment ? (
                            <Link
                              href={`/admin/teachers/${assignment.teacher.id}`}
                              className="text-foreground hover:underline"
                            >
                              {assignment.teacher.user.name}
                              <span className="mt-0.5 block font-mono text-[11px] text-muted-foreground">
                                {assignment.teacher.teacherId}
                              </span>
                            </Link>
                          ) : (
                            <span className="text-muted-foreground">
                              Unassigned
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-foreground">
                          <span className="font-medium text-foreground">
                            {lab._count.enrollments}
                          </span>{" "}
                          / {lab.capacity} seats
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-foreground">
                          {lab._count.batches} batch
                          {lab._count.batches === 1 ? "" : "es"} ·{" "}
                          {lab._count.schedules} active slot
                          {lab._count.schedules === 1 ? "" : "s"}
                        </td>
                        <td className="px-4 py-3">
                          <Button asChild size="sm" variant="outline">
                            <Link href={`/admin/labs/${lab.id}`}>
                              Manage lab
                            </Link>
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </TableShell>
              <Pagination
                basePath="/admin/labs"
                meta={result.meta}
                filters={filters}
              />
            </>
          )}
        </div>

        <LabCreateForm teachers={teachers} />
      </div>
    </>
  );
}
