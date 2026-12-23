import type { Metadata } from "next";
import Link from "next/link";
import { Award } from "lucide-react";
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
import { parseQueryParams, toQueryString } from "@/lib/query";
import { adminGradeListQuerySchema } from "@/lib/validations/grading";
import { requireRole } from "@/server/auth/session";
import {
  getAdminGradeFilterOptions,
  listAdminGrades,
} from "@/server/services/grading/grades";

export const metadata: Metadata = {
  title: "Grades",
};

export default async function AdminGradesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireRole("SUPER_ADMIN");
  const query = parseQueryParams(adminGradeListQuerySchema, await searchParams);
  const [data, options] = await Promise.all([
    listAdminGrades(query),
    getAdminGradeFilterOptions(),
  ]);

  return (
    <>
      <PageHeader
        title="Grades"
        description="Global grade oversight across all labs. Super Admins can adjust, finalize, or override finalized grades with a recorded reason; every change is audited."
      />

      <div className="space-y-6">
        <FilterBar basePath="/admin/grades">
          <FilterField label="Search" className="min-w-44 flex-[2]">
            <Input
              type="search"
              name="q"
              defaultValue={query.q ?? ""}
              placeholder="Student, roll number, assignment"
            />
          </FilterField>
          <FilterField label="Lab">
            <Select name="labId" defaultValue={query.labId ?? ""}>
              <option value="">All labs</option>
              {options.labs.map((lab) => (
                <option key={lab.id} value={lab.id}>
                  {lab.code} — {lab.name}
                </option>
              ))}
            </Select>
          </FilterField>
          <FilterField label="Assignment">
            <Select name="assignmentId" defaultValue={query.assignmentId ?? ""}>
              <option value="">All assignments</option>
              {options.assignments.map((assignment) => (
                <option key={assignment.id} value={assignment.id}>
                  {assignment.lab.code} · {assignment.title}
                </option>
              ))}
            </Select>
          </FilterField>
        </FilterBar>

        {data.items.length === 0 ? (
          <EmptyState
            icon={Award}
            title="No grade records found"
            description="No assignment grade matches the current filters. Grades appear once submissions are judged or teachers record manual marks."
          />
        ) : (
          <>
            <TableShell>
              <TableHead
                columns={[
                  "Student",
                  "Lab / Assignment",
                  "Status",
                  "Auto / Final",
                  "Feedback",
                  "Adjusted",
                  "Finalized",
                  "Actions",
                ]}
              />
              <tbody className="divide-y">
                {data.items.map((item) => (
                  <tr key={item.id} className="align-top">
                    <td className="px-4 py-3">
                      <p className="text-sm font-medium text-foreground">
                        {item.student.user.name}
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {item.student.studentId}
                        {item.student.rollNumber
                          ? ` · ${item.student.rollNumber}`
                          : ""}
                        {item.student.batch
                          ? ` · ${item.student.batch.code}`
                          : ""}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant="outline" className="font-mono">
                        {item.assignment.lab.code}
                      </Badge>
                      <p className="mt-1 text-sm font-medium text-foreground">
                        {item.assignment.title}
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        Due {formatDateTime(item.assignment.dueAt)}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={item.status} />
                      {item.isLate && (
                        <Badge variant="warning" className="mt-1 block w-fit">
                          Late
                        </Badge>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs tabular-nums">
                      <span className="text-muted-foreground">
                        Auto:{" "}
                        <span className="font-medium text-foreground">
                          {item.autoScore}
                        </span>
                      </span>
                      <br />
                      <span className="text-muted-foreground">
                        Final:{" "}
                        <span className="font-medium text-foreground">
                          {item.finalScore}
                        </span>{" "}
                        / {item.totalPoints}
                        {item.percentage !== null
                          ? ` (${item.percentage}%)`
                          : ""}
                      </span>
                    </td>
                    <td className="max-w-56 px-4 py-3 text-xs text-muted-foreground">
                      {item.feedback ? (
                        <span className="line-clamp-3">{item.feedback}</span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {item.adjusted ? (
                        <Badge variant="info">Adjusted</Badge>
                      ) : (
                        <span className="text-xs text-muted-foreground">
                          Automatic only
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {item.finalizedAt
                        ? formatDateTime(item.finalizedAt)
                        : "Not finalized"}
                      {item.gradedBy && (
                        <p className="mt-0.5">
                          {item.gradedBy.name} ({item.gradedBy.role})
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <Button asChild size="sm" variant="outline">
                        <Link
                          href={`/admin/grades/${item.student.id}${toQueryString({ assignmentId: item.assignment.id })}`}
                        >
                          Open grade
                        </Link>
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </TableShell>
            <Pagination
              basePath="/admin/grades"
              meta={data.meta}
              filters={{
                q: query.q,
                labId: query.labId,
                assignmentId: query.assignmentId,
              }}
            />
          </>
        )}
      </div>
    </>
  );
}
