import type { ReactNode } from "react";
import { DashboardShell } from "@/components/layout/dashboard-shell";
import { requireRole } from "@/server/auth/session";

export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const user = await requireRole("SUPER_ADMIN");
  return (
    <DashboardShell role="SUPER_ADMIN" user={user}>
      {children}
    </DashboardShell>
  );
}
