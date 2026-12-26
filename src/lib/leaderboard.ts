import type {
  Difficulty,
  GradeStatus,
  LeaderboardPeriod,
  LeaderboardScope,
  SubmissionStatus,
} from "@prisma/client";

export const DEFAULT_COLLEGE_TIMEZONE = "Asia/Kolkata";
export const LEADERBOARD_WEIGHTS_SETTING_KEY = "leaderboard.weights";
export const COLLEGE_TIMEZONE_SETTING_KEY = "college.timezone";

/**
 * Configurable weights for the Phase 6 leaderboard formula.
 * Defaults: Easy 10, Medium 25, Hard 50; each graded assignment contributes
 * `(finalScore / totalMarks) * assignmentMaxPoints` capped per period;
 * consistency = current streak (capped) + active days in the period.
 */
export interface LeaderboardWeights {
  easyPoints: number;
  mediumPoints: number;
  hardPoints: number;
  assignmentMaxPoints: number;
  assignmentPointsCap: number;
  streakPointsPerDay: number;
  streakCapDays: number;
  activeDayPoints: number;
  activeDaysCap: number;
}

export const DEFAULT_LEADERBOARD_WEIGHTS: LeaderboardWeights = {
  easyPoints: 10,
  mediumPoints: 25,
  hardPoints: 50,
  assignmentMaxPoints: 50,
  assignmentPointsCap: 500,
  streakPointsPerDay: 1,
  streakCapDays: 30,
  activeDayPoints: 1,
  activeDaysCap: 30,
};

const WEIGHT_LIMITS: Record<keyof LeaderboardWeights, { min: number; max: number }> = {
  easyPoints: { min: 0, max: 1_000 },
  mediumPoints: { min: 0, max: 1_000 },
  hardPoints: { min: 0, max: 1_000 },
  assignmentMaxPoints: { min: 0, max: 1_000 },
  assignmentPointsCap: { min: 0, max: 100_000 },
  streakPointsPerDay: { min: 0, max: 1_000 },
  streakCapDays: { min: 0, max: 3_660 },
  activeDayPoints: { min: 0, max: 1_000 },
  activeDaysCap: { min: 0, max: 3_660 },
};

/** Merges stored overrides with defaults and clamps invalid values. */
export function normalizeLeaderboardWeights(value: unknown): LeaderboardWeights {
  const source =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const result = { ...DEFAULT_LEADERBOARD_WEIGHTS };
  for (const key of Object.keys(result) as Array<keyof LeaderboardWeights>) {
    const raw = source[key];
    if (typeof raw === "number" && Number.isFinite(raw)) {
      const limits = WEIGHT_LIMITS[key];
      result[key] = Math.min(limits.max, Math.max(limits.min, Math.round(raw)));
    }
  }
  return result;
}

const timeZoneFormatters = new Map<string, Intl.DateTimeFormat>();
const dateKeyFormatters = new Map<string, Intl.DateTimeFormat>();

function dateKeyFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = dateKeyFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    dateKeyFormatters.set(timeZone, formatter);
  }
  return formatter;
}

function partsFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = timeZoneFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    timeZoneFormatters.set(timeZone, formatter);
  }
  return formatter;
}

export function isValidTimeZone(timeZone: string): boolean {
  if (!timeZone || timeZone.trim().length === 0) return false;
  try {
    partsFormatter(timeZone);
    return true;
  } catch {
    return false;
  }
}

export function normalizeTimeZone(
  timeZone: string | null | undefined,
  fallback = DEFAULT_COLLEGE_TIMEZONE,
): string {
  if (typeof timeZone === "string" && isValidTimeZone(timeZone.trim())) {
    return timeZone.trim();
  }
  return fallback;
}

export interface ZonedDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

export function getZonedDateParts(
  date: Date,
  timeZone: string,
): ZonedDateParts {
  const parts = partsFormatter(timeZone).formatToParts(date);
  const map: Record<string, number> = {};
  for (const part of parts) {
    if (part.type === "literal") continue;
    map[part.type] = Number(part.value);
  }
  return {
    year: map.year ?? 1970,
    month: map.month ?? 1,
    day: map.day ?? 1,
    hour: map.hour ?? 0,
    minute: map.minute ?? 0,
    second: map.second ?? 0,
  };
}

function timeZoneOffsetMs(date: Date, timeZone: string): number {
  const rounded = new Date(Math.floor(date.getTime() / 1_000) * 1_000);
  const parts = getZonedDateParts(rounded, timeZone);
  const asUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  return asUtc - rounded.getTime();
}

