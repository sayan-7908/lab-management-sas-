import type { SubmissionStatus } from "@prisma/client";

/** Judge0 CE status IDs mapped to stable internal submission verdicts. */
export function mapJudge0Status(
  statusId: number,
  description?: string | null,
): SubmissionStatus {
  switch (statusId) {
    case 1:
    case 2:
      return "RUNNING";
    case 3:
      return "ACCEPTED";
    case 4:
      return "WRONG_ANSWER";
    case 5: {
      const normalized = (description ?? "").toLowerCase();
      return normalized.includes("memory")
        ? "MEMORY_LIMIT_EXCEEDED"
        : "TIME_LIMIT_EXCEEDED";
    }
    case 6:
      return "COMPILATION_ERROR";
    case 7:
    case 8:
    case 9:
    case 10:
    case 11:
    case 12:
      return "RUNTIME_ERROR";
    case 13:
    case 14:
    default:
      return "SYSTEM_ERROR";
  }
}

export function isTerminalSubmissionStatus(status: SubmissionStatus): boolean {
  return status !== "PENDING" && status !== "RUNNING";
}

const VERDICT_PRIORITY: SubmissionStatus[] = [
  "SYSTEM_ERROR",
  "COMPILATION_ERROR",
  "MEMORY_LIMIT_EXCEEDED",
  "TIME_LIMIT_EXCEEDED",
  "RUNTIME_ERROR",
  "WRONG_ANSWER",
  "ACCEPTED",
];

/**
 * Aggregates per-test verdicts into one final submission verdict.
 * Infrastructure and compilation failures dominate execution failures; only a
 * fully accepted run is ACCEPTED.
 */
export function aggregateSubmissionVerdict(
  verdicts: readonly SubmissionStatus[],
): SubmissionStatus {
  if (verdicts.length === 0) return "SYSTEM_ERROR";
  if (verdicts.every((verdict) => verdict === "ACCEPTED")) return "ACCEPTED";

  for (const verdict of VERDICT_PRIORITY) {
    if (verdict === "ACCEPTED") continue;
    if (verdicts.includes(verdict)) return verdict;
  }
  return "WRONG_ANSWER";
}
