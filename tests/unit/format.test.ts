import { describe, expect, it } from "vitest";
import {
  formatAuditAction,
  formatDate,
  formatDateTime,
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
