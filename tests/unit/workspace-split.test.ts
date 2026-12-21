import { describe, expect, it } from "vitest";
import {
  adjustWorkspaceSplitPercent,
  clampWorkspaceSplitPercent,
  splitPercentFromPointer,
  WORKSPACE_SPLIT_DEFAULT_PERCENT,
  WORKSPACE_SPLIT_MAX_PERCENT,
  WORKSPACE_SPLIT_MIN_PERCENT,
} from "@/lib/workspace-split";

describe("workspace split helpers", () => {
  it("clamps percentages and handles invalid values", () => {
    expect(clampWorkspaceSplitPercent(10)).toBe(WORKSPACE_SPLIT_MIN_PERCENT);
    expect(clampWorkspaceSplitPercent(90)).toBe(WORKSPACE_SPLIT_MAX_PERCENT);
    expect(clampWorkspaceSplitPercent(50.4)).toBe(50);
    expect(clampWorkspaceSplitPercent(Number.NaN)).toBe(
      WORKSPACE_SPLIT_DEFAULT_PERCENT,
    );
  });

  it("adjusts by deltas while staying within bounds", () => {
    expect(adjustWorkspaceSplitPercent(46, 5)).toBe(51);
    expect(adjustWorkspaceSplitPercent(46, -5)).toBe(41);
    expect(adjustWorkspaceSplitPercent(69, 10)).toBe(
      WORKSPACE_SPLIT_MAX_PERCENT,
    );
    expect(adjustWorkspaceSplitPercent(31, -10)).toBe(
      WORKSPACE_SPLIT_MIN_PERCENT,
    );
  });

  it("converts pointer coordinates into clamped split percentages", () => {
    const rect = { left: 100, width: 1000 };
    expect(splitPercentFromPointer(600, rect)).toBe(50);
    expect(splitPercentFromPointer(100, rect)).toBe(
      WORKSPACE_SPLIT_MIN_PERCENT,
    );
    expect(splitPercentFromPointer(1100, rect)).toBe(
      WORKSPACE_SPLIT_MAX_PERCENT,
    );
    expect(splitPercentFromPointer(Number.NaN, rect)).toBe(
      WORKSPACE_SPLIT_DEFAULT_PERCENT,
    );
    expect(splitPercentFromPointer(500, { left: 0, width: 0 })).toBe(
      WORKSPACE_SPLIT_DEFAULT_PERCENT,
    );
  });
});
