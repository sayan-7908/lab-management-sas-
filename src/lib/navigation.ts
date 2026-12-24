import {
  Award,
  Bell,
  BookOpen,
  Building2,
  ChartColumn,
  ClipboardList,
  Code2,
  FileText,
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
    { label: "Assignments", href: "/admin/assignments", icon: ClipboardList },
    { label: "Grades", href: "/admin/grades", icon: Award },
    { label: "Problem Bank", href: "/admin/problems", icon: LibraryBig },
    { label: "Analytics", href: "/admin/analytics", icon: ChartColumn },
    { label: "Leaderboards", href: "/admin/leaderboards", icon: Trophy },
    { label: "Reports", href: "/admin/reports", icon: FileText },
    { label: "Announcements", href: "/admin/announcements", icon: Megaphone },
    { label: "Notifications", href: "/notifications", icon: Bell },
    { label: "Audit Logs", href: "/admin/audit-logs", icon: ScrollText },
    { label: "Settings", href: "/admin/settings", icon: Settings },
    { label: "Profile", href: "/admin/profile", icon: UserRound },
  ],
  TEACHER: [
    { label: "Dashboard", href: "/teacher/dashboard", icon: LayoutDashboard },
    { label: "My Lab", href: "/teacher/lab", icon: FlaskConical },
    { label: "Students", href: "/teacher/students", icon: Users },
    { label: "Assignments", href: "/teacher/assignments", icon: ClipboardList },
    { label: "Question Bank", href: "/teacher/problems", icon: LibraryBig },
    { label: "Submissions", href: "/teacher/submissions", icon: SquareTerminal },
    { label: "Gradebook", href: "/teacher/grades", icon: Award },
    { label: "Analytics", href: "/teacher/analytics", icon: ChartColumn },
    { label: "Leaderboard", href: "/teacher/leaderboard", icon: Trophy },
    { label: "Notifications", href: "/notifications", icon: Bell },
    { label: "Profile", href: "/teacher/profile", icon: UserRound },
  ],
  STUDENT: [
    { label: "Dashboard", href: "/student/dashboard", icon: LayoutDashboard },
    { label: "Problems", href: "/student/problems", icon: Code2 },
    { label: "Assignments", href: "/student/assignments", icon: ClipboardList },
    { label: "Labs", href: "/student/labs", icon: FlaskConical },
    { label: "Grades", href: "/student/grades", icon: Award },
    { label: "Leaderboard", href: "/student/leaderboard", icon: Trophy },
    { label: "Notifications", href: "/notifications", icon: Bell },
    { label: "Submissions", href: "/student/submissions", icon: SquareTerminal },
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
  if (match) return match.label;
  if (pathname === "/search" || pathname.startsWith("/search/")) return "Search";
  return "Workspace";
}
