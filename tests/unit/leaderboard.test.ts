import { describe, expect, it } from "vitest";
import {
  DEFAULT_LEADERBOARD_WEIGHTS,
  LEADERBOARD_SCOPE_LABELS,
  addDaysToLocalDateKey,
  calculateCurrentStreak,
  calculateLeaderboardScore,
  isWithinPeriod,
  isoWeekKeyFromLocalDate,
  isValidTimeZone,
  leaderboardCacheKey,
  leaderboardScopeScopeId,
  localDateKey,
  normalizeLeaderboardWeights,
  normalizeTimeZone,
  periodKeyFor,
  rankLeaderboardEntries,
  resolvePeriodWindow,
  type LeaderboardAssignmentGrade,
  type LeaderboardSubmission,
  type RankableLeaderboardEntry,
} from "@/lib/leaderboard";

function submission(
  problemId: string,
  difficulty: LeaderboardSubmission["difficulty"],
  status: LeaderboardSubmission["status"],
  submittedAt: string,
): LeaderboardSubmission {
  return {
    problemId,
    difficulty,
    status,
    submittedAt: new Date(submittedAt),
  };
}

function grade(
  finalScore: number,
  totalMarks: number,
  status: LeaderboardAssignmentGrade["status"],
  dueAt = "2026-12-22T12:00:00.000Z",
): LeaderboardAssignmentGrade {
  return { finalScore, totalMarks, status, dueAt: new Date(dueAt) };
}

