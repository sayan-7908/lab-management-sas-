import type { Metadata } from "next";
import Link from "next/link";
import { Users } from "lucide-react";
import { ExportCsvButton } from "@/components/admin/export-csv-button";
import {
  FilterBar,
  FilterField,
  Pagination,
  TableHead,
  TableShell,
} from "@/components/admin/list-controls";
import { StudentCreateForm } from "@/components/admin/people-forms";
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
import { listStudents } from "@/server/services/admin/people";
import { getReferenceOptions, listDepartments } from "@/server/services/admin/reference-data";

export const metadata: Metadata = {
  title: "Students",
};

export default async function AdminStudentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireRole("SUPER_ADMIN");
  const query = parseQueryParams(peopleListQuerySchema, await searchParams);
  const [result, options, departments] = await Promise.all([
    listStudents(query),
    getReferenceOptions(),
    listDepartments(),
  ]);

  const filters = {
    q: query.q,
    status: query.status,
    departmentId: query.departmentId,
    semesterId: query.semesterId,
    batchId: query.batchId,
  };
  const exportHref = `/api/v1/admin/students/export${toQueryString(filters)}`;

  return (
    <>
      <PageHeader
        title="Students"
        description="Create and maintain student accounts, academic placement, and lab enrollments."
        actions={<ExportCsvButton href={exportHref} label="Export students" />}
      />

      <FilterBar basePath="/admin/students">
        <FilterField label="Search" className="min-w-48 flex-[2]">
          <Input
            type="search"
            name="q"
            defaultValue={query.q ?? ""}
            placeholder="Name, email, ID, roll number"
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
        <FilterField label="Semester">
          <Select name="semesterId" defaultValue={query.semesterId ?? ""}>
            <option value="">All semesters</option>
            {options.semesters.map((semester) => (
              <option key={semester.id} value={semester.id}>
                {semester.label}
              </option>
            ))}
          </Select>
        </FilterField>
        <FilterField label="Batch">
          <Select name="batchId" defaultValue={query.batchId ?? ""}>
            <option value="">All batches</option>
            {options.batches.map((batch) => (
              <option key={batch.id} value={batch.id}>
                {batch.code} — {batch.name}
              </option>
            ))}
          </Select>
        </FilterField>
      </FilterBar>

      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-4">
          {result.items.length === 0 ? (
            <EmptyState
              icon={Users}
              title="No students found"
              description={
                query.q ||
                query.status ||
                query.departmentId ||
                query.semesterId ||
                query.batchId
                  ? "No student matches the current filters. Try clearing them."
                  : "Create the first student account using the form."
              }
            />
          ) : (
            <>
              <TableShell>
                <TableHead
                  columns={[
                    "Student",
                    "Department",
                    "Semester / Batch",
                    "Status",
                    "Last sign-in",
                    "Actions",
                  ]}
                />
                <tbody className="divide-y">
                  {result.items.map((student) => (
                    <tr key={student.id} className="align-top">
                      <td className="px-4 py-3">
                        <Link
                          href={`/admin/students/${student.id}`}
                          className="font-medium text-foreground hover:underline"
                        >
                          {student.user.name}
                        </Link>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {student.user.email}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <Badge variant="outline" className="font-mono">
                            {student.studentId}
                          </Badge>
                          {student.rollNumber && (
                            <span className="text-xs text-muted-foreground">
                              Roll {student.rollNumber}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">
                        {student.department.code}
                        <p className="mt-0.5">{student.department.name}</p>
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">
                        {student.currentSemester.label}
                        <p className="mt-0.5">
                          {student.batch ? student.batch.code : "No batch"}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={student.user.status} />
                        {student.user.mustChangePassword && (
                          <p className="mt-1 text-[11px] text-muted-foreground">
                            Password reset pending
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">
                        {formatDateTime(student.user.lastLoginAt)}
                      </td>
                      <td className="px-4 py-3">
                        <Button asChild size="sm" variant="outline">
                          <Link href={`/admin/students/${student.id}`}>
                            View profile
                          </Link>
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </TableShell>
              <Pagination
                basePath="/admin/students"
                meta={result.meta}
                filters={filters}
              />
            </>
          )}
        </div>

        <StudentCreateForm
          departments={options.departments}
          semesters={options.semesters}
          batches={options.batches}
        />
      </div>
    </>
  );
}
