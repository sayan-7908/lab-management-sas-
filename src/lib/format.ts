import { ROLE_LABELS, type AppRole } from "@/lib/auth/roles";

export const COLLEGE_TIMEZONE = "Asia/Kolkata";

const dateTimeFormatter = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: COLLEGE_TIMEZONE,
});

const dateFormatter = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium",
  timeZone: COLLEGE_TIMEZONE,
});

export function formatDateTime(value: Date | string | null | undefined): string {
  if (!value) return "—";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return dateTimeFormatter.format(date);
}

/** Formats a date-only value (YYYY-MM-DD or UTC midnight) without timezone shifting. */
export function formatDateOnly(value: Date | string | null | undefined): string {
  if (!value) return "—";
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const date = new Date(`${value}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime())) return "—";
    return dateFormatter.format(date);
  }
  return formatDate(value);
}

export function formatDate(value: Date | string | null | undefined): string {
  if (!value) return "—";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return dateFormatter.format(date);
}

export function formatRoleLabel(role: AppRole): string {
  return ROLE_LABELS[role];
}

const AUDIT_ACTION_LABELS: Record<string, string> = {
  AUTH_LOGIN_SUCCESS: "Signed in",
  AUTH_LOGIN_FAILED: "Failed sign-in attempt",
  AUTH_ACCOUNT_LOCKED: "Account temporarily locked",
  AUTH_LOGOUT: "Signed out",
  USER_PASSWORD_CHANGED: "Password changed",
  ADMIN_PASSWORD_RESET: "Temporary password issued",
  DEPARTMENT_CREATED: "Department created",
  DEPARTMENT_UPDATED: "Department updated",
  DEPARTMENT_DELETED: "Department deleted",
  ACADEMIC_SESSION_CREATED: "Academic session created",
  ACADEMIC_SESSION_UPDATED: "Academic session updated",
  ACADEMIC_SESSION_DELETED: "Academic session deleted",
  SEMESTER_CREATED: "Semester created",
  SEMESTER_UPDATED: "Semester updated",
  SEMESTER_DELETED: "Semester deleted",
  BATCH_CREATED: "Batch created",
  BATCH_UPDATED: "Batch updated",
  BATCH_DELETED: "Batch deleted",
  COURSE_CREATED: "Course created",
  COURSE_UPDATED: "Course updated",
  COURSE_DELETED: "Course deleted",
  STUDENT_CREATED: "Student created",
  STUDENT_UPDATED: "Student updated",
  STUDENT_STATUS_CHANGED: "Student status changed",
  STUDENT_DELETED: "Student deleted",
  STUDENTS_EXPORTED: "Students exported",
  TEACHER_CREATED: "Teacher created",
  TEACHER_UPDATED: "Teacher updated",
  TEACHER_STATUS_CHANGED: "Teacher status changed",
  TEACHER_DELETED: "Teacher deleted",
  TEACHERS_EXPORTED: "Teachers exported",
  LAB_CREATED: "Lab created",
  LAB_UPDATED: "Lab updated",
  LAB_ARCHIVED: "Lab archived",
  LAB_TEACHER_ASSIGNED: "Lab teacher assigned",
  LAB_TEACHER_CHANGED: "Lab teacher changed",
  LAB_BATCH_ASSIGNED: "Batch assigned to lab",
  LAB_BATCH_REMOVED: "Batch removed from lab",
  LAB_ENROLLMENT_CREATED: "Student enrolled in lab",
  LAB_ENROLLMENT_REACTIVATED: "Lab enrollment reactivated",
  LAB_ENROLLMENT_STATUS_CHANGED: "Lab enrollment status changed",
  LAB_SCHEDULE_CREATED: "Lab schedule created",
  LAB_SCHEDULE_UPDATED: "Lab schedule updated",
  LAB_SCHEDULE_DELETED: "Lab schedule deleted",
  LABS_EXPORTED: "Labs exported",
  ANNOUNCEMENT_CREATED: "Announcement created",
  ANNOUNCEMENT_UPDATED: "Announcement updated",
  ANNOUNCEMENT_DELETED: "Announcement deleted",
  SYSTEM_SETTINGS_UPDATED: "System settings updated",
  AUDIT_LOGS_EXPORTED: "Audit logs exported",
};

export function formatAuditAction(action: string): string {
  const known = AUDIT_ACTION_LABELS[action];
  if (known) return known;
  const words = action
    .toLowerCase()
    .split("_")
    .filter(Boolean)
    .join(" ");
  return words.length > 0 ? words.charAt(0).toUpperCase() + words.slice(1) : action;
}

const DAY_LABELS = [
  "",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

export function formatDayOfWeek(day: number | string): string {
  return DAY_LABELS[Number(day)] ?? `Day ${day}`;
}

const AUDIENCE_LABELS: Record<string, string> = {
  ALL: "Everyone",
  ROLE: "Role",
  DEPARTMENT: "Department",
  LAB: "Lab",
};

export function formatAnnouncementAudience(audience: string): string {
  return AUDIENCE_LABELS[audience] ?? audience;
}

const PRIORITY_LABELS: Record<string, string> = {
  NORMAL: "Normal",
  IMPORTANT: "Important",
  URGENT: "Urgent",
};

export function formatAnnouncementPriority(priority: string): string {
  return PRIORITY_LABELS[priority] ?? priority;
}

export function getInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0]?.charAt(0) ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1]?.charAt(0) ?? "") : "";
  return `${first}${last}`.toUpperCase() || "?";
}

export function getFirstName(name: string): string {
  const first = name.trim().split(/\s+/)[0];
  return first && first.length > 0 ? first : name;
}