describe("leaderboard timezone and period windows", () => {
  it("validates and normalizes IANA timezones", () => {
    expect(isValidTimeZone("Asia/Kolkata")).toBe(true);
    expect(isValidTimeZone("UTC")).toBe(true);
    expect(isValidTimeZone("Not/AZone")).toBe(false);
    expect(isValidTimeZone("")).toBe(false);
    expect(normalizeTimeZone("Asia/Kolkata")).toBe("Asia/Kolkata");
    expect(normalizeTimeZone("Not/AZone")).toBe("Asia/Kolkata");
    expect(normalizeTimeZone(null, "UTC")).toBe("UTC");
    expect(normalizeTimeZone("", "UTC")).toBe("UTC");
  });

  it("resolves local calendar dates and day arithmetic across boundaries", () => {
    const instant = new Date("2026-01-31T19:00:00.000Z");
    expect(localDateKey(instant, "Asia/Kolkata")).toBe("2026-02-01");
    expect(localDateKey(instant, "UTC")).toBe("2026-01-31");
    expect(addDaysToLocalDateKey("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDaysToLocalDateKey("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDaysToLocalDateKey("2028-03-01", -1)).toBe("2028-02-29");
  });

  it("computes ISO week keys", () => {
    expect(isoWeekKeyFromLocalDate(2026, 12, 23)).toBe("2026-W52");
    expect(isoWeekKeyFromLocalDate(2026, 1, 1)).toBe("2026-W01");
    expect(isoWeekKeyFromLocalDate(2025, 12, 31)).toBe("2026-W01");
    expect(isoWeekKeyFromLocalDate(2027, 1, 1)).toBe("2026-W53");
  });

  it("resolves weekly windows in the configured timezone (Monday 00:00 local)", () => {
    const now = new Date("2026-12-23T12:00:00.000Z");
    const window = resolvePeriodWindow("WEEKLY", now, "Asia/Kolkata");
    expect(window).toEqual({
      period: "WEEKLY",
      periodKey: "2026-W52",
      start: new Date("2026-12-20T18:30:00.000Z"),
      end: new Date("2026-12-27T18:30:00.000Z"),
      timeZone: "Asia/Kolkata",
    });
    expect(isWithinPeriod(window.start!, window)).toBe(true);
    expect(isWithinPeriod(new Date("2026-12-20T18:29:59.999Z"), window)).toBe(
      false,
    );
    expect(isWithinPeriod(new Date("2026-12-27T18:29:59.999Z"), window)).toBe(
      true,
    );
    expect(isWithinPeriod(window.end!, window)).toBe(false);
  });

  it("resolves monthly windows by local month and falls back for invalid zones", () => {
    const instant = new Date("2026-01-31T20:00:00.000Z");
    const ist = resolvePeriodWindow("MONTHLY", instant, "Asia/Kolkata");
    expect(ist).toEqual({
      period: "MONTHLY",
      periodKey: "2026-02",
      start: new Date("2026-01-31T18:30:00.000Z"),
      end: new Date("2026-02-28T18:30:00.000Z"),
      timeZone: "Asia/Kolkata",
    });
    const utc = resolvePeriodWindow("MONTHLY", instant, "UTC");
    expect(utc.periodKey).toBe("2026-01");
    expect(utc.start).toEqual(new Date("2026-01-01T00:00:00.000Z"));
    expect(utc.end).toEqual(new Date("2026-02-01T00:00:00.000Z"));

    const allTime = resolvePeriodWindow("ALL_TIME", instant, "Asia/Kolkata");
    expect(allTime).toEqual({
      period: "ALL_TIME",
      periodKey: "ALL",
      start: null,
      end: null,
      timeZone: "Asia/Kolkata",
    });
    expect(periodKeyFor("WEEKLY", instant, "Asia/Kolkata")).toBe("2026-W05");
    // Invalid zones fall back to the college default (Asia/Kolkata).
    expect(periodKeyFor("MONTHLY", instant, "Invalid/Zone")).toBe("2026-02");
  });
});

describe("leaderboard streak calculation", () => {
  it("counts consecutive local calendar days ending today or yesterday", () => {
    const now = new Date("2026-12-23T12:00:00.000Z");
    const accepted = [
      new Date("2026-12-18T12:00:00.000Z"),
      new Date("2026-12-21T12:00:00.000Z"),
      new Date("2026-12-22T12:00:00.000Z"),
      new Date("2026-12-23T06:00:00.000Z"),
    ];
    expect(calculateCurrentStreak(accepted, now, "Asia/Kolkata")).toBe(3);
    expect(calculateCurrentStreak(accepted, now, "Asia/Kolkata", 2)).toBe(2);
    expect(
      calculateCurrentStreak(accepted.slice(1, 3), now, "Asia/Kolkata"),
    ).toBe(2);
    expect(
      calculateCurrentStreak([new Date("2026-12-20T12:00:00.000Z")], now),
    ).toBe(0);
    expect(calculateCurrentStreak([], now)).toBe(0);
  });
});

describe("leaderboard scoring formula", () => {
  it("computes weighted coding, assignment, and consistency points", () => {
    const now = new Date("2026-12-23T12:00:00.000Z");
    const result = calculateLeaderboardScore({
      acceptedTimestamps: [
        new Date("2026-12-18T12:00:00.000Z"),
        new Date("2026-12-21T12:00:00.000Z"),
        new Date("2026-12-22T12:00:00.000Z"),
        new Date("2026-12-23T06:00:00.000Z"),
        new Date("2026-12-23T07:00:00.000Z"),
      ],
      periodSubmissions: [
        submission("p1", "EASY", "ACCEPTED", "2026-12-21T12:00:00.000Z"),
        submission("p1", "EASY", "ACCEPTED", "2026-12-22T12:00:00.000Z"),
        submission("p2", "MEDIUM", "ACCEPTED", "2026-12-22T12:00:00.000Z"),
        submission("p3", "HARD", "WRONG_ANSWER", "2026-12-22T13:00:00.000Z"),
        submission("p4", "HARD", "ACCEPTED", "2026-12-23T06:00:00.000Z"),
        submission("p5", "EASY", "ACCEPTED", "2026-12-23T07:00:00.000Z"),
      ],
      periodAssignmentGrades: [
        grade(40, 50, "REVIEWED", "2026-12-22T12:00:00.000Z"),
        grade(10, 20, "AUTO_GRADED", "2026-12-21T12:00:00.000Z"),
        grade(20, 20, "PENDING", "2026-12-22T12:00:00.000Z"),
        grade(99, 10, "NEEDS_REVIEW", "2026-12-23T12:00:00.000Z"),
      ],
      now,
      timeZone: "Asia/Kolkata",
    });

    expect(result).toMatchObject({
      codingPoints: 95,
      assignmentPoints: 115,
      consistencyPoints: 6,
      points: 216,
      easySolved: 2,
      mediumSolved: 1,
      hardSolved: 1,
      acceptanceRate: 83.33,
      currentStreakDays: 3,
      activeDays: 3,
      lastAcceptedAt: new Date("2026-12-23T07:00:00.000Z"),
    });
  });

  it("applies configured weights, caps, and active-day overrides", () => {
    const now = new Date("2026-12-23T12:00:00.000Z");
    const weights = {
      ...DEFAULT_LEADERBOARD_WEIGHTS,
      easyPoints: 1,
      mediumPoints: 2,
      hardPoints: 3,
      assignmentMaxPoints: 100,
      assignmentPointsCap: 60,
      streakPointsPerDay: 5,
      streakCapDays: 2,
      activeDayPoints: 3,
      activeDaysCap: 2,
    };
    const periodSubmissions = [
      submission("p1", "EASY", "ACCEPTED", "2026-12-19T12:00:00.000Z"),
      submission("p2", "EASY", "ACCEPTED", "2026-12-20T12:00:00.000Z"),
      submission("p3", "EASY", "ACCEPTED", "2026-12-21T12:00:00.000Z"),
    ];
    const acceptedTimestamps = [
      new Date("2026-12-19T12:00:00.000Z"),
      new Date("2026-12-20T12:00:00.000Z"),
      new Date("2026-12-21T12:00:00.000Z"),
      new Date("2026-12-22T12:00:00.000Z"),
      new Date("2026-12-23T12:00:00.000Z"),
    ];
    const periodAssignmentGrades = [
      grade(10, 10, "REVIEWED"),
      grade(10, 10, "AUTO_GRADED"),
      grade(10, 10, "PENDING"),
      grade(5, 0, "REVIEWED"),
    ];

    const capped = calculateLeaderboardScore({
      acceptedTimestamps,
      periodSubmissions,
      periodAssignmentGrades,
      now,
      weights,
    });
    expect(capped).toMatchObject({
      codingPoints: 3,
      assignmentPoints: 60,
      currentStreakDays: 2,
      activeDays: 2,
      consistencyPoints: 16,
      points: 79,
      acceptanceRate: 100,
    });

    const overridden = calculateLeaderboardScore({
      acceptedTimestamps,
      periodSubmissions,
      periodAssignmentGrades,
      now,
      weights,
      activeDateKeys: ["2026-12-21"],
    });
    expect(overridden).toMatchObject({
      currentStreakDays: 2,
      activeDays: 1,
      consistencyPoints: 13,
      points: 76,
    });

    const empty = calculateLeaderboardScore({
      acceptedTimestamps: [],
      periodSubmissions: [],
      periodAssignmentGrades: [],
      now,
    });
    expect(empty).toMatchObject({
      points: 0,
      acceptanceRate: 0,
      lastAcceptedAt: null,
      currentStreakDays: 0,
      activeDays: 0,
    });
  });

  it("normalizes stored weights and clamps invalid values", () => {
    expect(normalizeLeaderboardWeights(null)).toEqual(
      DEFAULT_LEADERBOARD_WEIGHTS,
    );
    expect(normalizeLeaderboardWeights("bad")).toEqual(
      DEFAULT_LEADERBOARD_WEIGHTS,
    );
    expect(
      normalizeLeaderboardWeights({
        easyPoints: -5,
        hardPoints: 99_999,
        mediumPoints: 12.6,
        assignmentPointsCap: "50",
        activeDaysCap: Number.POSITIVE_INFINITY,
      }),
    ).toEqual({
      ...DEFAULT_LEADERBOARD_WEIGHTS,
      easyPoints: 0,
      hardPoints: 1_000,
      mediumPoints: 13,
    });
  });
});

describe("leaderboard ranking tie-breakers", () => {
  function rankable(
    studentId: string,
    overrides: Partial<RankableLeaderboardEntry> = {},
  ): RankableLeaderboardEntry {
    return {
      studentId,
      points: 100,
      codingPoints: 100,
      assignmentPoints: 0,
      consistencyPoints: 0,
      easySolved: 0,
      mediumSolved: 2,
      hardSolved: 1,
      acceptanceRate: 50,
      lastAcceptedAt: null,
      ...overrides,
    };
  }

  it("orders by points, hard, medium, acceptance, earliest last accepted, then student ID", () => {
    const ranked = rankLeaderboardEntries([
      rankable("student-c"),
      rankable("student-a", { lastAcceptedAt: new Date("2026-12-21T10:00:00Z") }),
      rankable("student-g", { lastAcceptedAt: new Date("2026-12-20T10:00:00Z") }),
      rankable("student-e", { hardSolved: 2, mediumSolved: 0, acceptanceRate: 10 }),
      rankable("student-b", { lastAcceptedAt: new Date("2026-12-20T10:00:00Z") }),
      rankable("student-d", { acceptanceRate: 60, lastAcceptedAt: new Date("2026-12-22T10:00:00Z") }),
      rankable("student-f", { mediumSolved: 3 }),
      rankable("student-z", { points: 101 }),
    ]);

    expect(ranked.map((entry) => entry.studentId)).toEqual([
      "student-z",
      "student-e",
      "student-f",
      "student-d",
      "student-b",
      "student-g",
      "student-a",
      "student-c",
    ]);
    expect(ranked.map((entry) => entry.rank)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8,
    ]);
  });

  it("exposes scope labels, scope IDs, and cache keys", () => {
    expect(LEADERBOARD_SCOPE_LABELS).toEqual({
      COLLEGE: "College",
      DEPARTMENT: "Department",
      LAB: "Lab",
    });
    expect(leaderboardScopeScopeId("COLLEGE")).toBe("COLLEGE");
    expect(leaderboardScopeScopeId("DEPARTMENT", "dept-1")).toBe("dept-1");
    expect(leaderboardScopeScopeId("LAB")).toBe("");
    expect(
      leaderboardCacheKey("LAB", "lab-1", "WEEKLY", "2026-W52"),
    ).toBe("leaderboard:cache:v1:LAB:lab-1:WEEKLY:2026-W52");
  });
});
