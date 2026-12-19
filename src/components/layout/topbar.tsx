"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { Bell, Menu, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";
import { SidebarPanel } from "@/components/layout/sidebar";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { UserMenu, type UserMenuUser } from "@/components/layout/user-menu";
import { ROLE_LABELS, type AppRole } from "@/lib/auth/roles";
import { getCurrentNavLabel } from "@/lib/navigation";

export function Topbar({
  role,
  user,
}: {
  role: AppRole;
  user: UserMenuUser;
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

      <div className="hidden items-center md:flex">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            disabled
            placeholder="Search coming soon"
            aria-label="Global search (coming soon)"
            title="Global search arrives in a later phase"
            className="h-9 w-52 rounded-lg border border-input bg-muted/50 pr-3 pl-9 text-sm text-muted-foreground placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-100 lg:w-60"
          />
        </div>
      </div>

      <Button
        type="button"
        variant="ghost"
        size="icon"
        disabled
        aria-label="Notifications (coming soon)"
        title="Notifications arrive in a later phase"
      >
        <Bell className="size-4" />
      </Button>
      <ThemeToggle />
      <UserMenu user={user} />
    </header>
  );
}
