import Link from "next/link";
import { ChevronLeft, ChevronRight, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toQueryString } from "@/lib/query";
import { cn } from "@/lib/utils";

export function FilterBar({
  basePath,
  children,
  className,
}: {
  basePath: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <form
      method="get"
      action={basePath}
      className={cn(
        "flex flex-col gap-3 rounded-xl border bg-card p-4 shadow-sm sm:flex-row sm:flex-wrap sm:items-end",
        className,
      )}
    >
      <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground sm:pb-2.5">
        <SlidersHorizontal className="size-4" />
        <span className="sr-only sm:not-sr-only">Filters</span>
      </div>
      {children}
      <div className="flex items-center gap-2 sm:ml-auto">
        <Button type="submit" size="sm" className="h-10">
          Apply
        </Button>
        <Button asChild size="sm" variant="ghost" className="h-10">
          <Link href={basePath}>Reset</Link>
        </Button>
      </div>
    </form>
  );
}

export function FilterField({
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <label className={cn("flex min-w-36 flex-1 flex-col gap-1.5 text-xs font-medium text-muted-foreground", className)}>
      {label}
      {children}
    </label>
  );
}

export interface PaginationMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export function Pagination({
  basePath,
  meta,
  filters = {},
}: {
  basePath: string;
  meta: PaginationMeta;
  filters?: Record<string, string | number | boolean | null | undefined>;
}) {
  if (meta.total === 0) return null;
  const start = (meta.page - 1) * meta.pageSize + 1;
  const end = Math.min(meta.total, meta.page * meta.pageSize);
  const prevQuery = toQueryString({ ...filters, page: meta.page - 1 });
  const nextQuery = toQueryString({ ...filters, page: meta.page + 1 });

  return (
    <div className="flex flex-col items-center justify-between gap-3 border-t pt-4 text-sm text-muted-foreground sm:flex-row">
      <p>
        Showing <span className="font-medium text-foreground">{start}</span>–
        <span className="font-medium text-foreground">{end}</span> of{" "}
        <span className="font-medium text-foreground">{meta.total}</span>
      </p>
      <div className="flex items-center gap-2">
        <Button
          asChild
          size="sm"
          variant="outline"
          className={cn(meta.page <= 1 && "pointer-events-none opacity-50")}
          aria-disabled={meta.page <= 1}
        >
          <Link
            href={`${basePath}${prevQuery}`}
            tabIndex={meta.page <= 1 ? -1 : undefined}
          >
            <ChevronLeft className="size-3.5" />
            Previous
          </Link>
        </Button>
        <span className="px-1 text-xs">
          Page {meta.page} of {Math.max(1, meta.totalPages)}
        </span>
        <Button
          asChild
          size="sm"
          variant="outline"
          className={cn(
            (meta.totalPages === 0 || meta.page >= meta.totalPages) &&
              "pointer-events-none opacity-50",
          )}
          aria-disabled={meta.totalPages === 0 || meta.page >= meta.totalPages}
        >
          <Link
            href={`${basePath}${nextQuery}`}
            tabIndex={meta.totalPages === 0 || meta.page >= meta.totalPages ? -1 : undefined}
          >
            Next
            <ChevronRight className="size-3.5" />
          </Link>
        </Button>
      </div>
    </div>
  );
}

export function TableShell({ children }: { children: React.ReactNode }) {
  return (
    <div
      // Horizontal scroll containers must be keyboard focusable (WCAG 2.1.1).
      tabIndex={0}
      className="overflow-x-auto rounded-xl border bg-card shadow-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <table className="w-full min-w-[720px] text-left text-sm">{children}</table>
    </div>
  );
}

export function TableHead({ columns }: { columns: string[] }) {
  return (
    <thead className="border-b bg-muted/40 text-xs font-medium tracking-wide text-muted-foreground uppercase">
      <tr>
        {columns.map((column) => (
          <th key={column} scope="col" className="px-4 py-3 font-medium">
            {column}
          </th>
        ))}
      </tr>
    </thead>
  );
}
