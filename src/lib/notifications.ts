export type DeadlineReminderKind = "24h" | "1h";

export const ONE_HOUR_MS = 60 * 60 * 1000;
export const TWENTY_FOUR_HOURS_MS = 24 * ONE_HOUR_MS;

/**
 * Chooses the reminder tier for an upcoming deadline. Within one hour the
 * 1-hour reminder tier applies; between one and twenty-four hours the 24-hour
 * tier applies. Past or distant deadlines return null.
 */
export function deadlineReminderKind(
  dueAt: Date,
  now: Date,
): DeadlineReminderKind | null {
  const remaining = dueAt.getTime() - now.getTime();
  if (remaining <= 0) return null;
  if (remaining <= ONE_HOUR_MS) return "1h";
  if (remaining <= TWENTY_FOUR_HOURS_MS) return "24h";
  return null;
}

/**
 * Returns every reminder tier whose window has been reached for an upcoming
 * deadline. If a worker first sees a deadline inside the final hour, both the
 * 24-hour and 1-hour tiers are eligible and deduplicated by their own keys.
 */
export function deadlineReminderKinds(
  dueAt: Date,
  now: Date,
): DeadlineReminderKind[] {
  const remaining = dueAt.getTime() - now.getTime();
  if (remaining <= 0) return [];
  const kinds: DeadlineReminderKind[] = [];
  if (remaining <= TWENTY_FOUR_HOURS_MS) kinds.push("24h");
  if (remaining <= ONE_HOUR_MS) kinds.push("1h");
  return kinds;
}

export function announcementDedupeKey(
  announcementId: string,
  userId: string,
): string {
  return `announcement:${announcementId}:${userId}`;
}

export function deadlineReminderDedupeKey(
  kind: DeadlineReminderKind,
  assignmentId: string,
  userId: string,
): string {
  return `deadline:${kind}:${assignmentId}:${userId}`;
}

export function isInternalRelativeLink(link: string | null | undefined): boolean {
  if (!link) return false;
  return link.startsWith("/") && !link.startsWith("//") && !link.includes("\\");
}
