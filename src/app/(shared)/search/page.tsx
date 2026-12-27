import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, Search, ShieldCheck } from "lucide-react";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { requireUser } from "@/server/auth/session";
import { globalSearch } from "@/server/services/search";

export const metadata: Metadata = {
  title: "Search",
};

function firstParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const params = await searchParams;
  const rawQuery = firstParam(params.q).trim();
  const tooShort = rawQuery.length > 0 && rawQuery.length < 2;
  const tooLong = rawQuery.length > 100;
  const query = rawQuery.slice(0, 100);
  const result =
    query.length >= 2 && !tooLong
      ? await globalSearch(user.id, user.role, query, 5)
      : null;

  return (
    <>
      <PageHeader
        title="Search"
        description="Find students, teachers, departments, labs, assignments, problems, and announcements you are allowed to read."
      />

      <form
        action="/search"
        method="get"
        role="search"
        className="flex flex-col gap-2 rounded-xl border bg-card p-4 shadow-sm sm:flex-row"
      >
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            name="q"
            defaultValue={rawQuery}
            placeholder="Search by name, code, title, or slug (at least 2 characters)"
            aria-label="Search your workspace"
            className="pl-9"
            autoFocus
          />
        </div>
        <Button type="submit">Search</Button>
      </form>

      <div className="mt-4">
        {tooShort && (
          <p className="text-sm text-warning">
            Enter at least 2 characters to search.
          </p>
        )}
        {tooLong && (
          <p className="text-sm text-destructive-strong">
            Search must be 100 characters or fewer.
          </p>
        )}
        {!rawQuery && (
          <EmptyState
            icon={Search}
            title="Search across your workspace"
            description="Results are scoped to your role: administrators see college records, teachers see the selected lab in the switcher and shared catalog, and students see their own department, enrolled labs, targeted assignments, and visible problems."
          />
        )}
        {result && result.total === 0 && (
          <EmptyState
            icon={Search}
            title={`No matches for “${result.query}”`}
            description="Try a different spelling, code, or shorter search term. Only records visible to your role can appear."
          />
        )}
      </div>

      {result && result.total > 0 && (
        <div className="mt-6 space-y-4">
          <p className="text-xs text-muted-foreground">
            Found {result.total} result{result.total === 1 ? "" : "s"} for “
            {result.query}”.
          </p>
          {result.groups.map((group) => (
            <Card key={group.key}>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  {group.label}
                  <Badge variant="outline">{group.items.length}</Badge>
                </CardTitle>
                <CardDescription>
                  Authorized results from this group only.
                </CardDescription>
              </CardHeader>
              <CardContent className="divide-y p-0">
                {group.items.map((item) => (
                  <Link
                    key={`${group.key}:${item.id}`}
                    href={item.href}
                    className="flex items-center justify-between gap-3 px-6 py-3 transition-colors hover:bg-muted/40"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-foreground">
                        {item.title}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {item.subtitle}
                      </p>
                    </div>
                    <ArrowUpRight className="size-4 shrink-0 text-muted-foreground" />
                  </Link>
                ))}
              </CardContent>
            </Card>
          ))}
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <ShieldCheck className="size-3.5" />
            Search is scoped server-side by role and resource access.
          </p>
        </div>
      )}
    </>
  );
}
