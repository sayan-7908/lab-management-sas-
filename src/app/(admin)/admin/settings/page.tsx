import type { Metadata } from "next";
import Link from "next/link";
import { CalendarRange, Info, Settings2, Trophy } from "lucide-react";
import { LeaderboardWeightsForm } from "@/components/admin/leaderboard-weights-form";
import { SettingsForm } from "@/components/admin/settings-form";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { formatDateOnly, formatDateTime } from "@/lib/format";
import { requireRole } from "@/server/auth/session";
import { getSystemSettings } from "@/server/services/admin/engagement";
import { getLeaderboardConfiguration } from "@/server/services/leaderboards";

export const metadata: Metadata = {
  title: "System settings",
};

export default async function AdminSettingsPage() {
  await requireRole("SUPER_ADMIN");
  const [settings, leaderboardConfig] = await Promise.all([
    getSystemSettings(),
    getLeaderboardConfiguration(),
  ]);

  return (
    <>
      <PageHeader
        title="System settings"
        description="Configure the college identity, default timezone, and active academic session."
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Settings2 className="size-4 text-primary" />
                General settings
              </CardTitle>
              <CardDescription>
                Changes are recorded in the audit log and take effect immediately
                for new operations.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <SettingsForm
                formKey={`${settings.updatedAt?.toISOString() ?? "initial"}-${settings.activeSessionId}-${settings.collegeName}-${settings.timezone}`}
                collegeName={settings.collegeName}
                timezone={settings.timezone || "Asia/Kolkata"}
                activeSessionId={settings.activeSessionId}
                sessions={settings.sessions.map((session) => ({
                  id: session.id,
                  name: session.name,
                  dateRange: `${formatDateOnly(session.startDate)} – ${formatDateOnly(
                    session.endDate,
                  )}`,
                  isActive: session.isActive,
                }))}
              />
            </CardContent>
          </Card>

          <Card id="leaderboard-weights">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Trophy className="size-4 text-primary" />
                Leaderboard scoring weights
              </CardTitle>
              <CardDescription>
                Configure how coding solves, graded assignments, and
                consistency contribute to leaderboard totals. Changes rebuild
                all snapshots and are recorded in the audit log.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <LeaderboardWeightsForm
                formKey={`${leaderboardConfig.weightsUpdatedAt?.toISOString() ?? "default"}-${JSON.stringify(leaderboardConfig.weights)}`}
                weights={leaderboardConfig.weights}
                timeZone={leaderboardConfig.timeZone}
                updatedAt={
                  leaderboardConfig.weightsUpdatedAt?.toISOString() ?? null
                }
              />
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Info className="size-4 text-primary" />
                Last updated
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <p className="text-foreground">
                {settings.updatedAt
                  ? formatDateTime(settings.updatedAt)
                  : "Not recorded yet"}
              </p>
              <p className="text-xs text-muted-foreground">
                {settings.updatedBy
                  ? `By ${settings.updatedBy.name} (${settings.updatedBy.email})`
                  : "No administrator has saved settings yet."}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <CalendarRange className="size-4 text-primary" />
                Academic sessions
              </CardTitle>
              <CardDescription>
                Manage session dates and activations in Academic Setup.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {settings.sessions.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No academic sessions exist yet.
                </p>
              ) : (
                <ul className="divide-y rounded-lg border">
                  {settings.sessions.map((session) => (
                    <li
                      key={session.id}
                      className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm"
                    >
                      <div>
                        <p className="font-medium text-foreground">
                          {session.name}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {formatDateOnly(session.startDate)} –{" "}
                          {formatDateOnly(session.endDate)}
                        </p>
                      </div>
                      {session.isActive ? (
                        <StatusBadge status="ACTIVE" />
                      ) : (
                        <StatusBadge status="INACTIVE" />
                      )}
                    </li>
                  ))}
                </ul>
              )}
              <Link
                href="/admin/academic-setup#sessions"
                className="inline-block text-sm font-medium text-primary hover:underline"
              >
                Manage academic sessions
              </Link>
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}
