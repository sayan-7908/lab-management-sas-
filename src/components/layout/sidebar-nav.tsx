"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { getNavForRole } from "@/lib/navigation";
import type { AppRole } from "@/lib/auth/roles";
import { cn } from "@/lib/utils";

export function SidebarNav({
  role,
  onNavigate,
}: {
  role: AppRole;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const items = getNavForRole(role);

  return (
    <nav
      aria-label="Primary navigation"
      className="flex flex-1 flex-col gap-1 overflow-y-auto px-3 py-4"
    >
      {items.map((item) => {
        const Icon = item.icon;

        if (!item.href) {
          return (
            <span
              key={item.label}
              aria-disabled="true"
              title={item.phase ? `Coming in ${item.phase}` : "Coming soon"}
              className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-muted-foreground/75"
            >
              <Icon className="size-4 shrink-0" />
              <span className="truncate">{item.label}</span>
              {item.phase && (
                <span className="ml-auto rounded-full border border-border/70 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground/80">
                  {item.phase}
                </span>
              )}
            </span>
          );
        }

        const active =
          pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={onNavigate}
            aria-current={active ? "page" : undefined}
            className={cn(
              "group flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-sidebar-ring",
              active
                ? "bg-sidebar-primary text-sidebar-primary-foreground shadow-sm"
                : "text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
            )}
          >
            <Icon
              className={cn(
                "size-4 shrink-0",
                active
                  ? "text-sidebar-primary-foreground"
                  : "text-muted-foreground group-hover:text-sidebar-accent-foreground",
              )}
            />
            <span>{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
