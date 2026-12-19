import { Badge } from "@/components/ui/badge";

const STATUS_STYLES: Record<
  string,
  { label: string; variant: "success" | "warning" | "destructive" | "muted" | "info" }
> = {
  ACTIVE: { label: "Active", variant: "success" },
  INACTIVE: { label: "Inactive", variant: "muted" },
  SUSPENDED: { label: "Suspended", variant: "destructive" },
  DRAFT: { label: "Draft", variant: "muted" },
  ARCHIVED: { label: "Archived", variant: "warning" },
};

export function StatusBadge({ status }: { status: string }) {
  const entry = STATUS_STYLES[status] ?? {
    label: status.charAt(0) + status.slice(1).toLowerCase(),
    variant: "muted" as const,
  };
  return <Badge variant={entry.variant}>{entry.label}</Badge>;
}
