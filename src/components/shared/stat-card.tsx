import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

const TONES = {
  primary: {
    icon: "from-indigo-500 to-violet-600 shadow-indigo-500/30",
    glow: "from-indigo-500/20 to-violet-500/5",
  },
  success: {
    icon: "from-emerald-500 to-teal-600 shadow-emerald-500/30",
    glow: "from-emerald-500/20 to-teal-500/5",
  },
  info: {
    icon: "from-sky-500 to-blue-600 shadow-sky-500/30",
    glow: "from-sky-500/20 to-blue-500/5",
  },
  warning: {
    icon: "from-amber-500 to-orange-600 shadow-amber-500/30",
    glow: "from-amber-500/20 to-orange-500/5",
  },
  violet: {
    icon: "from-fuchsia-500 to-purple-600 shadow-fuchsia-500/30",
    glow: "from-fuchsia-500/20 to-purple-500/5",
  },
} as const;

export type StatCardTone = keyof typeof TONES;

export function StatCard({
  label,
  value,
  hint,
  icon: Icon,
  tone = "primary",
  className,
}: {
  label: string;
  value: number | string;
  hint?: ReactNode;
  icon: LucideIcon;
  tone?: StatCardTone;
  className?: string;
}) {
  const palette = TONES[tone];
  return (
    <Card
      className={cn(
        "group relative gap-0 overflow-hidden p-5 transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/20 hover:shadow-card-hover",
        className,
      )}
    >
      <div
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute -top-16 -right-12 size-36 rounded-full bg-linear-to-bl opacity-70 blur-2xl transition-opacity group-hover:opacity-100",
          palette.glow,
        )}
      />
      <div className="relative flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1.5">
          <p className="text-[11px] font-semibold tracking-[0.12em] text-muted-foreground uppercase">
            {label}
          </p>
          <p className="text-3xl font-semibold tracking-tight text-foreground tabular-nums">
            {value}
          </p>
        </div>
        <span
          className={cn(
            "flex size-11 shrink-0 items-center justify-center rounded-2xl bg-linear-to-br text-white shadow-lg",
            palette.icon,
          )}
        >
          <Icon className="size-5" />
        </span>
      </div>
      {hint && (
        <p className="relative mt-4 border-t border-border/60 pt-3 text-xs leading-relaxed text-muted-foreground">
          {hint}
        </p>
      )}
    </Card>
  );
}
