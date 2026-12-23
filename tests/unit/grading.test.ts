import { describe, expect, it } from "vitest";
import {
  GRADE_STATUSES,
  GRADE_STATUS_LABELS,
  applyLatePenalty,
  computeQuestionAutoScore,
  gradePercentage,
  isGradeFinalized,
  isLateSubmission,
  roundPercent,
} from "@/lib/grading";

describe("grading status helpers", () => {
  it("exposes every grade status with a display label", () => {
    expect(GRADE_STATUSES).toEqual([
      "PENDING",
      "AUTO_GRADED",
      "NEEDS_REVIEW",
      "REVIEWED",
    ]);
    for (const status of GRADE_STATUSES) {
      expect(GRADE_STATUS_LABELS[status].length).toBeGreaterThan(0);
    }
    expect(GRADE_STATUS_LABELS.REVIEWED).toBe("Reviewed");
  });

  it("treats only REVIEWED grades as finalized", () => {
    expect(isGradeFinalized("REVIEWED")).toBe(true);
    expect(isGradeFinalized("PENDING")).toBe(false);
    expect(isGradeFinalized("AUTO_GRADED")).toBe(false);
    expect(isGradeFinalized("NEEDS_REVIEW")).toBe(false);
    expect(isGradeFinalized("UNKNOWN")).toBe(false);
  });
});

describe("isLateSubmission", () => {
  const dueAt = new Date("2026-12-20T18:00:00.000Z");

  it("is not late exactly at the deadline", () => {
    expect(isLateSubmission(dueAt, dueAt)).toBe(false);
  });

  it("is late one millisecond after the deadline", () => {
    expect(
      isLateSubmission(new Date(dueAt.getTime() + 1), dueAt),
    ).toBe(true);
  });

  it("is on time when submitted before the deadline", () => {
    expect(
      isLateSubmission(new Date(dueAt.getTime() - 60_000), dueAt),
    ).toBe(false);
  });
});

describe("applyLatePenalty", () => {
  it("returns the original points for on-time work", () => {
    expect(applyLatePenalty(25, 40, false)).toBe(25);
  });

  it("applies the configured percentage and floors fractional results", () => {
    expect(applyLatePenalty(25, 10, true)).toBe(22);
    expect(applyLatePenalty(10, 15, true)).toBe(8);
    expect(applyLatePenalty(7, 50, true)).toBe(3);
  });

  it("clamps negative points, penalties, and penalties over 100 percent", () => {
    expect(applyLatePenalty(-5, 10, false)).toBe(0);
    expect(applyLatePenalty(20, -10, true)).toBe(20);
    expect(applyLatePenalty(20, 150, true)).toBe(0);
    expect(applyLatePenalty(20, 100, true)).toBe(0);
  });

  it("truncates fractional inputs before applying the penalty", () => {
    expect(applyLatePenalty(20.9, 10.9, true)).toBe(18);
  });
});

describe("computeQuestionAutoScore", () => {
  const dueAt = new Date("2026-12-20T18:00:00.000Z");
  const onTime = new Date("2026-12-19T12:00:00.000Z");
  const late = new Date("2026-12-21T12:00:00.000Z");

  it("awards full points for an accepted on-time submission", () => {
    expect(
      computeQuestionAutoScore({
        points: 20,
        accepted: true,
        submittedAt: onTime,
        dueAt,
        allowLateSubmission: false,
        latePenaltyPercent: 50,
      }),
    ).toEqual({ score: 20, isLate: false, credited: true });
  });

  it("awards penalized points when a late submission is allowed", () => {
    expect(
      computeQuestionAutoScore({
        points: 25,
        accepted: true,
        submittedAt: late,
        dueAt,
        allowLateSubmission: true,
        latePenaltyPercent: 10,
      }),
    ).toEqual({ score: 22, isLate: true, credited: true });
  });

  it("awards no credit when late submissions are disallowed", () => {
    expect(
      computeQuestionAutoScore({
        points: 25,
        accepted: true,
        submittedAt: late,
        dueAt,
        allowLateSubmission: false,
        latePenaltyPercent: 10,
      }),
    ).toEqual({ score: 0, isLate: true, credited: false });
  });

  it("scores zero and is not late-flagged for non-accepted verdicts", () => {
    expect(
      computeQuestionAutoScore({
        points: 20,
        accepted: false,
        submittedAt: late,
        dueAt,
        allowLateSubmission: true,
        latePenaltyPercent: 10,
      }),
    ).toEqual({ score: 0, isLate: false, credited: false });
  });

  it("handles an accepted submission without a timestamp as on time", () => {
    expect(
      computeQuestionAutoScore({
        points: 15,
        accepted: true,
        submittedAt: null,
        dueAt,
        allowLateSubmission: false,
        latePenaltyPercent: 10,
      }),
    ).toEqual({ score: 15, isLate: false, credited: true });
  });

  it("handles zero-point questions", () => {
    expect(
      computeQuestionAutoScore({
        points: 0,
        accepted: true,
        submittedAt: onTime,
        dueAt,
        allowLateSubmission: true,
        latePenaltyPercent: 10,
      }),
    ).toEqual({ score: 0, isLate: false, credited: true });
  });
});

describe("percentage helpers", () => {
  it("computes percentages rounded to one decimal place", () => {
    expect(gradePercentage(1, 3)).toBe(33.3);
    expect(gradePercentage(2, 3)).toBe(66.7);
    expect(gradePercentage(20, 20)).toBe(100);
    expect(gradePercentage(0, 20)).toBe(0);
  });

  it("returns zero for a non-positive total", () => {
    expect(gradePercentage(5, 0)).toBe(0);
    expect(gradePercentage(5, -10)).toBe(0);
  });

  it("rounds and sanitizes percent values", () => {
    expect(roundPercent(12.345)).toBe(12.3);
    expect(roundPercent(12.35)).toBe(12.4);
    expect(roundPercent(Number.NaN)).toBe(0);
    expect(roundPercent(Number.POSITIVE_INFINITY)).toBe(0);
  });
});
