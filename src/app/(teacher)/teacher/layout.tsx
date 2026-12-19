import type { ReactNode } from "react";
import { DashboardShell } from "@/components/layout/dashboard-shell";
import { requireRole } from "@/server/auth/session";

export const dynamic = "force-dynamic";

export default async function TeacherLayout({ children }: { children: ReactNode }) {
  const user = await requireRole("TEACHER");
  return (
    <DashboardShell role="TEACHER" user={user}>
      {children}
    </DashboardShell>
  );
}
