import type { Metadata } from "next";
import Link from "next/link";
import { Lock, Plus } from "lucide-react";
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
import { formatDateTime, formatLanguage } from "@/lib/format";
import { parseQueryParams } from "@/lib/query";
import { problemListQuerySchema } from "@/lib/validations/teaching";
import { requireRole } from "@/server/auth/session";
import { resolveTeacherLabScope } from "@/server/services/teaching/shared";
import { listTeacherProblems } from "@/server/services/teaching/problems";

export const metadata: Metadata = {
  title: "Question Bank",
};

export default async function TeacherProblemsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireRole("TEACHER");
  const query = parseQueryParams(problemListQuerySchema, await searchParams);
  const scope = await resolveTeacherLabScope(user.id);

  if (!scope) {
    return (
      <>
        <PageHeader
          title="Question Bank"
          description="Reusable coding problems for your selected lab assignments."
        />
        <NoActiveLabNotice />
      </>
    );
  }

  const result = await listTeacherProblems(user.id, query);
  const filters = {
    q: query.q,
    status: query.status,
    difficulty: query.difficulty,
  };
  const labActive = scope.lab.status === "ACTIVE";

  return (
    <>
      <PageHeader
        title="Question Bank"
        description={`Reusable problems for ${scope.lab.name} (${scope.lab.code}), with starter code, visible examples, and hidden tests.`}
        actions={
          labActive ? (
            <Button asChild>
              <Link href="/teacher/problems/new">
                <Plus className="size-4" />
                New problem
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
              {scope.lab.name} is {scope.lab.status.toLowerCase()}. Question
              bank changes are disabled until the lab is active.
            </AlertDescription>
          </Alert>
        )}

        <FilterBar basePath="/teacher/problems">
          <FilterField label="Search" className="min-w-48 flex-[2]">
            <Input
              type="search"
              name="q"
              defaultValue={query.q ?? ""}
              placeholder="Title, slug, or description"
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
            icon={Lock}
            title="No problems found"
            description={
              query.q || query.status || query.difficulty
                ? "No problem matches the current filters. Try clearing them."
                : "Create a draft problem with a statement, constraints, starter code, and test cases."
            }
            action={
              labActive ? (
                <Button asChild size="sm">
                  <Link href="/teacher/problems/new">Create problem</Link>
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            <TableShell>
              <TableHead
                columns={[
                  "Problem",
                  "Difficulty",
                  "Status",
                  "Languages",
                  "Test cases",
                  "Assignments",
                  "Updated",
                ]}
              />
              <tbody className="divide-y">
                {result.items.map((problem) => (
                  <tr key={problem.id} className="align-top">
                    <td className="px-4 py-3">
                      <Link
                        href={`/teacher/problems/${problem.id}`}
                        className="text-sm font-medium text-foreground hover:underline"
                      >
                        {problem.title}
                      </Link>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[11px] text-muted-foreground">
                          {problem.slug}
                        </span>
                        {problem.isLocked && (
                          <Badge variant="outline" className="gap-1">
                            <Lock className="size-3" />
                            Locked
                          </Badge>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={problem.difficulty} />
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={problem.status} />
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {problem.languages.length === 0
                        ? "No templates"
                        : problem.languages
                            .map((language) => formatLanguage(language))
                            .join(", ")}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      <span className="font-medium text-foreground">
                        {problem.visibleTestCount} visible
                      </span>{" "}
                      / {problem.hiddenTestCount} hidden
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {problem.assignmentCount} linked
                      {problem.publishedAssignmentCount > 0 && (
                        <p className="mt-0.5">
                          {problem.publishedAssignmentCount} published
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {formatDateTime(problem.updatedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </TableShell>
            <Pagination
              basePath="/teacher/problems"
              meta={result.meta}
              filters={filters}
            />
          </>
        )}
      </div>
    </>
  );
}
