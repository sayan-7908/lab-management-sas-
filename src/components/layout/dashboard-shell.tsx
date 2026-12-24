import type { ReactNode } from "react";
import { SidebarPanel } from "@/components/layout/sidebar";
import { Topbar } from "@/components/layout/topbar";
import type { AppRole } from "@/lib/auth/roles";
import type { ShellUser } from "@/lib/auth/types";
import { getUnreadNotificationCount } from "@/server/services/notifications";

export async function DashboardShell({
  role,
  user,
  children,
}: {
  role: AppRole;
  user: ShellUser;
  children: ReactNode;
}) {
  const shellUser = {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
  };
  let unreadCount = 0;
  try {
    unreadCount = await getUnreadNotificationCount(user.id);
  } catch {
    unreadCount = 0;
  }

  return (
    <div className="min-h-screen bg-background">
      <a
        href="#main-content"
        className="sr-only z-50 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to main content
      </a>
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 border-r border-sidebar-border bg-sidebar lg:block">
        <SidebarPanel role={role} />
      </aside>
      <div className="flex min-h-screen flex-col lg:pl-64">
        <Topbar
          role={role}
          user={shellUser}
          initialUnreadCount={unreadCount}
        />
        <main id="main-content" className="flex-1">
          <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
