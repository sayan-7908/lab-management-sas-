import { TableHead, TableShell } from "@/components/admin/list-controls";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { LeaderboardEntry } from "@/server/services/leaderboards";

/**
 * Read-only leaderboard snapshot table. Renders the scoring breakdown that
 * PostgreSQL stores for the active period and highlights the signed-in
 * student's row when present.
 */
export function LeaderboardTable({
  entries,
  highlightStudentId,
  compact = false,
}: {
  entries: LeaderboardEntry[];
  highlightStudentId?: string;
  compact?: boolean;
}) {
  return (
    <TableShell>
      <TableHead
        columns={[
          "Rank",
          "Student",
          "Points",
          "Coding",
          "Assignment",
          "Consistency",
          "Solved (E/M/H)",
          "Acceptance",
        ]}
      />
      <tbody className="divide-y">
        {entries.map((entry) => {
          const highlighted =
            entry.isCurrentStudent || entry.student.id === highlightStudentId;
          return (
            <tr
              key={entry.student.id}
              className={cn(
                "align-top",
                highlighted && "bg-primary/5",
                compact && "text-xs",
              )}
            >
              <td className="px-4 py-3 font-semibold text-foreground tabular-nums">
                #{entry.rank}
              </td>
              <td className="px-4 py-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-sm font-medium text-foreground">
                    {entry.student.name}
                  </span>
                  {entry.isCurrentStudent && (
                    <Badge variant="info">You</Badge>
                  )}
                </div>
                <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                  {entry.student.studentId}
                  {entry.student.rollNumber
                    ? ` · Roll ${entry.student.rollNumber}`
                    : ""}{" "}
                  · {entry.student.department.code}
                </p>
              </td>
              <td className="px-4 py-3 font-semibold text-foreground tabular-nums">
                {entry.points}
              </td>
              <td className="px-4 py-3 text-xs text-muted-foreground tabular-nums">
                {entry.codingPoints}
              </td>
              <td className="px-4 py-3 text-xs text-muted-foreground tabular-nums">
                {entry.assignmentPoints}
              </td>
              <td className="px-4 py-3 text-xs text-muted-foreground tabular-nums">
                {entry.consistencyPoints}
              </td>
              <td className="px-4 py-3 text-xs text-foreground tabular-nums">
                {entry.easySolved} / {entry.mediumSolved} / {entry.hardSolved}
              </td>
              <td className="px-4 py-3 text-xs text-foreground tabular-nums">
                {entry.acceptanceRate}%
              </td>
            </tr>
          );
        })}
      </tbody>
    </TableShell>
  );
}
