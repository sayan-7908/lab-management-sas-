import { Badge } from "@/components/ui/badge";

const STATUS_STYLES: Record<
  string,
  { label: string; variant: "success" | "warning" | "destructive" | "muted" | "info" }
> = {
  ACTIVE: { label: "Active", variant: "success" },
  INACTIVE: { label: "Inactive", variant: "muted" },
  SUSPENDED: { label: "Suspended", variant: "destructive" },
  DRAFT: { label: "Draft", variant: "muted" },
  PUBLISHED: { label: "Published", variant: "success" },
  ARCHIVED: { label: "Archived", variant: "warning" },
  PUBLIC: { label: "Public", variant: "info" },
  LAB: { label: "Lab", variant: "muted" },
  ASSIGNMENT: { label: "Assignment", variant: "muted" },
  EASY: { label: "Easy", variant: "success" },
  MEDIUM: { label: "Medium", variant: "warning" },
  HARD: { label: "Hard", variant: "destructive" },
  DROPPED: { label: "Dropped", variant: "warning" },
  COMPLETED: { label: "Completed", variant: "info" },
  BATCH: { label: "Batch", variant: "info" },
  MANUAL: { label: "Manual", variant: "muted" },
  PENDING: { label: "Pending", variant: "warning" },
  RUNNING: { label: "Running", variant: "info" },
  ACCEPTED: { label: "Accepted", variant: "success" },
  WRONG_ANSWER: { label: "Wrong answer", variant: "destructive" },
  TIME_LIMIT_EXCEEDED: { label: "Time limit exceeded", variant: "destructive" },
  MEMORY_LIMIT_EXCEEDED: {
    label: "Memory limit exceeded",
    variant: "destructive",
  },
  COMPILATION_ERROR: { label: "Compilation error", variant: "destructive" },
  RUNTIME_ERROR: { label: "Runtime error", variant: "destructive" },
  SYSTEM_ERROR: { label: "System error", variant: "warning" },
  SOLVED: { label: "Solved", variant: "success" },
  ATTEMPTED: { label: "Attempted", variant: "warning" },
  NOT_STARTED: { label: "Not started", variant: "muted" },
  NOT_SUBMITTED: { label: "Not submitted", variant: "muted" },
  AUTO_GRADED: { label: "Auto graded", variant: "info" },
  NEEDS_REVIEW: { label: "Needs review", variant: "warning" },
  REVIEWED: { label: "Reviewed", variant: "success" },
};

export function StatusBadge({ status }: { status: string }) {
  const entry = STATUS_STYLES[status] ?? {
    label: status.charAt(0) + status.slice(1).toLowerCase(),
    variant: "muted" as const,
  };
  return <Badge variant={entry.variant}>{entry.label}</Badge>;
}
