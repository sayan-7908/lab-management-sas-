import Link from "next/link";
import { Code2 } from "lucide-react";
import { cn } from "@/lib/utils";

export function Brand({
  href = "/",
  compact = false,
  className,
}: {
  href?: string;
  compact?: boolean;
  className?: string;
}) {
  return (
    <Link
      href={href}
      className={cn(
        "group flex items-center gap-2.5 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className,
      )}
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm shadow-primary/20 transition-transform group-hover:scale-[1.03]">
        <Code2 className="size-[18px]" strokeWidth={2.4} />
      </span>
      {!compact && (
        <span className="flex flex-col leading-none">
          <span className="text-[15px] font-semibold tracking-tight text-foreground">
            College Code Hub
          </span>
          <span className="mt-1 text-[10px] font-medium tracking-[0.16em] text-muted-foreground uppercase">
            Lab workspace
          </span>
        </span>
      )}
    </Link>
  );
}
