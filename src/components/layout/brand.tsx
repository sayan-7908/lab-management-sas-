import Link from "next/link";
import { Code2 } from "lucide-react";
import { cn } from "@/lib/utils";

export function Brand({
  href = "/",
  compact = false,
  inverse = false,
  className,
}: {
  href?: string;
  compact?: boolean;
  inverse?: boolean;
  className?: string;
}) {
  return (
    <Link
      href={href}
      className={cn(
        "group flex items-center gap-2.5 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring",
        inverse && "focus-visible:ring-white/70",
        className,
      )}
    >
      <span
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-xl transition-transform duration-200 group-hover:scale-[1.04]",
          inverse
            ? "border border-white/20 bg-white/15 text-white shadow-sm backdrop-blur-sm"
            : "bg-linear-to-br from-[var(--brand-from)] via-[var(--brand-via)] to-[var(--brand-to)] text-white shadow-md shadow-indigo-500/25",
        )}
      >
        <Code2 className="size-[18px]" strokeWidth={2.4} aria-hidden="true" />
      </span>
      {!compact && (
        <span className="flex flex-col leading-none">
          <span
            className={cn(
              "text-[15px] font-semibold tracking-tight",
              inverse ? "text-white" : "text-foreground",
            )}
          >
            College Code Hub
          </span>
          <span
            className={cn(
              "mt-1 text-[10px] font-medium tracking-[0.16em] uppercase",
              inverse ? "text-indigo-100/80" : "text-muted-foreground",
            )}
          >
            Lab workspace
          </span>
        </span>
      )}
    </Link>
  );
}
