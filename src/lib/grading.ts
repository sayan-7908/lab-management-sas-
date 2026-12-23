import type { GradeStatus } from "@prisma/client";

export const GRADE_STATUSES: GradeStatus[] = [
  "PENDING",
  "AUTO_GRADED",
  "NEEDS_REVIEW",
  "REVIEWED",
];

export const GRADE_STATUS_LABELS: Record<GradeStatus, string> = {
  PENDING: "Pending",
  AUTO_GRADED: "Auto graded",
  NEEDS_REVIEW: "Needs review",
  REVIEWED: "Reviewed",
};

export function isGradeFinalized(status: GradeStatus | string): boolean {
  return status === "REVIEWED";
}

/** A submission is late only when it was submitted strictly after the deadline. */
export function isLateSubmission(submittedAt: Date, dueAt: Date): boolean {
  return submittedAt.getTime() > dueAt.getTime();
}

/**
 * Applies the assignment's integer late penalty to the earned points. Marks are
 * rounded down so a penalty never awards more than the configured percentage.
 */
export function applyLatePenalty(
  points: number,
  latePenaltyPercent: number,
  isLate: boolean,
): number {
  const safePoints = Math.max(0, Math.trunc(points));
  if (!isLate) return safePoints;
  const percent = Math.min(100, Math.max(0, Math.trunc(latePenaltyPercent)));
  return Math.floor((safePoints * (100 - percent)) / 100);
}

export interface QuestionAutoScoreInput {
  points: number;
  accepted: boolean;
  submittedAt?: Date | null;
  dueAt: Date;
  allowLateSubmission: boolean;
  latePenaltyPercent: number;
}

export interface QuestionAutoScoreResult {
  score: number;
  isLate: boolean;
  /** True when the accepted submission earns credit under the late policy. */
  credited: boolean;
}

/**
 * Computes automatic credit for a single assignment question. An accepted
 * submission earns full points when on time. When late, it earns configured
 * penalty-reduced points only if the assignment allows late submissions;
 * otherwise it earns no credit. Other verdicts always score zero.
 */
export function computeQuestionAutoScore(
  input: QuestionAutoScoreInput,
): QuestionAutoScoreResult {
  const points = Math.max(0, Math.trunc(input.points));
  if (!input.accepted) {
    return { score: 0, isLate: false, credited: false };
  }
  const late =
    input.submittedAt !== null &&
    input.submittedAt !== undefined &&
    isLateSubmission(input.submittedAt, input.dueAt);
  if (!late) {
    return { score: points, isLate: false, credited: true };
  }
  if (!input.allowLateSubmission) {
    return { score: 0, isLate: true, credited: false };
  }
  return {
    score: applyLatePenalty(points, input.latePenaltyPercent, true),
    isLate: true,
    credited: true,
  };
}

/** Percentage rounded to one decimal place for display and analytics. */
export function gradePercentage(score: number, totalPoints: number): number {
  if (totalPoints <= 0) return 0;
  return Math.round((score / totalPoints) * 1000) / 10;
}

export function roundPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 10) / 10;
}
