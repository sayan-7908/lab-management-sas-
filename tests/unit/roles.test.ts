import { describe, expect, it } from "vitest";
import { resolvePostLoginDestination } from "@/lib/auth/redirect";
import {
  canRoleAccessPath,
  getRoleForPath,
  getRoleHomePath,
  getSafeCallbackUrl,
  isApiPath,
  isAppRole,
  isAuthInfrastructurePath,
  isPublicApiPath,
  isPublicPagePath,
  ROLE_HOME_PATH,
  ROLE_LABELS,
} from "@/lib/auth/roles";
import { isSessionStillValid } from "@/server/auth/session-validation";

describe("role helpers", () => {
  it("maps roles to labels and home paths", () => {
    expect(ROLE_LABELS).toEqual({
      SUPER_ADMIN: "Super Admin",
      TEACHER: "Teacher",
      STUDENT: "Student",
    });
    expect(getRoleHomePath("SUPER_ADMIN")).toBe("/admin/dashboard");
    expect(getRoleHomePath("TEACHER")).toBe("/teacher/dashboard");
    expect(getRoleHomePath("STUDENT")).toBe("/student/dashboard");
    expect(isAppRole("TEACHER")).toBe(true);
    expect(isAppRole("ADMIN")).toBe(false);
    expect(isAppRole(undefined)).toBe(false);
  });

  it("identifies the owning role of a path prefix", () => {
    expect(getRoleForPath("/admin")).toBe("SUPER_ADMIN");
    expect(getRoleForPath("/admin/dashboard")).toBe("SUPER_ADMIN");
    expect(getRoleForPath("/teacher/profile")).toBe("TEACHER");
    expect(getRoleForPath("/student/dashboard")).toBe("STUDENT");
    expect(getRoleForPath("/change-password")).toBeNull();
    expect(getRoleForPath("/")).toBeNull();
    expect(getRoleForPath("/administrator")).toBeNull();
  });

  it("checks role access and public path classification", () => {
    expect(canRoleAccessPath("STUDENT", "/student/dashboard")).toBe(true);
    expect(canRoleAccessPath("STUDENT", "/admin/dashboard")).toBe(false);
    expect(canRoleAccessPath("TEACHER", "/change-password")).toBe(true);

    expect(isPublicPagePath("/login")).toBe(true);
    expect(isPublicPagePath("/admin/dashboard")).toBe(false);
    expect(isAuthInfrastructurePath("/api/auth/csrf")).toBe(true);
    expect(isAuthInfrastructurePath("/api/auth/callback/credentials")).toBe(true);
    expect(isAuthInfrastructurePath("/api/v1/me")).toBe(false);
    expect(isPublicApiPath("/api/v1/health")).toBe(true);
    expect(isPublicApiPath("/api/v1/me")).toBe(false);
    expect(isApiPath("/api/v1/health")).toBe(true);
    expect(isApiPath("/apix")).toBe(false);
  });
});

describe("getSafeCallbackUrl", () => {
  it("allows same-site relative paths", () => {
    expect(getSafeCallbackUrl("/student/dashboard", "/fallback")).toBe(
      "/student/dashboard",
    );
    expect(getSafeCallbackUrl("/teacher/dashboard?tab=lab", "/fallback")).toBe(
      "/teacher/dashboard?tab=lab",
    );
  });

  it.each([
    "https://evil.example/steal",
    "http://evil.example",
    "//evil.example/path",
    "/\\evil.example",
    "javascript:alert(1)",
    "student/dashboard",
    "",
  ])("rejects unsafe callback %j", (value) => {
    expect(getSafeCallbackUrl(value, "/fallback")).toBe("/fallback");
  });

  it("falls back when no callback is provided", () => {
    expect(getSafeCallbackUrl(undefined, "/fallback")).toBe("/fallback");
    expect(getSafeCallbackUrl(null, "/fallback")).toBe("/fallback");
  });
});

describe("resolvePostLoginDestination", () => {
  it("always forces a password change when required", () => {
    expect(
      resolvePostLoginDestination("SUPER_ADMIN", true, "/admin/profile"),
    ).toBe("/change-password");
  });

  it("keeps same-role callback destinations", () => {
    expect(
      resolvePostLoginDestination("STUDENT", false, "/student/profile?section=labs"),
    ).toBe("/student/profile?section=labs");
    expect(resolvePostLoginDestination("TEACHER", false, "/teacher/dashboard")).toBe(
      "/teacher/dashboard",
    );
    expect(resolvePostLoginDestination("SUPER_ADMIN", false, "/admin/profile#security")).toBe(
      "/admin/profile#security",
    );
  });

  it("rejects cross-role or unsafe callback destinations", () => {
    expect(resolvePostLoginDestination("STUDENT", false, "/admin/dashboard")).toBe(
      ROLE_HOME_PATH.STUDENT,
    );
    expect(resolvePostLoginDestination("TEACHER", false, "/student/dashboard")).toBe(
      ROLE_HOME_PATH.TEACHER,
    );
    expect(resolvePostLoginDestination("SUPER_ADMIN", false, "https://evil.example")).toBe(
      ROLE_HOME_PATH.SUPER_ADMIN,
    );
    expect(resolvePostLoginDestination("STUDENT", false, "//evil.example")).toBe(
      ROLE_HOME_PATH.STUDENT,
    );
  });

  it("sends shared or auth paths to the role home", () => {
    for (const path of [undefined, "/", "/login", "/change-password", "/api/v1/me"]) {
      expect(resolvePostLoginDestination("TEACHER", false, path)).toBe(
        ROLE_HOME_PATH.TEACHER,
      );
    }
  });
});

describe("isSessionStillValid", () => {
  const dbUser = {
    id: "user-1",
    role: "STUDENT" as const,
    status: "ACTIVE" as const,
    deletedAt: null,
    sessionVersion: 3,
  };
  const token = { id: "user-1", role: "STUDENT", sessionVersion: 3 };

  it("accepts an active, matching session", () => {
    expect(isSessionStillValid(dbUser, token)).toBe(true);
  });

  it("rejects deleted, inactive, or suspended accounts", () => {
    expect(isSessionStillValid({ ...dbUser, deletedAt: new Date() }, token)).toBe(false);
    expect(isSessionStillValid({ ...dbUser, status: "INACTIVE" }, token)).toBe(false);
    expect(isSessionStillValid({ ...dbUser, status: "SUSPENDED" }, token)).toBe(false);
  });

  it("rejects mismatched or malformed token claims", () => {
    expect(isSessionStillValid(dbUser, { ...token, role: "SUPER_ADMIN" })).toBe(false);
    expect(isSessionStillValid(dbUser, { ...token, role: "UNKNOWN" })).toBe(false);
    expect(isSessionStillValid(dbUser, { ...token, id: undefined })).toBe(false);
    expect(isSessionStillValid(dbUser, { ...token, id: "" })).toBe(false);
    expect(isSessionStillValid(dbUser, { ...token, sessionVersion: 2 })).toBe(false);
    expect(isSessionStillValid(dbUser, { ...token, sessionVersion: "3" })).toBe(false);
    expect(isSessionStillValid({ ...dbUser, role: "TEACHER" }, token)).toBe(false);
  });
});