/** Converts a wall-clock date/time in an IANA timezone to a UTC instant. */
export function zonedDateTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  millisecond: number,
  timeZone: string,
): Date {
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, second, millisecond);
  const firstOffset = timeZoneOffsetMs(new Date(utcGuess), timeZone);
  let candidate = utcGuess - firstOffset;
  const secondOffset = timeZoneOffsetMs(new Date(candidate), timeZone);
  if (secondOffset !== firstOffset) {
    candidate = utcGuess - secondOffset;
  }
  return new Date(candidate);
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** Returns the local calendar date key (YYYY-MM-DD) in the configured timezone. */
export function localDateKey(
  date: Date,
  timeZone = DEFAULT_COLLEGE_TIMEZONE,
): string {
  // `en-CA` formats as YYYY-MM-DD directly and is ~3x faster than
  // formatToParts, which matters when scoring 100k+ submissions.
  return dateKeyFormatter(normalizeTimeZone(timeZone)).format(date);
}

function shiftCalendarDateKey(key: string, days: number): string {
  const [year, month, day] = key.split("-").map(Number);
  const calendar = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, (day ?? 1) + days));
  return `${calendar.getUTCFullYear()}-${pad2(calendar.getUTCMonth() + 1)}-${pad2(
    calendar.getUTCDate(),
  )}`;
}

/** Adds calendar days to a local YYYY-MM-DD key without timezone drift. */
export function addDaysToLocalDateKey(key: string, days: number): string {
  return shiftCalendarDateKey(key, days);
}

/** ISO-8601 week key (YYYY-Www) for a local calendar date. */
export function isoWeekKeyFromLocalDate(
  year: number,
  month: number,
  day: number,
): string {
  const date = new Date(Date.UTC(year, month - 1, day));
  const dayOfWeek = date.getUTCDay() || 7;
  const thursday = new Date(
    Date.UTC(year, month - 1, day + 4 - dayOfWeek),
  );
  const isoYear = thursday.getUTCFullYear();
  const yearStart = Date.UTC(isoYear, 0, 1);
  const week = Math.ceil(
    ((thursday.getTime() - yearStart) / 86_400_000 + 1) / 7,
  );
  return `${isoYear}-W${String(week).padStart(2, "0")}`;
}

export interface PeriodWindow {
  period: LeaderboardPeriod;
  periodKey: string;
  /** Inclusive UTC start; null for ALL_TIME. */
  start: Date | null;
  /** Exclusive UTC end; null for ALL_TIME. */
  end: Date | null;
  timeZone: string;
}

export function periodKeyFor(
  period: LeaderboardPeriod,
  now: Date,
  timeZone = DEFAULT_COLLEGE_TIMEZONE,
): string {
  const zone = normalizeTimeZone(timeZone);
  const local = getZonedDateParts(now, zone);
  if (period === "ALL_TIME") return "ALL";
  if (period === "WEEKLY") {
    return isoWeekKeyFromLocalDate(local.year, local.month, local.day);
  }
  return `${local.year}-${pad2(local.month)}`;
}

/**
 * Resolves the current all-time, weekly (ISO week, Monday start), or monthly
 * window using calendar boundaries in the configured college timezone.
 */
export function resolvePeriodWindow(
  period: LeaderboardPeriod,
  now: Date,
  timeZone = DEFAULT_COLLEGE_TIMEZONE,
): PeriodWindow {
  const zone = normalizeTimeZone(timeZone);
  if (period === "ALL_TIME") {
    return {
      period,
      periodKey: "ALL",
      start: null,
      end: null,
      timeZone: zone,
    };
  }
  const local = getZonedDateParts(now, zone);
  if (period === "MONTHLY") {
    const start = zonedDateTimeToUtc(
      local.year,
      local.month,
      1,
      0,
      0,
      0,
      0,
      zone,
    );
    const nextMonth = new Date(Date.UTC(local.year, local.month, 1));
    const end = zonedDateTimeToUtc(
      nextMonth.getUTCFullYear(),
      nextMonth.getUTCMonth() + 1,
      1,
      0,
      0,
      0,
      0,
      zone,
    );
    return {
      period,
      periodKey: `${local.year}-${pad2(local.month)}`,
      start,
      end,
      timeZone: zone,
    };
  }

  // ISO week: Monday 00:00 local through next Monday 00:00 local.
  const localDate = new Date(Date.UTC(local.year, local.month - 1, local.day));
  const dayOfWeek = localDate.getUTCDay() || 7;
  const monday = new Date(
    Date.UTC(local.year, local.month - 1, local.day - (dayOfWeek - 1)),
  );
  const nextMonday = new Date(monday.getTime() + 7 * 86_400_000);
  return {
    period,
    periodKey: isoWeekKeyFromLocalDate(local.year, local.month, local.day),
    start: zonedDateTimeToUtc(
      monday.getUTCFullYear(),
      monday.getUTCMonth() + 1,
      monday.getUTCDate(),
      0,
      0,
      0,
      0,
      zone,
    ),
    end: zonedDateTimeToUtc(
      nextMonday.getUTCFullYear(),
      nextMonday.getUTCMonth() + 1,
      nextMonday.getUTCDate(),
      0,
      0,
      0,
      0,
      zone,
    ),
    timeZone: zone,
  };
}

