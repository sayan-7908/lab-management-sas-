"use client";

import * as React from "react";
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
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { UserMenu, type UserMenuUser } from "@/components/layout/user-menu";
import { ROLE_LABELS, type AppRole } from "@/lib/auth/roles";
import { getCurrentNavLabel } from "@/lib/navigation";

export function Topbar({
  role,
  user,
  initialUnreadCount = 0,
}: {
  role: AppRole;
  user: UserMenuUser;
  initialUnreadCount?: number;
}) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const pageLabel = getCurrentNavLabel(role, pathname);

  return (
    <header className="sticky top-0 z-20 flex h-16 items-center gap-2 border-b bg-background/85 px-4 backdrop-blur supports-[backdrop-filter]:bg-background/70 sm:gap-3 sm:px-6 lg:px-8">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="lg:hidden"
        onClick={() => setMobileOpen(true)}
        aria-label="Open navigation menu"
      >
        <Menu className="size-5" />
      </Button>

      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="left" className="w-72 p-0">
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <SheetDescription className="sr-only">
            Primary navigation for your workspace
          </SheetDescription>
          <SidebarPanel role={role} onNavigate={() => setMobileOpen(false)} />
        </SheetContent>
      </Sheet>

      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-foreground sm:text-base">
          {pageLabel}
        </p>
        <p className="hidden text-xs text-muted-foreground sm:block">
          {ROLE_LABELS[role]} workspace
        </p>
      </div>

      <form
        action="/search"
        method="get"
        role="search"
        className="hidden items-center md:flex"
      >
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            name="q"
            placeholder="Search workspace..."
            aria-label="Global search"
            className="h-9 w-52 rounded-lg border border-input bg-background pr-3 pl-9 text-sm text-foreground shadow-xs placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none lg:w-64"
          />
        </div>
      </form>

      <NotificationBell
        key={initialUnreadCount}
        initialCount={initialUnreadCount}
      />
      <ThemeToggle />
      <UserMenu user={user} />
    </header>
  );
}
