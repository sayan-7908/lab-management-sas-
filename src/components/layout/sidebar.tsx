import {
  FlaskConical,
  GraduationCap,
  ShieldCheck,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import { Brand } from "@/components/layout/brand";
import { SidebarNav } from "@/components/layout/sidebar-nav";
import { TeacherLabSwitcher } from "@/components/layout/teacher-lab-switcher";
import { ROLE_HOME_PATH, ROLE_LABELS, type AppRole } from "@/lib/auth/roles";
import type { TeacherLabContext } from "@/server/services/teaching/shared";

const ROLE_ICONS: Record<AppRole, LucideIcon> = {
  STUDENT: GraduationCap,
  TEACHER: FlaskConical,
  SUPER_ADMIN: ShieldCheck,
};

function footerCopy(role: AppRole): { title: string; description: string } {
  if (role === "STUDENT") {
    return {
      title: "Student workspace",
      description:
        "Practice problems, assignments, labs, submission history, evaluation results, leaderboards, and notifications are live.",
    };
  }
  if (role === "SUPER_ADMIN") {
    return {
      title: "Administration workspace",
      description:
        "College setup, people, labs, assignments, grading, analytics, leaderboards, reports, and notifications are live.",
    };
  }
  return {
    title: "Teaching workspace",
    description:
      "Rosters, assignments, question bank, submission review, gradebook, analytics, leaderboards, reports, and notifications are live.",
  };
}

export function SidebarPanel({
  role,
  onNavigate,
  labContext,
}: {
  role: AppRole;
  onNavigate?: () => void;
  labContext?: TeacherLabContext | null;
}) {
  const footer = footerCopy(role);
  const RoleIcon = ROLE_ICONS[role];

  return (
    <div className="relative flex h-full flex-col overflow-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 -left-16 size-56 rounded-full bg-primary/10 blur-3xl"
      />
      <div className="relative flex h-16 shrink-0 items-center border-b border-sidebar-border/70 px-5">
        <Brand href={ROLE_HOME_PATH[role]} />
      </div>

      <div className="relative shrink-0 px-4 pt-4 pb-1">
        <div className="flex items-center gap-2.5 rounded-xl border border-sidebar-border/70 bg-card/60 p-3 shadow-xs">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-linear-to-br from-[var(--brand-from)] via-[var(--brand-via)] to-[var(--brand-to)] text-white shadow-sm shadow-indigo-500/25">
            <RoleIcon className="size-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-[10px] font-semibold tracking-[0.16em] text-muted-foreground uppercase">
              Workspace
            </p>
            <p className="truncate text-sm font-semibold text-sidebar-foreground">
              {ROLE_LABELS[role]}
            </p>
          </div>
        </div>
      </div>

      {role === "TEACHER" && labContext && (
        <div className="relative shrink-0 px-4 pb-1">
          <TeacherLabSwitcher
            labs={labContext.labs}
            currentLabId={labContext.currentLabId}
            onSwitched={onNavigate}
          />
        </div>
      )}

      <SidebarNav role={role} onNavigate={onNavigate} />

      <div className="relative shrink-0 p-3">
        <div className="rounded-2xl border border-primary/10 bg-linear-to-br from-primary/[0.08] via-primary/[0.04] to-transparent p-4">
          <div className="flex items-center gap-2">
            <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
            <p className="text-xs font-semibold text-foreground">
              {footer.title}
            </p>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
            {footer.description}
          </p>
        </div>
      </div>
    </div>
  );
}