export function isWithinPeriod(
  timestamp: Date,
  window: Pick<PeriodWindow, "start" | "end">,
): boolean {
  if (window.start && timestamp.getTime() < window.start.getTime()) return false;
  if (window.end && timestamp.getTime() >= window.end.getTime()) return false;
  return true;
}

/**
 * Current consecutive-day streak of accepted submissions using local calendar
 * dates in the configured timezone. A streak ending yesterday still counts
 * until the end of today.
 */
export function calculateCurrentStreak(
  acceptedDates: Date[],
  now: Date,
  timeZone = DEFAULT_COLLEGE_TIMEZONE,
  cap?: number,
): number {
  if (acceptedDates.length === 0) return 0;
  const zone = normalizeTimeZone(timeZone);
  const days = new Set(acceptedDates.map((date) => localDateKey(date, zone)));
  const today = localDateKey(now, zone);
  const yesterday = shiftCalendarDateKey(today, -1);
  let cursor = days.has(today)
    ? today
    : days.has(yesterday)
      ? yesterday
      : null;
  if (!cursor) return 0;
  let streak = 0;
  const limit = cap !== undefined && cap > 0 ? cap : 3_660;
  while (streak < limit && days.has(cursor)) {
    streak += 1;
    cursor = shiftCalendarDateKey(cursor, -1);
  }
  return streak;
}

export interface LeaderboardSubmission {
  problemId: string;
  difficulty: Difficulty;
  status: SubmissionStatus;
  submittedAt: Date;
  completedAt?: Date | null;
}

export interface LeaderboardAssignmentGrade {
  finalScore: number;
  totalMarks: number;
  status: GradeStatus;
  dueAt: Date;
}

export interface LeaderboardScoreInput {
  /** All accepted non-run-only submission timestamps (for current streak). */
  acceptedTimestamps: Date[];
  /** Non-run-only submissions inside the period window. */
  periodSubmissions: LeaderboardSubmission[];
  /** Assignment grades whose due date falls inside the period window. */
  periodAssignmentGrades: LeaderboardAssignmentGrade[];
  now: Date;
  timeZone?: string;
  weights?: LeaderboardWeights;
  /** Precomputed active day keys when the caller shares work across scopes. */
  activeDateKeys?: string[];
}

export interface LeaderboardScoreBreakdown {
  points: number;
  codingPoints: number;
  assignmentPoints: number;
  consistencyPoints: number;
  easySolved: number;
  mediumSolved: number;
  hardSolved: number;
  acceptanceRate: number;
  currentStreakDays: number;
  activeDays: number;
  lastAcceptedAt: Date | null;
}

