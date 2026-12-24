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
  ASSIGNMENT_CREATED: "Assignment created",
  ASSIGNMENT_UPDATED: "Assignment updated",
  ASSIGNMENT_DELETED: "Assignment deleted",
  ASSIGNMENT_PUBLISHED: "Assignment published",
  ASSIGNMENT_ARCHIVED: "Assignment archived",
  ASSIGNMENT_OVERRIDE_UPDATED: "Assignment updated by super-admin override",
  ASSIGNMENT_OVERRIDE_UNPUBLISHED: "Assignment returned to draft by override",
  ASSIGNMENT_QUESTION_ADDED: "Assignment question added",
  ASSIGNMENT_QUESTION_UPDATED: "Assignment question updated",
  ASSIGNMENT_QUESTION_REMOVED: "Assignment question removed",
  ASSIGNMENT_QUESTIONS_REORDERED: "Assignment questions reordered",
  ASSIGNMENT_QUESTION_OVERRIDE_ADDED: "Assignment question added by override",
  ASSIGNMENT_QUESTION_OVERRIDE_UPDATED: "Assignment question updated by override",
  ASSIGNMENT_QUESTION_OVERRIDE_REMOVED: "Assignment question removed by override",
  ASSIGNMENT_QUESTIONS_OVERRIDE_REORDERED: "Assignment questions reordered by override",
  PROBLEM_CREATED: "Problem created",
  PROBLEM_UPDATED: "Problem updated",
  PROBLEM_DELETED: "Problem deleted",
  PROBLEM_PUBLISHED: "Problem published",
  PROBLEM_ARCHIVED: "Problem archived",
  PROBLEM_OVERRIDE_UPDATED: "Problem updated by super-admin override",
  PROBLEM_OVERRIDE_STATUS_CHANGED: "Problem status changed by override",
  TEST_CASE_CREATED: "Test case created",
  TEST_CASE_UPDATED: "Test case updated",
  TEST_CASE_DELETED: "Test case deleted",
  TEST_CASES_REORDERED: "Test cases reordered",
  TEST_CASE_OVERRIDE_CREATED: "Test case created by override",
  TEST_CASE_OVERRIDE_UPDATED: "Test case updated by override",
  TEST_CASE_OVERRIDE_DELETED: "Test case deleted by override",
  TEST_CASES_OVERRIDE_REORDERED: "Test cases reordered by override",
  GRADE_MARKS_ADJUSTED: "Grade marks adjusted",
  GRADE_OVERRIDE_MARKS_ADJUSTED: "Grade marks adjusted by override",
  GRADE_FEEDBACK_UPDATED: "Grade feedback updated",
  GRADE_OVERRIDE_FEEDBACK_UPDATED: "Grade feedback updated by override",
  GRADE_FINALIZED: "Grade finalized",
  GRADE_OVERRIDE_FINALIZATION_UPDATED: "Finalized grade updated by override",
  GRADE_RECALCULATED: "Grade recalculated",
  GRADE_OVERRIDE_RECALCULATED: "Grade recalculated by override",
  ASSIGNMENT_RESULTS_EXPORTED: "Assignment results exported",
  LAB_PERFORMANCE_EXPORTED: "Lab performance exported",
  LEADERBOARDS_REBUILT: "Leaderboard snapshots rebuilt",
  LEADERBOARD_WEIGHTS_UPDATED: "Leaderboard weights updated",
  ADMIN_REPORT_EXPORTED: "Admin report exported",
  TEACHER_REPORT_EXPORTED: "Teacher report exported",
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

const DIFFICULTY_LABELS: Record<string, string> = {
  EASY: "Easy",
  MEDIUM: "Medium",
  HARD: "Hard",
};

export function formatDifficulty(difficulty: string): string {
  return DIFFICULTY_LABELS[difficulty] ?? difficulty;
}

const LANGUAGE_LABELS: Record<string, string> = {
  PYTHON: "Python",
  C: "C",
  CPP: "C++",
  JAVA: "Java",
  JAVASCRIPT: "JavaScript",
};

export function formatLanguage(language: string): string {
  return LANGUAGE_LABELS[language] ?? language;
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
