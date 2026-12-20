import { describe, expect, it } from "vitest";
import {
  AppError,
  ForbiddenError,
  ValidationError,
} from "@/server/api/errors";
import {
  assertProblemLimits,
  collectProblemReadinessIssues,
  isNoActiveLabError,
  isSuperAdmin,
  MEMORY_LIMIT_MAX_KB,
  MEMORY_LIMIT_MIN_KB,
  problemLockReasons,
  requireOverrideReason,
  slugifyTitle,
  TIME_LIMIT_MAX_MS,
  TIME_LIMIT_MIN_MS,
} from "@/server/services/teaching/shared";

describe("teaching shared helpers", () => {
  it("slugifies problem titles into stable URL-safe slugs", () => {
    expect(slugifyTitle("Sum of Digits!")).toBe("sum-of-digits");
    expect(slugifyTitle("  C++ Arrays: Part #2  ")).toBe("c-arrays-part-2");
    expect(slugifyTitle("édition")).toBe("edition");
    expect(slugifyTitle("!!!")).toBe("problem");
    expect(slugifyTitle("a".repeat(120))).toHaveLength(80);
  });

  it("requires a descriptive override reason", () => {
    expect(requireOverrideReason("  Needs correction ", "edit")).toBe(
      "Needs correction",
    );
    for (const value of [undefined, null, "", "   ", "tiny"]) {
      let caught: unknown;
      try {
        requireOverrideReason(value, "edit");
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(ValidationError);
      expect((caught as AppError).code).toBe("OVERRIDE_REASON_REQUIRED");
      expect((caught as AppError).statusCode).toBe(422);
    }
  });

  it("identifies super admins and no-active-lab errors", () => {
    expect(isSuperAdmin({ actorId: "admin", actorRole: "SUPER_ADMIN" })).toBe(
      true,
    );
    expect(isSuperAdmin({ actorId: "teacher", actorRole: "TEACHER" })).toBe(
      false,
    );
    expect(isNoActiveLabError(new ForbiddenError("x", "NO_ACTIVE_LAB"))).toBe(
      true,
    );
    expect(isNoActiveLabError(new ForbiddenError("x", "FORBIDDEN"))).toBe(false);
    expect(isNoActiveLabError(new Error("NO_ACTIVE_LAB"))).toBe(false);
  });

  it("collects problem readiness issues for missing templates and tests", () => {
    const issues = collectProblemReadinessIssues(
      {
        timeLimitMs: 2000,
        memoryLimitKb: 262144,
        templates: [],
        testCases: [{ isHidden: true }, { isHidden: true }],
      },
      "problem",
    );
    expect(issues.map((issue) => issue.path)).toEqual([
      "problem.starterCode",
      "problem.visibleTests",
    ]);

    const noHidden = collectProblemReadinessIssues(
      {
        timeLimitMs: 2000,
        memoryLimitKb: 262144,
        templates: [{ language: "PYTHON" }],
        testCases: [{ isHidden: false }],
      },
      "question",
    );
    expect(noHidden.map((issue) => issue.path)).toEqual(["question.hiddenTests"]);

    expect(
      collectProblemReadinessIssues(
        {
          timeLimitMs: TIME_LIMIT_MIN_MS,
          memoryLimitKb: MEMORY_LIMIT_MAX_KB,
          templates: [{ language: "C" }],
          testCases: [{ isHidden: false }, { isHidden: true }],
        },
        "problem",
      ),
    ).toEqual([]);
  });

  it("flags out-of-range limits with the matching paths", () => {
    const issues = collectProblemReadinessIssues(
      {
        timeLimitMs: TIME_LIMIT_MAX_MS + 1,
        memoryLimitKb: MEMORY_LIMIT_MIN_KB - 1,
        templates: [{ language: "PYTHON" }],
        testCases: [{ isHidden: false }, { isHidden: true }],
      },
      "question",
    );
    expect(issues.map((issue) => issue.path)).toEqual([
      "question.timeLimitMs",
      "question.memoryLimitKb",
    ]);
  });

  it("throws a validation error for invalid limits", () => {
    expect(() => assertProblemLimits(2000, 262144)).not.toThrow();
    let caught: unknown;
    try {
      assertProblemLimits(50, 512);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ValidationError);
    const error = caught as ValidationError;
    expect(error.code).toBe("VALIDATION_ERROR");
    expect(error.details).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "timeLimitMs" }),
        expect.objectContaining({ path: "memoryLimitKb" }),
      ]),
    );
  });

  it("computes problem lock reasons from status and published usage", () => {
    expect(
      problemLockReasons({ status: "DRAFT", assignmentQuestions: [] }),
    ).toEqual([]);
    expect(
      problemLockReasons({
        status: "DRAFT",
        assignmentQuestions: [
          { assignment: { status: "DRAFT" } },
          { assignment: { status: "ARCHIVED" } },
        ],
      }),
    ).toEqual([]);
    expect(
      problemLockReasons({
        status: "DRAFT",
        assignmentQuestions: [{ assignment: { status: "PUBLISHED" } }],
      }),
    ).toEqual(["Problem is used in a published assignment"]);
    expect(
      problemLockReasons({
        status: "PUBLISHED",
        assignmentQuestions: [{ assignment: { status: "PUBLISHED" } }],
      }),
    ).toEqual([
      "Problem is published",
      "Problem is used in a published assignment",
    ]);
    expect(
      problemLockReasons({ status: "ARCHIVED", assignmentQuestions: [] }),
    ).toEqual(["Problem is archived"]);
  });
});
