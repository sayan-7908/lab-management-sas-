import type { Metadata } from "next";
import Link from "next/link";
import { GraduationCap } from "lucide-react";
import { ExportCsvButton } from "@/components/admin/export-csv-button";
import {
  FilterBar,
  FilterField,
  Pagination,
  TableHead,
  TableShell,
} from "@/components/admin/list-controls";
import { TeacherCreateForm } from "@/components/admin/people-forms";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { formatDateTime } from "@/lib/format";
import { parseQueryParams, toQueryString } from "@/lib/query";
import { peopleListQuerySchema } from "@/lib/validations/admin";
import { requireRole } from "@/server/auth/session";
import { listTeachers } from "@/server/services/admin/people";
import { getReferenceOptions, listDepartments } from "@/server/services/admin/reference-data";

export const metadata: Metadata = {
  title: "Teachers",
};

export default async function AdminTeachersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireRole("SUPER_ADMIN");
  const query = parseQueryParams(peopleListQuerySchema, await searchParams);
  const [result, options, departments] = await Promise.all([
    listTeachers(query),
    getReferenceOptions(),
    listDepartments(),
  ]);

  const filters = {
    q: query.q,
    status: query.status,
    departmentId: query.departmentId,
  };
  const exportHref = `/api/v1/admin/teachers/export${toQueryString(filters)}`;

  return (
    <>
      <PageHeader
        title="Teachers"
        description="Manage teacher accounts, department profiles, and active lab responsibilities."
        actions={<ExportCsvButton href={exportHref} label="Export teachers" />}
      />

      <FilterBar basePath="/admin/teachers">
        <FilterField label="Search" className="min-w-48 flex-[2]">
          <Input
            type="search"
            name="q"
            defaultValue={query.q ?? ""}
            placeholder="Name, email, teacher ID"
          />
        </FilterField>
        <FilterField label="Status">
          <Select name="status" defaultValue={query.status ?? ""}>
            <option value="">All statuses</option>
            <option value="ACTIVE">Active</option>
            <option value="INACTIVE">Inactive</option>
            <option value="SUSPENDED">Suspended</option>
          </Select>
        </FilterField>
        <FilterField label="Department">
          <Select name="departmentId" defaultValue={query.departmentId ?? ""}>
            <option value="">All departments</option>
            {departments.map((department) => (
              <option key={department.id} value={department.id}>
                {department.code} — {department.name}
              </option>
            ))}
          </Select>
        </FilterField>
      </FilterBar>

      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-4">
          {result.items.length === 0 ? (
            <EmptyState
              icon={GraduationCap}
              title="No teachers found"
              description={
                query.q || query.status || query.departmentId
                  ? "No teacher matches the current filters. Try clearing them."
                  : "Create the first teacher account using the form."
              }
            />
          ) : (
            <>
              <TableShell>
                <TableHead
                  columns={[
                    "Teacher",
                    "Department",
                    "Designation",
                    "Active labs",
                    "Status",
                    "Actions",
                  ]}
                />
                <tbody className="divide-y">
                  {result.items.map((teacher) => {
                    const labs = teacher.labAssignments.map(
                      (assignment) => assignment.lab,
                    );
                    return (
                      <tr key={teacher.id} className="align-top">
                        <td className="px-4 py-3">
                          <Link
                            href={`/admin/teachers/${teacher.id}`}
                            className="font-medium text-foreground hover:underline"
                          >
                            {teacher.user.name}
                          </Link>
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {teacher.user.email}
                          </p>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <Badge variant="outline" className="font-mono">
                              {teacher.teacherId}
                            </Badge>
                            <span className="text-[11px] text-muted-foreground">
                              Last sign-in {formatDateTime(teacher.user.lastLoginAt)}
                            </span>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-foreground">
                          {teacher.department.code}
                          <p className="mt-0.5">{teacher.department.name}</p>
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-foreground">
                          {teacher.designation ?? "—"}
                        </td>
                        <td className="px-4 py-3 text-xs">
                          {labs.length > 0 ? (
                            <div className="space-y-2">
                              {labs.map((lab) => (
                                <Link
                                  key={lab.id}
                                  href={`/admin/labs/${lab.id}`}
                                  className="block font-medium text-foreground hover:underline"
                                >
                                  {lab.name}
                                  <span className="mt-0.5 block font-mono text-[11px] text-muted-foreground">
                                    {lab.code}
                                  </span>
                                </Link>
                              ))}
                            </div>
                          ) : (
                            <span className="text-muted-foreground">
                              No active lab
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge status={teacher.user.status} />
                        </td>
                        <td className="px-4 py-3">
                          <Button asChild size="sm" variant="outline">
                            <Link href={`/admin/teachers/${teacher.id}`}>
                              View profile
                            </Link>
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </TableShell>
              <Pagination
                basePath="/admin/teachers"
                meta={result.meta}
                filters={filters}
              />
            </>
          )}
        </div>

        <TeacherCreateForm departments={options.departments} />
      </div>
    </>
  );
}
