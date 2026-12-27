/** Client-side polling cadence for pending/running submissions. */
export const JUDGE_POLL_INTERVAL_MS = 1_200;

/**
 * How long the workspace waits for a judge response before showing a hint that
 * the worker or execution backend may be unavailable. Polling can be resumed
 * with "Check status" without losing the in-flight submission.
 */
export const JUDGE_WAIT_TIMEOUT_MS = 60_000;

export function isJudgeWaitTimedOut(
  startedAtMs: number,
  nowMs: number = Date.now(),
): boolean {
  if (!Number.isFinite(startedAtMs) || !Number.isFinite(nowMs)) return false;
  return nowMs - startedAtMs >= JUDGE_WAIT_TIMEOUT_MS;
}
