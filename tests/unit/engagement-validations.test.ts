import { describe, expect, it } from "vitest";
import {
  adminLeaderboardQuerySchema,
  adminReportQuerySchema,
  leaderboardRebuildSchema,
  leaderboardWeightsUpdateSchema,
  notificationListQuerySchema,
  searchQuerySchema,
  studentLeaderboardQuerySchema,
  teacherLeaderboardQuerySchema,
  teacherReportQuerySchema,
} from "@/lib/validations/engagement";

const ID = "11111111-1111-4111-8111-111111111111";
const ID_TWO = "22222222-2222-4222-8222-222222222222";

describe("leaderboard validation schemas", () => {
  it("applies admin defaults and requires IDs for department and lab scopes", () => {
    expect(adminLeaderboardQuerySchema.parse({})).toEqual({
      scope: "COLLEGE",
      period: "ALL_TIME",
      limit: 50,
    });
    expect(
      adminLeaderboardQuerySchema.parse({
        scope: "DEPARTMENT",
        scopeId: ID,
        period: "WEEKLY",
        limit: "10",
      }),
    ).toMatchObject({ scope: "DEPARTMENT", scopeId: ID, limit: 10 });

    for (const scope of ["DEPARTMENT", "LAB"]) {
      const result = adminLeaderboardQuerySchema.safeParse({ scope });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0]?.path).toEqual(["scopeId"]);
      }
    }
    expect(
      adminLeaderboardQuerySchema.safeParse({ scope: "LAB", scopeId: "bad" })
        .success,
    ).toBe(false);
    expect(
      adminLeaderboardQuerySchema.safeParse({ scope: "COLLEGE", scopeId: "bad" })
        .success,
    ).toBe(false);
    expect(
      adminLeaderboardQuerySchema.safeParse({ period: "DAILY" }).success,
    ).toBe(false);
    expect(
      adminLeaderboardQuerySchema.safeParse({ limit: "101" }).success,
    ).toBe(false);
  });

  it("restricts teacher scopes and validates optional scope IDs", () => {
    expect(teacherLeaderboardQuerySchema.parse({})).toEqual({
      scope: "LAB",
      period: "ALL_TIME",
      limit: 50,
    });
    expect(
      teacherLeaderboardQuerySchema.parse({ scope: "COLLEGE", period: "MONTHLY" }),
    ).toMatchObject({ scope: "COLLEGE", period: "MONTHLY" });
    expect(
      teacherLeaderboardQuerySchema.safeParse({ scope: "DEPARTMENT" }).success,
    ).toBe(false);
    expect(
      teacherLeaderboardQuerySchema.safeParse({ scopeId: "not-a-uuid" }).success,
    ).toBe(false);
    expect(
      teacherLeaderboardQuerySchema.parse({ scope: "LAB", scopeId: ID }).scopeId,
    ).toBe(ID);
  });

  it("requires an enrolled lab ID for student lab scope only", () => {
    expect(studentLeaderboardQuerySchema.parse({})).toMatchObject({
      scope: "COLLEGE",
      period: "ALL_TIME",
      limit: 50,
    });
    expect(
      studentLeaderboardQuerySchema.parse({ scope: "DEPARTMENT" }),
    ).toMatchObject({ scope: "DEPARTMENT" });
    expect(
      studentLeaderboardQuerySchema.safeParse({ scope: "LAB" }).success,
    ).toBe(false);
    expect(
      studentLeaderboardQuerySchema.safeParse({ scope: "LAB", scopeId: "bad" })
        .success,
    ).toBe(false);
    expect(
      studentLeaderboardQuerySchema.parse({ scope: "LAB", scopeId: ID }).scopeId,
    ).toBe(ID);
  });

  it("validates leaderboard weight updates", () => {
    expect(leaderboardWeightsUpdateSchema.safeParse({}).success).toBe(false);
    expect(leaderboardWeightsUpdateSchema.parse({ easyPoints: "15" })).toEqual({
      easyPoints: 15,
    });
    expect(
      leaderboardWeightsUpdateSchema.safeParse({ hardPoints: -1 }).success,
    ).toBe(false);
    expect(
      leaderboardWeightsUpdateSchema.safeParse({ hardPoints: 1_001 }).success,
    ).toBe(false);
    expect(
      leaderboardWeightsUpdateSchema.safeParse({ mediumPoints: 1.5 }).success,
    ).toBe(false);
    expect(
      leaderboardWeightsUpdateSchema.safeParse({ assignmentPointsCap: 100_001 })
        .success,
    ).toBe(false);
    expect(
      leaderboardWeightsUpdateSchema.safeParse({ activeDaysCap: 3_661 }).success,
    ).toBe(false);
    expect(
      leaderboardWeightsUpdateSchema.parse({
        easyPoints: 0,
        activeDaysCap: 3_660,
      }),
    ).toEqual({ easyPoints: 0, activeDaysCap: 3_660 });
  });

  it("validates rebuild scope combinations", () => {
    expect(leaderboardRebuildSchema.parse({})).toEqual({});
    expect(
      leaderboardRebuildSchema.parse({
        scope: "LAB",
        scopeId: ID,
        period: "WEEKLY",
      }),
    ).toEqual({ scope: "LAB", scopeId: ID, period: "WEEKLY" });

    const missingScopeId = leaderboardRebuildSchema.safeParse({
      scope: "DEPARTMENT",
    });
    expect(missingScopeId.success).toBe(false);
    if (!missingScopeId.success) {
      expect(missingScopeId.error.issues[0]?.path).toEqual(["scopeId"]);
    }

    const missingScope = leaderboardRebuildSchema.safeParse({ scopeId: ID });
    expect(missingScope.success).toBe(false);
    if (!missingScope.success) {
      expect(missingScope.error.issues[0]?.path).toEqual(["scope"]);
    }

    expect(
      leaderboardRebuildSchema.safeParse({ scope: "COLLEGE", scopeId: "bad" })
        .success,
    ).toBe(false);
    expect(
      leaderboardRebuildSchema.safeParse({ scope: "COLLEGE", scopeId: ID })
        .success,
    ).toBe(true);
  });
});

