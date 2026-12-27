import type { Metadata } from "next";
import Link from "next/link";
import { Code2 } from "lucide-react";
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
import { StudentProfileMissingNotice } from "@/components/student/student-notices";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { formatDateTime } from "@/lib/format";
import { parseQueryParams } from "@/lib/query";
import { studentProblemListQuerySchema } from "@/lib/validations/submissions";
import { requireRole } from "@/server/auth/session";
import { AppError } from "@/server/api/errors";
import { listStudentProblems } from "@/server/services/student/workspace";

export const metadata: Metadata = {
  title: "Problems",
};

export default async function StudentProblemsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireRole("STUDENT");
  const query = parseQueryParams(
    studentProblemListQuerySchema,
    await searchParams,
  );

  let result: Awaited<ReturnType<typeof listStudentProblems>> | null = null;
  try {
    result = await listStudentProblems(user.id, query);
  } catch (error) {
    if (
      error instanceof AppError &&
      error.code === "STUDENT_PROFILE_MISSING"
    ) {
      return (
        <>
          <PageHeader
            title="Problems"
            description="Practice problems and assignment questions available to you."
          />
          <StudentProfileMissingNotice />
        </>
      );
    }
    throw error;
  }

  const filters = {
    q: query.q,
    difficulty: query.difficulty,
    solved: query.solved,
  };

  return (
    <>
      <PageHeader
        eyebrow="Practice"
        title="Problems"
        description="Solve public practice problems and questions attached to your published assignments."
      />

      <div className="space-y-6">
        <FilterBar basePath="/student/problems">
          <FilterField label="Search" className="min-w-48 flex-[2]">
            <Input
              type="search"
              name="q"
              defaultValue={query.q ?? ""}
              placeholder="Search by title or slug"
            />
          </FilterField>
          <FilterField label="Difficulty">
            <Select name="difficulty" defaultValue={query.difficulty ?? ""}>
              <option value="">All difficulties</option>
              <option value="EASY">Easy</option>
              <option value="MEDIUM">Medium</option>
              <option value="HARD">Hard</option>
            </Select>
          </FilterField>
          <FilterField label="Progress">
            <Select name="solved" defaultValue={query.solved}>
              <option value="all">All problems</option>
              <option value="unsolved">Not solved</option>
              <option value="solved">Solved</option>
            </Select>
          </FilterField>
        </FilterBar>

        {result.items.length === 0 ? (
          <EmptyState
            icon={Code2}
            title="No problems found"
            description={
              query.q || query.difficulty || query.solved !== "all"
                ? "No accessible problem matches the current filters. Try clearing them."
                : "Published public problems and problems attached to your targeted assignments will appear here."
            }
          />
        ) : (
          <>
            <TableShell>
              <TableHead
                columns={[
                  "Problem",
                  "Difficulty",
                  "Progress",
                  "Hidden tests",
                  "Assignment context",
                  "Action",
                ]}
              />
              <tbody className="divide-y">
                {result.items.map((problem) => (
                  <tr key={problem.id} className="group align-top">
                    <td className="px-4 py-4">
                      <div className="flex items-start gap-3">
                        <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                          <Code2 className="size-4" aria-hidden="true" />
                        </span>
                        <div className="min-w-0">
                          <Link
                            href={`/student/problems/${problem.slug}`}
                            className="text-sm font-semibold text-foreground transition-colors group-hover:text-primary hover:underline"
                          >
                            {problem.title}
                          </Link>
                          <p className="mt-1 max-w-sm truncate text-xs text-muted-foreground">
                            {problem.description}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={problem.difficulty} />
                    </td>
                    <td className="px-4 py-3">
                      {problem.progress ? (
                        <StatusBadge status={problem.progress.status} />
                      ) : (
                        <Badge variant="muted">Not attempted</Badge>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground tabular-nums">
                      {problem.hiddenTestCount}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {problem.assignments.length === 0 ? (
                        "Practice"
                      ) : (
                        <div className="space-y-1">
                          {problem.assignments.map((assignment) => (
                            <div key={assignment.id}>
                              <Link
                                href={`/student/assignments/${assignment.id}`}
                                className="font-medium text-foreground hover:underline"
                              >
                                {assignment.title}
                              </Link>
                              <span className="block">
                                Due {formatDateTime(assignment.dueAt)}
                                {assignment.isPastDue
                                  ? " · Past due"
                                  : assignment.isOpen
                                    ? " · Open"
                                    : " · Upcoming"}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-4">
                      <Button asChild size="sm" variant="outline">
                        <Link href={`/student/problems/${problem.slug}`}>
                          Open workspace
                        </Link>
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </TableShell>
            <Pagination
              basePath="/student/problems"
              meta={result.meta}
              filters={filters}
            />
          </>
        )}
      </div>
    </>
  );
}
