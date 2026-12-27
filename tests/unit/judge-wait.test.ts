import { describe, expect, it } from "vitest";
import {
  isJudgeWaitTimedOut,
  JUDGE_WAIT_TIMEOUT_MS,
} from "@/lib/judge-wait";

describe("judge wait timeout helper", () => {
  it("waits until the timeout elapses", () => {
    const startedAt = 1_000_000;
    expect(isJudgeWaitTimedOut(startedAt, startedAt)).toBe(false);
    expect(
      isJudgeWaitTimedOut(
        startedAt,
        startedAt + JUDGE_WAIT_TIMEOUT_MS - 1,
      ),
    ).toBe(false);
    expect(
      isJudgeWaitTimedOut(startedAt, startedAt + JUDGE_WAIT_TIMEOUT_MS),
    ).toBe(true);
  });

  it("ignores invalid timestamps", () => {
    expect(isJudgeWaitTimedOut(Number.NaN, Date.now())).toBe(false);
    expect(isJudgeWaitTimedOut(Date.now(), Number.NaN)).toBe(false);
  });
});
