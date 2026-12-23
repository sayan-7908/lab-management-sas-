import { Brand } from "@/components/layout/brand";
import { SidebarNav } from "@/components/layout/sidebar-nav";
import { ROLE_HOME_PATH, ROLE_LABELS, type AppRole } from "@/lib/auth/roles";

function footerCopy(role: AppRole): { title: string; description: string } {
  if (role === "STUDENT") {
    return {
      title: "Student workspace",
      description:
        "Practice problems, assignments, labs, submission history, and your own evaluation results are live. Leaderboards arrive in Phase 6.",
    };
  }
  if (role === "SUPER_ADMIN") {
    return {
      title: "Administration workspace",
      description:
        "College setup, people, labs, assignments, and grading overrides are live. Leaderboards arrive in Phase 6.",
    };
  }
  return {
    title: "Teaching workspace",
    description:
      "Rosters, assignments, question bank, submission review, gradebook, analytics, and exports are live. Leaderboards arrive in Phase 6.",
  };
}

export function SidebarPanel({
  role,
  onNavigate,
}: {
  role: AppRole;
  onNavigate?: () => void;
}) {
  const footer = footerCopy(role);
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-16 items-center border-b border-sidebar-border px-5">
        <Brand href={ROLE_HOME_PATH[role]} />
      </div>
      <div className="px-5 pt-5 pb-1">
        <p className="text-[10px] font-semibold tracking-[0.16em] text-muted-foreground uppercase">
          Workspace
        </p>
        <p className="mt-1 text-sm font-medium text-sidebar-foreground">
          {ROLE_LABELS[role]}
        </p>
      </div>
      <SidebarNav role={role} onNavigate={onNavigate} />
      <div className="border-t border-sidebar-border px-5 py-4">
        <p className="text-xs font-medium text-sidebar-foreground/80">
          {footer.title}
        </p>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          {footer.description}
        </p>
      </div>
    </div>
  );
}
