import type { Metadata } from "next";
import Link from "next/link";
import { LibraryBig, Lock, Plus } from "lucide-react";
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
import { formatDateTime, formatLanguage } from "@/lib/format";
import { parseQueryParams } from "@/lib/query";
import { problemListQuerySchema } from "@/lib/validations/teaching";
import { requireRole } from "@/server/auth/session";
import { listAdminProblems } from "@/server/services/teaching/problems";
import { getAdminProblemFormOptions } from "@/server/services/teaching/workspace";

export const metadata: Metadata = {
  title: "Problem Bank",
};

export default async function AdminProblemsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireRole("SUPER_ADMIN");
  const query = parseQueryParams(problemListQuerySchema, await searchParams);
  const [result, options] = await Promise.all([
    listAdminProblems(query),
    getAdminProblemFormOptions(),
  ]);
  const filters = {
    q: query.q,
    difficulty: query.difficulty,
    status: query.status,
    visibility: query.visibility,
    labId: query.labId,
  };

  return (
    <>
      <PageHeader
        title="Problem Bank"
        description="All coding problems across labs and the public bank. Super admins can edit locked problems and test cases with a recorded override reason."
        actions={
          <Button asChild>
            <Link href="/admin/problems/new">
              <Plus className="size-4" />
              New problem
            </Link>
          </Button>
        }
      />

      <div className="space-y-6">
        <FilterBar basePath="/admin/problems">
          <FilterField label="Search" className="min-w-48 flex-[2]">
            <Input
              type="search"
              name="q"
              defaultValue={query.q ?? ""}
              placeholder="Title, slug, or description"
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
          <FilterField label="Visibility">
            <Select name="visibility" defaultValue={query.visibility ?? ""}>
              <option value="">All visibility</option>
              <option value="PUBLIC">Public</option>
              <option value="LAB">Lab</option>
              <option value="ASSIGNMENT">Assignment</option>
            </Select>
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
            icon={LibraryBig}
            title="No problems found"
            description={
              query.q ||
              query.status ||
              query.difficulty ||
              query.visibility ||
              query.labId
                ? "No problem matches the current filters. Try clearing them."
                : "Create the first coding problem."
            }
            action={
              <Button asChild size="sm">
                <Link href="/admin/problems/new">Create problem</Link>
              </Button>
            }
          />
        ) : (
          <>
            <TableShell>
              <TableHead
                columns={[
                  "Problem",
                  "Lab / visibility",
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
                        href={`/admin/problems/${problem.id}`}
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
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {problem.lab
                        ? `${problem.lab.code} — ${problem.lab.name}`
                        : "Public"}
                      <div className="mt-1">
                        <StatusBadge status={problem.visibility} />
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
              basePath="/admin/problems"
              meta={result.meta}
              filters={filters}
            />
          </>
        )}
      </div>
    </>
  );
}
