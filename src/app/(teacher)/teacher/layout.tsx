import type { ReactNode } from "react";
import { DashboardShell } from "@/components/layout/dashboard-shell";
import { requireRole } from "@/server/auth/session";
import { getTeacherLabContext } from "@/server/services/teaching/shared";

export const dynamic = "force-dynamic";

export default async function TeacherLayout({ children }: { children: ReactNode }) {
  const user = await requireRole("TEACHER");
  const labContext = await getTeacherLabContext(user.id);
  return (
    <DashboardShell role="TEACHER" user={user} labContext={labContext}>
      {children}
    </DashboardShell>
  );
}
