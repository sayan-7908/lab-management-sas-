import {
  BookOpen,
  Building2,
  ChartColumn,
  ClipboardList,
  Code2,
  FlaskConical,
  GraduationCap,
  LayoutDashboard,
  LibraryBig,
  Megaphone,
  ScrollText,
  Settings,
  SquareTerminal,
  Trophy,
  UserRound,
  Users,
  type LucideIcon,
} from "lucide-react";
import type { AppRole } from "@/lib/auth/roles";

export interface NavItem {
  label: string;
  href?: string;
  icon: LucideIcon;
  phase?: string;
}

export const ROLE_NAV: Record<AppRole, NavItem[]> = {
  SUPER_ADMIN: [
    { label: "Dashboard", href: "/admin/dashboard", icon: LayoutDashboard },
    { label: "Students", href: "/admin/students", icon: Users },
    { label: "Teachers", href: "/admin/teachers", icon: GraduationCap },
    { label: "Departments", href: "/admin/departments", icon: Building2 },
    {
      label: "Academic Setup",
      href: "/admin/academic-setup",
      icon: BookOpen,
    },
    { label: "Labs", href: "/admin/labs", icon: FlaskConical },
    { label: "Assignments", icon: ClipboardList, phase: "Phase 3" },
    { label: "Problem Bank", icon: LibraryBig, phase: "Phase 3" },
    { label: "Analytics", href: "/admin/analytics", icon: ChartColumn },
    { label: "Announcements", href: "/admin/announcements", icon: Megaphone },
    { label: "Audit Logs", href: "/admin/audit-logs", icon: ScrollText },
    { label: "Settings", href: "/admin/settings", icon: Settings },
    { label: "Profile", href: "/admin/profile", icon: UserRound },
  ],
  TEACHER: [
    { label: "Dashboard", href: "/teacher/dashboard", icon: LayoutDashboard },
    { label: "My Lab", icon: FlaskConical, phase: "Phase 3" },
    { label: "Students", icon: Users, phase: "Phase 3" },
    { label: "Assignments", icon: ClipboardList, phase: "Phase 3" },
    { label: "Submissions", icon: SquareTerminal, phase: "Phase 3" },
    { label: "Leaderboard", icon: Trophy, phase: "Phase 6" },
    { label: "Profile", href: "/teacher/profile", icon: UserRound },
  ],
  STUDENT: [
    { label: "Dashboard", href: "/student/dashboard", icon: LayoutDashboard },
    { label: "Problems", icon: Code2, phase: "Phase 4" },
    { label: "Assignments", icon: ClipboardList, phase: "Phase 4" },
    { label: "Labs", icon: FlaskConical, phase: "Phase 4" },
    { label: "Leaderboard", icon: Trophy, phase: "Phase 6" },
    { label: "Submissions", icon: SquareTerminal, phase: "Phase 4" },
    { label: "Profile", href: "/student/profile", icon: UserRound },
  ],
};

export function getNavForRole(role: AppRole): NavItem[] {
  return ROLE_NAV[role];
}

export function getCurrentNavLabel(role: AppRole, pathname: string): string {
  const items = ROLE_NAV[role];
  const match = items.find(
    (item) =>
      item.href &&
      (pathname === item.href || pathname.startsWith(`${item.href}/`)),
  );
  return match?.label ?? "Workspace";
}
