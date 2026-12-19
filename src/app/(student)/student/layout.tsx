import type { ReactNode } from "react";
import { DashboardShell } from "@/components/layout/dashboard-shell";
import { requireRole } from "@/server/auth/session";

export const dynamic = "force-dynamic";

export default async function StudentLayout({ children }: { children: ReactNode }) {
  const user = await requireRole("STUDENT");
  return (
    <DashboardShell role="STUDENT" user={user}>
      {children}
    </DashboardShell>
  );
}
