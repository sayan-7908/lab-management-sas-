"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";
import { NotificationBell } from "@/components/layout/notification-bell";
import { SidebarPanel } from "@/components/layout/sidebar";
import { TeacherLabSwitcher } from "@/components/layout/teacher-lab-switcher";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { UserMenu, type UserMenuUser } from "@/components/layout/user-menu";
import { ROLE_LABELS, type AppRole } from "@/lib/auth/roles";
import { getCurrentNavLabel } from "@/lib/navigation";
import type { TeacherLabContext } from "@/server/services/teaching/shared";

export function Topbar({
  role,
  user,
  initialUnreadCount = 0,
  labContext,
}: {
  role: AppRole;
  user: UserMenuUser;
  initialUnreadCount?: number;
  labContext?: TeacherLabContext | null;
}) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const searchInputRef = React.useRef<HTMLInputElement>(null);
  const pageLabel = getCurrentNavLabel(role, pathname);

  React.useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.isContentEditable ||
          ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
      ) {
        return;
      }
      const input = searchInputRef.current;
      if (!input) return;
      event.preventDefault();
      input.focus();
      input.select();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  return (
    <header className="sticky top-0 z-20 flex h-16 items-center gap-1.5 border-b border-border/70 bg-background/80 px-3 backdrop-blur-xl supports-[backdrop-filter]:bg-background/65 sm:gap-2 sm:px-6 lg:px-8">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="rounded-xl lg:hidden"
        onClick={() => setMobileOpen(true)}
        aria-label="Open navigation menu"
      >
        <Menu className="size-5" aria-hidden="true" />
      </Button>

      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="left" className="w-72 p-0">
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <SheetDescription className="sr-only">
            Primary navigation for your workspace
          </SheetDescription>
          <SidebarPanel
            role={role}
            onNavigate={() => setMobileOpen(false)}
            labContext={labContext}
          />
        </SheetContent>
      </Sheet>

      <div className="min-w-0 flex-1">
        <p className="truncate text-[15px] font-semibold tracking-tight text-foreground sm:text-base">
          {pageLabel}
        </p>
        {role === "TEACHER" && labContext ? (
          <>
            <TeacherLabSwitcher
              labs={labContext.labs}
              currentLabId={labContext.currentLabId}
              variant="inline"
              className="mt-0.5 max-w-full lg:hidden"
            />
            <p className="hidden text-[11px] text-muted-foreground lg:block">
              {ROLE_LABELS[role]} workspace
            </p>
          </>
        ) : (
          <p className="hidden text-[11px] text-muted-foreground sm:block">
            {ROLE_LABELS[role]} workspace
          </p>
        )}
      </div>

      <Button
        asChild
        variant="ghost"
        size="icon"
        className="rounded-xl md:hidden"
        aria-label="Search workspace"
        title="Search workspace"
      >
        <Link href="/search">
          <Search className="size-4" aria-hidden="true" />
        </Link>
      </Button>

      <form
        action="/search"
        method="get"
        role="search"
        className="hidden items-center md:flex"
      >
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <input
            ref={searchInputRef}
            type="search"
            name="q"
            placeholder="Search workspace..."
            aria-label="Global search"
            aria-keyshortcuts="/"
            className="h-10 w-44 rounded-xl border border-input bg-card/70 pr-3 pl-9 text-sm text-foreground shadow-xs transition-[border-color,box-shadow,background-color] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:bg-card focus-visible:ring-[3px] focus-visible:ring-ring/25 focus-visible:outline-none lg:w-64 lg:pr-9"
            onKeyDown={(event) => {
              if (event.key === "Escape") event.currentTarget.blur();
            }}
          />
          <kbd
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 right-2.5 hidden h-5 min-w-5 -translate-y-1/2 items-center justify-center rounded-md border border-border/80 bg-muted/70 px-1.5 font-mono text-[10px] font-medium text-muted-foreground lg:inline-flex"
          >
            /
          </kbd>
        </div>
      </form>

      <span
        aria-hidden="true"
        className="mx-0.5 hidden h-6 w-px bg-border/80 sm:block"
      />

      <NotificationBell
        key={initialUnreadCount}
        initialCount={initialUnreadCount}
      />
      <ThemeToggle />
      <UserMenu user={user} />
    </header>
  );
}
