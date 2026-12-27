import type { Metadata } from "next";
import Link from "next/link";
import { Users } from "lucide-react";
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
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { formatDateTime } from "@/lib/format";
import { parseQueryParams } from "@/lib/query";
import { teacherRosterQuerySchema } from "@/lib/validations/teaching";
import { requireRole } from "@/server/auth/session";
import { isNoActiveLabError } from "@/server/services/teaching/shared";
import {
  getTeacherRosterFilterOptions,
  listTeacherLabRoster,
} from "@/server/services/teaching/workspace";

export const metadata: Metadata = {
  title: "Students",
};

export default async function TeacherStudentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireRole("TEACHER");
  const query = parseQueryParams(teacherRosterQuerySchema, await searchParams);

  let result:
    | Awaited<ReturnType<typeof listTeacherLabRoster>>
    | null = null;
  let options:
    | Awaited<ReturnType<typeof getTeacherRosterFilterOptions>>
    | null = null;
  try {
    [result, options] = await Promise.all([
      listTeacherLabRoster(user.id, query),
      getTeacherRosterFilterOptions(user.id),
    ]);
  } catch (error) {
    if (!isNoActiveLabError(error)) throw error;
  }

  if (!result || !options) {
    return (
      <>
        <PageHeader
          title="Students"
          description="Students enrolled in your selected lab."
        />
        <NoActiveLabNotice />
      </>
    );
  }

  const filters = {
    q: query.q,
    status: query.status,
    batchId: query.batchId,
  };

  return (
    <>
      <PageHeader
        title="Students"
        description={`Read-only roster of students enrolled in ${options.lab.name} (${options.lab.code}). Enrollments are managed by the Super Admin.`}
        actions={
          <Badge variant="outline" className="font-mono">
            {options.lab.code}
          </Badge>
        }
      />

      <div className="space-y-6">
        {options.lab.status !== "ACTIVE" && (
          <Alert variant="warning">
            <AlertDescription>
              This lab is {options.lab.status.toLowerCase()}. Roster access is
              read-only.
            </AlertDescription>
          </Alert>
        )}

        <FilterBar basePath="/teacher/students">
          <FilterField label="Search" className="min-w-48 flex-[2]">
            <Input
              type="search"
              name="q"
              defaultValue={query.q ?? ""}
              placeholder="Name, email, student ID, or roll number"
            />
          </FilterField>
          <FilterField label="Enrollment status">
            <Select name="status" defaultValue={query.status ?? ""}>
              <option value="">All statuses</option>
              <option value="ACTIVE">Active</option>
              <option value="DROPPED">Dropped</option>
              <option value="COMPLETED">Completed</option>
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

        {result.items.length === 0 ? (
          <EmptyState
            icon={Users}
            title="No students found"
            description={
              query.q || query.status || query.batchId
                ? "No enrolled student matches the current filters. Try clearing them."
                : "No students are enrolled in your selected lab yet. The Super Admin manages lab enrollments."
            }
          />
        ) : (
          <>
            <TableShell>
              <TableHead
                columns={[
                  "Student",
                  "Batch",
                  "Academic session",
                  "Enrollment",
                  "Source",
                  "Enrolled",
                ]}
              />
              <tbody className="divide-y">
                {result.items.map((enrollment) => (
                  <tr key={enrollment.id} className="align-top">
                    <td className="px-4 py-3">
                      <Link
                        href={`/teacher/students/${enrollment.student.id}`}
                        className="text-sm font-medium text-foreground hover:underline"
                      >
                        {enrollment.student.user.name}
                      </Link>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {enrollment.student.user.email}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <Badge variant="outline" className="font-mono">
                          {enrollment.student.studentId}
                        </Badge>
                        {enrollment.student.rollNumber && (
                          <span className="text-[11px] text-muted-foreground">
                            Roll {enrollment.student.rollNumber}
                          </span>
                        )}
                        <StatusBadge status={enrollment.student.user.status} />
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      <span className="font-mono text-foreground">
                        {enrollment.batch.code}
                      </span>
                      <p className="mt-0.5">{enrollment.batch.name}</p>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {enrollment.academicSession.name}
                      {enrollment.academicSession.isActive ? " (active)" : ""}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={enrollment.status} />
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={enrollment.source} />
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {formatDateTime(enrollment.enrolledAt)}
                      {enrollment.droppedAt && (
                        <p className="mt-0.5">
                          Closed {formatDateTime(enrollment.droppedAt)}
                        </p>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </TableShell>
            <Pagination
              basePath="/teacher/students"
              meta={result.meta}
              filters={filters}
            />
          </>
        )}
      </div>
    </>
  );
}