describe("notifications, search, and report validation schemas", () => {
  it("parses notification list filters and defaults", () => {
    expect(notificationListQuerySchema.parse({})).toEqual({
      page: 1,
      pageSize: 20,
    });
    expect(
      notificationListQuerySchema.parse({
        page: "2",
        pageSize: "50",
        unreadOnly: "true",
      }),
    ).toEqual({ page: 2, pageSize: 50, unreadOnly: true });
    expect(
      notificationListQuerySchema.parse({ unreadOnly: "false" }).unreadOnly,
    ).toBe(false);
    expect(
      notificationListQuerySchema.safeParse({ unreadOnly: "yes" }).success,
    ).toBe(false);
    expect(notificationListQuerySchema.safeParse({ pageSize: "101" }).success).toBe(
      false,
    );
  });

  it("requires bounded search text and validates limits", () => {
    expect(searchQuerySchema.parse({ q: "  loops  " })).toEqual({
      q: "loops",
      limit: 5,
    });
    expect(searchQuerySchema.parse({ q: "ab", limit: "20" }).limit).toBe(20);
    expect(searchQuerySchema.safeParse({}).success).toBe(false);
    expect(searchQuerySchema.safeParse({ q: "a" }).success).toBe(false);
    expect(searchQuerySchema.safeParse({ q: "a".repeat(101) }).success).toBe(false);
    expect(searchQuerySchema.safeParse({ q: "abc", limit: "21" }).success).toBe(
      false,
    );
    expect(searchQuerySchema.safeParse({ q: "abc", limit: "0" }).success).toBe(
      false,
    );
  });

  it("validates admin report queries and scopes", () => {
    expect(
      adminReportQuerySchema.parse({ type: "analytics-summary" }),
    ).toMatchObject({
      type: "analytics-summary",
      format: "csv",
      scope: "COLLEGE",
      period: "ALL_TIME",
    });
    expect(
      adminReportQuerySchema.safeParse({ type: "leaderboard", scope: "LAB" })
        .success,
    ).toBe(false);
    expect(
      adminReportQuerySchema.safeParse({
        type: "leaderboard",
        scope: "LAB",
        scopeId: "bad",
      }).success,
    ).toBe(false);
    expect(
      adminReportQuerySchema.parse({
        type: "leaderboard",
        scope: "DEPARTMENT",
        scopeId: ID,
        format: "pdf",
        period: "WEEKLY",
      }),
    ).toMatchObject({ scopeId: ID, format: "pdf", period: "WEEKLY" });
    expect(adminReportQuerySchema.safeParse({ type: "unknown" }).success).toBe(
      false,
    );
    expect(
      adminReportQuerySchema.safeParse({
        type: "department-performance",
        scopeId: "bad",
      }).success,
    ).toBe(false);
  });

  it("validates teacher report queries and assignment result requirement", () => {
    expect(
      teacherReportQuerySchema.parse({ type: "leaderboard" }),
    ).toMatchObject({ format: "csv", period: "ALL_TIME" });
    expect(
      teacherReportQuerySchema.parse({
        type: "assignment-results",
        assignmentId: ID_TWO,
      }),
    ).toMatchObject({ assignmentId: ID_TWO });

    const missing = teacherReportQuerySchema.safeParse({
      type: "assignment-results",
    });
    expect(missing.success).toBe(false);
    if (!missing.success) {
      expect(missing.error.issues[0]?.path).toEqual(["assignmentId"]);
    }
    expect(
      teacherReportQuerySchema.safeParse({
        type: "assignment-results",
        assignmentId: "bad",
      }).success,
    ).toBe(false);
    expect(teacherReportQuerySchema.safeParse({ type: "lab" }).success).toBe(
      false,
    );
  });
});
