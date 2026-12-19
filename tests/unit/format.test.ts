import { describe, expect, it } from "vitest";
import {
  formatAnnouncementAudience,
  formatAnnouncementPriority,
  formatAuditAction,
  formatDate,
  formatDateOnly,
  formatDateTime,
  formatDayOfWeek,
  formatRoleLabel,
  getFirstName,
  getInitials,
} from "@/lib/format";

describe("format helpers", () => {
  it("formats role labels", () => {
    expect(formatRoleLabel("SUPER_ADMIN")).toBe("Super Admin");
    expect(formatRoleLabel("TEACHER")).toBe("Teacher");
    expect(formatRoleLabel("STUDENT")).toBe("Student");
  });

  it("formats known and unknown audit actions", () => {
    expect(formatAuditAction("AUTH_LOGIN_SUCCESS")).toBe("Signed in");
    expect(formatAuditAction("ADMIN_PASSWORD_RESET")).toBe("Temporary password issued");
    expect(formatAuditAction("LAB_TEACHER_ASSIGNED")).toBe("Lab teacher assigned");
    expect(formatAuditAction("STUDENTS_EXPORTED")).toBe("Students exported");
    expect(formatAuditAction("SOME_NEW_ACTION")).toBe("Some new action");
  });

  it("formats date-only values without timezone shifting", () => {
    expect(formatDateOnly("2026-07-01")).toContain("2026");
    expect(formatDateOnly("2026-07-01")).toContain("Jul");
    expect(formatDateOnly(null)).toBe("—");
    expect(formatDateOnly("bad-date")).toBe("—");
  });

  it("formats days of week, audiences, and priorities", () => {
    expect(formatDayOfWeek(1)).toBe("Monday");
    expect(formatDayOfWeek("7")).toBe("Sunday");
    expect(formatDayOfWeek(99)).toBe("Day 99");
    expect(formatAnnouncementAudience("ALL")).toBe("Everyone");
    expect(formatAnnouncementAudience("DEPARTMENT")).toBe("Department");
    expect(formatAnnouncementAudience("CUSTOM")).toBe("CUSTOM");
    expect(formatAnnouncementPriority("URGENT")).toBe("Urgent");
  });

  it("formats dates in the college timezone and handles empty values", () => {
    const value = "2026-12-19T10:30:00.000Z";
    expect(formatDateTime(value)).toContain("2026");
    expect(formatDate(value)).toContain("2026");
    expect(formatDateTime(null)).toBe("—");
    expect(formatDate(undefined)).toBe("—");
    expect(formatDate("not-a-date")).toBe("—");
  });

  it("derives initials and first names safely", () => {
    expect(getInitials("Aarav Mehta")).toBe("AM");
    expect(getInitials("Dr. Ananya Sharma")).toBe("DS");
    expect(getInitials("Madonna")).toBe("M");
    expect(getInitials("   ")).toBe("?");
    expect(getFirstName("  Sayan Das ")).toBe("Sayan");
    expect(getFirstName("")).toBe("");
  });
});