export function roundPercentage(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Pure implementation of the approved Phase 6 leaderboard formula. */
export function calculateLeaderboardScore(
  input: LeaderboardScoreInput,
): LeaderboardScoreBreakdown {
  const timeZone = normalizeTimeZone(input.timeZone);
  const weights = input.weights ?? DEFAULT_LEADERBOARD_WEIGHTS;

  const solvedProblems = new Map<string, Difficulty>();
  let acceptedCount = 0;
  let lastAcceptedAt: Date | null = null;
  const activeDayKeys = input.activeDateKeys
    ? new Set(input.activeDateKeys)
    : new Set<string>();

  for (const submission of input.periodSubmissions) {
    if (!input.activeDateKeys) {
      activeDayKeys.add(localDateKey(submission.submittedAt, timeZone));
    }
    if (submission.status === "ACCEPTED") {
      acceptedCount += 1;
      solvedProblems.set(submission.problemId, submission.difficulty);
      if (
        !lastAcceptedAt ||
        submission.submittedAt.getTime() > lastAcceptedAt.getTime()
      ) {
        lastAcceptedAt = submission.submittedAt;
      }
    }
  }

  let easySolved = 0;
  let mediumSolved = 0;
  let hardSolved = 0;
  for (const difficulty of solvedProblems.values()) {
    if (difficulty === "EASY") easySolved += 1;
    else if (difficulty === "MEDIUM") mediumSolved += 1;
    else hardSolved += 1;
  }

  const codingPoints =
    easySolved * weights.easyPoints +
    mediumSolved * weights.mediumPoints +
    hardSolved * weights.hardPoints;

  let rawAssignmentPoints = 0;
  for (const grade of input.periodAssignmentGrades) {
    if (
      grade.status !== "AUTO_GRADED" &&
      grade.status !== "NEEDS_REVIEW" &&
      grade.status !== "REVIEWED"
    ) {
      continue;
    }
    if (!Number.isFinite(grade.totalMarks) || grade.totalMarks <= 0) continue;
    const ratio = Math.max(0, Math.min(1, grade.finalScore / grade.totalMarks));
    rawAssignmentPoints += Math.round(ratio * weights.assignmentMaxPoints);
  }
  const assignmentPoints = Math.min(
    weights.assignmentPointsCap,
    rawAssignmentPoints,
  );

  const streakDays = calculateCurrentStreak(
    input.acceptedTimestamps,
    input.now,
    timeZone,
  );
  const currentStreakDays = Math.min(streakDays, weights.streakCapDays);
  const activeDays = Math.min(activeDayKeys.size, weights.activeDaysCap);
  const consistencyPoints =
    currentStreakDays * weights.streakPointsPerDay +
    activeDays * weights.activeDayPoints;

  const totalSubmissions = input.periodSubmissions.length;
  const acceptanceRate =
    totalSubmissions > 0
      ? Math.round((acceptedCount / totalSubmissions) * 10_000) / 100
      : 0;

  return {
    points: codingPoints + assignmentPoints + consistencyPoints,
    codingPoints,
    assignmentPoints,
    consistencyPoints,
    easySolved,
    mediumSolved,
    hardSolved,
    acceptanceRate,
    currentStreakDays,
    activeDays,
    lastAcceptedAt,
  };
}

export interface RankableLeaderboardEntry {
  studentId: string;
  points: number;
  codingPoints: number;
  assignmentPoints: number;
  consistencyPoints: number;
  easySolved: number;
  mediumSolved: number;
  hardSolved: number;
  acceptanceRate: number;
  lastAcceptedAt: Date | null;
}

/**
 * Orders leaderboard entries by the approved tie-breakers:
 * total points, hard solved, medium solved, acceptance rate, earliest last
 * accepted submission, then student ID for stable output.
 */
export function compareLeaderboardEntries(
  left: RankableLeaderboardEntry,
  right: RankableLeaderboardEntry,
): number {
  if (left.points !== right.points) return right.points - left.points;
  if (left.hardSolved !== right.hardSolved) return right.hardSolved - left.hardSolved;
  if (left.mediumSolved !== right.mediumSolved) {
    return right.mediumSolved - left.mediumSolved;
  }
  if (left.acceptanceRate !== right.acceptanceRate) {
    return right.acceptanceRate - left.acceptanceRate;
  }
  const leftTime = left.lastAcceptedAt?.getTime() ?? Number.POSITIVE_INFINITY;
  const rightTime = right.lastAcceptedAt?.getTime() ?? Number.POSITIVE_INFINITY;
  if (leftTime !== rightTime) return leftTime - rightTime;
  return left.studentId.localeCompare(right.studentId);
}

export interface RankedLeaderboardEntry extends RankableLeaderboardEntry {
  rank: number;
}

export function rankLeaderboardEntries<T extends RankableLeaderboardEntry>(
  entries: T[],
): Array<T & { rank: number }> {
  return [...entries]
    .sort(compareLeaderboardEntries)
    .map((entry, index) => ({ ...entry, rank: index + 1 }));
}

export const LEADERBOARD_SCOPE_LABELS: Record<LeaderboardScope, string> = {
  COLLEGE: "College",
  DEPARTMENT: "Department",
  LAB: "Lab",
};

export const LEADERBOARD_PERIOD_LABELS: Record<LeaderboardPeriod, string> = {
  ALL_TIME: "All time",
  WEEKLY: "Weekly",
  MONTHLY: "Monthly",
};

export function leaderboardScopeScopeId(
  scope: LeaderboardScope,
  scopeId?: string | null,
): string {
  if (scope === "COLLEGE") return "COLLEGE";
  return scopeId ?? "";
}

export const LEADERBOARD_CACHE_PREFIX = "leaderboard:cache:v1:";

/** Builds the cache key namespace used for leaderboard response caching. */
export function leaderboardCacheKey(
  scope: LeaderboardScope,
  scopeId: string,
  period: LeaderboardPeriod,
  periodKey: string,
): string {
  return `${LEADERBOARD_CACHE_PREFIX}${scope}:${scopeId}:${period}:${periodKey}`;
}
