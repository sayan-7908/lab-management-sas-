import { describe, expect, it } from "vitest";
import {
  ONE_HOUR_MS,
  TWENTY_FOUR_HOURS_MS,
  announcementDedupeKey,
  deadlineReminderDedupeKey,
  deadlineReminderKind,
  deadlineReminderKinds,
  isInternalRelativeLink,
} from "@/lib/notifications";

const now = new Date("2026-12-23T12:00:00.000Z");

describe("notification reminder tiers", () => {
  it("chooses the single reminder tier for an upcoming deadline", () => {
    expect(deadlineReminderKind(new Date(now.getTime() - 1), now)).toBeNull();
    expect(deadlineReminderKind(now, now)).toBeNull();
    expect(deadlineReminderKind(new Date(now.getTime() + 30 * 60_000), now)).toBe(
      "1h",
    );
    expect(deadlineReminderKind(new Date(now.getTime() + ONE_HOUR_MS), now)).toBe(
      "1h",
    );
    expect(
      deadlineReminderKind(new Date(now.getTime() + ONE_HOUR_MS + 1), now),
    ).toBe("24h");
    expect(
      deadlineReminderKind(new Date(now.getTime() + TWENTY_FOUR_HOURS_MS), now),
    ).toBe("24h");
    expect(
      deadlineReminderKind(
        new Date(now.getTime() + TWENTY_FOUR_HOURS_MS + 1),
        now,
      ),
    ).toBeNull();
  });

  it("returns every eligible deduplicated tier for an upcoming deadline", () => {
    expect(deadlineReminderKinds(new Date(now.getTime() + 30 * 60_000), now)).toEqual([
      "24h",
      "1h",
    ]);
    expect(deadlineReminderKinds(new Date(now.getTime() + 2 * ONE_HOUR_MS), now)).toEqual([
      "24h",
    ]);
    expect(deadlineReminderKinds(new Date(now.getTime() + ONE_HOUR_MS), now)).toEqual([
      "24h",
      "1h",
    ]);
    expect(
      deadlineReminderKinds(
        new Date(now.getTime() + TWENTY_FOUR_HOURS_MS + 1),
        now,
      ),
    ).toEqual([]);
    expect(deadlineReminderKinds(now, now)).toEqual([]);
    expect(deadlineReminderKinds(new Date(now.getTime() - 60_000), now)).toEqual([]);
  });

  it("builds stable dedupe keys", () => {
    expect(announcementDedupeKey("ann-1", "user-1")).toBe(
      "announcement:ann-1:user-1",
    );
    expect(deadlineReminderDedupeKey("24h", "assign-1", "user-1")).toBe(
      "deadline:24h:assign-1:user-1",
    );
    expect(deadlineReminderDedupeKey("1h", "assign-1", "user-1")).toBe(
      "deadline:1h:assign-1:user-1",
    );
  });
});

describe("notification internal link checks", () => {
  it("accepts internal relative paths and rejects unsafe links", () => {
    expect(isInternalRelativeLink("/notifications")).toBe(true);
    expect(isInternalRelativeLink("/student/assignments/assign-1")).toBe(true);
    expect(isInternalRelativeLink("/teacher/grades?student=1")).toBe(true);
    expect(isInternalRelativeLink(null)).toBe(false);
    expect(isInternalRelativeLink(undefined)).toBe(false);
    expect(isInternalRelativeLink("")).toBe(false);
    expect(isInternalRelativeLink("https://evil.example/phish")).toBe(false);
    expect(isInternalRelativeLink("//evil.example")).toBe(false);
    expect(isInternalRelativeLink("/\\evil.example")).toBe(false);
    expect(isInternalRelativeLink("javascript:alert(1)")).toBe(false);
    expect(isInternalRelativeLink("notifications")).toBe(false);
  });
});
