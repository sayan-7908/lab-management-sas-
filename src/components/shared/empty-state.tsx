import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "relative flex flex-col items-center justify-center overflow-hidden rounded-xl border border-dashed border-border bg-muted/20 px-6 py-10 text-center",
        className,
      )}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-12 left-1/2 size-36 -translate-x-1/2 rounded-full bg-primary/10 blur-2xl"
      />
      <span className="relative mb-4 flex size-12 items-center justify-center rounded-2xl border border-border/70 bg-card text-primary shadow-card">
        <Icon className="size-5" />
      </span>
      <p className="relative text-sm font-semibold text-foreground">{title}</p>
      <p className="relative mt-1.5 max-w-sm text-sm leading-relaxed text-muted-foreground">
        {description}
      </p>
      {action && <div className="relative mt-5">{action}</div>}
    </div>
  );
}
