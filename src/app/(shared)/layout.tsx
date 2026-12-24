import type { ReactNode } from "react";
import { DashboardShell } from "@/components/layout/dashboard-shell";
import { requireUser } from "@/server/auth/session";

export const dynamic = "force-dynamic";

export default async function SharedWorkspaceLayout({
  children,
}: {
  children: ReactNode;
}) {
  const user = await requireUser();
  return (
    <DashboardShell role={user.role} user={user}>
      {children}
    </DashboardShell>
  );
}
